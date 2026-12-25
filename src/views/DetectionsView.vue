<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Camera, DataAnalysis, Document, FolderOpened, Microphone, Refresh, VideoPlay, VideoPause } from '@element-plus/icons-vue'
import PageHeader from '@/components/PageHeader.vue'
import CameraPicker from '@/components/CameraPicker.vue'
import FrameWall from '@/components/FrameWall.vue'
import { listCameras } from '@/api/cameras'
import { unwrap, apiErrorMessage } from '@/api/envelope'
import { captureMedia, captureSnapshots, getInspectionStatus, getInspectionStatusUrl,
  startInspection, stopInspection, openInspectionFolder,
  listInspectionTasks, generateInspectionReport, inspectionReportUrl, updateEventCage,
  generateInspectionCompare, inspectionCompareUrl } from '@/api/inspection'
import { listMediaAssets, loadAudioUrl, loadImageUrl, downloadMediaAsset } from '@/api/media'
import { syncToCloudNow } from '@/api/cloudLink'
import { useModelCatalog } from '@/composables/useModelCatalog'
import { openLocalFolder } from '@/utils/localFolder'

// 与后端冻结参数一致（44.1kHz / 单声道 / 10 秒）：前端只负责触发，不下发参数覆盖。
const AUDIO_DURATION = 10

const TASK_KEY = 'inspection-robot.active-inspection'
const SELECTION_KEY = 'inspection-robot.selected-cameras'
const cameras = ref(Array.from({ length: 8 }, (_, index) => ({ id: 'cam' + String(index + 1).padStart(2, '0'), label: '摄像头 ' + (index + 1) })))
const selected = ref(['cam01'])
const form = reactive({ taskName: '实时检测', durationSeconds: 0 })
// 模型目录与默认值统一走 useModelCatalog（采集页共用同一份语义）。
const { runtime, options: modelOptions, defaultCapability, labelOf, profileOf, load: loadCatalog } = useModelCatalog()
// 本次任务用哪个模型：空表示交给后端 default_capability。
const capability = ref('')
const syncAfterFinish = ref(false)
const syncBusy = ref(false)
const task = ref({ state: 'idle', cameraIds: [] })
const busy = ref('')
const restoring = ref(true)
const statusError = ref('')
const audioBusy = ref(false)
const audioVisible = ref(false)
const audioAssets = ref([])
const audioLoading = ref(false)
const audioError = ref('')
const audioPlaying = ref('') // 正在加载/播放的 assetId
const audioUrl = ref('')    // 当前 <audio> 的 object URL
const audioRef = ref(null)  // <audio> 元素
const audioTotal = ref(0)
const openingFolder = ref(false)
// 结果图：frames 模式只存「有变化」的帧，入库后按 taskRunId 从媒体库查。
// interval 档默认不入库，这里会是空的——空态文案要区分，别让人以为功能坏了。
const resultImages = ref([])
const resultLoading = ref(false)
const resultError = ref('')
const RESULT_LIMIT = 12
// 快门：一次抓拍一批图，不做连拍（取证用途，避免误触刷出一堆文件）。
const shutterBusy = ref(false)
const shutterProgress = ref({ done: 0, total: 0 })
const active = computed(() => ['starting', 'running', 'stopping'].includes(task.value.state))
// 快门目标：检测中拍任务实际开启的路（跳过已停用的），否则拍勾选的路。
const shutterTargets = computed(() => {
  if (!active.value) return [...selected.value]
  const disabled = task.value.cameraDisabled || {}
  return (task.value.cameraIds || []).filter((id) => !disabled[id])
})
const activeModel = computed(() => (capability.value ? { value: capability.value, label: labelOf(capability.value) } : null))
// 死鸡双视角模型带 profile（paired 推理 + 成组保存）；鸡头/热应激没有 profile。
const modelProfile = computed(() => profileOf(capability.value || defaultCapability.value || '') || null)
const groupHint = computed(() => {
  const profile = modelProfile.value
  if (!profile) return ''
  if (profile.saveStrategy === 'group') {
    return '双视角成组检测：同层两路（cam02+cam01、cam04+cam03、cam06+cam05、cam08+cam07）左右拼接推理；'
      + '检测到目标时按组保存（触发相机 + 同组相机 + cam05 编号图），只存结果图不录像。'
  }
  return ''
})
const isGroupModel = computed(() => modelProfile.value?.saveStrategy === 'group')
// 相机目录 → CameraPicker 的选项形状（value/label/host）。
const cameraOptions = computed(() => cameras.value.map((item) => ({
  value: item.id,
  label: item.label || item.id,
  host: item.host || ''
})))
const stateLabel = computed(() => ({ idle: '等待启动', starting: '启动中', running: '检测进行中', stopping: '正在收尾（写盘有超时保护）', stopped: '已停止', completed: '已完成', failed: '失败' }[task.value.state] || task.value.state))
const previewIds = computed(() => active.value ? task.value.cameraIds || [] : [])
// 后端只在 cameraErrors 里放真实故障（拒绝连接/鉴权失败/路径不存在）；
// 同一路摄像头的主、子码流合并成一行，避免 4 路就刷出 8 条黄条。
const errors = computed(() => {
  const grouped = {}
  for (const [key, message] of Object.entries(task.value.cameraErrors || {})) {
    const [cameraId, kind] = String(key).split('/')
    const line = kind === 'main' ? `主码流 ${message}` : kind === 'sub' ? `子码流 ${message}` : message
    grouped[cameraId] = grouped[cameraId] ? `${grouped[cameraId]}；${line}` : line
  }
  return Object.entries(grouped).map(([id, message]) => id + '：' + message)
})
// "还没收到数据"不是故障：启动阶段只显示一条建连进度，运行中断流才提示重连。
const streamHint = computed(() => {
  const waiting = Object.entries(task.value.cameraWaiting || {})
  if (!waiting.length) return ''
  const cameraIds = rows => [...new Set(rows.map(([key]) => String(key).split('/')[0]))]
  if (task.value.state === 'starting') {
    const ready = Number(task.value.cameraReady) || 0
    const total = Number(task.value.cameraTotal) || 0
    const progress = total ? `${ready}/${total} 路已就绪` : '等待首个关键帧'
    return `正在连接码流：${progress}，首次建连通常需要几秒（${cameraIds(waiting).join('、')}）`
  }
  if (task.value.state === 'running') {
    // 2s 抖动很常见，运行中持续 3s 以上才值得提示，否则文案会一闪一闪。
    const stalled = waiting.filter(([, value]) => (Number(value) || 0) >= 3)
    if (!stalled.length) return ''
    const seconds = Math.max(...stalled.map(([, value]) => Number(value) || 0))
    return `${cameraIds(stalled).join('、')} 码流中断，正在重连（已 ${seconds.toFixed(1)}s）`
  }
  return ''
})
// 被摘掉的路（启动超时/断流/连续推理失败）：单独成一组提示，与"还在连"区分开。
const disabledAlerts = computed(() => Object.entries(task.value.cameraDisabled || {})
  .map(([cameraId, reason]) => `${cameraId} 已停用：${reason}`))
