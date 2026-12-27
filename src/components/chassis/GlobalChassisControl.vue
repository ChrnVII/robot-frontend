<script setup>
// 应用级底盘控制坞。输入监听与手动会话由 App.vue 唯一持有，
// 这个组件在路由切换时保持挂载，给操作员持续提供状态与停止入口。
import { computed, ref } from 'vue'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Close, Operation } from '@element-plus/icons-vue'
import { useChassisManual } from '@/composables/useChassisManual'
import { useChassisStatus } from '@/composables/useChassisStatus'

const manual = useChassisManual()
const chassis = useChassisStatus()
const expanded = ref(false)

const selectedPadIndex = computed(() => manual.currentPad.value ? String(manual.currentPad.value.index) : '')
const padOptions = computed(() => manual.gamepadOptions.value.map(option => ({
  value: String(option.index), label: option.label
})))
const state = computed(() => {
  if (manual.holdActive.value) {
    const direction = manual.directionLabels[manual.holdDirection.value] || '运动'
    return { text: `正在${direction}`, tone: 'moving' }
  }
  if (manual.releasePending.value) return { text: '正在确认停止', tone: 'warning' }
  if (manual.blocked.value) return { text: '控制结果待核实', tone: 'danger' }
  if (!chassis.statusFresh.value) return { text: '底盘状态过期', tone: 'warning' }
  if (!manual.manualReady.value) return { text: '待现场确认', tone: 'warning' }
  if (!manual.canStart.value) return { text: '当前不可移动', tone: 'warning' }
  return { text: '手动控制就绪', tone: 'ready' }
})

function onReadyChange() {
  manual.onReadyChange()
}

function isHeld(direction) {
  return manual.holdActive.value && manual.holdSource.value === 'page' && manual.holdDirection.value === direction
}
</script>

