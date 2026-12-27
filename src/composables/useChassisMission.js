// 全鸡舍巡检 + 任务编排（原 mission.js 全量移植）：固定路线读取、现场确认、就绪判定、
// 步骤草稿（localStorage）、路线预览、提交/停止、执行进度与 SVG 地图车辆位置推导。
import { computed, ref } from 'vue'
import { chassisApi } from '@/api/chassis'
import { useChassisStatus } from '@/composables/useChassisStatus'
import { phaseLabel, useChassisTimedTurn } from '@/composables/useChassisTimedTurn'
import { useChassisManual } from '@/composables/useChassisManual'

export const STEP_LABELS = {
  straight: '继续直行',
  left90: '左转90°',
  right90: '右转90°',
  uturn180: '原地180°'
}
const STORAGE_KEY = 'mjl-card-mission-v1'
// 原页 SVG 地图上 1~6 号卡的坐标（viewBox 0 0 460 290）
const CARD_COORDS = {
  1: [230, 65], 2: [76, 65], 3: [384, 65], 4: [76, 230], 5: [384, 230], 6: [230, 230]
}

const { status, statusFresh } = useChassisStatus()
const { effectiveTest, fresh, accept, setSubmitting } = useChassisTimedTurn()
const { manualStatus } = useChassisManual()

function loadDraft() {
  let saved = null
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') } catch { saved = null }
  if (Array.isArray(saved) && saved.length && saved.length <= 50
    && saved.every(s => s && Object.prototype.hasOwnProperty.call(STEP_LABELS, s.action))) {
    return saved.map(s => ({ cardno: s.cardno ?? '', action: s.action }))
  }
  return [{ cardno: 1, action: 'left90' }, { cardno: 3, action: 'uturn180' }, { cardno: 1, action: 'straight' }]
}

const steps = ref(loadDraft())
const housePlan = ref(null)
const houseRouteText = ref('正在读取固定路线…')
const houseReady = ref(false)
const missionReady = ref(false)
const busy = ref(false)
const uncertain = ref(false)
const houseReply = ref('')
const missionMessage = ref('')

const state = computed(() => effectiveTest.value)
const idle = computed(() => fresh.value && ['idle', 'stopped'].includes(state.value?.phase))
const manualIdle = computed(() => manualStatus.value?.phase === 'idle')
const baseReady = computed(() => fresh.value && state.value?.enabled === true
  && !busy.value && !uncertain.value && manualIdle.value)
const editable = computed(() => !busy.value && (!fresh.value || idle.value))

function stopped() {
  const s = status.value
  return !!s && statusFresh.value && s.ioStatus === 'NORMAL' && String(s.velocity) === '0'
    && s.chassisConnected === true && s.obstacleDetected === false
    && s.now === 'Idle' && String(s.errCode) === '0'
}

function requirements(plan = steps.value) {
  const reasons = []
  const st = effectiveTest.value
  if (!plan.length) reasons.push('请增加步骤')
  let previous = -1
  plan.forEach((row, i) => {
    if (!/^[1-9][0-9]{0,2}$/.test(String(row.cardno)) || Number(row.cardno) > 998) {
      reasons.push('第' + (i + 1) + '步卡号须为1～998')
    }
    if (Number(row.cardno) === previous) reasons.push('相邻步骤不能用同一张卡')
    previous = Number(row.cardno)
    if (row.action === 'left90' && !st?.acceptedTurnMs?.left) reasons.push('左转90°时长未采用')
    if (row.action === 'right90' && !st?.acceptedTurnMs?.right) reasons.push('右转90°时长未采用')
    if (row.action === 'uturn180' && !st?.accepted180Ms?.left) reasons.push('180°掉头参数未配置，请联系维护人员')
  })
  if (plan.length && String(status.value?.posMag) === String(plan[0]?.cardno)) {
    reasons.push('最近卡号已是第一步目标，请先读另一张卡再放到起点')
  }
  return [...new Set(reasons)]
}

// 任务编排通用拦截原因（原 render 里 base 前的校验）
const commonReasons = computed(() => {
  const s = status.value
  const st = state.value
  const reasons = []
  if (!fresh.value) reasons.push('任务状态未读取成功')
  if (!stopped()) reasons.push('等待无故障、速度为0的停车反馈')
  if (s?.obstacleDetected === true) reasons.push('底盘上报障碍信号')
  if (s?.chassisConnected !== true) reasons.push('底盘连接未确认')
  if (!idle.value) reasons.push('请先结束当前测试或任务')
  if (!manualIdle.value) reasons.push('手动控制尚未结束')
  if (fresh.value && !st?.enabled) reasons.push('网关未启用任务执行')
  if (uncertain.value) reasons.push('上次提交结果不确定，请先点击停止')
  return [...new Set(reasons)]
})

