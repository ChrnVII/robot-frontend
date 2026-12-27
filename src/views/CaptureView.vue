<script setup>
import { useFields, usePageState } from '@/composables/usePageState'
// 手动采集：不依赖巡检任务，推着机器人随手录多路视频 / 声音。
//
// 两条链路合起来构成一次采集：
// - 视频：POST /api/v1/inspections（任选相机子集 + 时长 0=手动 + 是否推理）；
// - 声音：POST /api/v1/audio/recordings（真麦克风采集，写 <任务目录>/audio/session.wav）。
// 同处一个任务目录，前端只显示一个保存路径，文件清单里视频与音频并列。
//
// 起停顺序：先起视频拿到目录 → 再起音频（声音+视频）；停止时先停音频（WAV 要收尾写头）
// → 再停视频。音频起不来就立刻停掉视频并报错，不允许静默降级成"只录了画面"。
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Refresh, VideoPause, VideoPlay } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import PageHeader from '@/components/PageHeader.vue'
import AsyncSection from '@/components/AsyncSection.vue'
import CameraPicker from '@/components/CameraPicker.vue'
import FileList from '@/components/FileList.vue'
import FrameWall from '@/components/FrameWall.vue'
import InspectionPreview from '@/components/InspectionPreview.vue'
import MediaPreviewDialog from '@/components/MediaPreviewDialog.vue'
import PathCard from '@/components/PathCard.vue'
import {
  fetchManagedFileBlob, fetchPreviewBlob, getInspectionStatus,
  openInspectionFolder, startInspection, stopInspection
} from '@/api/inspection'
import { getActiveAudioRecording, startAudioRecording, stopAudioRecording } from '@/api/audio'
import { syncToCloudNow } from '@/api/cloudLink'
import { listCameras } from '@/api/cameras'
import { cameraStreamBlockReason } from '@/api/cameraStream'
import { unwrap } from '@/api/envelope'
import { useActiveInspection } from '@/composables/useActiveInspection'
import { useModelCatalog } from '@/composables/useModelCatalog'
import { useAsyncData } from '@/composables/useAsyncData'
import { getErrorMessage } from '@/utils/request'

const DURATION_PRESETS = [1, 5, 10, 30]
const POLL_INTERVAL = 2000

const media = ref('both')                        // video / both / audio
const syncAfterFinish = ref(false)
const syncBusy = ref(false)
const selected = ref([])
// 检测模型：'' = 只录制不推理（默认，省 CPU）；其余为 configs/*.yaml 里启用的模型能力名。
// 是否跑模型由这里决定，不再单独放一个 pipeline 开关——两个开关会互相矛盾。
const modelCapability = ref('')
const durationMode = ref('manual')               // preset / custom / manual
const presetMinutes = ref(5)
// 自定义用「分 + 秒」两格：现场经常要 30 秒、90 秒这种量级，分钟粒度太粗。
const customMinutes = ref(0)
const customSeconds = ref(30)
const taskName = ref('手动采集')

const task = ref(null)                           // 视频任务状态（自己的或别人正在跑的）
const audio = ref(null)                          // 音频录制状态
const busy = ref('')                             // '' | start | stop
const statusError = ref('')
const preview = reactive({ visible: false, title: '', kind: 'video', loader: null })

const active = useActiveInspection()
const restoring = ref(true)
let disposed = false
const memory = usePageState()
const restored = useFields('capture:form', {
  media, selected, taskName, modelCapability, durationMode, presetMinutes, customMinutes, customSeconds
})
useFields('capture:sync', { syncAfterFinish }, false)

let pollTimer = null
let tickTimer = null
const now = ref(Date.now())

// 相机清单来自后端目录，不写死 8 路；接口不可用时回退内置编号。
const { data: cameraRows, loading: camerasLoading, error: camerasError, load: loadCameras } = useAsyncData(
  async () => {
    try {
      const body = unwrap(await listCameras(), {}) || {}
      const rows = (body.cameras || []).filter((item) => item.enabled !== false)
      return rows.length ? rows : []
    } catch {
      return []
    }
  },
  { initialData: [] }
)

