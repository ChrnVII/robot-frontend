<script setup>
// 运行总览：只读地汇总平台、机器人、任务和告警概况，并提供功能模块入口。
// 数据全部来自 api/dashboard.js 的聚合快照，页面不拼装任何请求路径。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Bell, Monitor, Refresh, Timer } from '@element-plus/icons-vue'
import PageHeader from '@/components/PageHeader.vue'
import AsyncSection from '@/components/AsyncSection.vue'
import InfoGroupCard from '@/components/InfoGroupCard.vue'
import { loadDashboard } from '@/api/dashboard'
import { alertLevelMeta } from '@/api/alerts'
import { stopInspection } from '@/api/inspection'
import { useActiveInspection } from '@/composables/useActiveInspection'
import { useAsyncData } from '@/composables/useAsyncData'
import { useRefreshFeedback } from '@/composables/useRefreshFeedback'
import { fixedNumber, formatTime } from '@/utils/format'

const router = useRouter()
const { refresh: refreshWithFeedback } = useRefreshFeedback()

//: 总览页是看板：默认 8s 自动刷新。页面不可见时暂停，避免后台标签页空转。
const AUTO_REFRESH_MS = 8000
const autoRefresh = ref(readAutoRefresh())
const manualRefreshing = ref(false)
let timer = null

function readAutoRefresh() {
  try {
    return localStorage.getItem('home-auto-refresh') !== 'off'
  } catch {
    return true
  }
}

const { data, loading, error, load } = useAsyncData(() => loadDashboard(), { initialData: null })

const telemetry = computed(() => data.value?.telemetry || {})
const platform = computed(() => data.value?.platform || {})
const alerts = computed(() => data.value?.alerts || { total: 0, open: 0, recent: [] })
const tasks = computed(() => data.value?.tasks || { total: 0, enabled: 0 })
const online = computed(() => data.value?.health?.online === true)

// 首次加载用骨架；后续自动刷新直接替换数据，页面不闪。
const showSkeleton = computed(() => loading.value && !data.value && !error.value)

const platformStatus = computed(() => {
  if (!data.value) return { text: '读取中', type: 'info' }
  if (online.value) return { text: '系统在线', type: 'success' }
  // 后端在但核心不在：设备读数为空是"降级"，不是"离线"，两者处置方式不同。
  if (data.value.health?.degraded) return { text: '机器人核心离线', type: 'warning' }
  return { text: '系统离线', type: 'danger' }
})

// —— 顶部三张分组卡的数据 ——
// 原则：只展示后端真实上报的字段；读不到的（后端未实现或设备未上报）一律显示横杠，
// 不拿 0 顶替，否则"没有数据"会被误读成"读数是 0"。
const DASH = '—'

function hasReading(value) {
  return value !== null && value !== undefined && value !== ''
}

/** 单条读数行：定点小数 + 单位 + 缺失兜底（缺失时不带单位，避免出现 "— %"）。 */
function readingRow(label, value, { digits = 0, unit = '' } = {}) {
  const text = fixedNumber(value, digits)
  return { label, value: text, unit: text === DASH ? '' : unit, mono: true }
}

// 运行状态来自 robot-core 的 health.state（idle / running / charging / emergency / degraded…）。
const robotStatus = computed(() => {
  const raw = telemetry.value.status
  if (!hasReading(raw)) return { text: DASH, tone: 'muted' }
  const text = String(raw)
  if (/error|fail|emergency|stopped/i.test(text)) return { text, tone: 'danger' }
  if (/running|charging/i.test(text)) return { text, tone: 'active' }
  return { text, tone: 'idle' }
})

// 电量：后端给的是 0–100 的一位小数，展示取整；非数值视为未上报。
const batteryReading = computed(() => {
  const raw = telemetry.value.battery
  if (!hasReading(raw)) return null
  const value = Number(raw)
  if (!Number.isFinite(value)) return null
  return Math.round(Math.min(100, Math.max(0, value)))
})

