// 手动控制（原 manual.js 全量移植）：网页按钮 / 键盘 / USB 手柄 三来源互斥，
// 按住移动 + 250ms 心跳、松开/失焦/隐藏/断开立即停止；0.7s 手动状态轮询（手动页只此一份）。
// 安全判定与提示文案与原页一致：现场确认勾选、状态 3.5s 新鲜度、esc 请求停止。
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { chassisApi } from '@/api/chassis'
import { useChassisStatus } from '@/composables/useChassisStatus'
import { useChassisTimedTurn } from '@/composables/useChassisTimedTurn'

const DIRECTIONS = ['front', 'behind', 'left', 'right']
const DIRECTION_LABELS = { front: '前进', behind: '后退', left: '左转', right: '右转' }
const DEFAULT_KEYS = { front: 'ArrowUp', behind: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }
const KEY_LABELS = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }
const STORAGE = {
  source: 'mjl-manual-source-v1',
  keys: 'mjl-manual-key-map-v1',
  padMaps: 'mjl-manual-pad-map-v1',
  padIndex: 'mjl-manual-pad-index-v1'
}

const { status: chassisStatus, statusFresh } = useChassisStatus()
const { effectiveTest } = useChassisTimedTurn()

function readRaw(key) {
  try { return localStorage.getItem(key) } catch { return null }
}
function writeRaw(key, value) {
  try { localStorage.setItem(key, value) } catch { /* 忽略隐私模式 */ }
}
function removeRaw(key) {
  try { localStorage.removeItem(key) } catch { /* ignore */ }
}
function readJson(key, fallback) {
  try {
    const value = JSON.parse(readRaw(key))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : { ...fallback }
  } catch { return { ...fallback } }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* ignore */ }
}

function validKeyMap(value) {
  return DIRECTIONS.every(d => typeof value[d] === 'string' && value[d].length > 0)
    && new Set(DIRECTIONS.map(d => value[d])).size === DIRECTIONS.length
}

const storedSource = readRaw(STORAGE.source)
const inputSource = ref(['page', 'keyboard', 'gamepad'].includes(storedSource) ? storedSource : 'page')
let initialKeys = readJson(STORAGE.keys, DEFAULT_KEYS)
if (!validKeyMap(initialKeys)) initialKeys = { ...DEFAULT_KEYS }
const keyMap = reactive({ ...initialKeys })
const gamepadMaps = readJson(STORAGE.padMaps, {})
const storedPadIndex = readRaw(STORAGE.padIndex)
let selectedPadIndex = storedPadIndex !== null && Number.isInteger(Number(storedPadIndex))
  ? Number(storedPadIndex) : null

const manualStatus = ref(null)
const manualReady = ref(false)
const note = ref('')
const keyboardHint = ref('')
const gamepadHint = ref('')
const capture = ref(null)
const currentPad = shallowRef(null)
const currentPadKey = ref('')
const padRules = ref({})
const gamepadOptions = ref([])

const holdActive = ref(false)
const holdDirection = ref('')
const holdSource = ref('')
const releasePending = ref(false)
const blocked = ref(false)

let hold = null
let captureState = null
let keyboardHeld = new Set()
let inputNeutralRequired = false
let lastGamepadInputs = new Set()
let pollTimer = null
let gamepadTimer = null
let running = 0
let generation = 0
let hintTimer = null

function setHint(kind, text) {
  if (!text) return
  if (kind === 'keyboard') keyboardHint.value = text
  else gamepadHint.value = text
  if (hintTimer) clearTimeout(hintTimer)
  hintTimer = window.setTimeout(() => { keyboardHint.value = ''; gamepadHint.value = ''; hintTimer = null }, 3000)
}

