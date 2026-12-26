<script setup>
// 帧墙：每路一个「最新一帧」，按固定节拍轮询，不依赖 WebCodecs。
//
// 为什么不用视频：检测链路只取帧（pipeline=frames），后端不推 H.264。
// 顺带的好处是 http + 局域网 IP 也能正常看——非安全上下文里 VideoDecoder 会被藏掉，
// 但 <img> 不受影响（这里走 blob，鉴权照常带 Authorization）。
// 布局：8 路用 2 列大格（4 路 2×2、1 路单格），点任意一格可全屏查看。
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { fetchInspectionFrameUrl } from '@/api/inspection'

const props = defineProps({
  taskRunId: { type: String, default: '' },
  cameraIds: { type: Array, default: () => [] },
  // camera_stats：用来在每格角标显示状态与当前帧目标数/类别
  stats: { type: Object, default: () => ({}) },
  // 轮询间隔（毫秒）。检测频率 8 路时是 1 fps，2s 足够跟上且不浪费带宽。
  interval: { type: Number, default: 1200 }
})

const frames = reactive({})   // cameraId -> { url, error, at }
const timers = new Map()
const fullscreenId = ref('')
const fullscreenUrl = ref('')
let disposed = false

function release(cameraId) {
  const current = frames[cameraId]
  if (current?.url) URL.revokeObjectURL(current.url)
}

async function tick(cameraId) {
  if (disposed || !props.taskRunId) return
  const started = Date.now()
  try {
    const url = await fetchInspectionFrameUrl(props.taskRunId, cameraId)
    if (disposed) { URL.revokeObjectURL(url); return }
    release(cameraId)
    frames[cameraId] = { url, error: '', at: Date.now() }
  } catch (error) {
    // 任务刚启动时这一路还没出帧是常态，不弹错，只在格子里说明。
    frames[cameraId] = { url: frames[cameraId]?.url || '', error: '暂无画面', at: Date.now() }
  } finally {
    if (disposed) return
    const wait = Math.max(200, props.interval - (Date.now() - started))
    timers.set(cameraId, window.setTimeout(() => tick(cameraId), wait))
  }
}

function stopAll() {
  for (const timer of timers.values()) window.clearTimeout(timer)
  timers.clear()
  for (const cameraId of Object.keys(frames)) release(cameraId)
  for (const cameraId of Object.keys(frames)) delete frames[cameraId]
}

function restart() {
  stopAll()
  if (disposed || !props.taskRunId) return
  for (const cameraId of props.cameraIds) tick(cameraId)
}

watch(() => [props.taskRunId, props.cameraIds.join(',')], restart, { immediate: true })
watch(fullscreenId, (value) => {
  fullscreenUrl.value = value ? (frames[value]?.url || '') : ''
})
watch(() => fullscreenId.value && frames[fullscreenId.value]?.url, (url) => {
  if (url) fullscreenUrl.value = url
})

function openFull(cameraId) {
  if (!frames[cameraId]?.url) return
  fullscreenId.value = cameraId
}
function closeFull() { fullscreenId.value = '' }
function onKey(event) {
  if (event.key === 'Escape' && fullscreenId.value) closeFull()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  disposed = true
  stopAll()
  window.removeEventListener('keydown', onKey)
})

function statOf(cameraId) {
  const item = props.stats?.[cameraId] || {}
  return {
    state: item.state || 'waiting',
    processed: Number(item.processed) || 0,
    images: Number(item.images) || 0,
    detect: item.detect !== false,
    labels: item.labels || {}
  }
}

function countText(cameraId) {
  const stat = statOf(cameraId)
  if (!stat.detect) return '未启用检测'
  const labels = stat.labels || {}
  const parts = Object.entries(labels)
    .filter(([, value]) => Number(value) > 0)
    .map(([label, value]) => `${label}×${value}`)
  return parts.length ? parts.join(' ') : '0 目标'
}

function stateLabel(state) {
  return { live: '检测中', waiting: '连接中', down: '已停用' }[state] || '未知'
}

function stateLabelFor(cameraId) {
  const stat = statOf(cameraId)
  if (!stat.detect) return stat.state === 'live' ? '实时' : stateLabel(stat.state)
  return stateLabel(stat.state)
}
</script>

<template>
  <div class="frame-wall" :class="{ 'frame-wall--single': cameraIds.length === 1 }">
    <figure
      v-for="cameraId in cameraIds"
      :key="cameraId"
      class="frame"
      :title="`点击放大 ${cameraId}`"
      @click="openFull(cameraId)"
    >
      <img v-if="frames[cameraId]?.url" :src="frames[cameraId].url" :alt="cameraId + ' 实时帧'" />
      <div v-else class="frame__empty">{{ frames[cameraId]?.error || '等待首帧…' }}</div>
      <figcaption class="frame__bar">
        <span class="frame__id">{{ cameraId }}</span>
        <span class="frame__state" :class="`is-${statOf(cameraId).state}`">
          {{ stateLabelFor(cameraId) }}
        </span>
        <span class="frame__count" :title="`当前帧目标数 ${statOf(cameraId).processed}`">
          {{ countText(cameraId) }}
        </span>
      </figcaption>
    </figure>

    <div v-if="fullscreenId" class="frame-full" @click.self="closeFull">
      <div class="frame-full__head">
        <span>{{ fullscreenId }} · 实时帧（Esc 或点击空白处关闭）</span>
        <button type="button" class="frame-full__close" @click="closeFull">×</button>
      </div>
      <img v-if="fullscreenUrl" :src="fullscreenUrl" :alt="fullscreenId + ' 全屏'" />
    </div>
  </div>
</template>

<style scoped>
.frame-wall {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.frame-wall--single {
  grid-template-columns: 1fr;
}

.frame {
  position: relative;
  margin: 0;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  background: #0c1420;
  cursor: zoom-in;
}

.frame img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.frame__empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #8fa3b8;
  font-size: 13px;
}

.frame__bar {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  background: rgb(0 0 0 / 55%);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
}

.frame__id {
  font-family: var(--app-font-mono, ui-monospace, monospace);
}

.frame__state {
  padding: 0 6px;
  border-radius: 999px;
  background: rgb(255 255 255 / 16%);
}

.frame__state.is-live { background: rgb(74 222 128 / 26%); }
.frame__state.is-down { background: rgb(214 69 69 / 34%); }

.frame__count {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.frame-full {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 18px;
  background: rgb(0 0 0 / 86%);
}

.frame-full__head {
  width: min(96vw, 1500px);
  display: flex;
  justify-content: space-between;
  color: #e5e7eb;
  font-size: 13px;
}

.frame-full__close {
  border: 0;
  background: transparent;
  color: #fff;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}

.frame-full img {
  max-width: 96vw;
  max-height: 86vh;
  object-fit: contain;
  border-radius: 6px;
  background: #000;
}

@media (max-width: 760px) {
  .frame-wall { grid-template-columns: 1fr; }
}
</style>