const cameraOptions = computed(() => {
  const rows = cameraRows.value || []
  if (rows.length) {
    return rows.map((item) => ({
      value: item.id,
      label: item.label || item.id,
      // kind = ptz 是球形相机，不参与多路采集（字段来自 app/common/cameras.py:as_dict）
      disabled: item.kind === 'ptz'
    }))
  }
  return Array.from({ length: 8 }, (_, index) => {
    const id = `cam${String(index + 1).padStart(2, '0')}`
    return { value: id, label: `通道 ${index + 1}（${id}）`, disabled: false }
  })
})

// 可用模型清单来自后端配置（models 段），与检测页共用同一份目录逻辑。
// 采集页默认不选模型（纯录制）；成组检测模型（死鸡下视角，saveStrategy=group）只支持检测，这里过滤掉。
const { options: allModelOptions, load: loadRuntimeConfig } = useModelCatalog()
const modelOptions = computed(() => (allModelOptions.value || []).filter((item) => item.profile?.saveStrategy !== 'group'))

// 选了模型才推理；不选就是纯录制（与旧「模型检测」开关等价）。
const pipeline = computed(() => (modelCapability.value ? 'inference' : 'passthrough'))
// 浏览器能不能硬解子码流：不能（http + 局域网 IP / 老浏览器）时让后端多解码出帧图，
// 预览退回 1 fps 帧墙，至少不是一块黑屏。
const streamBlocked = cameraStreamBlockReason()
const liveRunId = computed(() => task.value?.taskRunId || '')
const liveIds = computed(() => (wantVideo.value && liveRunId.value ? (task.value?.cameraIds || []) : []))
const liveStats = computed(() => task.value?.cameraStats || {})
const fullLiveId = ref('')
function openLiveFull(cameraId) { fullLiveId.value = cameraId }
function closeLiveFull() { fullLiveId.value = '' }
function onLiveKey(event) { if (event.key === 'Escape' && fullLiveId.value) closeLiveFull() }
onMounted(() => window.addEventListener('keydown', onLiveKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onLiveKey))
const modelHint = computed(() => {
  if (!modelOptions.value.length) return '未配置可用模型，当前只能只录制'
  return modelCapability.value ? '边录边推理（占 CPU）' : '只录制不推理（推荐采集时使用）'
})

const isMine = computed(() => Boolean(task.value?.taskRunId))
const taskState = computed(() => String(task.value?.state || 'idle'))
const audioState = computed(() => String(audio.value?.state || 'idle'))
const audioRunning = computed(() => ['starting', 'recording', 'stopping'].includes(audioState.value))
const wantVideo = computed(() => media.value !== 'audio')
const wantAudio = computed(() => media.value !== 'video')

const stateText = computed(() => {
  if (audioRunning.value && !['starting', 'running', 'stopping'].includes(taskState.value)) {
    return audioState.value === 'recording' ? '录音中' : '正在启动录音'
  }
  return ({
    idle: '未开始',
    starting: '正在启动',
    running: '采集中',
    stopping: '正在收尾',
    completed: '已完成',
    failed: '失败',
    stopped: '已停止'
  }[taskState.value] || taskState.value)
})

const stateType = computed(() => ({
  starting: 'info',
  recording: 'success',
  running: 'success',
  stopping: 'warning',
  completed: 'success',
  failed: 'danger',
  stopped: 'info',
  idle: 'info'
}[audioRunning.value ? audioState.value : taskState.value] || 'info'))

const running = computed(() => ['starting', 'running', 'stopping'].includes(taskState.value) || audioRunning.value)

// 另一个入口（智能检测）占了唯一的任务槽位时，这里必须禁用而不是让用户点了报错。
const blockedByOther = computed(() => active.busy.value && active.taskRunId.value !== (task.value?.taskRunId || ''))

const durationSeconds = computed(() => {
  if (durationMode.value === 'manual') return 0
  if (durationMode.value === 'preset') return Math.max(0, Math.round((Number(presetMinutes.value) || 0) * 60))
  const minutes = Math.max(0, Number(customMinutes.value) || 0)
  const seconds = Math.max(0, Number(customSeconds.value) || 0)
  return Math.round(minutes * 60 + seconds)
})