function padKey(pad) {
  return String(pad?.id || 'USB 手柄') + '#' + String(pad?.index)
}
function padRulesOf(pad = currentPad.value) {
  if (!pad) return {}
  const value = gamepadMaps[padKey(pad)]
  return value && typeof value === 'object' ? value : {}
}
function validPadRule(rule) {
  return !!rule && ((rule.type === 'button' && Number.isInteger(rule.index) && rule.index >= 0)
    || (rule.type === 'axis' && Number.isInteger(rule.index) && rule.index >= 0
      && (rule.sign === -1 || rule.sign === 1) && Number.isFinite(rule.center)
      && Number.isFinite(rule.threshold) && rule.threshold > 0))
}
function activeButton(button) {
  return !!button && (button.pressed === true || Number(button.value) >= 0.6)
}
function ruleActive(rule, pad) {
  if (rule.type === 'button') return activeButton(pad.buttons[rule.index])
  const value = Number(pad.axes[rule.index])
  return Number.isFinite(value) && (value - rule.center) * rule.sign >= rule.threshold
}
function ruleLabel(rule) {
  if (!validPadRule(rule)) return '未绑定'
  return rule.type === 'button' ? '按键 ' + (rule.index + 1)
    : '摇杆 ' + (rule.index + 1) + (rule.sign < 0 ? '−' : '+')
}
function keyLabel(code) {
  return KEY_LABELS[code] || String(code || '').replace(/^Key/, '').replace(/^Digit/, '')
}

const currentPadReady = computed(() => !!currentPad.value
  && DIRECTIONS.every(d => validPadRule(padRules.value[d])))

const mappings = computed(() => DIRECTIONS.map(d => ({
  direction: d,
  label: DIRECTION_LABELS[d],
  keyText: keyLabel(keyMap[d]),
  padText: ruleLabel(padRules.value[d])
})))

const keyboardMessage = computed(() => {
  if (keyboardHint.value) return keyboardHint.value
  if (capture.value?.type === 'keyboard') {
    return `请按下要绑定为“${DIRECTION_LABELS[capture.value.direction]}”的单个键；Esc 取消。`
  }
  return '当前映射：' + DIRECTIONS.map(d => `${DIRECTION_LABELS[d]} ${keyLabel(keyMap[d])}`).join(' · ')
})

const gamepadMessage = computed(() => {
  if (gamepadHint.value) return gamepadHint.value
  if (typeof navigator === 'undefined' || !navigator.getGamepads) {
    return '此浏览器不支持读取手柄；请使用网页按钮或键盘。'
  }
  if (capture.value?.type === 'gamepad') {
    return `现在只操作“${DIRECTION_LABELS[capture.value.direction]}”方向，然后松开或回中。`
  }
  if (!currentPad.value) return '未检测到所选手柄。请在此电脑连接手柄并按一下任意按钮。'
  const label = currentPad.value.id || 'USB 手柄'
  if (!currentPadReady.value) return `已连接：${label}。请逐项设置四个方向。`
  return `已连接：${label}。四个方向已绑定。`
})

const timedBlocked = computed(() => {
  const test = effectiveTest.value
  return !test || !['idle', 'stopped'].includes(test.phase)
})

const safeTelemetry = computed(() => {
  const s = chassisStatus.value
  const recovery = !!s && String(s.errCode) === '6' && manualStatus.value?.offTrackManualSupported === true
  const safe = !!s && statusFresh.value
    && (s.now === 'Idle' || (recovery && s.now === 'Error'))
    && String(s.velocity) === '0'
    && (String(s.errCode) === '0' || recovery)
    && s.ioStatus === 'NORMAL'
    && s.chassisConnected === true
    && s.obstacleDetected === false
  return { safe, recovery }
})

const canStart = computed(() => !holdActive.value && !blocked.value && !releasePending.value
  && !timedBlocked.value && manualReady.value
  && manualStatus.value?.enabled === true && manualStatus.value?.phase === 'idle'
  && safeTelemetry.value.safe)

const sourcesLocked = computed(() => holdActive.value || releasePending.value)
const keyBindLocked = computed(() => holdActive.value || releasePending.value || capture.value?.type === 'gamepad')
const padBindLocked = computed(() => holdActive.value || releasePending.value || !currentPad.value
  || capture.value?.type === 'keyboard')

const instructions = computed(() => {
  if (inputSource.value === 'keyboard') {
    return '键盘模式：按住已绑定按键持续移动，松开停止；Esc 请求停止。'
  }
  if (inputSource.value === 'gamepad') {
    return '手柄模式：按住已绑定的本机 USB 手柄方向持续移动，松开停止。'
  }
  if (safeTelemetry.value.recovery) {
    return '网页模式：按住方向按钮持续挪车，松开停止。当前“无法感应轨道”仍保留，自动循迹不可用。'
  }
  return '网页模式：按住方向按钮持续移动，松开停止。手动移动不要求磁条。'
})