const missionReasonList = computed(() => {
  const reasons = [...commonReasons.value, ...requirements()]
  if (!missionReady.value) reasons.push('请勾选起点和现场确认')
  return [...new Set(reasons)]
})
const missionReadinessText = computed(() => (missionReasonList.value.length
  ? '暂不能开始：' + missionReasonList.value.join('；') + '。'
  : '可以开始，任务将按当前步骤自动执行。'))
const missionStartDisabled = computed(() => !(baseReady.value && idle.value && stopped()
  && missionReady.value && requirements().length === 0))

const houseBlockers = computed(() => {
  const blockers = [...commonReasons.value]
  const plan = housePlan.value
  if (!plan) blockers.push('等待固定路线')
  else {
    blockers.push(...requirements(plan.steps))
    if (Number(status.value?.posMag) !== plan.startCard) blockers.push('等待读到 6 号起点卡')
  }
  if (!houseReady.value) blockers.push('请确认起点和朝向')
  return [...new Set(blockers)]
})
const houseStartDisabled = computed(() => busy.value || houseBlockers.value.length > 0)

const houseView = computed(() => {
  const st = state.value
  const plan = housePlan.value
  const fixed = !!(plan && fresh.value && st && st.mode === 'mission' && st.fullHouseMission === true)
  const complete = fixed && st.missionComplete && st.phase === 'stopped'
  const active = fixed && st.phase !== 'stopped'
  const index = fixed ? (st.missionStepNumber || 1) - 1 : 0
  const row = fixed && plan.steps[index] ? plan.steps[index] : null

  let phaseText
  if (!fresh.value) phaseText = '等待状态'
  else if (complete) phaseText = '已完成'
  else if (active) phaseText = phaseLabel(st.phase)
  else if (fixed) phaseText = '已中止'
  else if (['idle', 'stopped'].includes(st?.phase)) phaseText = '待出发'
  else phaseText = '其他操作中'

  const stepText = row
    ? `第 ${index + 1} / ${plan.steps.length} 段 · ${row.cardno} 号卡 · ${STEP_LABELS[row.action]} · 找卡时限 ${(st.travelLimitMs / 1000)} 秒`
    : '从 6 号卡出发'
  const total = plan ? plan.steps.length : 10
  const progress = complete ? total : index
  let message
  if (active || complete) message = st.reason || ''
  else if (fixed && st?.reason) message = st.reason
  else message = houseBlockers.value[0] || '可以启动'

  let lineVisible = false
  let carVisible = false
  let carTransform = ''
  let atJunction = false
  let line = { x1: 0, y1: 0, x2: 0, y2: 0 }
  if (row) {
    const travel = st.phase === 'following'
    const atTarget = st.phase === 'turning'
      || (st.phase === 'stopping' && ['mission-step-turn', 'mission-step-done'].includes(st.nextAfterStop))
    if (travel || atTarget || complete) {
      const originCard = index ? plan.steps[index - 1]?.cardno : plan.startCard
      const from = CARD_COORDS[Number(originCard)]
      const to = CARD_COORDS[Number(row.cardno)]
      if (from && to) {
        const [x, y] = from
        const [tx, ty] = to
        const angle = complete ? 0 : Math.atan2(tx - x, y - ty) * 180 / Math.PI
        if (travel) lineVisible = true
        atJunction = atTarget
        line = { x1: x, y1: y, x2: tx, y2: ty }
        const cx = travel ? (x + tx) / 2 : tx
        const cy = travel ? (y + ty) / 2 : ty
        carTransform = `translate(${cx} ${cy}) rotate(${angle}) scale(.72)`
        carVisible = true
      }
    }
  }
  return {
    fixed, complete, active, index, row, phaseText, stepText, total, progress, message,
    lineVisible, carVisible, carTransform, atJunction, line
  }
})