// 自定义至少要有一秒，否则等于「不限」，会和用户选的模式打架。
const customInvalid = computed(() => durationMode.value === 'custom' && durationSeconds.value <= 0)
const durationText = computed(() => {
  const total = durationSeconds.value
  if (!total) return '不限（手动结束）'
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return [minutes ? `${minutes} 分` : '', seconds ? `${seconds} 秒` : ''].filter(Boolean).join(' ')
})

// 终态时刻（毫秒）：任务结束后用它把已用时长钉住。
// 之前只有每秒刷新的 now，结束采集后定时器没停，时长会一直往上涨。
const frozenAt = ref(null)

function toMillis(value) {
  if (value === undefined || value === null || value === '') return null
  const ms = typeof value === 'number' ? value * 1000 : Date.parse(String(value))
  return Number.isFinite(ms) ? ms : null
}

const elapsedText = computed(() => {
  // 音视频可能相差几百毫秒起停，取更早的开始时间更接近"这次采集持续了多久"。
  const starts = [toMillis(task.value?.startedAt), audio.value?.startedAt ? audio.value.startedAt * 1000 : null]
    .filter((value) => value !== null)
  if (!starts.length) return '—'
  const started = Math.min(...starts)
  const ends = [toMillis(task.value?.finishedAt)]
  if (audio.value?.state === 'completed' && audio.value.durationSeconds) {
    ends.push(started + Number(audio.value.durationSeconds) * 1000)
  }
  const ended = Math.max(...ends.filter((value) => value !== null), 0) || null
  const end = ended ?? frozenAt.value ?? now.value
  const seconds = Math.max(0, Math.floor((end - started) / 1000))
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return `${mm}:${ss}`
})

// 每路状态：live / waiting / down，来自后端 cameraStats / cameraDisabled
const cameraStates = computed(() => {
  const stats = task.value?.cameraStats || {}
  const disabled = task.value?.cameraDisabled || {}
  const waiting = task.value?.cameraWaiting || {}
  return Object.keys(stats).map((key) => ({
    id: key,
    state: disabled[key] ? 'down' : waiting[key] ? 'waiting' : (stats[key]?.state || 'live'),
    reason: disabled[key] || ''
  }))
})

// 产物文件：视频每路一个 MKV（后端 cameraFiles 给相对路径），音频固定 audio/session.wav。
// 大小只有音频收尾后才知道（视频 cameraFiles 不带字节数），没有就显示横杠，不编造。
const files = computed(() => {
  const rows = []
  const value = task.value?.cameraFiles || {}
  Object.entries(value).forEach(([camera, item]) => {
    rows.push({ path: item?.video || `${camera}/video.mkv`, label: `${camera} 录像`, kind: 'video' })
  })
  if (audio.value?.path && audio.value.state !== 'failed') {
    rows.push({
      path: 'audio/session.wav',
      label: '现场录音',
      kind: 'audio',
      size: audio.value.bytes || 0
    })
  }
  return rows
})

const outputDir = computed(() => String(task.value?.outputDir || audio.value?.directory || ''))

// 音频状态必须按 audioState 显示：之前只要 audio 对象存在就写"在录"，
// 于是点了结束、录音已经 completed，界面还挂着"在录"。
const audioText = computed(() => {
  if (!wantAudio.value) return '关'
  if (!audio.value) return '—'
  return ({
    starting: '启动中',
    recording: '在录',
    stopping: '收尾中',
    completed: '已收尾',
    failed: '失败'
  }[audioState.value] || audioState.value)
})

// 面板标题跟着状态走：结束之后不该还写「采集中」
const panelTitle = computed(() => {
  if (running.value) return '采集中'
  if (task.value?.taskRunId || audio.value) return '采集结果'
  return '待开始'
})

function startTicking() {
  stopTicking()
  tickTimer = window.setInterval(() => { now.value = Date.now() }, 1000)
}

function stopTicking() {
  if (tickTimer) window.clearInterval(tickTimer)
  tickTimer = null
}