// 每路指标直接取自后端 camera_stats，多路排障看数字即可。
const cameraRows = computed(() => {
  const stats = task.value.cameraStats || {}
  const disabled = task.value.cameraDisabled || {}
  return Object.entries(stats).map(([cameraId, item]) => {
    const sub = item.sub || {}
    const rate = cameraRates.value[cameraId] || {}
    return {
      cameraId,
      state: disabled[cameraId] ? 'down' : (item.state || 'waiting'),
      processed: Number(item.processed) || 0,
      images: Number(item.images) || 0,
      detectFps: rate.detectFps || 0,
      dropped: Number(item.overwrittenFrames) || 0,
      decodeErrors: Number(sub.decodeErrors) || 0,
      note: disabled[cameraId] || ''
    }
  })
})
const cameraStateMeta = state => ({
  live: { label: '正常', type: 'success' },
  waiting: { label: '连接中', type: 'info' },
  down: { label: '已停用', type: 'danger' }
}[state] || { label: state || '未知', type: 'info' })
// 检测频率随路数自动分档：现场看到检测变慢时要知道这是设计值，而不是卡死。
const rateHint = computed(() => {
  const capture = Number(task.value.captureFps) || 0
  if (!capture) return ''
  return `每路检测 ${capture}fps（按路数自动分档）；帧墙跟随检测节拍刷新，不额外解码视频`
})
// 状态同步：优先用 /ws/inspections/{id} 推送（同一份 status），
// 只有推送连不上或反复断开时才退回 2s 轮询，避免推送抖动时丢掉状态更新。
const STATUS_WS_MAX_FAILURES = 3
const STATUS_POLL_INTERVAL = 2000
let disposed = false
let polling = false
let statusSocket = null
let statusTaskId = ''
let statusFailures = 0
let statusRetryTimer = null
let pollTimer = null
let statusWatchdog = null

function remember() {
  try {
    localStorage.setItem(TASK_KEY, JSON.stringify({ taskRunId: task.value.taskRunId }))
    localStorage.setItem(SELECTION_KEY, JSON.stringify(selected.value))
  } catch { /* 存储不可用不影响任务 */ }
}
// 每路检测/解码帧率：用相邻两次状态推送的累计计数差分得出（WS 约 0.5s 一推、
// 轮询兜底 2s，dt 按实际间隔计），再做轻平滑。纯展示指标，数据源就是 camera_stats。
let rateBaseline = { taskId: '', at: 0, counts: {} }
const cameraRates = ref({})

function updateCameraRates(value) {
  const stats = value.cameraStats
  const id = value.taskRunId
  if (!stats || typeof stats !== 'object' || !id) return
  const now = Date.now()
  const counts = {}
  for (const [cameraId, item] of Object.entries(stats)) {
    counts[cameraId] = {
      processed: Number(item.processed) || 0,
      decoded: Number(item.sub?.decodedFrames) || 0
    }
  }
  let rates = cameraRates.value
  if (rateBaseline.taskId !== id) {
    rates = {}                       // 换了任务，旧速率作废，等下一跳差分
  } else {
    const dt = (now - rateBaseline.at) / 1000
    if (dt >= 0.2) {
      rates = { ...rates }
      for (const [cameraId, cur] of Object.entries(counts)) {
        const prev = rateBaseline.counts[cameraId]
        if (!prev) continue
        const detect = Math.max(0, (cur.processed - prev.processed) / dt)
        const decode = Math.max(0, (cur.decoded - prev.decoded) / dt)
        const old = rates[cameraId]
        rates[cameraId] = old
          ? { detectFps: +(old.detectFps * 0.7 + detect * 0.3).toFixed(2),
              decodeFps: +(old.decodeFps * 0.7 + decode * 0.3).toFixed(1) }
          : { detectFps: +detect.toFixed(2), decodeFps: +decode.toFixed(1) }
      }
    }
    // 间隔过近的重复推送不计率，只刷新基线
  }
  rateBaseline = { taskId: id, at: now, counts }
  cameraRates.value = rates
}

function applyStatus(value) {
  updateCameraRates(value)
  task.value = { ...task.value, ...value }
  remember()
}
async function poll() {
  if (polling || disposed || !task.value.taskRunId) return
  polling = true
  const id = task.value.taskRunId
  try {
    const value = unwrap(await getInspectionStatus(id), {})
    if (disposed || id !== task.value.taskRunId) return
    applyStatus(value)
    statusError.value = ''
  } catch (error) {
    if (disposed) return
    if (error?.response?.status === 404) {
      task.value = { state: 'idle', cameraIds: [] }
      localStorage.removeItem(TASK_KEY)
      statusError.value = ''
    } else statusError.value = apiErrorMessage(error, '任务状态读取失败，正在重试')
  } finally { polling = false }
}