const reasonText = computed(() => {
  if (timedBlocked.value) return '计时转向测试占用中或状态尚未读取；请先结束测试并确认停车。'
  const st = manualStatus.value
  if (st?.enabled !== true) return '手动控制服务未就绪。'
  if (st.phase !== 'idle') return st.message || '等待手动控制停止确认。'
  const s = chassisStatus.value
  if (!s || !statusFresh.value) return '等待有效的底盘状态。'
  const { safe, recovery } = safeTelemetry.value
  const reasons = []
  if (!manualReady.value) reasons.push('请勾选现场确认')
  if (s.obstacleDetected === true) reasons.push('底盘上报障碍信号')
  if (s.chassisConnected !== true) reasons.push('底盘连接未确认')
  if (s.obstacleDetected == null) reasons.push('障碍反馈未确认')
  if (!safe && !reasons.some(r => /障碍|连接/.test(r))) {
    reasons.push('底盘需停止、急停未按下，且不能有脱轨以外的故障；当前：' + (s.reason || s.now))
  }
  if (inputSource.value === 'gamepad' && !currentPad.value) reasons.push('请连接并选择本机 USB 手柄')
  if (inputSource.value === 'gamepad' && currentPad.value && !currentPadReady.value) reasons.push('请先绑定手柄四方向')
  if (reasons.length) return '暂不能手动运行：' + [...new Set(reasons)].join('；') + '。'
  return recovery ? '现场确认有效。按当前控制来源操作，松开后停止。' : '现场确认有效。按当前控制来源操作，松开后停止。'
})

const activeNote = computed(() => (holdActive.value || blocked.value || releasePending.value)
  ? note.value : reasonText.value)

const rotationNote = computed(() => {
  const st = manualStatus.value
  if (!st) return '原地左转记录暂时无法读取，不能据此确认停车或转角。'
  const o = st.leftRotationObservation
  if (!o || o.phase === 'not-started') return '原地左转记录：尚未开始。实际角度：未接入。'
  const labels = {
    armed: '尚未发送转动指令', 'command-requested': '转动指令等待确认', active: '按住左转中',
    stopping: '已松开，等待停车反馈', stopped: '已取得两次静止反馈，请现场确认',
    cancelled: '已取消，未发送转动指令', 'stop-unconfirmed': '停车尚未确认，请使用实体急停'
  }
  const rows = o.records || []
  const last = [...rows].reverse().find(row => Object.prototype.hasOwnProperty.call(row, 'runFlag'))
  return '原地左转记录：' + (labels[o.phase] || '状态待核实')
    + (o.releaseElapsedMs != null && o.pressElapsedMs != null
      ? '；本次发送转动到请求停止约 ' + ((o.releaseElapsedMs - o.pressElapsedMs) / 1000).toFixed(2) + ' 秒' : '')
    + (last ? '；最近运行位 ' + last.runFlag + '，速度原始值 ' + last.speed
      + '，状态原始值 ' + (last.status ?? '未返回') + '，故障码 ' + last.errCode : '')
    + '。实际角度：未接入；是否转到位需现场确认。'
})

function directionalDisabled(direction) {
  if (holdActive.value) return holdDirection.value !== direction || holdSource.value !== 'page'
  const inputReady = inputSource.value !== 'gamepad' || currentPadReady.value
  return inputSource.value !== 'page' || !inputReady || !canStart.value
}

let latestPad = null
let gamepadSignature = ''
function refreshGamepads() {
  let pads = []
  try { pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean) } catch { pads = [] }
  if (selectedPadIndex == null && pads.length) {
    selectedPadIndex = pads[0].index
    writeRaw(STORAGE.padIndex, String(selectedPadIndex))
  }
  const nextPad = pads.find(p => p.index === selectedPadIndex) || null
  latestPad = nextPad
  const signature = pads.map(p => p.index + ':' + p.id).join('|') + ':' + String(selectedPadIndex)
  if (signature !== gamepadSignature) {
    gamepadSignature = signature
    currentPad.value = nextPad
    currentPadKey.value = nextPad ? padKey(nextPad) : ''
    padRules.value = { ...padRulesOf(nextPad) }
    gamepadOptions.value = pads.map(p => ({
      index: p.index, label: (p.id || 'USB 手柄') + ' · ' + (p.index + 1)
    }))
  }
  return nextPad
}

