import { inject, nextTick, onBeforeUnmount, provide, ref, watch } from 'vue'

const key = Symbol('pageState')

// Only explicitly registered inputs are serialised. Never snapshot a component,
// a command, a running task, or a socket. Anonymous/authenticated sessions
// without a stable identity keep private edits in application memory only.
export function createPageState(scope, storage) {
  const entries = new Map()
  const prefix = 'inspection:view:v1:' + encodeURIComponent(scope) + ':'
  function read(name) {
    if (entries.has(name)) return JSON.parse(JSON.stringify(entries.get(name)))
    if (scope) {
      try {
        const data = JSON.parse(storage?.getItem(prefix + name) ?? 'null')
        if (data && typeof data === 'object' && !Array.isArray(data)) return data
      } catch { /* Storage unavailable or incompatible. */ }
    }
    return {}
  }
  function save(name, value, persist = true) {
    const copy = JSON.parse(JSON.stringify(value))
    entries.set(name, copy)
    if (scope && persist) {
      try { storage?.setItem(prefix + name, JSON.stringify(copy)) } catch { /* Keep memory copy. */ }
    }
  }
  return { read, save }
}

export function providePageState(platform) {
  function make(robot) {
    let storage
    try { if (!localStorage.getItem('access_token')) storage = sessionStorage } catch { /* Private mode */ }
    return createPageState(robot ? JSON.stringify([import.meta.env?.VITE_SERVER_URL || location.origin, robot]) : '', storage)
  }
  const generation = ref(0)
  let state = make(platform.robotId)
  const current = () => state
  provide(key, current)
  watch(() => platform.robotId, id => {
    state = make(id)
    generation.value++
  }, { flush: 'sync' })
  function changeSession(event) {
    if (event.key !== 'access_token' && event.key !== null) return
    state = make(platform.robotId)
    generation.value++
  }
  window.addEventListener('storage', changeSession)
  onBeforeUnmount(() => window.removeEventListener('storage', changeSession))
  return { generation, current }
}

export function usePageState() {
  return inject(key)()
}

export function useFields(name, fields, persist = true) {
  const store = usePageState()
  const saved = store.read(name)
  const restored = new Set()
  for (const [field, target] of Object.entries(fields)) {
    const value = saved[field]
    const valid = Array.isArray(target.value)
      ? Array.isArray(value) && value.every(item => typeof item === 'string')
      : value !== null && typeof value === typeof target.value
    if (valid) {
      target.value = value
      restored.add(field)
    }
  }
  watch(Object.values(fields), () => {
    store.save(name, Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.value])), persist)
  }, { deep: true, flush: 'sync' })
  return restored
}

const hubs = { '/tasks': ['missions', 'templates', 'runs'], '/devices': ['lift', 'agv'], '/settings': ['env', 'map', 'cloud'] }
export function pageKey(route) {
  const tabs = hubs[route.path]
  return route.path + (tabs ? ':' + (tabs.includes(route.query.tab) ? route.query.tab : tabs[0]) : '')
}

export function useNavigationMemory(router, container, generation, current) {
  let cancel = () => {}
  const off = router.afterEach((to, from, failure) => {
    if (failure || pageKey(to) === pageKey(from)) return
    cancel()
    const root = container.value
    if (root && from.name) {
      current().save('scroll:' + pageKey(from), { top: root.scrollTop,
        left: Array.from(root.querySelectorAll('.el-table__body-wrapper .el-scrollbar__wrap'), n => n.scrollLeft) })
    }
    remember(to)
    if (to.path === from.path) nextTick(restore)
  })
  function remember(to) {
    if (hubs[to.path]) current().save('hub:' + to.path, { tab: pageKey(to).split(':')[1] })
  }
  function link(path) {
    const route = router.currentRoute.value
    if (route.path === path) return route.fullPath
    const tab = current().read('hub:' + path).tab
    return hubs[path]?.includes(tab) ? { path, query: { tab } } : path
  }
  function restore() {
    cancel()
    const node = container.value
    if (!node) return
    const { top = 0, left = [] } = current().read('scroll:' + pageKey(router.currentRoute.value))
    function apply() {
      node.scrollTop = Number(top) || 0
      node.querySelectorAll('.el-table__body-wrapper .el-scrollbar__wrap').forEach((n, i) => {
        n.scrollLeft = Number(left?.[i]) || 0
      })
    }
    const observer = new ResizeObserver(apply)
    observer.observe(node.querySelector('.page-content') || node)
    const events = ['wheel', 'pointerdown', 'touchstart', 'keydown']
    const timer = setTimeout(() => cancel(), 4000)
    cancel = () => {
      clearTimeout(timer)
      observer.disconnect()
      events.forEach(e => node.removeEventListener(e, cancel))
    }
    events.forEach(e => node.addEventListener(e, cancel, { passive: true }))
    apply()
  }
  watch(generation, () => { cancel(); remember(router.currentRoute.value) })
  onBeforeUnmount(() => { off(); cancel() })
  return { link, restore }
}
