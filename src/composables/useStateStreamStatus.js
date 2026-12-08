// 状态推送（/ws/state）的连接可见性。
//
// 之前推送断了只会静默退回轮询：页面还在刷新，但用户不知道"实时"已经没了，
// 现场看到数据几秒不跳会误判成机器人卡住。这里把"断开"变成一个可见状态：
// 连续 10 秒没有可用连接才算降级，短暂重连不打扰。
import { computed, onBeforeUnmount, ref } from 'vue'
import { openStateStream } from '@/api/telemetry'

const DEGRADED_AFTER_MS = 10000
const RECONNECT_BASE_MS = 2000
const RECONNECT_MAX_MS = 20000

export function useStateStreamStatus() {
  const connected = ref(false)
  const degraded = ref(false)
  const lastMessageAt = ref(0)

  let socket = null
  let disposed = false
  let attempts = 0
  let reconnectTimer = null
  let watchdog = null
  // 最后一次「链路看起来正常」的时刻：刚打开、刚收到消息、刚断开都算。
  // 用它做宽限，避免页面刚加载时横幅闪一下又消失。
  let lastAliveAt = Date.now()

  function markDegraded() {
    if (connected.value) return
    if (Date.now() - lastAliveAt < DEGRADED_AFTER_MS) return
    degraded.value = true
  }

  function connect() {
    if (disposed) return
    socket = openStateStream(() => {
      lastMessageAt.value = Date.now()
      lastAliveAt = Date.now()
      connected.value = true
      degraded.value = false
      attempts = 0
    }, {
      onOpen: () => {
        lastAliveAt = Date.now()
        connected.value = true
        degraded.value = false
        attempts = 0
      },
      onClose: () => {
        lastAliveAt = Date.now()
        connected.value = false
        scheduleReconnect()
      },
      onError: () => {
        connected.value = false
      }
    })
    if (!socket) {
      // 环境不支持 WebSocket（或地址拼不出来）：直接按降级处理，别假装实时。
      connected.value = false
      markDegraded()
    }
  }

  function scheduleReconnect() {
    if (disposed || reconnectTimer) return
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS)
    attempts += 1
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null
      connect()
    }, delay)
  }

  function start() {
    if (disposed) return
    lastAliveAt = Date.now()
    connect()
    // 看门狗：socket 名义上 OPEN 但一直没有消息（代理掐长连接），同样算降级。
    watchdog = window.setInterval(() => {
      if (!connected.value) {
        markDegraded()
        return
      }
      if (lastMessageAt.value && Date.now() - lastMessageAt.value > DEGRADED_AFTER_MS) {
        degraded.value = true
      }
    }, 2000)
  }

  function stop() {
    disposed = true
    if (reconnectTimer) window.clearTimeout(reconnectTimer)
    if (watchdog) window.clearInterval(watchdog)
    reconnectTimer = null
    watchdog = null
    if (socket) {
      try {
        socket.close()
      } catch {
        /* 已关闭 */
      }
      socket = null
    }
  }

  onBeforeUnmount(stop)

  return {
    connected: computed(() => connected.value),
    degraded: computed(() => degraded.value),
    lastMessageAt: computed(() => lastMessageAt.value),
    start,
    stop
  }
}
