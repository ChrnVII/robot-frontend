<script setup>
// 帧墙：每路一个「最新一帧」，按固定节拍轮询，不依赖 WebCodecs。
//
// 为什么不用视频：检测链路只取帧（pipeline=frames），后端不推 H.264。
// 顺带的好处是 http + 局域网 IP 也能正常看——非安全上下文里 VideoDecoder 会被藏掉，
// 但 <img> 不受影响（这里走 blob，鉴权照常带 Authorization）。
import { onBeforeUnmount, reactive, watch } from 'vue'
import { fetchInspectionFrameUrl } from '@/api/inspection'

const props = defineProps({
  taskRunId: { type: String, default: '' },
  cameraIds: { type: Array, default: () => [] },
  // camera_stats：用来在每格角标显示状态与当前帧目标数
  stats: { type: Object, default: () => ({}) },
  // 轮询间隔（毫秒）。检测频率 8 路时是 1 fps，2s 足够跟上且不浪费带宽。
  interval: { type: Number, default: 1200 }
})

const frames = reactive({})   // cameraId -> { url, error, at }
const timers = new Map()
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

onBeforeUnmount(() => {
  disposed = true
  stopAll()
})

function statOf(cameraId) {
  const item = props.stats?.[cameraId] || {}
  return {
    state: item.state || 'waiting',
    processed: Number(item.processed) || 0,
    images: Number(item.images) || 0
  }
}

function stateLabel(state) {
  return { live: '检测中', waiting: '连接中', down: '已停用' }[state] || '未知'
}
</script>

<template>
  <div class="frame-wall" :class="{ 'frame-wall--eight': cameraIds.length > 4 }">
    <figure v-for="cameraId in cameraIds" :key="cameraId" class="frame">
      <img v-if="frames[cameraId]?.url" :src="frames[cameraId].url" :alt="cameraId + ' 实时帧'" />
      <div v-else class="frame__empty">{{ frames[cameraId]?.error || '等待首帧…' }}</div>
      <figcaption class="frame__bar">
        <span class="frame__id">{{ cameraId }}</span>
        <span class="frame__state" :class="`is-${statOf(cameraId).state}`">
          {{ stateLabel(statOf(cameraId).state) }}
        </span>
        <span class="frame__count" :title="`当前帧目标数 ${statOf(cameraId).processed}`">
          {{ statOf(cameraId).processed }} 目标
        </span>
      </figcaption>
    </figure>
  </div>
</template>

<style scoped>
.frame-wall {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.frame-wall--eight {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

@media (max-width: 1280px) {
  .frame-wall--eight { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

.frame {
  position: relative;
  margin: 0;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  background: #0c1420;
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
  font-size: 12px;
}

.frame__bar {
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  background: rgb(0 0 0 / 55%);
  color: #fff;
  font-size: 11px;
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
</style>
