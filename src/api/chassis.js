// 底盘 9101 接口封装：全部走平台后端白名单代理 /api/v1/chassis/*（浏览器不直连 9101）。
// 返回 { ok, status, body }：上游 JSON 与 HTTP 状态原样透传（原底盘页面逻辑依赖 ok/状态码）。
const BASE = '/api/v1/chassis'

function authHeaders(json = false) {
  const headers = { Accept: 'application/json' }
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') || '' : ''
  if (token) headers.Authorization = `Bearer ${token}`
  if (json) headers['Content-Type'] = 'application/json'
  return headers
}

export async function chassisFetch(path, options = {}) {
  const { method = 'GET', body, timeout = 2500, keepalive = false, signal } = options
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true })
  try {
    const response = await fetch(`${BASE}/${path}`, {
      method,
      cache: 'no-store',
      keepalive,
      signal: controller.signal,
      headers: authHeaders(body !== undefined),
      body: body !== undefined ? JSON.stringify(body) : undefined
    })
    let data = {}
    try { data = await response.json() } catch { data = {} }
    return { ok: response.ok && data?.ok !== false, status: response.status, body: data }
  } catch (error) {
    return { ok: false, status: 0, body: {}, error: error?.message || '网络错误' }
  } finally {
    clearTimeout(timer)
  }
}

export const chassisApi = {
  health: (timeout = 1500) => chassisFetch('health', { timeout }),
  capabilities: (timeout = 1500) => chassisFetch('capabilities', { timeout }),
  status: (timeout = 5000) => chassisFetch('status', { timeout }),
  timedTurn: (signal, timeout = 2500) => chassisFetch('timed-turn-test', { timeout, signal }),
  timedTurnAction: (payload) => chassisFetch('timed-turn-test', { method: 'POST', body: payload, timeout: 9000 }),
  fullHouseMission: (timeout = 5000) => chassisFetch('full-house-mission', { timeout }),
  rfidLocations: (timeout = 5000) => chassisFetch('rfid-locations', { timeout }),
  saveRfidLocation: (payload) => chassisFetch('rfid-locations', { method: 'POST', body: payload, timeout: 5000 }),
  control: (payload) => chassisFetch('control', { method: 'POST', body: payload, timeout: 5000 }),
  manualStatus: (signal, timeout = 2500) => chassisFetch('manual/status', { timeout, signal }),
  manualAction: (action, payload, keepalive = false) => chassisFetch(`manual/${action}`, {
    method: 'POST', body: payload, timeout: 2500, keepalive
  }),
  manualStart: (payload) => chassisFetch('manual/start', { method: 'POST', body: payload, timeout: 2500 }),
  manualHeartbeat: (payload) => chassisFetch('manual/heartbeat', { method: 'POST', body: payload, timeout: 2500 }),
  manualStop: (payload, keepalive = false) => chassisFetch('manual/stop', {
    method: 'POST', body: payload, timeout: 2500, keepalive
  }),
  catalog: (kind) => chassisFetch(`catalog/${kind}`, { timeout: 10000 }),
  catalogSave: (kind, payload) => chassisFetch(`catalog/${kind}`, { method: 'POST', body: payload, timeout: 10000 }),
  preview: (kind, payload) => chassisFetch(`${kind}/preview`, { method: 'POST', body: payload, timeout: 10000 })
}