let requestVersion = 0
async function refreshStatus(showError = false) {
  const version = ++requestVersion
  const id = task.value?.taskRunId
  if (id) {
    try {
      const record = unwrap(await getInspectionStatus(id), {})
      if (disposed || requestVersion !== version || task.value?.taskRunId !== id || record.taskRunId !== id) return
      task.value = record
      statusError.value = ''
    } catch (reason) {
      if (disposed || requestVersion !== version) return
      statusError.value = getErrorMessage(reason, '读取任务状态失败')
      if (showError) ElMessage.error(statusError.value)
    }
  }
  // 录音状态单独轮询：它的生命周期与视频任务不完全一致（只录声音时没有任务）
  if (audio.value && audioRunning.value) {
    try {
      const value = unwrap(await getActiveAudioRecording(), null)
      if (!disposed && requestVersion === version && value) audio.value = { ...audio.value, ...value }
    } catch {
      // 轮询失败不打断采集，下一次再取
    }
  }
}

function startPolling() {
  stopPolling()
  pollTimer = window.setInterval(async () => {
    if (document.hidden) return
    await refreshStatus()
    if (disposed) return
    if (!running.value) {
      // 任务已经结束：停掉每秒刷新，并把已用时长钉在当前时刻（有 finishedAt 就以后端为准）。
      if (frozenAt.value === null) frozenAt.value = Date.now()
      stopPolling()
      stopTicking()
      active.refresh()
    }
  }, POLL_INTERVAL)
}

function stopPolling() {
  requestVersion++
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = null
}

async function syncNow() {
  if (syncBusy.value) return
  syncBusy.value = true
  try {
    await syncToCloudNow()
    ElMessage.success('已提交同步请求，可在平台「文件同步」页查看进度')
  } catch (error) {
    ElMessage.error(getErrorMessage(error))
  } finally {
    syncBusy.value = false
  }
}

async function start() {
  if (restoring.value || busy.value || running.value) return
  if (active.error.value) return ElMessage.warning('任务状态待确认，请稍后重试')
  if (modelCapability.value && wantVideo.value && !modelOptions.value.some(m => m.value === modelCapability.value)) {
    return ElMessage.warning('所选模型不可用，请重新选择')
  }
  if (wantVideo.value && !selected.value.length) {
    ElMessage.warning('请至少选择一个摄像头')
    return
  }
  if (customInvalid.value) {
    ElMessage.warning('自定义时长至少 1 秒')
    return
  }
  if (blockedByOther.value) {
    ElMessage.warning(`已有任务在运行（${active.state.value}），请先在对应页面停止`)
    return
  }
  busy.value = 'start'
  let startedTask = null
  try {
    // 1) 视频先起：它负责建任务目录，音频要写进同一个目录
    if (wantVideo.value) {
      const value = unwrap(await startInspection({
        taskName: taskName.value.trim() || '手动采集',
        cameraIds: [...selected.value],
        // mode 只是布局提示，真正生效的是 cameraIds
        mode: ({ 1: 'single', 4: 'four', 8: 'eight' }[selected.value.length] || 'custom'),
        durationSeconds: durationSeconds.value,
        pipeline: pipeline.value,
        // 硬解不可用时后端要额外解码出帧图（只多花解码，不改变录制行为）。
        liveFrames: Boolean(streamBlocked),
        // 只录制时不传能力名，避免后端校验一个没被使用的模型。
        capability: modelCapability.value || undefined,
        syncAfterFinish: Boolean(wantVideo.value && syncAfterFinish.value)
      }), {})
      if (!value?.taskRunId) throw new Error('后端未返回任务编号')
      startedTask = value
      memory.save('capture:last', { id: value.taskRunId })
      task.value = { state: 'starting', cameraIds: [...selected.value], ...value }
    } else {
      task.value = null
    }
    frozenAt.value = null
    statusError.value = ''

    // 2) 音频：声音+视频时写进任务目录；只录声音时让后端自己建目录
    if (wantAudio.value) {
      const directory = wantVideo.value ? (task.value?.outputDir || '') : ''
      audio.value = unwrap(await startAudioRecording(directory || undefined, durationSeconds.value), {}) || {}
      if (audio.value.state === 'failed') throw new Error(audio.value.error || '麦克风不可用')
    } else {
      audio.value = null
    }

    active.refresh()
    if (disposed) return
    syncAfterFinish.value = false
    startTicking()
    startPolling()
    ElMessage.success(durationSeconds.value ? '采集已开始，到点自动结束' : '采集已开始，手动结束')
  } catch (error) {
    // 音频起不来就别留一个"只录了画面"的采集：把视频也停掉，让用户看到真实原因。
    if (startedTask?.taskRunId) {
      try { await stopInspection(startedTask.taskRunId) } catch { /* 收尾失败也只能记录 */ }
      task.value = { ...(task.value || {}), state: 'failed', error: '音频不可用，已停止视频采集' }
    }
    if (audio.value?.state === 'failed') {
      ElMessage.error(audio.value.error || '麦克风不可用')
    } else {
      ElMessage.error(getErrorMessage(error, '开始采集失败'))
    }
  } finally {
    busy.value = ''
  }
}