async function requestManual(action, body, keepalive = false) {
  const res = await chassisApi.manualAction(action, body, keepalive)
  const value = res.body || {}
  if (!res.ok || value.ok !== true || !value.manual) {
    throw new Error(value.message || res.error || '控制结果无法确认')
  }
  return value.manual
}

async function stopSession(session) {
  if (!session.id) return
  try {
    manualStatus.value = await requestManual('stop', { controlId: session.id }, true)
    releasePending.value = false
    note.value = manualStatus.value.message || '停止请求已接受，请现场确认。'
  } catch {
    blocked.value = true
    note.value = '停止未确认，请立即现场检查，必要时按实体急停。'
  }
}

function release() {
  const session = hold
  if (!session) return
  hold = null
  session.held = false
  holdActive.value = false
  holdDirection.value = ''
  holdSource.value = ''
  clearTimeout(session.timer)
  releasePending.value = true
  if (session.button) {
    try {
      if (session.pointerId !== undefined && session.button.hasPointerCapture?.(session.pointerId)) {
        session.button.releasePointerCapture(session.pointerId)
      }
    } catch { /* ignore */ }
  }
  note.value = '已松开，正在请求停止…'
  void stopSession(session)
}

async function heartbeat(session) {
  if (!session.held || hold !== session) return
  try {
    manualStatus.value = await requestManual('heartbeat', { controlId: session.id })
    if (!session.held || hold !== session) { await stopSession(session); return }
    note.value = manualStatus.value.message || ''
    session.timer = window.setTimeout(() => { void heartbeat(session) }, 250)
  } catch {
    blocked.value = true
    if (session.source !== 'page') inputNeutralRequired = true
    release()
    note.value = '持续控制中断，已请求停止。请现场确认；必要时按实体急停。'
  }
}

async function beginControl(source, direction, button = null, pointerId = undefined) {
  if (source !== inputSource.value || !canStart.value || (source === 'gamepad' && !currentPadReady.value)) return
  const session = {
    source, direction, button, pointerId,
    gamepadIndex: currentPad.value?.index, held: true, id: null, timer: null
  }
  hold = session
  holdActive.value = true
  holdDirection.value = direction
  holdSource.value = source
  if (button && pointerId !== undefined) {
    try { button.setPointerCapture?.(pointerId) } catch { /* ignore */ }
  }
  note.value = '正在建立按住控制…'
  try {
    manualStatus.value = await requestManual('start', { direction })
    session.id = manualStatus.value.controlId
    if (!session.id) throw new Error('缺少控制会话')
    if (!session.held || hold !== session) { await stopSession(session); return }
    await heartbeat(session)
  } catch (error) {
    blocked.value = true
    if (source !== 'page') inputNeutralRequired = true
    release()
    note.value = '手动控制未确认：' + (error?.message || '控制结果无法确认') + '。请现场确认后点击停止。'
  }
}

function applyInput(source, activeDirections, interrupted = false) {
  if (source !== inputSource.value) return
  const active = [...activeDirections]
  const desired = active.length === 1 ? active[0] : null
  if (interrupted || active.length > 1) {
    inputNeutralRequired = true
    if (hold?.source === source) release()
    if (active.length > 1) note.value = '检测到多个方向同时按下，已请求停止；请全部松开后再操作。'
    return
  }
  if (hold?.source === source && hold.direction !== desired) {
    if (desired) inputNeutralRequired = true
    release()
    return
  }
  if (!desired) {
    inputNeutralRequired = false
    return
  }
  if (inputNeutralRequired || hold) return
  void beginControl(source, desired)
}

function cancelCapture(message = '') {
  if (!captureState) return
  clearTimeout(captureState.timer)
  const kind = captureState.type
  captureState = null
  capture.value = null
  if (message) setHint(kind === 'gamepad' ? 'gamepad' : 'keyboard', message)
}

