import test from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer, h, ref, nextTick, reactive } from 'vue'
import { createPageState, pageKey, providePageState, useFields } from '../src/composables/usePageState.js'

test('robot-scoped session data and private drafts', () => {
  const cache = new Map()
  const storage = { getItem: k => cache.get(k), setItem: (k, v) => cache.set(k, v) }
  const a = createPageState('a', storage)
  a.save('detect', { selected: [], duration: 0, sync: false, name: '' })
  a.save('review', { number: '128' }, false)
  assert.deepEqual(createPageState('a', storage).read('detect'), a.read('detect'))
  assert.deepEqual(createPageState('b', storage).read('detect'), {})
  assert.deepEqual(createPageState('a', storage).read('review'), {})
  assert.deepEqual(a.read('review'), { number: '128' })
  const memory = createPageState('c', { setItem() { throw Error('full') } })
  memory.save('camera', { ids: ['cam05'] })
  memory.read('camera').ids.pop()
  assert.deepEqual(memory.read('camera').ids, ['cam05'])
})

test('individual hub tabs, invalid tab defaults and non-tab queries', () => {
  assert.equal(pageKey({ path: '/tasks', query: { tab: 'runs' } }), '/tasks:runs')
  assert.equal(pageKey({ path: '/tasks', query: { tab: 'missing' } }), '/tasks:missions')
  assert.equal(pageKey({ path: '/settings', query: { tab: 'map' } }), '/settings:map')
  assert.equal(pageKey({ path: '/detect', query: { tab: 'runs' } }), '/detect')
})

test('remount restores explicit empty values and keeps other pages independent', async () => {
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.location = { origin: 'http://localhost' }
  const renderer = createRenderer({
    createElement: () => ({}), createComment: () => ({}),
    insert(node, parent) { node.parent = parent }, remove() {},
    parentNode: node => node.parent, nextSibling: () => null
  })
  const page = ref('detect')
  const platform = reactive({ robotId: 'one' })
  let form
  const child = { setup() {
    form = { selected: ref(['cam01']), duration: ref(30), sync: ref(true), name: ref('巡检') }
    useFields(page.value, form)
    return () => h('div')
  } }
  const app = renderer.createApp({ setup() {
    const { generation } = providePageState(platform)
    return () => h(child, { key: generation.value + page.value })
  } })
  app.mount({})
  form.selected.value.splice(0)
  form.duration.value = 0
  form.sync.value = false
  form.name.value = ''
  page.value = 'capture'
  await nextTick()
  assert.equal(form.duration.value, 30)
  page.value = 'detect'
  await nextTick()
  assert.deepEqual(Object.values(form).map(v => v.value), [[], 0, false, ''])
  platform.robotId = 'two'
  await nextTick()
  assert.equal(form.name.value, '巡检')
  app.unmount()
  delete globalThis.window
  delete globalThis.location
})