async function stop() {
  if (!running.value) return
  try {
    await ElMessageBox.confirm(
      `结束采集会停止${wantAudio.value ? '录音与' : ''}${wantVideo.value ? '所有相机录制' : '音频设备'}并收尾写盘，已录内容会保留。确认结束？`,
      '结束采集',
      { type: 'warning', confirmButtonText: '结束采集', cancelButtonText: '继续采集' }
    )
  } catch {
    return
  }
  busy.value = 'stop'
  try {
    // 先停音频：WAV 要写正确的头，收尾比视频快；失败也要继续停视频。
    // 只要本地还持有 audio 状态就尝试停一次——前端状态可能因为轮询间隔而滞后，
    // 漏停会让麦克风一直录下去（服务端有音频时返回 404 AUDIO_IDLE，忽略即可）。
    if (audio.value) {
      try {
        audio.value = unwrap(await stopAudioRecording(), {}) || audio.value
      } catch (error) {
        if (audioRunning.value) {
          ElMessage.warning(getErrorMessage(error, '停止录音失败，请检查文件是否完整'))
        }
      }
    }
    if (task.value?.taskRunId && ['starting', 'running'].includes(taskState.value)) {
      task.value = unwrap(await stopInspection(task.value.taskRunId), {}) || task.value
    }
    ElMessage.info('已请求结束，正在收尾')
    // 收尾要关文件、写索引，给一点时间再读最终状态
    window.setTimeout(async () => {
      await refreshStatus()
      active.refresh()
    }, 1200)
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '结束采集失败'))
  } finally {
    busy.value = ''
  }
}

async function openDir() {
  if (!task.value?.taskRunId) {
    ElMessage.info(`录音目录：${outputDir.value || '（未开始）'}，可用「复制路径」取走`)
    return
  }
  try {
    const result = unwrap(await openInspectionFolder(task.value.taskRunId), {})
    if (result.opened) ElMessage.success(`已在机器人主机打开：${result.dir}`)
    else ElMessage.warning(result.detail || '机器人主机无法打开文件管理器，请改用「复制路径」')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '打开目录失败'))
  }
}

function openPreview(file) {
  const base = outputDir.value.replace(/\/$/, '')
  if (!base) return
  const absolute = `${base}/${file.path}`
  preview.title = file.label || file.path
  preview.kind = file.kind === 'audio' ? 'audio' : 'video'
  // 视频要走转封装（MKV 浏览器播不了），音频与服务端记录的 WAV 原样返回即可
  preview.loader = file.kind === 'video'
    ? () => fetchPreviewBlob(absolute)
    : () => fetchManagedFileBlob(absolute)
  preview.visible = true
}

watch(() => active.task.value, record => {
  if (restoring.value || disposed || busy.value || !active.busy.value || record?.pipeline === 'frames') return
  if (record.taskRunId === task.value?.taskRunId) return
  task.value = { ...record }
  memory.save('capture:last', { id: record.taskRunId })
  frozenAt.value = null
  startTicking()
  startPolling()
})