function validKeyboardCode(code) {
  return !!code && !/^(Escape|Tab|Enter|Space|Shift|Control|Alt|Meta)/.test(code)
}

function captureKeyboard(direction) {
  cancelCapture('')
  captureState = {
    type: 'keyboard', direction,
    timer: window.setTimeout(() => cancelCapture('设置超时，未更改按键。'), 10000)
  }
  capture.value = { type: 'keyboard', direction }
}

function saveKeyboardBinding(direction, code) {
  if (!validKeyboardCode(code)) {
    cancelCapture('这个按键不能用于方向控制，请换一个键。')
    return
  }
  if (DIRECTIONS.some(d => d !== direction && keyMap[d] === code)) {
    cancelCapture('该键已绑定其他方向。请先修改冲突映射。')
    return
  }
  clearTimeout(captureState.timer)
  captureState = null
  capture.value = null
  keyMap[direction] = code
  writeJson(STORAGE.keys, { ...keyMap })
  keyboardHeld.clear()
  if (typeof document !== 'undefined') document.activeElement?.blur?.()
}

function currentPadNeutral(pad) {
  return pad.buttons.every(button => !activeButton(button))
    && pad.axes.every(axis => !Number.isFinite(axis) || Math.abs(axis) < 0.35)
}

function captureGamepad(direction) {
  const pad = latestPad || currentPad.value
  if (!pad) return
  cancelCapture('')
  if (!currentPadNeutral(pad)) {
    setHint('gamepad', '请先松开所有按键并将摇杆回中，再点击设置。')
    return
  }
  captureState = {
    type: 'gamepad', direction, padKey: padKey(pad),
    buttons: pad.buttons.map(activeButton),
    axes: pad.axes.map(Number),
    timer: window.setTimeout(() => cancelCapture('设置超时，未更改手柄映射。'), 15000)
  }
  capture.value = { type: 'gamepad', direction }
}

function samePadRule(a, b) {
  return a && b && a.type === b.type && a.index === b.index
    && (a.type === 'button' || a.sign === b.sign)
}

function finishGamepadCapture(rule) {
  const pending = captureState
  if (!pending) return
  const pad = latestPad || currentPad.value
  if (!pad || padKey(pad) !== pending.padKey) {
    cancelCapture('手柄已断开或切换，未保存映射。')
    return
  }
  const rules = { ...padRulesOf(pad) }
  if (DIRECTIONS.some(d => d !== pending.direction && samePadRule(rules[d], rule))) {
    cancelCapture('该手柄输入已绑定其他方向。')
    return
  }
  clearTimeout(pending.timer)
  captureState = null
  capture.value = null
  rules[pending.direction] = rule
  gamepadMaps[padKey(pad)] = rules
  writeJson(STORAGE.padMaps, gamepadMaps)
  padRules.value = { ...rules }
}

function pollGamepadCapture(pad) {
  if (!captureState || captureState.type !== 'gamepad') return false
  if (!pad || padKey(pad) !== captureState.padKey) {
    cancelCapture('手柄已断开或切换，未保存映射。')
    return true
  }
  for (let i = 0; i < pad.buttons.length; i++) {
    if (!captureState.buttons[i] && activeButton(pad.buttons[i])) {
      finishGamepadCapture({ type: 'button', index: i })
      return true
    }
  }
  for (let i = 0; i < pad.axes.length; i++) {
    const value = Number(pad.axes[i])
    const center = captureState.axes[i]
    if (Number.isFinite(value) && Number.isFinite(center) && Math.abs(value - center) >= 0.6) {
      finishGamepadCapture({ type: 'axis', index: i, sign: value > center ? 1 : -1, center, threshold: 0.45 })
      return true
    }
  }
  return true
}

function pollGamepad() {
  if (document.hidden) return
  const pad = refreshGamepads()
  if (pollGamepadCapture(pad)) return
  if (inputSource.value !== 'gamepad') return
  if (!pad) {
    lastGamepadInputs.clear()
    if (hold?.source === 'gamepad') applyInput('gamepad', new Set(), true)
    return
  }
  const rules = padRulesOf(pad)
  const active = new Set(DIRECTIONS.filter(d => validPadRule(rules[d]) && ruleActive(rules[d], pad)))
  lastGamepadInputs = active
  applyInput('gamepad', active)
}