function closeStatusSocket() {
  if (!statusSocket) return
  const current = statusSocket
  statusSocket = null
  current.onopen = null
  current.onmessage = null
  current.onerror = null
  current.onclose = null
  try { current.close() } catch { /* 已关闭 */ }
}

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = null
}

function startPolling() {
  if (pollTimer || disposed) return
  pollTimer = window.setInterval(() => { if (active.value || statusError.value) poll() }, STATUS_POLL_INTERVAL)
}

function scheduleStatusReconnect() {
  if (disposed || statusRetryTimer) return
  const delay = Math.min(1000 * (2 ** statusFailures), 10000)
  statusRetryTimer = window.setTimeout(() => {
    statusRetryTimer = null
    openStatusSocket()
  }, delay)
}

function openStatusSocket() {
  const id = task.value.taskRunId
  if (disposed || !id) return
  if (typeof WebSocket === 'undefined') { startPolling(); return }
  closeStatusSocket()
  let socket
  try { socket = new WebSocket(getInspectionStatusUrl(id)) } catch { statusFailures += 1; startPolling(); return }
  statusSocket = socket
  socket.onopen = () => {
    statusFailures = 0
    stopPolling()          // 推送已就位，不必再轮询
  }
  socket.onmessage = event => {
    let payload
    try { payload = JSON.parse(event.data) } catch { return }
    // 只认状态帧：hub 也会推错误/停止之类的事件，不能当成 status 写进页面。
    const data = payload?.data ?? payload
    const status = data?.status ?? data
    if (!status || typeof status !== 'object' || !status.state) return
    if (id !== task.value.taskRunId) return
    applyStatus(status)
    statusError.value = ''
  }
  socket.onerror = () => {}
  socket.onclose = () => {
    if (statusSocket === socket) statusSocket = null
    if (disposed) return
    statusFailures += 1
    if (statusFailures >= STATUS_WS_MAX_FAILURES) { startPolling(); return }
    scheduleStatusReconnect()
  }
}

function openStatusChannel() {
  const id = task.value.taskRunId
  if (disposed || !id) return
  if (typeof WebSocket === 'undefined') { startPolling(); return }
  // 已经在订阅同一个任务就别重连（start() 与 active 监听都会调到这来）。
  if (statusSocket && statusTaskId === id) return
  statusTaskId = id
  statusFailures = 0
  openStatusSocket()
  // 兜底：推送 8s 内没有任何消息（例如中间代理掐断长连接）就主动探一次。
  if (!statusWatchdog) {
    statusWatchdog = window.setInterval(() => {
      if (disposed || !task.value.taskRunId) return
      if (statusSocket && statusSocket.readyState === WebSocket.OPEN) return
      startPolling()
    }, 8000)
  }
}

function stopStatusChannel() {
  closeStatusSocket()
  stopPolling()
  statusTaskId = ''
  if (statusRetryTimer) { window.clearTimeout(statusRetryTimer); statusRetryTimer = null }
  if (statusWatchdog) { window.clearInterval(statusWatchdog); statusWatchdog = null }
}
async function syncNow() {
  if (syncBusy.value) return
  syncBusy.value = true
  try {
    await syncToCloudNow()
    ElMessage.success('已提交同步请求，可在平台「文件同步」页查看进度')
  } catch (error) {
    ElMessage.error(apiErrorMessage(error))
  } finally {
    syncBusy.value = false
  }
}

async function start() {
  if (active.value || busy.value || restoring.value) return
  if (!selected.value.length || selected.value.length > 8) return ElMessage.warning('请选择 1 至 8 路摄像头')
  if (!form.taskName.trim()) return ElMessage.warning('请输入任务名')
  busy.value = 'start'
  try {
    const value = unwrap(await startInspection({ taskName: form.taskName.trim(), cameraIds: selected.value,
      mode: ({ 1: 'single', 4: 'four', 8: 'eight' }[selected.value.length] || 'custom'),
      durationSeconds: form.durationSeconds,
      // 检测只取帧：不录像、不向浏览器推视频流，结果只落结果图。
      pipeline: 'frames',
      syncAfterFinish: syncAfterFinish.value,
      capability: capability.value || undefined }), {})
    if (!value.taskRunId) throw new Error('后端未返回任务编号')
    task.value = { state: 'starting', cameraIds: [...selected.value], ...value }
    remember()
    statusError.value = ''
    openStatusChannel()
    ElMessage.success('检测任务已启动')
  } catch (error) { ElMessage.error(apiErrorMessage(error, '检测启动失败')) }
  finally { busy.value = '' }
}
async function stop() {
  busy.value = 'stop'
  try {
    applyStatus(unwrap(await stopInspection(task.value.taskRunId), {}))
    const folder = currentTaskFolder()
    if (folder) {
      try {
        await ElMessageBox.confirm('是否生成巡检报告？', '生成巡检报告', {
          confirmButtonText: '是', cancelButtonText: '否', type: 'info'
        })
        await generateReportFor(folder)
      } catch { /* 用户选「否」 */ }
    }
  } catch (error) { ElMessage.error(apiErrorMessage(error, '停止任务失败')) }
  finally { busy.value = '' }
}

/* ------------------------------ 巡检报告 ------------------------------ */
const report = reactive({
  visible: false, folder: '', generating: false, error: '', url: '',
  summary: null, events: [], savingEvent: ''
})
const taskPicker = reactive({ visible: false, loading: false, items: [], picked: '', error: '' })

function currentTaskFolder() {
  const dir = String(task.value.outputDir || '')
  return dir.split(/[\\/]/).filter(Boolean).pop() || ''
}

