<script setup>
// 手动控制：网页按钮 / 键盘 / USB 手柄三种来源互斥；按住移动、松开停止；
// 250ms 心跳、失焦/隐藏/断连立即停止；键位与手柄映射可自定义（原 manual.js 全量移植）。
import { computed } from 'vue'
import { Operation } from '@element-plus/icons-vue'
import { useChassisManual } from '@/composables/useChassisManual'

const {
  inputSource, manualReady, activeNote, rotationNote, instructions, capture, mappings,
  keyboardMessage, gamepadMessage, gamepadOptions, currentPad,
  holdActive, holdDirection, holdSource, releasePending, blocked,
  sourcesLocked, keyBindLocked, padBindLocked,
  setSource, selectGamepad, onReadyChange,
  captureKeyboard, captureGamepad,
  onPadPointerDown, onPadPointerEnd, onPadKeyDown, onPadKeyUp, onPadBlur,
  manualStop, directionalDisabled
} = useChassisManual()

const selectedPadIndex = computed(() => (currentPad.value ? String(currentPad.value.index) : ''))
const gamepadSelectOptions = computed(() => (gamepadOptions.value.length
  ? gamepadOptions.value.map(o => ({ value: String(o.index), label: o.label }))
  : [{ value: '', label: '未检测到手柄' }]))
const gamepadSelectDisabled = computed(() => holdActive.value || releasePending.value || !gamepadOptions.value.length)

function isHeld(direction) {
  return holdActive.value && holdSource.value === 'page' && holdDirection.value === direction
}
function isCapturing(type, direction) {
  return capture.value?.type === type && capture.value?.direction === direction
}
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <span class="title"><el-icon><Operation /></el-icon><h2>手动控制</h2></span>
        <el-tag type="info" effect="plain">按住移动</el-tag>
      </div>
    </template>

    <p class="note">{{ instructions }}</p>
    <label class="check-line">
      <el-checkbox v-model="manualReady" @change="onReadyChange" />
      <span>已确认周围有空间、当前无自动任务，现场可使用实体急停。</span>
    </label>

    <fieldset class="manual-source">
      <legend>控制来源 · 同时启用一种</legend>
      <el-radio-group
        :model-value="inputSource" :disabled="sourcesLocked"
        class="source-group" @update:model-value="setSource"
      >
        <el-radio-button value="page">网页按钮</el-radio-button>
        <el-radio-button value="keyboard">键盘</el-radio-button>
        <el-radio-button value="gamepad">USB 手柄</el-radio-button>
      </el-radio-group>
    </fieldset>

    <div v-if="inputSource === 'keyboard'" class="input-settings">
      <p class="note">默认使用方向键。点“设置”后按一个键即可改绑；键盘模式下按住运行、松开停止，Esc 请求停止。</p>
      <div class="map-grid" aria-label="键盘按键映射">
        <div v-for="item in mappings" :key="`k-${item.direction}`" class="map-row" :class="{ 'is-capture': isCapturing('keyboard', item.direction) }">
          <span>{{ item.label }}</span>
          <kbd>{{ item.keyText }}</kbd>
          <el-button size="small" :disabled="keyBindLocked" @click="captureKeyboard(item.direction)">设置</el-button>
        </div>
      </div>
      <p class="note" role="status" aria-live="polite">{{ keyboardMessage }}</p>
    </div>

    <div v-if="inputSource === 'gamepad'" class="input-settings">
      <label class="pad-device">
        <span>本机 USB 手柄</span>
        <el-select
          :model-value="selectedPadIndex" :disabled="gamepadSelectDisabled"
          class="pad-select" @update:model-value="selectGamepad"
        >
          <el-option v-for="opt in gamepadSelectOptions" :key="opt.value" :value="opt.value" :label="opt.label" />
        </el-select>
      </label>
      <div class="map-grid" aria-label="手柄按键映射">
        <div v-for="item in mappings" :key="`p-${item.direction}`" class="map-row" :class="{ 'is-capture': isCapturing('gamepad', item.direction) }">
          <span>{{ item.label }}</span>
          <kbd>{{ item.padText }}</kbd>
          <el-button size="small" :disabled="padBindLocked" @click="captureGamepad(item.direction)">设置</el-button>
        </div>
      </div>
      <p class="note" role="status" aria-live="polite">{{ gamepadMessage }}</p>
      <p class="note">手柄需接在打开此网页的电脑上。按住运行、松开停止；断开手柄会请求停止。</p>
    </div>

    <div class="manual-pad" aria-label="方向控制">
      <button
        type="button" class="pad-btn manual-front" :class="{ 'is-held': isHeld('front') }"
        :disabled="directionalDisabled('front')"
        @pointerdown="onPadPointerDown('front', $event)" @pointerup="onPadPointerEnd('front', $event)"
        @pointercancel="onPadPointerEnd('front', $event)" @lostpointercapture="onPadPointerEnd('front', $event)"
        @keydown="onPadKeyDown('front', $event)" @keyup="onPadKeyUp('front', $event)" @blur="onPadBlur('front', $event)"
        @contextmenu.prevent
      >↑<span>前进</span></button>
      <button
        type="button" class="pad-btn manual-left" :class="{ 'is-held': isHeld('left') }"
        :disabled="directionalDisabled('left')"
        @pointerdown="onPadPointerDown('left', $event)" @pointerup="onPadPointerEnd('left', $event)"
        @pointercancel="onPadPointerEnd('left', $event)" @lostpointercapture="onPadPointerEnd('left', $event)"
        @keydown="onPadKeyDown('left', $event)" @keyup="onPadKeyUp('left', $event)" @blur="onPadBlur('left', $event)"
        @contextmenu.prevent
      >↶<span>原地左转</span></button>
      <button type="button" class="pad-btn manual-stop" @click="manualStop">停止</button>
      <button
        type="button" class="pad-btn manual-right" :class="{ 'is-held': isHeld('right') }"
        :disabled="directionalDisabled('right')"
        @pointerdown="onPadPointerDown('right', $event)" @pointerup="onPadPointerEnd('right', $event)"
        @pointercancel="onPadPointerEnd('right', $event)" @lostpointercapture="onPadPointerEnd('right', $event)"
        @keydown="onPadKeyDown('right', $event)" @keyup="onPadKeyUp('right', $event)" @blur="onPadBlur('right', $event)"
        @contextmenu.prevent
      >↷<span>原地右转</span></button>
      <button
        type="button" class="pad-btn manual-behind" :class="{ 'is-held': isHeld('behind') }"
        :disabled="directionalDisabled('behind')"
        @pointerdown="onPadPointerDown('behind', $event)" @pointerup="onPadPointerEnd('behind', $event)"
        @pointercancel="onPadPointerEnd('behind', $event)" @lostpointercapture="onPadPointerEnd('behind', $event)"
        @keydown="onPadKeyDown('behind', $event)" @keyup="onPadKeyUp('behind', $event)" @blur="onPadBlur('behind', $event)"
        @contextmenu.prevent
      >↓<span>后退</span></button>
    </div>

    <p class="note" :class="{ 'is-blocked': blocked }" role="status" aria-live="polite">{{ activeNote }}</p>
    <p class="note">速度沿用底盘设置；自有接口暂不支持调速。</p>

    <details class="manual-details">
      <summary>操作与反馈说明</summary>
      <p class="note">断网、页面失焦或持续信号中断时请求停止；后端在心跳中断约1.5秒后请求停止。手动转向不会自动停在指定角度。</p>
      <p class="note" role="status">{{ rotationNote }}</p>
    </details>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.title { display: inline-flex; align-items: center; gap: 6px; }