function inputFieldFocused(target) {
  return !!target?.closest?.('input,select,textarea,[contenteditable="true"]')
}
function keyboardDirections() {
  return new Set(DIRECTIONS.filter(d => keyboardHeld.has(keyMap[d])))
}
function releaseAllInputs() {
  keyboardHeld.clear()
  inputNeutralRequired = inputSource.value === 'gamepad'
  if (captureState) cancelCapture('页面失焦，按键设置已取消。')
  if (hold) release()
}

function onKeydown(event) {
  if (captureState?.type === 'keyboard') {
    if (event.code === 'Escape') {
      event.preventDefault()
      cancelCapture('已取消按键设置。')
    } else {
      event.preventDefault()
      saveKeyboardBinding(captureState.direction, event.code)
    }
    return
  }
  if (inputSource.value !== 'keyboard') return
  if (event.code === 'Escape') {
    event.preventDefault()
    void manualStop()
    return
  }
  if (inputFieldFocused(event.target)) return
  const direction = DIRECTIONS.find(d => keyMap[d] === event.code)
  if (!direction) return
  event.preventDefault()
  keyboardHeld.add(event.code)
  applyInput('keyboard', keyboardDirections())
}

function onKeyup(event) {
  if (inputSource.value !== 'keyboard') return
  const mapped = DIRECTIONS.some(d => keyMap[d] === event.code)
  if (!mapped && !keyboardHeld.has(event.code)) return
  event.preventDefault()
  keyboardHeld.delete(event.code)
  applyInput('keyboard', keyboardDirections())
}

function onVisibilityChange() {
  if (document.hidden) releaseAllInputs()
}
function onGamepadConnected() {
  refreshGamepads()
}
function onGamepadDisconnected(event) {
  if (hold?.source === 'gamepad' && hold.gamepadIndex === event.gamepad?.index) {
    inputNeutralRequired = true
    release()
  }
  refreshGamepads()
}

function onReadyChange() {
  if (!manualReady.value) releaseAllInputs()
}

function setSource(next) {
  if (!['page', 'keyboard', 'gamepad'].includes(next)) return
  if (hold || releasePending.value) return
  inputSource.value = next
  keyboardHeld.clear()
  inputNeutralRequired = next === 'gamepad'
  cancelCapture('')
  writeRaw(STORAGE.source, next)
  if (typeof document !== 'undefined') document.activeElement?.blur?.()
  if (next === 'gamepad') pollGamepad()
}

function selectGamepad(indexValue) {
  selectedPadIndex = (indexValue === '' || indexValue == null) ? null : Number(indexValue)
  if (selectedPadIndex == null) removeRaw(STORAGE.padIndex)
  else writeRaw(STORAGE.padIndex, String(selectedPadIndex))
  inputNeutralRequired = true
  refreshGamepads()
}

async function manualStop() {
  release()
  if (inputSource.value !== 'page') inputNeutralRequired = true
  try {
    manualStatus.value = await requestManual('stop', { controlId: '' })
    blocked.value = false
    releasePending.value = false
    note.value = manualStatus.value.message || ''
  } catch {
    blocked.value = true
    note.value = '停止未确认，请现场检查，必要时按实体急停。'
  }
}

/* ---------- 网页方向按钮（按住 / 松开 / 键盘空格回车 / 失焦） ---------- */

function onPadPointerDown(direction, event) {
  if (inputSource.value !== 'page' || !event.isPrimary || event.button !== 0) return
  event.preventDefault()
  void beginControl('page', direction, event.currentTarget, event.pointerId)
}
function onPadPointerEnd(direction, event) {
  if (hold?.button === event.currentTarget && hold.pointerId === event.pointerId) release()
}
function onPadKeyDown(direction, event) {
  if (inputSource.value !== 'page' || ![' ', 'Enter'].includes(event.key)) return
  event.preventDefault()
  if (!event.repeat) void beginControl('page', direction, event.currentTarget)
}
function onPadKeyUp(direction, event) {
  if (inputSource.value === 'page' && [' ', 'Enter'].includes(event.key)) {
    event.preventDefault()
    if (hold?.button === event.currentTarget) release()
  }
}
function onPadBlur(direction, event) {
  if (hold?.button === event.currentTarget) release()
}