onMounted(async () => {
  await Promise.allSettled([loadCameras(), loadRuntimeConfig(), active.refresh()])
  if (disposed) return
  const valid = cameraOptions.value.filter(item => !item.disabled).map(item => item.value)
  if (!restored.has('selected') && !selected.value.length) selected.value = valid
  else if (cameraRows.value.length) {
    const kept = selected.value.filter(id => valid.includes(id))
    if (kept.length !== selected.value.length) ElMessage.warning('部分相机已不可用，请核对已选通道')
    selected.value = kept
  }
  if (active.busy.value && active.task.value.pipeline !== 'frames') {
    task.value = { ...active.task.value }
  } else if (!active.busy.value) {
    const last = memory.read('capture:last').id
    if (last) {
      try {
        const record = unwrap(await getInspectionStatus(last), {})
        if (!disposed && record.taskRunId === last && record.pipeline !== 'frames') task.value = record
      } catch (e) {
        if (e.status === 404) memory.save('capture:last', {})
      }
    }
  }
  if (disposed) return
  // 刷新页面后可能还有一段录音在跑，接管它的状态，否则"结束采集"会停不掉音频
  try {
    const recording = unwrap(await getActiveAudioRecording(), null)
    if (recording) audio.value = recording
  } catch {
    // 读不到就当没有录音
  }
  if (disposed) return
  restoring.value = false
  if (running.value) {
    startTicking()
    startPolling()
  }
})

onBeforeUnmount(() => {
  disposed = true
  stopPolling()
  stopTicking()
})
</script>