const robotRows = computed(() => [
  { label: 'robot_id', value: platform.value.robotId || DASH, mono: true },
  { label: '名称', value: platform.value.name || telemetry.value.name || DASH },
  {
    label: '电量',
    value: batteryReading.value === null ? DASH : String(batteryReading.value),
    unit: batteryReading.value === null ? '' : '%',
    tone: 'primary'
  }
])

// 电量条只在有读数时出现；颜色按 60/25 两档阈值语义化，正常区间保持主色。
const batteryProgress = computed(() => {
  if (batteryReading.value === null) return null
  const tone = batteryReading.value >= 60 ? '' : batteryReading.value >= 25 ? 'warning' : 'danger'
  return { value: batteryReading.value, tone }
})

/** robot-core 上报的设备清单：deviceId / health / source / sampledAt / quality。 */
const deviceRows = computed(() => {
  const devices = data.value?.devices || {}
  return Object.entries(devices)
    .map(([key, item]) => ({
      key,
      deviceId: item?.deviceId || key,
      health: String(item?.health || 'unknown'),
      source: String(item?.source || ''),
      sampledAt: item?.sampledAt || '',
      quality: String(item?.quality || '')
    }))
    // 异常排前面：出问题时第一眼要看到是谁出问题，而不是按字母序翻。
    .sort((a, b) => Number(a.health === 'ok') - Number(b.health === 'ok') || a.deviceId.localeCompare(b.deviceId))
})

/** 数据源为 simulator 的设备：这些通道的读数/回执不代表真实设备动作。 */
const simulatedCount = computed(() => deviceRows.value.filter((item) => item.source === 'simulator').length)

// 任务/告警计数直接读聚合快照；快照还没到（如接口失败）时给横杠而不是 0。
const statusRows = computed(() => {
  const taskStats = data.value?.tasks
  const alertStats = data.value?.alerts
  const deviceList = deviceRows.value
  const abnormal = deviceList.filter((item) => item.health !== 'ok').length
  return [
    {
      label: '启用任务',
      value: taskStats ? String(taskStats.enabled) : DASH,
      unit: taskStats ? '个' : '',
      hint: taskStats ? `· 共 ${taskStats.total}` : ''
    },
    {
      label: '待处理告警',
      value: alertStats ? String(alertStats.open) : DASH,
      unit: alertStats ? '条' : '',
      hint: alertStats ? `· 累计 ${alertStats.total}` : '',
      tone: alertStats && alertStats.open > 0 ? 'danger' : ''
    },
    {
      // 设备异常数取代原来恒为横杠的 CPU / 磁盘：health 来自 robot-core 的实时自检。
      label: '设备异常',
      value: deviceList.length ? String(abnormal) : DASH,
      unit: deviceList.length ? '台' : '',
      hint: deviceList.length ? `· 共 ${deviceList.length} 个设备` : '',
      tone: abnormal > 0 ? 'danger' : ''
    },
    {
      label: '模拟设备',
      value: deviceList.length ? String(simulatedCount.value) : DASH,
      unit: deviceList.length ? '台' : '',
      hint: simulatedCount.value ? '· 未接真机' : '· 全部真机',
      tone: simulatedCount.value ? 'warning' : ''
    }
  ]
})

// 环境四路读数来自 devices.environment.values（温湿度 / 光照 / 风速），与移动底盘页同源。
const environmentRows = computed(() => [
  readingRow('温度', telemetry.value.temperature, { digits: 1, unit: '℃' }),
  readingRow('湿度', telemetry.value.humidity, { digits: 1, unit: '%' }),
  readingRow('光照', telemetry.value.light, { digits: 0, unit: 'lx' }),
  readingRow('风速', telemetry.value.wind, { digits: 1, unit: 'm/s' })
])

const updatedText = computed(() => (data.value ? formatTime(new Date()) : ''))

