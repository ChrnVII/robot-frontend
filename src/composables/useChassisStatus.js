// 底盘运行状态（/api/status）：原页 app.js 的 2s 串行轮询 + 安全字段判读。
// 模块级单例：总览、手动控制、任务编排、最近读卡共用同一份状态与时间戳。
import { computed, ref } from 'vue'
import { chassisApi } from '@/api/chassis'

export const FRESH_MS = 3500

const status = ref(null)
const statusAt = ref(0)
const statusError = ref('')
const updatedText = ref('等待读取底盘')
const stopping = ref(false)
const stopMessage = ref('')
const stopState = ref('')
const clock = ref(Date.now())

let timer = null
let running = 0
let generation = 0
let clockTimer = null

function parseCardNumber(raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null
  if (!/^\d+$/.test(String(raw))) return null
  const number = Number(raw)
  return Number.isInteger(number) && number >= 1 && number <= 65535 ? String(number) : null
}

/** 原始卡号校验（原页 cardNumber）：1..65535 的整数，其余返回 null。 */
export function cardNumber(raw) {
  return parseCardNumber(raw)
}

function validUInt16(value) {
  return (typeof value === 'number' || typeof value === 'string')
    && /^\d+$/.test(String(value)) && Number.isInteger(Number(value))
    && Number(value) >= 0 && Number(value) <= 65535
}

export function useChassisStatus() {
  const statusFresh = computed(() => Boolean(statusAt.value) && clock.value - statusAt.value < FRESH_MS && status.value !== null)

  const runState = computed(() => {
    if (!statusFresh.value) return { text: '无法确认', tone: 'info', message: statusError.value ? '状态读取失败，正在重试。' : '正在读取底盘状态…' }
    const map = { Running: ['运行中', 'success'], Idle: ['空闲', 'info'], Error: ['异常', 'danger'] }
    const hit = map[status.value?.now]
    return hit
      ? { text: hit[0], tone: hit[1], message: '根据底盘反馈自动更新。' }
      : { text: '未知', tone: 'info', message: '底盘尚未提供可识别的运行状态。' }
  })

  const emergency = computed(() => {
    if (!statusFresh.value) return { text: '无法确认', tone: 'info' }
    const io = status.value?.ioStatus
    return io === 'EMERGENCY' ? { text: '已按下', tone: 'danger' }
      : io === 'NORMAL' ? { text: '未按下', tone: 'success' } : { text: '未知', tone: 'info' }
  })

  const obstacle = computed(() => {
    if (!statusFresh.value) return { text: '无法确认', tone: 'info' }
    const value = status.value?.obstacleDetected
    return value === true ? { text: '有障碍信号', tone: 'danger' }
      : value === false ? { text: '无障碍信号', tone: 'success' } : { text: '未接入', tone: 'info' }
  })

  const connectionState = computed(() => {
    if (statusError.value && !statusFresh.value) return { text: '状态读取失败', tone: 'danger' }
    if (!statusFresh.value) return { text: '连接待确认', tone: 'info' }
    const connected = status.value?.chassisConnected
    if (connected === true) return { text: '底盘已连接', tone: 'success' }
    if (connected === false) return { text: '底盘连接异常', tone: 'danger' }
    return { text: '连接未接入', tone: 'warning' }
  })

  const faultCode = computed(() => {
    if (!statusFresh.value) return '无法确认'
    const raw = status.value?.errCode
    return validUInt16(raw) ? String(Number(raw)) : '未接入'
  })

  const fault = computed(() => {
    if (!statusFresh.value) return { text: '无法确认（状态读取失败）', tone: 'warning' }
    const s = status.value || {}
    const valid = validUInt16(s.errCode)
    const reason = typeof s.reason === 'string' ? s.reason.trim() : ''
    let text = '异常信息暂不可用'
    let tone = 'info'
    if (reason) {
      text = reason === '错误' ? '底盘报告异常，具体原因暂未识别。' : reason
      tone = 'danger'
    } else if (s.ioStatus === 'EMERGENCY') {
      text = '急停已按下'
      tone = 'danger'
    } else if (s.now === 'Error' || (valid && Number(s.errCode) !== 0)) {
      text = '底盘报告异常，未提供具体原因。'
      tone = 'danger'
    } else if (valid && Number(s.errCode) === 0 && ['Idle', 'Running'].includes(s.now)) {
      text = '未报告异常'
      tone = 'success'
    }
    if (s.obstacleDetected === true || s.chassisConnected === false) {
      text = [text === '未报告异常' ? '' : text,
        s.obstacleDetected === true ? '底盘障碍信号为1，启动被拦截' : '',
        s.chassisConnected === false ? '底盘连接异常' : ''].filter(Boolean).join('；')
      tone = 'danger'
    }
    return { text, tone }
  })

  const speedText = computed(() => {
    if (!statusFresh.value) return '无法确认'
    return status.value && validUInt16(status.value.velocity) ? String(Number(status.value.velocity)) : '无法确认'
  })

  async function refresh(gen) {
    if (gen !== generation) return
    if (document.hidden) { schedule(gen); return }
    try {
      const res = await chassisApi.status(5000)
      const body = res.body || {}
      if (!res.ok || body.ok !== true || !body.status || typeof body.status !== 'object') {
        throw new Error(body.message || (res.status ? `HTTP ${res.status}` : (res.error || '状态读取失败')))
      }
      status.value = body.status
      statusAt.value = Date.now()
      clock.value = statusAt.value
      statusError.value = ''
      updatedText.value = '最近更新 ' + new Date(body.receivedAt || Date.now()).toLocaleTimeString('zh-CN', { hour12: false })
    } catch (error) {
      status.value = null
      statusError.value = error?.message || '状态读取失败'
      updatedText.value = '状态读取失败，正在重试'
    } finally {
      if (gen === generation) schedule(gen)
    }
  }

  function schedule(gen) {
    if (gen !== generation) return
    clearTimeout(timer)
    // 串行：上一次完成后 2s 再发，慢请求不会叠加
    timer = window.setTimeout(() => refresh(gen), 2000)
  }

  async function stopRobot() {
    if (stopping.value) return
    stopping.value = true
    stopMessage.value = '正在发送停止命令…'
    stopState.value = 'pending'
    try {
      const res = await chassisApi.control({ command: 'stop' })
      if (res.status === 409) {
        stopMessage.value = '底盘拒绝了停止命令，请现场确认。'
        stopState.value = 'error'
        return
      }
      if (!res.ok || res.body?.ok !== true || res.body?.command !== 'stop') throw new Error('unconfirmed')
      stopMessage.value = '停止命令已接受，请观察机器人是否停稳。'
      stopState.value = 'accepted'
    } catch {
      stopMessage.value = '停止结果无法确认，请立即现场检查，必要时按车身实体急停。'
      stopState.value = 'unknown'
    } finally {
      stopping.value = false
    }
  }

  function start() {
    running += 1
    if (running > 1) return
    const gen = ++generation
    clockTimer = window.setInterval(() => { clock.value = Date.now() }, 1000)
    void refresh(gen)
  }

  function stop() {
    running = 0
    generation += 1
    clearTimeout(timer)
    timer = null
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null }
  }

  return {
    status, statusAt, statusError, statusFresh, updatedText,
    stopping, stopMessage, stopState,
    runState, emergency, obstacle, connectionState, faultCode, fault, speedText,
    refresh: () => { const gen = generation; return refresh(gen) },
    stopRobot, start, stop
  }
}