<template>
  <div class="view">
    <PageHeader
      title="手动采集"
      description="推着机器人随手录，不依赖巡检任务；数据存到机器人本机"
      :status-text="stateText"
      :status-type="stateType"
    >
      <template #extra>
        <el-button :icon="Refresh" :loading="busy === 'refresh'" @click="refreshStatus(true)">刷新状态</el-button>
      </template>
    </PageHeader>

    <AsyncSection :loading="camerasLoading && !cameraOptions.length" :error="camerasError" loading-text="正在读取相机清单…" @retry="loadCameras">
      <el-alert
        v-if="blockedByOther"
        class="capture-alert"
        type="warning"
        :closable="false"
        show-icon
        :title="`已有任务在运行（${active.taskRunId.value} · ${active.state.value}）`"
        description="巡检域同时只能跑一个任务。请先在「智能检测」页停止它，再回到这里开始采集。"
      />

      <div class="capture-grid">
        <section class="view-panel">
          <div class="view-panel__head">
            <h2>采集配置</h2>
            <small>开始后不可修改，需要换参数先结束</small>
          </div>

          <el-form label-width="96px" :disabled="running">
            <el-form-item label="采集内容">
              <el-radio-group v-model="media">
                <el-radio value="both">声音 + 视频</el-radio>
                <el-radio value="video">仅视频</el-radio>
                <el-radio value="audio">仅声音</el-radio>
              </el-radio-group>
              <span v-if="wantAudio" class="field-hint">
                {{ wantVideo ? '音频写入同一任务目录 audio/session.wav' : '后端会新建一个采集目录存放 WAV' }}
              </span>
            </el-form-item>

            <el-form-item v-if="wantVideo" label="摄像头">
              <CameraPicker v-model="selected" :options="cameraOptions" :disabled="running" />
            </el-form-item>

            <el-form-item v-if="wantVideo" label="检测模型">
              <el-select
                v-model="modelCapability"
                placeholder="选择检测模型"
                style="width: 220px"
                :disabled="!modelOptions.length"
              >
                <el-option label="关闭（只录制）" value="" />
                <el-option
                  v-for="item in modelOptions"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                />
              </el-select>
              <span class="field-hint">{{ modelHint }}</span>
            </el-form-item>

            <el-form-item label="采集时长">
              <el-radio-group v-model="durationMode">
                <el-radio value="preset">预设</el-radio>
                <el-radio value="custom">自定义</el-radio>
                <el-radio value="manual">不限（手动结束）</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item v-if="durationMode === 'preset'" label="选择">
              <el-radio-group v-model="presetMinutes">
                <el-radio-button v-for="item in DURATION_PRESETS" :key="item" :value="item">{{ item }} 分钟</el-radio-button>
              </el-radio-group>
            </el-form-item>
            <el-form-item v-if="durationMode === 'custom'" label="时长">
              <div class="duration-picker">
                <el-input-number v-model="customMinutes" :min="0" :max="120" :step="1" controls-position="right" />
                <span class="duration-unit">分</span>
                <el-input-number v-model="customSeconds" :min="0" :max="59" :step="5" controls-position="right" />
                <span class="duration-unit">秒</span>
                <span class="field-hint">
                  {{ customInvalid ? '至少 1 秒' : `到点后自动收尾 · ${durationText}` }}
                </span>
              </div>
            </el-form-item>

            <el-form-item label="任务名">
              <el-input v-model="taskName" maxlength="40" show-word-limit placeholder="例如 3号舍东侧噪声" />
            </el-form-item>

            <el-form-item label="结束同步">
              <div>
                <el-checkbox v-model="syncAfterFinish" :disabled="!wantVideo">结束后立即同步共享目录到云端</el-checkbox>
                <div class="field-hint">{{ wantVideo ? '全量同步含录像，已传过且未变化的大文件自动跳过' : '仅声音采集不走巡检任务，可点下方「立即同步」手动触发' }}</div>
              </div>
            </el-form-item>

            <div class="capture-actions">
              <el-button
                type="primary"
                size="large"
                :icon="VideoPlay"
                :loading="busy === 'start'"
                :disabled="restoring || running || blockedByOther"
                @click="start"
              >开始采集</el-button>
              <el-button
                type="danger"
                size="large"
                plain
                :icon="VideoPause"
                :loading="busy === 'stop'"
                :disabled="!running"
                @click="stop"
              >结束采集</el-button>
              <el-button
                size="large"
                :icon="Refresh"
                :loading="syncBusy"
                :disabled="syncBusy"
                @click="syncNow"
              >立即同步到云端</el-button>
            </div>
          </el-form>
        </section>

        <section class="view-panel">
          <div class="view-panel__head">
            <h2>{{ panelTitle }}</h2>
            <small>
              {{ isMine ? `视频任务 ${task.taskRunId}` : '' }}
              <span v-if="isMine && audio">·</span>
              <span v-if="audio">{{ audioState === 'recording' ? '录音中' : audioState === 'completed' ? '录音已收尾' : audioState === 'failed' ? '录音失败' : '录音启动中' }}</span>
              <span v-if="!isMine && !audio">当前没有进行中的采集</span>
            </small>
          </div>

          <div class="capture-stats">
            <div class="stat">
              <span class="stat__label">已用时长</span>
              <strong class="stat__value">{{ elapsedText }}</strong>
            </div>
            <div class="stat">
              <span class="stat__label">状态</span>
              <el-tag :type="stateType" effect="light" size="small">{{ stateText }}</el-tag>
            </div>
            <div class="stat">
              <span class="stat__label">相机</span>
              <strong class="stat__value">{{ wantVideo ? (task?.cameraCount ?? selected.length) : 0 }} 路</strong>
            </div>
            <div class="stat">
              <span class="stat__label">音频</span>
              <strong class="stat__value">{{ audioText }}</strong>
            </div>
          </div>

          <el-alert
            v-if="audio?.error"
            class="capture-alert"
            type="error"
            :closable="false"
            show-icon
            :title="audio.error"
            description="麦克风被占用或未接好。请检查 USB 麦克风与增益设置（hardware.yaml 的 devices.audio）。"
          />

          <el-alert
            v-if="statusError"
            class="capture-alert"
            type="warning"
            :closable="false"
            show-icon
            :title="statusError"
          />

          <div v-if="cameraStates.length" class="camera-states">
            <el-tag
              v-for="item in cameraStates"
              :key="item.id"
              size="small"
              :type="item.state === 'live' ? 'success' : item.state === 'waiting' ? 'info' : 'danger'"
              effect="light"
            >{{ item.id }} · {{ item.state }}</el-tag>
          </div>

          <PathCard
            :path="outputDir"
            title="保存位置"
            hint="远程操作时请用「复制路径」，在机器人主机上打开的文件管理器你看不到"
            can-open
            @open="openDir"
          />

          <div class="view-panel__head files-head">
            <h2>产物文件</h2>
            <small>每路一个 MKV + 一段 WAV；视频预览由后端转封装成 MP4 后播放</small>
          </div>
          <FileList :files="files" empty-text="采集开始后这里会列出每路的录像文件" @preview="openPreview" />
        </section>
      </div>

      <section v-if="wantVideo" class="view-panel">
        <div class="view-panel__head">
          <h2>实时画面</h2>
          <small>
            {{ liveIds.length
              ? (streamBlocked ? `帧图兜底 1 fps · ${liveIds.length} 路` : `子码流预览 · ${liveIds.length} 路`)
              : '开始采集后显示勾选的路' }}
          </small>
        </div>
        <el-alert
          v-if="streamBlocked"
          class="capture-alert"
          type="info"
          :closable="false"
          show-icon
          :title="streamBlocked"
          description="已自动切换为 1 fps 帧图预览，录制与检测不受影响。"
        />
        <template v-if="liveIds.length">
          <FrameWall
            v-if="streamBlocked"
            :task-run-id="liveRunId"
            :camera-ids="liveIds"
            :stats="liveStats"
            :interval="1000"
          />
          <div v-else class="capture-preview-grid" :class="{ single: liveIds.length === 1 }">
            <div
              v-for="id in liveIds"
              :key="liveRunId + ':' + id"
              class="capture-preview-cell"
              :title="`点击放大 ${id}`"
              @click="openLiveFull(id)"
            >
              <InspectionPreview :task-run-id="liveRunId" :camera-id="id" />
            </div>
          </div>
        </template>
        <el-empty v-else description="开始采集后，这里显示勾选路数的实时画面" :image-size="60" />
        <div v-if="fullLiveId && !streamBlocked" class="capture-preview-full" @click.self="closeLiveFull">
          <div class="capture-preview-full__head">
            <span>{{ fullLiveId }} · 实时画面（Esc 或点击空白处关闭）</span>
            <button type="button" class="capture-preview-full__close" @click="closeLiveFull">×</button>
          </div>
          <div class="capture-preview-full__body">
            <InspectionPreview :task-run-id="liveRunId" :camera-id="fullLiveId" />
          </div>
        </div>
      </section>
    </AsyncSection>

    <MediaPreviewDialog
      v-model="preview.visible"
      :title="preview.title"
      :kind="preview.kind"
      :loader="preview.loader"
    />
  </div>
