<script setup>
// 配置与预览（原 config.js）：四类 catalog 读取/保存、routes/tasks 预览、CSV 文件读取与导出。
// 所有请求走平台代理 /api/v1/chassis/*；保存/预览不触发底盘运动。
import { Setting } from '@element-plus/icons-vue'
import { useChassisCatalog } from '@/composables/useChassisCatalog'
import { ref } from 'vue'

const {
  KIND_LABELS, kind, records, selected, busy, message, output, form,
  isTask, idReadOnly, csvLabel, csvPlaceholder, csvHint, previewLabel, previewDisabled,
  changeKind, selectRecord, refresh, readFile, preview, save, exportFile
} = useChassisCatalog()

const fileInput = ref(null)
function onKindChange(value) {
  changeKind(value)
}
function onFileChange(event) {
  const file = event.target.files?.[0]
  void readFile(file).finally(() => {
    if (fileInput.value) fileInput.value.value = ''
  })
}
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <span class="title"><el-icon><Setting /></el-icon><h2>配置与预览</h2></span>
        <span class="meta">配置只写机器人本机（9101），保存与预览不触发底盘运动</span>
      </div>
    </template>

    <div class="top-row">
      <label class="field">
        <span>配置类型</span>
        <el-select :model-value="kind" :disabled="busy" class="kind-select" @update:model-value="onKindChange">
          <el-option v-for="(label, value) in KIND_LABELS" :key="value" :value="value" :label="label" />
        </el-select>
      </label>
      <label class="field grow">
        <span>配置库记录</span>
        <el-select v-model="selected" :disabled="busy" class="full" @change="selectRecord">
          <el-option value="" label="新建配置" />
          <el-option v-for="record in records" :key="record.id" :value="String(record.id)" :label="`${record.name} · ${record.id}`" />
        </el-select>
      </label>
      <el-button :loading="busy" @click="refresh">载入配置库</el-button>
    </div>

    <div class="id-row">
      <label class="field">
        <span>配置 ID</span>
        <el-input v-model="form.id" :readonly="idReadOnly" :disabled="busy" placeholder="新建时填写" />
      </label>
      <label class="field grow">
        <span>配置名称</span>
        <el-input v-model="form.name" :disabled="busy" placeholder="便于识别的名称" />
      </label>
    </div>

    <template v-if="!isTask">
      <label class="field csv-field">
        <span>{{ csvLabel }}</span>
        <el-input
          v-model="form.csv" type="textarea" :rows="6" :disabled="busy"
          :placeholder="csvPlaceholder" resize="vertical"
        />
        <small class="hint">{{ csvHint }}</small>
      </label>
      <div class="file-row">
        <span>从文件读取：</span>
        <input ref="fileInput" type="file" accept=".csv,text/csv" :disabled="busy" @change="onFileChange" />
        <small class="hint">CSV 文件不超过 128 KB</small>
      </div>
    </template>

    <div v-else class="task-grid">
      <label class="field wide">
        <span>任务序列</span>
        <el-input v-model="form.task" type="textarea" :rows="3" :disabled="busy" placeholder="任务序列" resize="vertical" />
      </label>
      <label class="field">
        <span>任务模式（taskMode）</span>
        <el-input v-model="form.taskMode" :disabled="busy" />
      </label>
      <label class="field">
        <span>标志位（flag）</span>
        <el-input v-model="form.flag" :disabled="busy" />
      </label>
      <label class="field">
        <span>运行类型（runType）</span>
        <el-input v-model="form.runType" :disabled="busy" />
      </label>
      <label class="field">
        <span>运行配置（runConfig）</span>
        <el-input v-model="form.runConfig" :disabled="busy" />
      </label>
      <label class="field">
        <span>定时（cron）</span>
        <el-input v-model="form.cron" :disabled="busy" />
      </label>
    </div>

    <div class="btn-row">
      <el-button :disabled="busy || previewDisabled" @click="preview">{{ previewLabel }}</el-button>
      <el-button type="primary" :disabled="busy" @click="save">保存配置</el-button>
      <el-button :disabled="busy" @click="exportFile">导出文件</el-button>
    </div>
    <p class="note" role="status">{{ message }}</p>

    <pre v-if="output" class="output">{{ output }}</pre>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.title { display: inline-flex; align-items: center; gap: 6px; }
.title h2 { margin: 0; font-size: 15px; }
.meta { color: var(--el-text-color-secondary); font-size: 12px; }
.top-row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin-bottom: 10px; }
.id-row { display: grid; grid-template-columns: minmax(0, 0.6fr) minmax(0, 1.4fr); gap: 10px; margin-bottom: 10px; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; margin: 0; }
.field > span { font-size: 12px; color: var(--el-text-color-secondary); }
.field.grow { flex: 1; min-width: 220px; }
.kind-select { width: 170px; }
.full { width: 100%; }
.csv-field { margin-bottom: 8px; }
.task-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
.task-grid .wide { grid-column: 1 / -1; }
.file-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 8px; }
.hint { font-size: 11.5px; color: var(--el-text-color-secondary); }
.btn-row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.note { font-size: 12.5px; line-height: 1.7; color: var(--el-text-color-secondary); margin: 8px 0 0; }
.output {
  margin: 10px 0 0; padding: 10px 12px; max-height: 280px; overflow: auto;
  background: var(--el-fill-color-light); border-radius: 8px; font-size: 12px;
  font-family: var(--app-font-mono, ui-monospace, monospace); white-space: pre-wrap; word-break: break-all;
}
@media (max-width: 800px) {
  .id-row, .task-grid { grid-template-columns: 1fr; }
  .task-grid .wide { grid-column: auto; }
}
</style>