.title h2 { margin: 0; font-size: 15px; }
.note { font-size: 12.5px; line-height: 1.7; color: var(--el-text-color-secondary); margin: 4px 0 8px; }
.note.is-blocked { color: var(--el-color-danger); }
.check-line { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0; font-size: 13px; }
.manual-source { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px 12px 10px; margin: 8px 0; }
.manual-source legend { padding: 0 6px; color: var(--el-text-color-secondary); font-size: 11.5px; }
.source-group { width: 100%; display: flex; }
.source-group :deep(.el-radio-button) { flex: 1; }
.source-group :deep(.el-radio-button__inner) { width: 100%; }
.input-settings { margin: 8px 0; }
.map-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.map-row {
  display: grid; grid-template-columns: minmax(38px, 1fr) auto auto; align-items: center;
  gap: 6px; padding: 5px 7px; border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px; font-size: 12px;
}
.map-row.is-capture { border-color: var(--el-color-primary); }
.map-row kbd {
  min-width: 42px; padding: 3px 6px; border: 1px solid var(--el-border-color);
  border-radius: 5px; background: var(--el-fill-color-light); color: var(--el-text-color-primary);
  text-align: center; font: inherit; font-size: 11.5px;
}
.pad-device { display: flex; flex-direction: column; gap: 4px; margin: 6px 0; font-size: 12px; color: var(--el-text-color-secondary); }
.pad-select { width: 100%; }
.manual-pad {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
  max-width: 300px; margin: 16px auto 10px;
}
.pad-btn {
  touch-action: none; user-select: none; -webkit-user-select: none; min-height: 62px;
  padding: 8px 3px; margin: 0; border-radius: 10px; border: 1px solid var(--el-border-color);
  background: var(--el-fill-color-light); color: var(--el-text-color-primary);
  font-size: 20px; line-height: 1.25; cursor: pointer; display: flex;
  flex-direction: column; align-items: center; justify-content: center;
}
.pad-btn span { display: block; font-size: 11px; margin-top: 2px; color: var(--el-text-color-secondary); }
.pad-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.pad-btn.is-held { background: var(--el-color-primary); color: #fff; border-color: var(--el-color-primary); }
.pad-btn.is-held span { color: #fff; }
.manual-front { grid-column: 2; grid-row: 1; }
.manual-left { grid-column: 1; grid-row: 2; }
.manual-stop {
  grid-column: 2; grid-row: 2; background: var(--el-color-danger); color: #fff;
  border-color: var(--el-color-danger); font-size: 14px;
}
.manual-right { grid-column: 3; grid-row: 2; }
.manual-behind { grid-column: 2; grid-row: 3; }
.manual-details summary { cursor: pointer; padding: 6px 0; font-size: 12.5px; color: var(--el-color-primary); }
@media (max-width: 700px) { .map-grid { grid-template-columns: 1fr; } }
</style>