/* ---------- 轮询 ---------- */

function schedule(gen) {
  if (gen !== generation) return
  clearTimeout(pollTimer)
  pollTimer = window.setTimeout(() => { void pollManual(gen) }, 700)
}

async function pollManual(gen) {
  if (gen !== generation) return
  if (document.hidden) { schedule(gen); return }
  try {
    const res = await chassisApi.manualStatus(undefined, 2500)
    const body = res.body || {}
    if (!res.ok || body.ok !== true || !body.manual) throw new Error('状态不可用')
    manualStatus.value = body.manual
  } catch {
    manualStatus.value = null
    if (hold) release()
  } finally {
    if (gen === generation) schedule(gen)
  }
}

function start() {
  running += 1
  if (running > 1) return
  const gen = ++generation
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  window.addEventListener('blur', releaseAllInputs)
  window.addEventListener('pagehide', releaseAllInputs)
  window.addEventListener('offline', releaseAllInputs)
  window.addEventListener('gamepadconnected', onGamepadConnected)
  window.addEventListener('gamepaddisconnected', onGamepadDisconnected)
  document.addEventListener('visibilitychange', onVisibilityChange)
  gamepadTimer = window.setInterval(pollGamepad, 50)
  // 应用启动或刷新后，必须先确认手柄所有输入回中，避免已按住的摇杆
  // 在操作员重新勾选现场确认后立刻恢复成运动指令。
  inputNeutralRequired = inputSource.value === 'gamepad'
  refreshGamepads()
  void pollManual(gen)
}

function stop() {
  running = 0
  generation += 1
  clearTimeout(pollTimer)
  pollTimer = null
  if (gamepadTimer) { clearInterval(gamepadTimer); gamepadTimer = null }
  if (hintTimer) { clearTimeout(hintTimer); hintTimer = null }
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('blur', releaseAllInputs)
  window.removeEventListener('pagehide', releaseAllInputs)
  window.removeEventListener('offline', releaseAllInputs)
  window.removeEventListener('gamepadconnected', onGamepadConnected)
  window.removeEventListener('gamepaddisconnected', onGamepadDisconnected)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  releaseAllInputs()
  if (captureState) {
    clearTimeout(captureState.timer)
    captureState = null
    capture.value = null
  }
}

// 底盘状态变化时若已有按住控制且不再安全，立即请求停止（原 chassis-status 事件行为）
watch(chassisStatus, (telemetry) => {
  if (!hold) return
  if (!telemetry || telemetry.ioStatus !== 'NORMAL' || telemetry.obstacleDetected !== false
    || telemetry.chassisConnected !== true || !['0', '6'].includes(String(telemetry.errCode))) {
    inputNeutralRequired = inputSource.value !== 'page'
    release()
  }
})

// 状态值可能没有变化但采样时刻已经过期。安全门禁以 3.5 秒为新鲜度上限，
// 在一次慢请求期间也必须停止现有按住会话，不能等到下一次状态响应才发现过期。
watch(statusFresh, (fresh) => {
  if (fresh || !hold) return
  inputNeutralRequired = inputSource.value !== 'page'
  release()
})

export function useChassisManual() {
  return {
    directions: DIRECTIONS,
    directionLabels: DIRECTION_LABELS,
    inputSource, manualReady, manualStatus, note, activeNote, rotationNote, instructions,
    capture, mappings, keyboardMessage, gamepadMessage,
    gamepadOptions, currentPad, currentPadKey, currentPadReady,
    holdActive, holdDirection, holdSource, releasePending, blocked,
    timedBlocked, safeTelemetry, canStart, sourcesLocked, keyBindLocked, padBindLocked,
    directionalDisabled,
    setSource, selectGamepad, onReadyChange,
    captureKeyboard, captureGamepad,
    onPadPointerDown, onPadPointerEnd, onPadKeyDown, onPadKeyUp, onPadBlur,
    manualStop, release, start, stop
  }
}
