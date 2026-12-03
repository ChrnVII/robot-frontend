<script setup>
// 快门抓拍记录条：按批次列出本次会话拍到的图片，点击缩略图看大图。
//
// 图片内容走 /media/assets/{id}/content（需要登录态），<img src> 带不上
// Authorization 头，所以统一用 axios 取 blob 再转 object URL；
// 组件卸载时把所有 object URL revoke 掉，避免长期占内存。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { loadImageUrl } from '@/api/media'

const props = defineProps({
  // [{ id, at, items: [{ cameraId, assetId }], failed: [{ cameraId, message }] }]
  batches: { type: Array, default: () => [] }
})

const urls = ref({})    // assetId -> object URL；空串表示正在加载
const errors = ref({})  // assetId -> 错误文案
const viewer = ref({ visible: false, assetIds: [], cameraIds: [], index: 0 })
let disposed = false

const current = computed(() => {
  const { assetIds, index } = viewer.value
  if (!assetIds.length) return null
  const assetId = assetIds[index]
  return { assetId, cameraId: viewer.value.cameraIds[index], url: urls.value[assetId] || '' }
})

function formatTime(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour12: false })
}

async function ensureUrl(assetId) {
  if (!assetId || urls.value[assetId] !== undefined || errors.value[assetId]) return
  urls.value = { ...urls.value, [assetId]: '' }
  try {
    const url = await loadImageUrl(assetId)
    if (disposed) { URL.revokeObjectURL(url); return }
    urls.value = { ...urls.value, [assetId]: url }
  } catch (error) {
    errors.value = { ...errors.value, [assetId]: error?.message || '加载失败' }
  }
}

watch(() => props.batches, (batches) => {
  for (const batch of batches) {
    for (const item of batch.items || []) ensureUrl(item.assetId)
  }
}, { immediate: true })

function open(batch, index) {
  const items = batch.items || []
  viewer.value = {
    visible: true,
    assetIds: items.map((item) => item.assetId),
    cameraIds: items.map((item) => item.cameraId),
    index
  }
}

function step(delta) {
  const next = viewer.value.index + delta
  if (next < 0 || next >= viewer.value.assetIds.length) return
  viewer.value = { ...viewer.value, index: next }
}

function failedText(batch) {
  const failed = batch.failed || []
  return failed.length ? `失败 ${failed.length} 路：${failed.map((item) => item.cameraId).join('、')}` : ''
}

onBeforeUnmount(() => {
  disposed = true
  for (const url of Object.values(urls.value)) {
    if (url) URL.revokeObjectURL(url)
  }
  urls.value = {}
})
</script>

<template>
  <div v-if="batches.length" class="snapshot-strip">
    <div v-for="batch in batches" :key="batch.id" class="snapshot-batch">
      <div class="snapshot-meta">
        <span>{{ formatTime(batch.at) }}</span>
        <span>{{ (batch.items || []).length }} 张</span>
        <span v-if="(batch.failed || []).length" class="snapshot-failed">{{ failedText(batch) }}</span>
      </div>
      <div class="snapshot-grid">
        <button
          v-for="(item, index) in batch.items"
          :key="item.assetId"
          type="button"
          class="snapshot-item"
          :title="`${item.cameraId} · 点击查看大图`"
          @click="open(batch, index)"
        >
          <img v-if="urls[item.assetId]" :src="urls[item.assetId]" alt="" />
          <span v-else class="snapshot-placeholder">{{ errors[item.assetId] || '读取中' }}</span>
          <span class="snapshot-camera">{{ item.cameraId }}</span>
        </button>
      </div>
    </div>
    <el-dialog
      v-model="viewer.visible"
      :title="current ? `${current.cameraId} · 抓拍图` : '抓拍图'"
      width="min(1080px, 94vw)"
      destroy-on-close
    >
      <div class="snapshot-viewer">
        <img v-if="current?.url" :src="current.url" alt="" />
        <el-empty v-else description="图片读取失败或仍在加载" />
      </div>
      <template #footer>
        <el-button :disabled="viewer.index <= 0" @click="step(-1)">上一张</el-button>
        <span class="snapshot-counter">{{ viewer.index + 1 }} / {{ viewer.assetIds.length }}</span>
        <el-button :disabled="viewer.index >= viewer.assetIds.length - 1" @click="step(1)">下一张</el-button>
        <el-button @click="viewer.visible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.snapshot-strip { display: flex; flex-direction: column; gap: 14px; }
.snapshot-batch { display: flex; flex-direction: column; gap: 8px; }
.snapshot-meta { display: flex; align-items: center; gap: 12px; color: var(--el-text-color-secondary); font-size: 13px; }
.snapshot-failed { color: var(--el-color-warning); }
.snapshot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 10px; }
.snapshot-item {
  position: relative;
  aspect-ratio: 16 / 9;
  padding: 0;
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  overflow: hidden;
  background: #0c1420;
  cursor: zoom-in;
}
.snapshot-item img { width: 100%; height: 100%; object-fit: cover; display: block; }
.snapshot-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 0 8px;
  color: #9fb0c3;
  font-size: 12px;
  text-align: center;
}
.snapshot-camera {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #0009;
  color: #fff;
  font-size: 12px;
  line-height: 18px;
}
.snapshot-viewer { display: flex; align-items: center; justify-content: center; min-height: 220px; }
.snapshot-viewer img { max-width: 100%; max-height: 72vh; border-radius: 8px; background: #000; }
.snapshot-counter { margin: 0 8px; color: var(--el-text-color-secondary); font-size: 13px; }
</style>