/* ------------------------------ 当前任务条 ------------------------------ */
// 巡检域只有一个任务槽位，首屏必须能一眼看到"现在有没有东西在跑"。
// 之前这件事只能去检测页/采集页看，首页反而最不清楚。
const activeInspection = useActiveInspection()
const stopping = ref(false)
const nowTick = ref(Date.now())
let tickTimer = null

const currentTask = computed(() => activeInspection.task.value)
const currentState = computed(() => activeInspection.state.value)
const currentKind = computed(() => (currentTask.value?.pipeline === 'frames' ? '智能检测' : '手动采集'))
const currentStateText = computed(() => ({
  starting: '启动中', running: '进行中', stopping: '收尾中'
}[currentState.value] || currentState.value || '空闲'))
// useActiveInspection 的 elapsedSeconds 不会自己走秒，这里用本地 tick 驱动。
const currentElapsed = computed(() => {
  const raw = currentTask.value?.startedAt
  if (!raw) return ''
  const started = typeof raw === 'number' ? raw * 1000 : Date.parse(String(raw))
  if (!Number.isFinite(started)) return ''
  const total = Math.max(0, Math.round((nowTick.value - started) / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes ? `${minutes} 分 ${String(seconds).padStart(2, '0')} 秒` : `${seconds} 秒`
})

function startTick() {
  if (tickTimer) window.clearInterval(tickTimer)
  tickTimer = window.setInterval(() => { nowTick.value = Date.now() }, 1000)
}

async function stopCurrent() {
  const id = currentTask.value?.taskRunId
  if (!id || stopping.value) return
  try {
    await ElMessageBox.confirm(
      `停止后本次${currentKind.value}会收尾：视频/录音写盘完成，检测不再继续。确认停止？`,
      '停止当前任务',
      { type: 'warning', confirmButtonText: '停止', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  stopping.value = true
  try {
    await stopInspection(id)
    ElMessage.success('已发送停止指令，正在收尾')
    await activeInspection.refresh()
  } catch (reason) {
    ElMessage.error(reason?.message || '停止失败')
  } finally {
    stopping.value = false
  }
}

onMounted(() => {
  load()
  startTimer()
  startTick()
  activeInspection.start()
  document.addEventListener('visibilitychange', handleVisibility)
})

onBeforeUnmount(() => {
  stopTimer()
  if (tickTimer) window.clearInterval(tickTimer)
  tickTimer = null
  activeInspection.stop()
  document.removeEventListener('visibilitychange', handleVisibility)
})

function startTimer() {
  stopTimer()
  if (!autoRefresh.value) return
  timer = window.setInterval(() => {
    // 正在首次加载或已有请求在飞时不叠加请求
    if (!loading.value) load()
  }, AUTO_REFRESH_MS)
}

function stopTimer() {
  if (timer) {
    window.clearInterval(timer)
    timer = null
  }
}

function handleVisibility() {
  if (document.hidden) {
    stopTimer()
    return
  }
  // 回到页面立刻补一次，然后恢复轮询
  if (autoRefresh.value && !loading.value) load()
  startTimer()
}

function toggleAutoRefresh(value) {
  autoRefresh.value = value
  try {
    localStorage.setItem('home-auto-refresh', value ? 'on' : 'off')
  } catch {
    /* 隐私模式忽略 */
  }
  if (value) startTimer()
  else stopTimer()
}

async function manualRefresh() {
  if (manualRefreshing.value) return
  manualRefreshing.value = true
  try {
    await refreshWithFeedback(async () => (await load()) !== undefined, {
      success: '总览数据已刷新',
      failure: '总览刷新失败'
    })
  } finally {
    manualRefreshing.value = false
  }
}

function openModule(path) {
  router.push(path)
}
</script>

<template>
  <div class="view home-view">
    <PageHeader
      title="运行总览"
      :description="platform.name || platform.robotId ? `当前设备 ${platform.name || ''} ${platform.robotId || ''}`.trim() : '机器人平台概况'"
      :status-text="platformStatus.text"
      :status-type="platformStatus.type"
      :updated-at="updatedText"
    >
      <template #extra>
        <label class="auto-refresh" :title="`开启后每 ${AUTO_REFRESH_MS / 1000} 秒自动刷新；页面切到后台时暂停`">
          <el-switch
            :model-value="autoRefresh"
            size="small"
            @update:model-value="toggleAutoRefresh"
          />
          <span class="auto-refresh__label">
            <el-icon><Timer /></el-icon>
            自动刷新
          </span>
        </label>
        <el-button :icon="Refresh" :loading="manualRefreshing" @click="manualRefresh">刷新</el-button>
        <el-button type="primary" :icon="Monitor" @click="openModule('/detect')">进入智能检测</el-button>
      </template>
    </PageHeader>

    <AsyncSection :loading="showSkeleton" :error="error" loading-text="正在汇总平台状态…" @retry="load">
      <!-- 骨架按真实布局画：指标卡网格 + 两块面板，加载完高度不跳变 -->
      <template #skeleton>
        <div class="home-skeleton" aria-hidden="true">
          <div class="overview-grid">
            <div v-for="index in 3" :key="index" class="home-skeleton__card">
              <el-skeleton :rows="3" animated />
            </div>
          </div>
          <div class="home-skeleton__panel">
            <el-skeleton :rows="5" animated />
          </div>
        </div>
      </template>

      <el-alert
        v-if="data?.errors?.length"
        class="home-errors"
        type="warning"
        :closable="false"
        show-icon
        :title="`部分后端接口读取失败：${data.errors.join('；')}`"
      />

      <!-- 当前任务条：全站唯一需要「一眼看到正在发生什么」的地方 -->
      <section class="view-panel duty">
        <div v-if="currentTask" class="duty__row">
          <span class="duty__dot" aria-hidden="true" />
          <div class="duty__copy">
            <strong>{{ currentKind }} · {{ currentTask.taskName || currentTask.taskRunId }}</strong>
            <small>
              {{ currentStateText }}
              <template v-if="currentElapsed"> · 已用 {{ currentElapsed }}</template>
              <template v-if="currentTask.processed"> · 已处理 {{ currentTask.processed }} 帧</template>
              <template v-if="currentTask.imagesSaved"> · 存图 {{ currentTask.imagesSaved }} 张</template>
            </small>
          </div>
          <div class="duty__actions">
            <el-button size="small" @click="openModule(currentKind === '智能检测' ? '/detect' : '/capture')">去查看</el-button>
            <el-button size="small" type="danger" plain :loading="stopping" @click="stopCurrent">停止</el-button>
          </div>
        </div>
        <div v-else class="duty__row">
          <span class="duty__dot duty__dot--idle" aria-hidden="true" />
          <div class="duty__copy">
            <strong>当前没有任务在跑</strong>
            <small>巡检域只有一个任务槽位：要视频用采集，要看检测结果图用智能检测</small>
          </div>
          <div class="duty__actions">
            <el-button size="small" type="primary" @click="openModule('/detect')">开始检测</el-button>
            <el-button size="small" @click="openModule('/capture')">开始采集</el-button>
          </div>
        </div>
      </section>

      <!-- 三张分组卡：设备身份 / 运行指标 / 环境读数，各自内部再细分行 -->
      <div class="overview-grid">
        <InfoGroupCard title="机器人" kind="robot" :rows="robotRows" :progress="batteryProgress">
          <template #meta>
            <span class="overview-status" :class="`is-${robotStatus.tone}`">
              <i class="overview-status__dot" />
              {{ robotStatus.text }}
            </span>
          </template>
        </InfoGroupCard>

        <InfoGroupCard title="状态" kind="status" :rows="statusRows" />

        <InfoGroupCard title="环境" kind="env" :rows="environmentRows" />
      </div>

      <section class="view-panel">
        <div class="view-panel__head">
          <h2>最近告警</h2>
          <el-button text type="primary" :icon="Bell" @click="openModule('/alerts')">查看全部</el-button>
        </div>
        <el-table :data="alerts.recent" size="small" border>
          <template #empty>
            <el-empty description="暂无告警，机器人与任务运行正常" :image-size="64" />
          </template>
          <el-table-column prop="createdAt" label="时间" width="170">
            <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column prop="level" label="等级" width="90">
            <template #default="{ row }">
              <el-tag :type="alertLevelMeta(row.level).tag" size="small" effect="light">
                {{ alertLevelMeta(row.level).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="content" label="内容" min-width="240" show-overflow-tooltip />
          <el-table-column prop="station" label="站点" width="90" />
        </el-table>
      </section>
    </AsyncSection>
  </div>
</template>

<style scoped>
.auto-refresh {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px;
  color: var(--app-text-secondary);
  font-size: 13px;
  cursor: pointer;
  user-select: none;
}

.auto-refresh__label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* 分组卡：三列等宽；宽度不足时退到两列 / 单列，避免每行被压成一条竖线 */
.overview-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--app-gap-inner);
}

/* 运行状态胶囊：状态值来自 robot-core，颜色只做语义提示，不改变文本 */
.overview-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
  white-space: nowrap;
  background: var(--app-surface-3);
  color: var(--app-text-secondary);
}

.overview-status__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.overview-status.is-idle {
  background: #2f9e5f1f;
  color: var(--app-success);
}

.overview-status.is-active {
  background: #1d6fd81f;
  color: var(--app-primary);
}

.overview-status.is-danger {
  background: #d645451f;
  color: var(--app-danger);
}

.overview-status.is-muted {
  background: var(--app-surface-3);
  color: var(--app-text-muted);
}

.module-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(208px, 1fr));
  gap: var(--app-gap-inner);
}

.module-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 15px;
  text-align: left;
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: var(--app-radius);
  cursor: pointer;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}

.module-card:hover {
  border-color: var(--el-color-primary-light-5);
  box-shadow: var(--app-shadow);
  transform: translateY(-1px);
}

.module-card:active {
  transform: translateY(0);
}

.module-card__icon {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  border-radius: var(--app-radius-sm);
  background: var(--el-color-primary-light-9);
  color: var(--app-primary);
}

.module-card__copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.module-card__copy strong {
  font-size: 14px;
  font-weight: 600;
  color: var(--app-text);
}

.module-card__copy small {
  font-size: 12px;
  color: var(--app-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 设备表：数据源用等宽字体，一眼能看出是串口 ttyS0@9600 还是 simulator */
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

/* 当前任务条：值班时第一眼要看的就是这里 */
.duty__row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.duty__dot {
  width: 9px;
  height: 9px;
  flex: 0 0 9px;
  border-radius: 50%;
  background: var(--app-success);
  box-shadow: 0 0 0 3px rgb(47 158 95 / 18%);
  animation: duty-pulse 1.6s ease-in-out infinite;
}

.duty__dot--idle {
  background: var(--app-text-muted);
  box-shadow: none;
  animation: none;
}

@keyframes duty-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
}

.duty__copy {
  flex: 1;
  min-width: 200px;
}

.duty__copy strong {
  display: block;
  color: var(--app-text);
  font-size: 14px;
}

.duty__copy small {
  color: var(--app-text-muted);
  font-size: 12px;
}

.duty__actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* 骨架：与真实布局同构（3 张分组卡 + 一块面板），避免加载完成时高度突变 */.home-skeleton__card {
  padding: 14px 16px;
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: var(--app-radius-lg);
}

.home-skeleton__panel {
  margin-top: var(--app-gap);
  padding: 18px;
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: var(--app-radius);
}

@media (max-width: 1100px) {
  .overview-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .overview-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .module-grid {
    grid-template-columns: 1fr;
  }
}
</style>
