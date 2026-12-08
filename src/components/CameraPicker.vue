<script setup>
// 摄像头选择：快捷路数 + 全选/清空 + 勾选网格。
//
// 检测页与采集页原本各写一份，行为已经分叉：采集页会禁用离线相机（kind=ptz 等），
// 检测页不会。统一到这里后，两边都按 options[].disabled 处理。
import { computed } from 'vue'

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  // [{ value, label, disabled?, host? }]
  options: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  // 是否显示 1 / 4 / 8 路快捷按钮（采集页用不上：它允许任意子集）
  quick: { type: Boolean, default: false },
  columns: { type: Number, default: 2 }
})

const emit = defineEmits(['update:modelValue'])

const selected = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value)
})

const enabledValues = computed(() => props.options.filter((item) => !item.disabled).map((item) => item.value))

function pickCount(count) {
  emit('update:modelValue', enabledValues.value.slice(0, count))
}

function selectAll() {
  emit('update:modelValue', [...enabledValues.value])
}

function clearAll() {
  emit('update:modelValue', [])
}
</script>

<template>
  <div class="camera-picker">
    <div class="camera-picker__actions">
      <template v-if="quick">
        <el-button
          v-for="count in [1, 4, 8]"
          :key="count"
          size="small"
          :disabled="disabled"
          @click="pickCount(count)"
        >{{ count }} 路</el-button>
      </template>
      <el-button text size="small" :disabled="disabled" @click="selectAll">全选</el-button>
      <el-button text size="small" :disabled="disabled" @click="clearAll">清空</el-button>
      <span class="camera-picker__count">已选 {{ modelValue.length }} 路</span>
    </div>

    <el-checkbox-group v-model="selected" :disabled="disabled" class="camera-picker__list" :style="{ '--picker-columns': columns }">
      <el-checkbox v-for="item in options" :key="item.value" :value="item.value" :disabled="item.disabled" border>
        <span>{{ item.label }}</span>
        <small v-if="item.host">{{ item.host }}</small>
      </el-checkbox>
    </el-checkbox-group>
  </div>
</template>

<style scoped>
.camera-picker__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.camera-picker__actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.camera-picker__count {
  color: var(--app-text-muted);
  font-size: 13px;
}

.camera-picker__list {
  display: grid;
  grid-template-columns: repeat(var(--picker-columns, 2), minmax(0, 1fr));
  gap: 10px;
}

.camera-picker__list :deep(.el-checkbox) {
  margin: 0;
  height: 52px;
}

.camera-picker__list small {
  display: block;
  margin-top: 2px;
  color: var(--app-text-muted);
  font-size: 11px;
}
</style>