const missionView = computed(() => {
  const st = state.value
  const a = st?.acceptedTurnMs || {}
  const u = st?.accepted180Ms || {}
  const step = st?.missionSteps?.[Math.max(0, (st?.missionStepNumber || 1) - 1)]
  const inMission = fresh.value && st?.mode === 'mission' && st.fullHouseMission !== true
  const previewText = steps.value.length
    ? steps.value.map(r => `${r.cardno || '未填'}号卡 ${STEP_LABELS[r.action]}`).join(' → ') + ' → 结束停车'
    : '尚未添加任务步骤。'
  const calibration = '已采用时长：左90° ' + (a.left ? (a.left / 1000).toFixed(2) + '秒' : '未设置')
    + '；右90° ' + (a.right ? (a.right / 1000).toFixed(2) + '秒' : '未设置')
    + '；左掉头180° ' + (u.left ? (u.left / 1000).toFixed(2) + '秒' : '待标定') + '。'
  const progress = inMission ? `${st.missionStepNumber} / ${st.missionTotalSteps}` : '尚未开始'
  const target = inMission && step ? (st.missionComplete ? '最后目标：' : '') + step.cardno + '号卡' : '—'
  const action = inMission && step ? STEP_LABELS[step.action] : '—'
  const travelLimit = fresh.value && st.editableTravelLimitMs
    ? `每段找卡时限 ${st.editableTravelLimitMs / 1000} 秒`
    : inMission ? `本段找卡时限 ${st.travelLimitMs / 1000} 秒` : '等待读取找卡时限'
  let stateText
  if (!fresh.value) {
    stateText = '正在等待有效任务状态。'
  } else if (inMission) {
    const body = st.missionComplete
      ? '任务完成，已停车'
      : phaseLabel(st.phase) + '；第' + st.missionStepNumber + '/' + st.missionTotalSteps + '步'
        + (step ? '：到' + step.cardno + '号卡 ' + STEP_LABELS[step.action] : '')
    stateText = body + (st.reason ? '。' + st.reason : '')
  } else {
    stateText = '当前' + phaseLabel(st?.phase) + '；尚未运行这份任务。'
  }
  const currentRowIndex = inMission && !idle.value ? st.missionStepNumber - 1 : -1
  return { previewText, calibration, progress, target, action, travelLimit, stateText, currentRowIndex, inMission }
})

function saveSteps() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(steps.value)) } catch {
    missionMessage.value = '浏览器无法保存步骤；本页仍可编辑并提交。'
  }
}

function markEdited() {
  missionReady.value = false
  saveSteps()
}

function addStep() {
  if (!editable.value || steps.value.length >= 50) return
  steps.value.push({ cardno: '', action: 'straight' })
  missionReady.value = false
  saveSteps()
}

function removeStep(index) {
  if (!editable.value) return
  steps.value.splice(index, 1)
  missionReady.value = false
  saveSteps()
}

function moveStep(index, delta) {
  if (!editable.value) return
  const target = index + delta
  if (target < 0 || target >= steps.value.length) return
  const next = [...steps.value]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  steps.value = next
  missionReady.value = false
  saveSteps()
}

async function submit(body, reply) {
  if (busy.value && body.action !== 'stop') return
  busy.value = true
  setSubmitting(true)
  reply.value = body.action === 'stop' ? '正在请求停止…' : '正在提交…'
  try {
    const res = await chassisApi.timedTurnAction(body)
    const v = res.body || {}
    if (!res.ok || v.ok !== true || !v.test) {
      const error = new Error(v.message || res.error || '操作未确认')
      error.rejected = res.status >= 400 && res.status < 500
      throw error
    }
    accept(v.test)
    if (body.action === 'stop') uncertain.value = false
    reply.value = body.action !== 'stop'
      ? '任务已开始，运行中无需逐步点击。'
      : '停止请求已接受，请观察停车反馈和实车。'
  } catch (error) {
    if (!error?.rejected) uncertain.value = true
    reply.value = error?.rejected ? error.message : '提交结果不确定；请先停止并检查实车。'
  } finally {
    busy.value = false
    setSubmitting(false)
  }
}

function startFullHouse() {
  if (houseStartDisabled.value) return
  houseReady.value = false
  void submit({ action: 'start-full-house', confirmMissionLayout: true }, houseReply)
}
function stopHouse() {
  void submit({ action: 'stop' }, houseReply)
}
function startMission() {
  if (missionStartDisabled.value) return
  missionReady.value = false
  void submit({
    action: 'start-mission',
    steps: steps.value.map(r => ({ cardno: Number(r.cardno), action: r.action })),
    confirmMissionLayout: true
  }, missionMessage)
}
function stopMission() {
  void submit({ action: 'stop' }, missionMessage)
}

async function loadHouse() {
  try {
    const res = await chassisApi.fullHouseMission(5000)
    const plan = res.body || {}
    if (!res.ok || plan.ok !== true || !Array.isArray(plan.steps) || !plan.steps.length) {
      throw new Error('empty')
    }
    housePlan.value = plan
    houseRouteText.value = [plan.startCard, ...plan.steps.map(step => step.cardno)].join(' → ')
  } catch {
    houseRouteText.value = '固定路线读取失败，请刷新页面重试。'
  }
}

function start() {
  void loadHouse()
}
function stop() { /* 任务状态由 timed-turn 轮询负责 */ }

export function useChassisMission() {
  return {
    STEP_LABELS, steps, housePlan, houseRouteText,
    houseReady, missionReady, busy, uncertain, houseReply, missionMessage,
    editable, houseBlockers, houseStartDisabled, houseView,
    missionView, missionReadinessText, missionStartDisabled,
    markEdited, addStep, removeStep, moveStep,
    startFullHouse, stopHouse, startMission, stopMission,
    loadHouse, start, stop
  }
}