<template>
  <aside class="control-dock" :class="{ 'is-expanded': expanded }" aria-label="全局底盘手动控制">
    <section v-if="expanded" class="dock-panel" aria-label="底盘手动控制面板">
      <header class="dock-head">
        <div class="dock-title">
          <span class="dock-icon"><el-icon><Operation /></el-icon></span>
          <div>
            <strong>底盘手动控制</strong>
            <small>跨页面保持可用 · 松开即停止</small>
          </div>
        </div>
        <el-button text circle :icon="Close" aria-label="收起底盘控制" @click="expanded = false" />
      </header>

      <div class="dock-status" :class="`tone-${state.tone}`" role="status" aria-live="polite">
        <span class="status-dot" aria-hidden="true" />
        <strong>{{ state.text }}</strong>
        <span class="status-divider">·</span>
        <span>{{ chassis.connectionState.value.text }}</span>
      </div>

      <label class="confirm-line">
        <el-checkbox v-model="manual.manualReady.value" @change="onReadyChange" />
        <span>已确认周围空间安全、无自动任务，现场可使用实体急停</span>
      </label>

      <fieldset class="source-fieldset">
        <legend>控制来源</legend>
        <el-radio-group
          :model-value="manual.inputSource.value"
          :disabled="manual.sourcesLocked.value"
          size="small"
          @update:model-value="manual.setSource"
        >
          <el-radio-button value="page">面板</el-radio-button>
          <el-radio-button value="keyboard">键盘</el-radio-button>
          <el-radio-button value="gamepad">手柄</el-radio-button>
        </el-radio-group>
      </fieldset>

      <div v-if="manual.inputSource.value === 'gamepad'" class="pad-state">
        <el-select
          :model-value="selectedPadIndex"
          :disabled="manual.holdActive.value || manual.releasePending.value || !padOptions.length"
          size="small"
          placeholder="选择本机手柄"
          aria-label="选择本机 USB 手柄"
          @update:model-value="manual.selectGamepad"
        >
          <el-option v-for="option in padOptions" :key="option.value" :value="option.value" :label="option.label" />
        </el-select>
        <span :class="{ 'is-ready': manual.currentPadReady.value }">
          {{ manual.currentPadReady.value ? '四方向已绑定' : manual.gamepadMessage.value }}
        </span>
      </div>

      <div class="dock-pad" aria-label="按住方向移动">
        <button
          class="direction direction-up" type="button" :disabled="manual.directionalDisabled('front')"
          :class="{ 'is-held': isHeld('front') }" aria-label="按住前进"
          @pointerdown="manual.onPadPointerDown('front', $event)" @pointerup="manual.onPadPointerEnd('front', $event)"
          @pointercancel="manual.onPadPointerEnd('front', $event)" @lostpointercapture="manual.onPadPointerEnd('front', $event)"
          @keydown="manual.onPadKeyDown('front', $event)" @keyup="manual.onPadKeyUp('front', $event)" @blur="manual.onPadBlur('front', $event)"
          @contextmenu.prevent
        ><el-icon><ArrowUp /></el-icon><span>前进</span></button>
        <button
          class="direction direction-left" type="button" :disabled="manual.directionalDisabled('left')"
          :class="{ 'is-held': isHeld('left') }" aria-label="按住左转"
          @pointerdown="manual.onPadPointerDown('left', $event)" @pointerup="manual.onPadPointerEnd('left', $event)"
          @pointercancel="manual.onPadPointerEnd('left', $event)" @lostpointercapture="manual.onPadPointerEnd('left', $event)"
          @keydown="manual.onPadKeyDown('left', $event)" @keyup="manual.onPadKeyUp('left', $event)" @blur="manual.onPadBlur('left', $event)"
          @contextmenu.prevent
        ><el-icon><ArrowLeft /></el-icon><span>左转</span></button>
        <button class="direction direction-stop" type="button" aria-label="停止底盘" @click="manual.manualStop">停</button>
        <button
          class="direction direction-right" type="button" :disabled="manual.directionalDisabled('right')"
          :class="{ 'is-held': isHeld('right') }" aria-label="按住右转"
          @pointerdown="manual.onPadPointerDown('right', $event)" @pointerup="manual.onPadPointerEnd('right', $event)"
          @pointercancel="manual.onPadPointerEnd('right', $event)" @lostpointercapture="manual.onPadPointerEnd('right', $event)"
          @keydown="manual.onPadKeyDown('right', $event)" @keyup="manual.onPadKeyUp('right', $event)" @blur="manual.onPadBlur('right', $event)"
          @contextmenu.prevent
        ><el-icon><ArrowRight /></el-icon><span>右转</span></button>
        <button
          class="direction direction-down" type="button" :disabled="manual.directionalDisabled('behind')"
          :class="{ 'is-held': isHeld('behind') }" aria-label="按住后退"
          @pointerdown="manual.onPadPointerDown('behind', $event)" @pointerup="manual.onPadPointerEnd('behind', $event)"
          @pointercancel="manual.onPadPointerEnd('behind', $event)" @lostpointercapture="manual.onPadPointerEnd('behind', $event)"
          @keydown="manual.onPadKeyDown('behind', $event)" @keyup="manual.onPadKeyUp('behind', $event)" @blur="manual.onPadBlur('behind', $event)"
          @contextmenu.prevent
        ><el-icon><ArrowDown /></el-icon><span>后退</span></button>
      </div>

      <p class="dock-note" :class="{ 'is-danger': manual.blocked.value }">{{ manual.activeNote.value }}</p>
      <p v-if="manual.inputSource.value === 'keyboard'" class="dock-hint">
        键盘模式已启用，可在其他页面使用方向键。输入框聚焦时不会触发移动。
      </p>
      <p v-else-if="manual.inputSource.value === 'gamepad'" class="dock-hint">
        手柄需连接在打开网页的电脑上。路由切换不会断开控制服务。
      </p>
    </section>

    <div class="dock-launch-row">
      <el-button
        class="quick-stop" type="danger" :loading="manual.releasePending.value"
        @click="manual.manualStop"
      >立即停止</el-button>
      <button
        class="dock-launch" :class="[`tone-${state.tone}`, { 'is-moving': manual.holdActive.value }]"
        type="button" :aria-expanded="expanded" @click="expanded = !expanded"
      >
        <span class="launch-dot" aria-hidden="true" />
        <span class="launch-title">底盘控制</span>
        <span class="launch-state">{{ state.text }}</span>
        <el-icon class="launch-chevron"><ArrowUp v-if="expanded" /><ArrowDown v-else /></el-icon>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.control-dock {
  position: fixed;
  z-index: 40;
  right: 22px;
  bottom: 18px;
  width: min(348px, calc(100vw - 28px));
  color: var(--app-text);
  font-size: 12px;
}
.dock-launch-row { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.dock-launch {
  min-width: 208px;
  height: 46px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--app-border-strong);
  border-radius: 13px;
  background: var(--app-surface);
  color: var(--app-text);
  box-shadow: var(--app-shadow-lg);
  cursor: pointer;
}
.dock-launch.tone-moving { border-color: var(--app-primary); }
.dock-launch.tone-danger { border-color: var(--app-danger); }
.dock-launch.tone-warning { border-color: var(--app-warning); }
.launch-dot, .status-dot {
  flex: 0 0 9px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--app-text-muted);
}
.tone-ready .launch-dot, .tone-ready .status-dot { background: var(--app-success); }
.tone-moving .launch-dot, .tone-moving .status-dot { background: var(--app-primary); }
.tone-warning .launch-dot, .tone-warning .status-dot { background: var(--app-warning); }
.tone-danger .launch-dot, .tone-danger .status-dot { background: var(--app-danger); }
.is-moving .launch-dot { animation: pulse 1.2s ease-in-out infinite; }
.launch-title { font-weight: 650; white-space: nowrap; }
.launch-state { flex: 1; min-width: 0; overflow: hidden; color: var(--app-text-secondary); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.launch-chevron { color: var(--app-text-muted); }
.quick-stop { flex: 0 0 auto; min-height: 42px; box-shadow: var(--app-shadow); }
.dock-panel {
  margin-bottom: 9px;
  padding: 14px;
  border: 1px solid var(--app-border);
  border-radius: 14px;
  background: var(--app-surface);
  box-shadow: var(--app-shadow-lg);
}
.dock-head, .dock-title { display: flex; align-items: center; }
.dock-head { justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.dock-title { min-width: 0; gap: 9px; }
.dock-icon { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--el-color-primary-light-9); color: var(--app-primary); font-size: 17px; }
.dock-title strong, .dock-title small { display: block; }
.dock-title strong { font-size: 13px; }
.dock-title small { color: var(--app-text-muted); font-size: 11px; }
.dock-status { min-height: 34px; padding: 7px 9px; display: flex; align-items: center; gap: 7px; border-radius: 8px; background: var(--app-surface-2); }
.dock-status strong { font-weight: 600; }
.dock-status > span:last-child { color: var(--app-text-secondary); }
.status-divider { color: var(--app-text-muted); }
.confirm-line { display: flex; align-items: flex-start; gap: 6px; margin: 10px 0 8px; line-height: 1.45; }
.confirm-line :deep(.el-checkbox) { height: auto; margin-top: 1px; }
.source-fieldset { min-width: 0; padding: 5px 8px 7px; margin: 8px 0; border: 1px solid var(--app-border); border-radius: 8px; }
.source-fieldset legend { padding: 0 4px; color: var(--app-text-muted); font-size: 11px; }
.source-fieldset :deep(.el-radio-group) { display: flex; width: 100%; }
.source-fieldset :deep(.el-radio-button) { flex: 1; }
.source-fieldset :deep(.el-radio-button__inner) { width: 100%; }
.pad-state { display: grid; gap: 5px; margin: 8px 0; color: var(--app-text-secondary); font-size: 11px; }
.pad-state .is-ready { color: var(--app-success); }
.dock-pad { width: 174px; height: 150px; margin: 10px auto 6px; display: grid; grid-template: repeat(3, 1fr) / repeat(3, 1fr); gap: 6px; }
.direction { min-width: 0; touch-action: none; user-select: none; border: 1px solid var(--app-border-strong); border-radius: 9px; background: var(--app-surface-2); color: var(--app-text); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0; cursor: pointer; }
.direction .el-icon { font-size: 16px; }
.direction span { color: var(--app-text-secondary); font-size: 10px; }
.direction:disabled { opacity: .42; cursor: not-allowed; }
.direction.is-held { background: var(--app-primary); border-color: var(--app-primary); color: #fff; }
.direction.is-held span { color: #fff; }
.direction-up { grid-area: 1 / 2; }
.direction-left { grid-area: 2 / 1; }
.direction-stop { grid-area: 2 / 2; border-color: var(--app-danger); background: var(--app-danger); color: #fff; font-weight: 700; }
.direction-right { grid-area: 2 / 3; }
.direction-down { grid-area: 3 / 2; }
.dock-note, .dock-hint { margin: 4px 0 0; line-height: 1.5; color: var(--app-text-secondary); }
.dock-note.is-danger { color: var(--app-danger); }
.dock-hint { color: var(--app-text-muted); font-size: 11px; }
@keyframes pulse { 50% { opacity: .45; } }
@media (max-width: 700px) {
  .control-dock { right: 10px; bottom: 10px; width: min(348px, calc(100vw - 20px)); }
  .dock-launch { min-width: 0; flex: 1; }
  .quick-stop { padding-inline: 10px; }
}
@media (prefers-reduced-motion: reduce) { .is-moving .launch-dot { animation: none; } }
</style>
