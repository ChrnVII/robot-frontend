<script setup>
// 运行概览：运行状态 / 最近 RFID 卡号 / 急停 / 障碍 + 速度、故障码、异常说明 + 停止机器人。
// 原页 app.js 的 renderRunState/renderSafetyStatus 与停止命令逻辑；文案保持原文。
import { Odometer } from '@element-plus/icons-vue'
import { useChassisStatus } from '@/composables/useChassisStatus'
import { useChassisRfid } from '@/composables/useChassisRfid'
import { useChassisManual } from '@/composables/useChassisManual'

const { release: releaseManual } = useChassisManual()
function handleStopRobot() {
  // 原页：顶部“停止机器人”同时释放按住中的手动会话（若有）
  releaseManual()
  stopRobot()
}

const {
  stopping, stopMessage, stopState,
  runState, emergency, obstacle, fault, faultCode, speedText, stopRobot
} = useChassisStatus()
const { lastCard, lastCardName } = useChassisRfid()
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <span class="title"><el-icon><Odometer /></el-icon><h2>运行概览</h2></span>
        <span class="meta">底盘反馈驱动 · 2 秒刷新</span>
      </div>
    </template>

    <div class="metric-grid">
      <div class="metric">
        <span>运行状态</span>
        <el-tag :type="runState.tone" effect="plain">{{ runState.text }}</el-tag>
        <small>{{ runState.message }}</small>
      </div>
      <div class="metric">
        <span>最近读到的 RFID 卡号</span>
        <strong class="mono">{{ lastCard ?? '—' }}</strong>
        <small>{{ lastCardName }}</small>
      </div>
      <div class="metric">
        <span>急停状态</span>
        <el-tag :type="emergency.tone" effect="plain">{{ emergency.text }}</el-tag>
        <small>来自底盘反馈</small>
      </div>
      <div class="metric">
        <span>障碍反馈</span>
        <el-tag :type="obstacle.tone" effect="plain">{{ obstacle.text }}</el-tag>
        <small>有障碍信号时禁止启动</small>
      </div>
    </div>

    <div class="strip">
      <div>
        <span>速度原始值</span>
        <strong>{{ speedText }}</strong>
        <small>单位与档位关系待确认</small>
      </div>
      <div>
        <span>故障码</span>
        <strong>{{ faultCode }}</strong>
      </div>
      <div class="wide">
        <span>异常 / 启动限制</span>
        <strong :class="`tone-${fault.tone}`">{{ fault.text }}</strong>
      </div>
    </div>

    <div class="stop-row">
      <div class="control-help">
        <p>同一局域网内可直接访问控制与配置功能。</p>
        <p>软件停止不能代替车身实体急停。</p>
      </div>
      <el-button type="danger" size="large" :loading="stopping" @click="handleStopRobot">停止机器人</el-button>
    </div>
    <p v-if="stopMessage" class="note" :class="stopState" role="status" aria-live="polite">{{ stopMessage }}</p>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.title { display: inline-flex; align-items: center; gap: 6px; }
.title h2 { margin: 0; font-size: 15px; }
.meta { color: var(--el-text-color-secondary); font-size: 12.5px; }
.metric-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.metric {
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 10px 12px;
  display: flex; flex-direction: column; gap: 6px; align-items: flex-start;
}
.metric > span { font-size: 12px; color: var(--el-text-color-secondary); }
.metric small { color: var(--el-text-color-secondary); font-size: 12px; }
.mono { font-family: var(--app-font-mono, ui-monospace, monospace); font-size: 20px; }
.strip {
  display: flex; flex-wrap: wrap; gap: 18px; margin-top: 12px; font-size: 13px;
  padding-top: 12px; border-top: 1px solid var(--el-border-color-lighter);
}
.strip div { display: flex; flex-direction: column; gap: 3px; }
.strip span { color: var(--el-text-color-secondary); font-size: 12px; }
.strip small { color: var(--el-text-color-secondary); font-size: 11px; }
.strip .wide { flex: 1; min-width: 220px; }
.tone-danger { color: var(--el-color-danger); }
.tone-warning { color: var(--el-color-warning); }
.tone-success { color: var(--el-color-success); }
.stop-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; }
.control-help { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
.control-help p { margin: 2px 0; }
.note { font-size: 13px; margin: 8px 0 0; color: var(--el-text-color-regular); }
.note.error, .note.unknown { color: var(--el-color-danger); }
.note.accepted { color: var(--el-color-success); }
@media (max-width: 900px) { .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