</template>

<style scoped>
.capture-grid {
  display: grid;
  grid-template-columns: minmax(0, 420px) minmax(0, 1fr);
  gap: var(--app-gap);
  align-items: start;
}

.capture-preview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.capture-preview-grid.single {
  grid-template-columns: 1fr;
}

.capture-preview-cell {
  cursor: zoom-in;
}

.capture-preview-full {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 18px;
  background: rgb(0 0 0 / 86%);
}

.capture-preview-full__head {
  width: min(96vw, 1500px);
  display: flex;
  justify-content: space-between;
  color: #e5e7eb;
  font-size: 13px;
}

.capture-preview-full__close {
  border: 0;
  background: transparent;
  color: #fff;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}

.capture-preview-full__body {
  width: min(96vw, 1500px);
}

@media (max-width: 760px) {
  .capture-preview-grid { grid-template-columns: 1fr; }
}

.capture-alert {
  margin-bottom: var(--app-gap);
}

.field-hint {
  margin-left: 10px;
  color: var(--app-text-muted);
  font-size: 12px;
}

/* 自定义时长：分 + 秒两格，宽度收窄，避免把表单挤成两行 */
.duration-picker {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.duration-picker :deep(.el-input-number) {
  width: 104px;
}

.duration-unit {
  color: var(--app-text-secondary);
  font-size: 13px;
}

.disabled-option {
  display: inline-flex;
  gap: 8px;
  opacity: 0.55;
}

.capture-actions {
  display: flex;
  gap: 12px;
  padding-top: 4px;
}

.capture-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.stat {
  padding: 10px 12px;
  border: 1px solid var(--app-border);
  border-radius: 9px;
}

.stat__label {
  display: block;
  color: var(--app-text-muted);
  font-size: 12px;
  margin-bottom: 4px;
}

.stat__value {
  font-size: 18px;
  font-weight: 600;
}

.camera-states {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.files-head {
  margin-top: 12px;
}

@media (max-width: 1100px) {
  .capture-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
