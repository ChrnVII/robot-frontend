// 计时转向测试 / 任务状态（GET /api/timed-turn-test，700ms 轮询）。
// 原页 timed-turn.js：除任务状态外还承载 mission 提交中的“submitting”态，
// 供手动控制判断是否被测试占用（timedBlocked）。
import { computed, ref } from 'vue'
import { chassisApi } from '@/api/chassis'

export const TIMED_FRESH_MS = 3500

const test = ref(null)
const updatedAt = ref(0)
const submitting = ref(false)
const loaded = ref(false)
const clock = ref(Date.now())

let timer = null
let running = 0
let generation = 0
let clockTimer = null

export function phaseLabel(phase) {
  const phases = {
    idle: '尚未开始',
    starting: '准备中',
    following: '沿磁条前往目标卡',
    turning: '按已采用时长原地转向',
    stopping: '等待停车反馈',
    stopped: '已停车',
    'vision-waiting': '疑似死鸡，停车等待',
    'stop-unconfirmed': '停车未确认，任务已锁定；请现场检查，必要时使用实体急停',
    'awaiting-stop-confirmation': '等待现场确认车体停稳',
    'awaiting-alignment': '单步测试等待对准确认',
  }
  return phases[phase] || phase || '未知'
}

export function useChassisTimedTurn() {
  // 提交中对外表现为 phase='submitting'（原页 publish 逻辑）
  const effectiveTest = computed(() => {
    if (!test.value) return null
    return submitting.value ? { ...test.value, phase: 'submitting' } : test.value
  })
  const fresh = computed(() => loaded.value && updatedAt.value > 0 && clock.value - updatedAt.value < TIMED_FRESH_MS)
  const phase = computed(() => effectiveTest.value?.phase || '')

  function accept(value) {
    if (value && typeof value === 'object') {
      test.value = value
      updatedAt.value = Date.now()
      clock.value = updatedAt.value
      loaded.value = true
    } else {
      test.value = null
      loaded.value = false
    }
  }

  async function poll(gen) {
    if (gen !== generation) return
    if (document.hidden) { schedule(gen); return }
    try {
      const res = await chassisApi.timedTurn(undefined, 2500)
      if (!res.ok || res.body?.ok !== true || !res.body?.test) throw new Error('任务状态不可用')
      accept(res.body.test)
    } catch {
      accept(null)
    } finally {
      if (gen === generation) schedule(gen)
    }
  }

  function schedule(gen) {
    if (gen !== generation) return
    clearTimeout(timer)
    timer = window.setTimeout(() => poll(gen), 700)
  }

  function setSubmitting(value) {
    submitting.value = !!value
  }

  function start() {
    running += 1
    if (running > 1) return
    const gen = ++generation
    clockTimer = window.setInterval(() => { clock.value = Date.now() }, 1000)
    void poll(gen)
  }

  function stop() {
    running = 0
    generation += 1
    clearTimeout(timer)
    timer = null
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null }
  }

  return { test, effectiveTest, updatedAt, fresh, loaded, submitting, phase, accept, setSubmitting, start, stop }
}