async function openReportPicker() {
  taskPicker.visible = true
  taskPicker.loading = true
  taskPicker.error = ''
  try {
    const value = unwrap(await listInspectionTasks(), {})
    taskPicker.items = value.items || []
    if (!taskPicker.picked && taskPicker.items.length) taskPicker.picked = taskPicker.items[0].folder
  } catch (error) {
    taskPicker.error = apiErrorMessage(error, '任务列表读取失败')
  } finally {
    taskPicker.loading = false
  }
}

async function generateReportFor(folder) {
  if (!folder) return
  report.generating = true
  report.error = ''
  report.folder = folder
  try {
    const value = unwrap(await generateInspectionReport(folder), {})
    report.summary = value.summary || null
    report.events = value.events || []
    report.url = inspectionReportUrl(folder)
    report.visible = true
  } catch (error) {
    ElMessage.error(apiErrorMessage(error, '生成巡检报告失败'))
  } finally {
    report.generating = false
  }
}

/* ------------------------------ 双模型对比 ------------------------------ */
const compare = reactive({
  visible: false, loading: false, generating: false, error: '',
  items: [], folderA: '', folderB: '', url: ''
})

async function openComparePicker() {
  compare.visible = true
  compare.loading = true
  compare.error = ''
  compare.url = ''
  try {
    const value = unwrap(await listInspectionTasks(), {})
    const all = value.items || []
    // 优先列成组保存的任务（死鸡检测），没有则退回全部任务
    const groupItems = all.filter((item) => item.saveStrategy === 'group' || Number(item.events) > 0)
    compare.items = groupItems.length ? groupItems : all
    const folders = compare.items.map((item) => item.folder)
    if (!folders.includes(compare.folderA)) compare.folderA = folders[0] || ''
    if (!folders.includes(compare.folderB) || compare.folderB === compare.folderA) {
      compare.folderB = folders.find((folder) => folder !== compare.folderA) || ''
    }
  } catch (error) {
    compare.error = apiErrorMessage(error, '任务列表读取失败')
  } finally {
    compare.loading = false
  }
}

async function runCompare() {
  if (!compare.folderA || !compare.folderB) {
    ElMessage.warning('请选择两个任务')
    return
  }
  if (compare.folderA === compare.folderB) {
    ElMessage.warning('请选择两个不同的任务')
    return
  }
  compare.generating = true
  compare.error = ''
  try {
    unwrap(await generateInspectionCompare(compare.folderA, compare.folderB), {})
    compare.url = inspectionCompareUrl(compare.folderA, compare.folderB)
  } catch (error) {
    ElMessage.error(apiErrorMessage(error, '生成模型对比失败'))
  } finally {
    compare.generating = false
  }
}

async function saveEventCage(event) {
  if (!report.folder || !event?.eventId) return
  report.savingEvent = event.eventId
  try {
    await updateEventCage(report.folder, event.eventId, event.cageNumber || '')
    report.url = inspectionReportUrl(report.folder)
    ElMessage.success('笼号已保存，报告已重新生成')
  } catch (error) {
    ElMessage.error(apiErrorMessage(error, '保存笼号失败'))
  } finally {
    report.savingEvent = ''
  }
}
// 没有进行中的任务时，本轮手动采集归到同一个「独立采集」编号，
// 让多次采集的音频证据能按组归档。
const standaloneRunId = ref('')
function evidenceRunId() {
  if (task.value.taskRunId) return task.value.taskRunId
  if (!standaloneRunId.value) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    standaloneRunId.value = `standalone-${stamp}`
  }
  return standaloneRunId.value
}
// 快门：把当前目标相机各抓一张主码流 JPEG（后端 /media/captures，mediaType=image）。
// 逐路成败单独汇总——一路相机离线不该让整次快门失败。
async function shoot() {
  if (shutterBusy.value || restoring.value) return
  const targets = shutterTargets.value
  if (!targets.length) {
    ElMessage.warning(active.value ? '当前没有可用的摄像头' : '请先勾选要抓拍的摄像头')
    return
  }
  shutterBusy.value = true
  shutterProgress.value = { done: 0, total: targets.length }
  try {
    const { ok, failed } = await captureSnapshots({
      taskRunId: evidenceRunId(),
      cameraIds: targets,
      onProgress: (done, total) => { shutterProgress.value = { done, total } }
    })
    const items = ok
      .map(({ cameraId, asset }) => ({
        cameraId,
        assetId: asset?.assetId,
        capturedAt: asset?.capturedAt,
        sizeBytes: asset?.sizeBytes
      }))
      .filter((item) => item.assetId)
    if (!failed.length) {
      ElMessage.success(`${items.length} 路抓拍完成`)
    } else if (items.length) {      ElMessage.warning(`${items.length} 路成功，${failed.length} 路失败：${failed.map((item) => item.cameraId).join('、')}`)
    } else {
      const first = failed[0]
      ElMessage.error(`抓拍失败：${first.cameraId} ${first.message}${failed.length > 1 ? ` 等 ${failed.length} 路` : ''}`)
    }
  } catch (error) {
    ElMessage.error(apiErrorMessage(error, '抓拍失败'))
  } finally {
    shutterBusy.value = false
    // 手动抓拍也写 media_assets，和自动结果图同一条流，统一刷新一次。
    loadResults()
  }
}
/* ------------------------------ 快门快捷键 ------------------------------ */
// 回车触发快门，但只在"焦点不在输入框、也不在任何按钮/链接上"时生效：
// 输入框里回车是提交/换行，按钮上回车是激活该按钮，都不能被快门抢走。
function isTypingTarget(target) {
  if (!target || typeof target.closest !== 'function') return false
  if (target.isContentEditable) return true
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))
}
function isActionTarget(target) {
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(target.closest('button, a, [role="button"], [role="menuitem"], [role="option"], [role="switch"]'))
}
// el-dialog / 图片预览关闭后 overlay 仍在 DOM 里（v-show），必须看计算样式。
function hasOpenOverlay() {
  return [...document.querySelectorAll('.el-overlay, .el-image-viewer__wrapper')].some((element) => {
    const style = window.getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden'
  })
}
function onShutterKey(event) {
  if (event.key !== 'Enter' || event.repeat) return      // 长按不连拍
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (isTypingTarget(event.target) || isActionTarget(event.target)) return
  if (shutterBusy.value || hasOpenOverlay()) return
  event.preventDefault()
  shoot()
}
// 鼠标点完把焦点还给页面：否则焦点留在按钮上，之后按回车会被「按钮聚焦不抢」规则挡掉。
function onShutterClick(event) {
  event?.currentTarget?.blur?.()
  shoot()
}
async function captureAudio() {
  audioBusy.value = true
  try {
    // 参数不随请求下发：44.1kHz/单声道/10s 已在后端配置冻结，前端只触发。
    const value = unwrap(await captureMedia({ taskRunId: evidenceRunId(),
      waypointId: 'inspection-audio', deviceId: 'audio', mediaType: 'audio' }), {})
    const quality = value?.qualityState || 'valid'
    if (quality === 'valid') ElMessage.success(`录音完成（${AUDIO_DURATION} 秒）`)
    else if (quality === 'degraded') ElMessage.warning('录音完成，但电平异常（削波或中断），已标记 degraded')
    else ElMessage.warning('录音完成，但未采到有效声音，请检查麦克风')
    if (audioVisible.value) await refreshAudio()
  } catch (error) { ElMessage.error(apiErrorMessage(error, '音频采集失败')) }
  finally { audioBusy.value = false }
}
async function refreshAudio() {
  audioLoading.value = true
  audioError.value = ''
  try {
    const value = unwrap(await listMediaAssets({ mediaType: 'audio', limit: 20 }), {})
    audioAssets.value = value.items || []
    audioTotal.value = value.total || audioAssets.value.length
  } catch (error) { audioError.value = apiErrorMessage(error, '录音列表读取失败') }
  finally { audioLoading.value = false }
}
function openAudioPanel() {
  audioVisible.value = true
  refreshAudio()
}
async function playAudio(asset) {
  // <audio> 的 src 请求不带登录态，统一先以 blob 拉取再交给播放器。
  if (audioUrl.value) { URL.revokeObjectURL(audioUrl.value); audioUrl.value = '' }
  audioPlaying.value = asset.assetId
  try {
    audioUrl.value = await loadAudioUrl(asset.assetId)
    if (audioRef.value) { audioRef.value.src = audioUrl.value; audioRef.value.play() }
  } catch (error) { ElMessage.error(apiErrorMessage(error, '录音加载失败')) }
  finally { audioPlaying.value = '' }
}
async function saveAudio(asset) {
  try { await downloadMediaAsset(asset.assetId) }
  catch (error) { ElMessage.error(apiErrorMessage(error, '录音下载失败')) }
}
function qualityTag(state) {
  return { valid: 'success', degraded: 'warning', invalid: 'danger' }[state] || 'info'
}
function qualityLabel(state) {
  return { valid: '正常', degraded: '电平异常', invalid: '无效' }[state] || state
}
/* ------------------------------ 结果图 ------------------------------ */
// 检测只存结果图（不录像）：event 档的图入库，按 taskRunId 从媒体库查最近 12 张。
// interval 档默认只落盘不入库（frames.interval_register=false），这里会是空的。
async function loadResults() {
  const id = task.value.taskRunId
  if (!id) {
    resultImages.value = []
    return
  }
  resultLoading.value = true
  resultError.value = ''
  try {
    const value = unwrap(await listMediaAssets({ taskRunId: id, mediaType: 'image', limit: RESULT_LIMIT }), {})
    const items = value.items || []
    for (const item of resultImages.value) {
      if (item.url) URL.revokeObjectURL(item.url)
    }
    resultImages.value = await Promise.all(items.map(async (item) => {
      try {
        return { ...item, url: await loadImageUrl(item.assetId) }
      } catch {
        return { ...item, url: '' }
      }
    }))
  } catch (error) {
    resultError.value = apiErrorMessage(error, '结果图读取失败')
  } finally {
    resultLoading.value = false
  }
}

// 空态要分清「没有变化」和「这个档位本来就不入库」，否则会被当成功能坏了。
const resultEmptyText = computed(() => {
  if (!task.value.taskRunId) return '启动检测后，有目标变化的帧会出现在这里'
  if (task.value.policy === 'interval' && !resultImages.value.length) {
    return '当前档位只落盘不入库，点「打开检测结果」按目录查看'
  }
  return '本次没有目标变化，未产生结果图'
})

function formatSize(bytes) {
  const value = Number(bytes) || 0
  if (!value) return ''
  return value > 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MB` : `${Math.round(value / 1024)} KB`
}

function openResultImage(item) {
  if (!item.url) return
  window.open(item.url, '_blank', 'noopener')
}

async function openResults() {
  if (openingFolder.value || !task.value.taskRunId) return
  openingFolder.value = true
  try {
    const result = unwrap(await openInspectionFolder(task.value.taskRunId), {})
    if (result.opened) {
      ElMessage.success(`已打开检测结果目录：${result.dir}`)
      return
    }
    // 与球形摄像页面一致：服务端无桌面会话时尝试本机打开，并复制目录。
    const target = String(result.dir || '').trim()
    if (!target) throw new Error('后端未返回本次任务目录')
    const { opened, copied } = await openLocalFolder(target)
    ElMessage({
      type: opened ? 'success' : 'warning',
      message: opened
        ? `已请求打开检测结果目录：${target}${copied ? '；若浏览器拦截，路径已复制' : ''}`
        : copied ? `无法直接打开系统文件夹，路径已复制，请粘贴到资源管理器地址栏：${target}`
          : `无法直接打开系统文件夹，请手动打开：${target}`,
      duration: 8000
    })
  } catch (error) { ElMessage.error(apiErrorMessage(error, '打开检测结果目录失败')) }
  finally { openingFolder.value = false }
}
// 任务进入终态后 3s 关掉推送：再留着只是让 worker 每 500ms 白跑一次 IPC。
watch(active, (value, previous) => {
  if (value) openStatusChannel()
  else if (previous) {
    window.setTimeout(() => {
      if (!active.value && !disposed) stopStatusChannel()
      // 收尾后结果图已经落库，刷新一次缩略图。
      if (!disposed) loadResults()
    }, 3000)
  }
})

onMounted(async () => {
  window.addEventListener('keydown', onShutterKey)
  try {
    const saved = JSON.parse(localStorage.getItem(SELECTION_KEY) || 'null')
    if (Array.isArray(saved) && saved.length) selected.value = saved
    const previous = JSON.parse(localStorage.getItem(TASK_KEY) || 'null')
    if (previous?.taskRunId) {
      task.value.taskRunId = previous.taskRunId
      await poll()
    }
  } catch { /* 无效缓存忽略 */ }
  try {
    const value = unwrap(await listCameras(), {})
    const rows = (value.cameras || []).filter(item => item.kind === 'inspection' && item.enabled !== false)
    if (rows.length) {
      cameras.value = rows
      selected.value = selected.value.filter(id => rows.some(item => item.id === id))
    }
  } catch { /* 默认八路目录 */ }
  // 模型目录异步到货后再定默认值：defaultCapability 是 computed，会跟着 options 更新。
  await loadCatalog()
  if (disposed) return
  capability.value = defaultCapability.value
  restoring.value = false
  // 先取一次完整状态，再订阅推送：刷新页面后能立刻看到当前进度。
  if (task.value.taskRunId) {
    openStatusChannel()
    loadResults()
  }
})
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('keydown', onShutterKey)
  stopStatusChannel()
  if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
  for (const item of resultImages.value) {
    if (item.url) URL.revokeObjectURL(item.url)
  }
})
</script>

<template>
  <div class="detection-page">
    <PageHeader title="实时检测" description="多路取帧检测：只出结果图，不录像；需要视频请用「手动采集」" />
    <div class="setup-grid">
      <el-card shadow="never">
        <template #header><h2>摄像头与音频</h2></template>
        <CameraPicker
          v-model="selected"
          :options="cameraOptions"
          :disabled="active || restoring"
          quick
        />
        <div class="controls">
          <el-button :icon="Microphone" :loading="audioBusy" :disabled="restoring" @click="captureAudio">采集 {{ AUDIO_DURATION }} 秒音频</el-button>
          <el-button :disabled="restoring" @click="openAudioPanel">录音记录</el-button>
        </div>
      </el-card>
      <el-card shadow="never">
        <template #header><h2>运行配置</h2></template>
        <el-form label-position="top" :disabled="active || restoring">
          <el-form-item label="检测模型">
            <el-select
              v-model="capability"
              placeholder="使用后端默认模型"
              style="width: 220px"
              :disabled="!modelOptions.length"
            >
              <el-option
                v-for="item in modelOptions"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="任务名"><el-input v-model="form.taskName" maxlength="80" show-word-limit /></el-form-item>
          <el-form-item label="运行时长（秒，0 表示持续运行）"><el-input-number v-model="form.durationSeconds" :min="0" :max="86400" /></el-form-item>
          <el-form-item label="云端同步">
            <el-checkbox v-model="syncAfterFinish">检测结束后立即同步共享目录到云端</el-checkbox>
          </el-form-item>
        </el-form>
        <p v-if="activeModel" class="config-note">
          模型：{{ activeModel.label }} · {{ activeModel.value }}
        </p>
        <p v-else-if="runtime.modelPath" class="config-note">
          模型：{{ runtime.modelPath }}<span v-if="runtime.modelDevice"> · 设备 {{ runtime.modelDevice }}</span>
          <el-tag v-if="runtime.modelEnabled === false" size="small" type="warning" effect="plain">未启用</el-tag>
        </p>
        <p class="config-note">自动保存至 ./data/cams/日期时间-任务名/</p>
        <div class="controls">
          <el-button type="primary" :icon="VideoPlay" :loading="busy === 'start'" :disabled="active || restoring || Boolean(statusError)" @click="start">启动检测</el-button>
          <el-button :icon="VideoPause" :loading="busy === 'stop'" :disabled="!active || task.state === 'stopping'" @click="stop">停止检测</el-button>
          <el-button :loading="syncBusy" title="立即将共享根目录全量同步到平台" @click="syncNow">立即同步到云端</el-button>
          <el-tag :type="task.state === 'failed' ? 'danger' : active ? 'success' : 'info'">{{ stateLabel }}</el-tag>
        </div>
        <p v-if="task.taskRunId" class="config-note">{{ task.taskName || form.taskName }} · 已检测 {{ task.processed || 0 }} 帧 · 阳性 {{ task.positive || 0 }} 帧</p>
      </el-card>
    </div>
    <el-alert v-if="statusError" :title="statusError" type="warning" :closable="false" />
    <el-alert v-if="task.error" :title="task.error" type="error" :closable="false" />
    <el-alert v-if="streamHint" :title="streamHint" type="info" :closable="false" />
    <el-alert v-if="groupHint" :title="groupHint" type="info" :closable="false" />
    <el-alert v-for="error in errors" :key="error" :title="error" type="warning" :closable="false" />
    <el-alert v-for="error in disabledAlerts" :key="error" :title="error" type="error" :closable="false" />
    <el-card v-if="cameraRows.length" shadow="never">
      <template #header><div class="results-header"><h2>每路状态</h2><span class="config-note">后端 camera_stats 实时值</span></div></template>
      <el-table :data="cameraRows" size="small">
        <el-table-column prop="cameraId" label="相机" width="90" />
        <el-table-column label="状态" width="110">
          <template #default="{ row }"><el-tag size="small" :type="cameraStateMeta(row.state).type">{{ cameraStateMeta(row.state).label }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="processed" label="已检测" width="90" />
        <el-table-column label="检测 fps" width="95">
          <template #default="{ row }">{{ row.detectFps.toFixed(1) }}</template>
        </el-table-column>
        <el-table-column prop="dropped" label="丢帧(覆盖)" width="100" />
        <el-table-column prop="images" label="存图数" width="90" />
        <el-table-column prop="decodeErrors" label="解码错误" width="95" />
        <el-table-column prop="note" label="说明" min-width="180" show-overflow-tooltip />
      </el-table>
    </el-card>
    <el-card shadow="never" class="results-card">
      <template #header>
        <div class="results-header">
          <h2>检测结果</h2>
          <div class="results-actions">
            <el-button
              type="primary"
              :icon="Camera"
              :loading="shutterBusy"
              :disabled="restoring || !shutterTargets.length"
              @click="onShutterClick"
            >{{ shutterBusy ? `抓拍中 ${shutterProgress.done}/${shutterProgress.total}` : '拍照' }}</el-button>
            <el-button :icon="Document" :loading="report.generating" :disabled="restoring || active" @click="openReportPicker">生成巡检报告</el-button>
            <el-button :icon="DataAnalysis" :disabled="restoring || active" @click="openComparePicker">模型对比</el-button>
            <el-button :icon="FolderOpened" :loading="openingFolder" :disabled="!task.taskRunId" @click="openResults">打开检测结果</el-button>
          </div>
        </div>
      </template>
      <p class="config-note">
        快门目标：{{ shutterTargets.join('、') || '无' }}（{{ active ? '检测中实际开启的路' : '勾选的路' }}）
        · 焦点不在输入框或按钮上时，按回车也可触发
      </p>
      <p v-if="rateHint" class="config-note">{{ rateHint }}</p>
      <FrameWall
        v-if="previewIds.length"
        :task-run-id="task.taskRunId || ''"
        :camera-ids="previewIds"
        :stats="task.cameraStats || {}"
      />
      <el-empty v-else :description="task.taskRunId ? '任务已结束，可打开结果目录查看结果图' : '启动检测后这里显示每路最新一帧'" />
      <div class="result-section">
        <div class="results-header">
          <h3>结果图</h3>
          <span class="config-note">
            {{ isGroupModel
              ? `成组保存：每次事件保存触发图 + 同组图 + cam05 编号图（mediaType=image）· 最近 ${resultImages.length} 张`
              : `只存有目标变化的帧，画框后入库（mediaType=image）· 最近 ${resultImages.length} 张` }}
          </span>
        </div>
        <el-alert v-if="resultError" :title="resultError" type="warning" :closable="false" />
        <div v-if="resultImages.length" class="result-grid">
          <button
            v-for="item in resultImages"
            :key="item.assetId"
            type="button"
            class="result-thumb"
            :title="`${item.deviceId || ''} · ${(item.capturedAt || '').replace('T', ' ').slice(0, 19)}`"
            @click="openResultImage(item)"
          >
            <img v-if="item.url" :src="item.url" :alt="item.fileName || '结果图'" />
            <span class="result-thumb__meta">
              <span class="mono">{{ item.deviceId || '—' }}</span>
              <span>{{ formatSize(item.sizeBytes) }}</span>
            </span>
          </button>
        </div>
        <el-empty v-else-if="!resultLoading" :description="resultEmptyText" :image-size="64" />
      </div>
    </el-card>
    <el-dialog v-model="taskPicker.visible" title="选择巡检任务" width="min(680px, 94vw)">
      <el-alert v-if="taskPicker.error" :title="taskPicker.error" type="warning" :closable="false" />
      <el-table v-loading="taskPicker.loading" :data="taskPicker.items" size="small" highlight-current-row @current-change="(row) => { if (row) taskPicker.picked = row.folder }">
        <el-table-column width="46">
          <template #default="{ row }">
            <el-radio v-model="taskPicker.picked" :value="row.folder" @change="taskPicker.picked = row.folder">&nbsp;</el-radio>
          </template>
        </el-table-column>
        <el-table-column prop="taskName" label="任务" min-width="180" show-overflow-tooltip />
        <el-table-column prop="folder" label="文件夹" min-width="220" show-overflow-tooltip />
        <el-table-column label="事件" width="80"><template #default="{ row }">{{ row.events }}</template></el-table-column>
        <el-table-column label="报告" width="80"><template #default="{ row }">{{ row.hasReport ? '已有' : '—' }}</template></el-table-column>
      </el-table>
      <template #footer>
        <el-button @click="taskPicker.visible = false">取消</el-button>
        <el-button type="primary" :loading="report.generating" :disabled="!taskPicker.picked" @click="generateReportFor(taskPicker.picked)">生成报告</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="report.visible" title="巡检报告" width="min(1100px, 96vw)" top="4vh">
      <el-alert v-if="report.error" :title="report.error" type="error" :closable="false" />
      <p v-if="report.summary" class="config-note">
        事件 {{ report.summary.events || 0 }} 条 · 识别笼号 {{ report.summary.eventsWithCage || 0 }} 条 · 缺失 {{ report.summary.missing || 0 }} 次
      </p>
      <div v-if="report.events.length" class="report-cages">
        <div v-for="event in report.events" :key="event.eventId" class="report-cage-row">
          <span class="mono">{{ (event.time || '').replace('T', ' ').slice(0, 19) }}</span>
          <span>{{ (event.triggerCameras || []).join('、') }}</span>
          <el-input v-model="event.cageNumber" size="small" placeholder="笼号（可手改）" style="width: 180px" />
          <el-button link type="primary" :loading="report.savingEvent === event.eventId" @click="saveEventCage(event)">保存并重生成</el-button>
        </div>
      </div>
      <iframe v-if="report.url" :src="report.url" class="report-frame" title="巡检报告"></iframe>
      <template #footer>
        <el-button @click="report.url = inspectionReportUrl(report.folder)">刷新</el-button>
        <el-button @click="report.visible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="compare.visible" title="双模型对比（方式 A）" width="min(1200px, 96vw)" top="3vh">
      <el-alert v-if="compare.error" :title="compare.error" type="error" :closable="false" />
      <div class="compare-toolbar">
        <el-select v-model="compare.folderA" filterable placeholder="任务 A" style="width: 340px">
          <el-option
            v-for="item in compare.items"
            :key="item.folder"
            :value="item.folder"
            :label="`${item.taskName} · ${item.capability || '未记录模型'} · ${item.events || 0} 事件`"
          />
        </el-select>
        <span>对比</span>
        <el-select v-model="compare.folderB" filterable placeholder="任务 B" style="width: 340px">
          <el-option
            v-for="item in compare.items"
            :key="item.folder"
            :value="item.folder"
            :label="`${item.taskName} · ${item.capability || '未记录模型'} · ${item.events || 0} 事件`"
          />
        </el-select>
        <el-button type="primary" :loading="compare.generating" @click="runCompare">生成对比</el-button>
      </div>
      <p class="config-note">
        选两个已完成的死鸡检测任务（分别跑 YOLO11n / RTMDet）；两次任务帧不同步，只做统计与定性对比，不做同帧双模型。
      </p>
      <el-empty v-if="!compare.url && !compare.generating" description="选择两个任务后点「生成对比」" :image-size="60" />
      <iframe v-if="compare.url" :src="compare.url" class="report-frame compare-frame" title="双模型对比"></iframe>
      <template #footer>
        <el-button v-if="compare.url" @click="runCompare">重新生成</el-button>
        <el-button @click="compare.visible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="audioVisible" title="录音记录" width="min(720px, 94vw)">
      <el-alert v-if="audioError" :title="audioError" type="error" :closable="false" />
      <el-table v-loading="audioLoading" :data="audioAssets" size="small">
        <el-table-column label="时间" width="170"><template #default="{ row }">{{ (row.capturedAt || '').replace('T', ' ').slice(0, 19) }}</template></el-table-column>
        <el-table-column prop="fileName" label="文件" min-width="220" show-overflow-tooltip />
        <el-table-column label="大小" width="110"><template #default="{ row }">{{ ((row.sizeBytes || 0) / 1024).toFixed(0) }} KB</template></el-table-column>
        <el-table-column label="质量" width="100">
          <template #default="{ row }"><el-tag size="small" :type="qualityTag(row.qualityState)">{{ qualityLabel(row.qualityState) }}</el-tag></template>
        </el-table-column>
        <el-table-column label="操作" width="140">
          <template #default="{ row }">
            <el-button link type="primary" :loading="audioPlaying === row.assetId" @click="playAudio(row)">试听</el-button>
            <el-button link type="primary" @click="saveAudio(row)">下载</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="audio-player">
        <audio v-if="audioVisible" ref="audioRef" controls :src="audioUrl || undefined" style="width: 100%"></audio>
        <p v-else-if="!audioLoading && !audioAssets.length" class="config-note">暂无录音，点击「采集 {{ AUDIO_DURATION }} 秒音频」开始</p>
      </div>
      <template #footer>
        <el-button @click="refreshAudio">刷新</el-button>
        <el-button @click="audioVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.detection-page { display: flex; flex-direction: column; gap: 20px; }
h2 { margin: 0; font-size: 17px; font-weight: 600; }
h3 { margin: 0; font-size: 15px; font-weight: 600; }
.setup-grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 20px; }
.selection-actions, .controls, .results-header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.results-header { justify-content: space-between; }
.results-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.results-actions :deep(.el-button + .el-button) { margin-left: 0; }
.result-section { display: flex; flex-direction: column; gap: 10px; margin-top: 22px; padding-top: 14px; border-top: 1px solid var(--el-border-color-lighter); }
.result-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; }
.result-thumb { position: relative; padding: 0; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; overflow: hidden; background: #0c1420; cursor: zoom-in; }
.result-thumb img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; }
.result-thumb__meta { position: absolute; inset: auto 0 0; display: flex; justify-content: space-between; gap: 6px; padding: 3px 6px; background: rgb(0 0 0 / 55%); color: #fff; font-size: 11px; }
.selection-actions { margin-bottom: 18px; }
.selection-actions span, .config-note { color: var(--el-text-color-secondary); font-size: 13px; overflow-wrap: anywhere; }
.camera-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 24px; }
.camera-options :deep(.el-checkbox) { margin: 0; height: 56px; }
.camera-options small { display: block; margin-top: 4px; color: var(--el-text-color-secondary); }
.controls { margin-top: 18px; }
.controls :deep(.el-button + .el-button), .selection-actions :deep(.el-button + .el-button) { margin-left: 0; }
.audio-player { margin-top: 12px; }
@media (max-width: 1200px) { .result-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 800px) { .setup-grid, .result-grid { grid-template-columns: 1fr; } }

.compare-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}

.compare-frame {
  height: 68vh;
}

.report-frame { width: 100%; height: 62vh; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; margin-top: 8px; }
.report-cages { margin: 8px 0; display: flex; flex-direction: column; gap: 6px; }
.report-cage-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
</style>
