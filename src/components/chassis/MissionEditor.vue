<script setup>
// 任务编排：按卡号安排巡检顺序（到卡动作：直行/左转90°/右转90°/原地180°），
// 草稿存浏览器、开始前现场确认、就绪判定、执行进度与状态（原 mission.js 移植）。
import { Bottom, Delete, Plus, Top } from '@element-plus/icons-vue'
import { useChassisMission } from '@/composables/useChassisMission'

const {
  STEP_LABELS, steps, missionReady, missionMessage, busy, editable,
  missionView, missionReadinessText, missionStartDisabled,
  markEdited, addStep, removeStep, moveStep, startMission, stopMission
} = useChassisMission()
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <h2>任务编排</h2>
        <el-tag type="info" effect="plain">按行执行</el-tag>
      </div>
    </template>

    <p class="note">
      到目标卡后执行直行、左转90°、右转90°或原地左掉头180°。转完后前往下一行的卡；最后一行动作结束后停车。
    </p>

    <div class="mission-rows" aria-label="任务步骤">
      <div
        v-for="(row, index) in steps" :key="index"
        class="mission-row" :class="{ 'is-current': missionView.currentRowIndex === index }"
      >
        <span class="mission-number">第 {{ index + 1 }} 步</span>
        <label class="field">
          <span>到几号卡</span>
          <el-input
            v-model="row.cardno" :disabled="!editable"
            inputmode="numeric" placeholder="1–998" class="card-input"
            :aria-label="`第${index + 1}步卡号`" @input="markEdited"
          />
        </label>
        <label class="field">
          <span>到卡后动作</span>
          <el-select
            v-model="row.action" :disabled="!editable" class="action-select"
            :aria-label="`第${index + 1}步动作`" @change="markEdited"
          >
            <el-option v-for="(label, value) in STEP_LABELS" :key="value" :value="value" :label="label" />
          </el-select>
        </label>
        <div class="row-actions">
          <el-button
            size="small" text :icon="Top" :disabled="!editable || index === 0"
            title="上移" aria-label="上移" @click="moveStep(index, -1)"
          />
          <el-button
            size="small" text :icon="Bottom" :disabled="!editable || index === steps.length - 1"
            title="下移" aria-label="下移" @click="moveStep(index, 1)"
          />
          <el-button
            size="small" text type="danger" :icon="Delete" :disabled="!editable"
            :aria-label="`删除第${index + 1}步`" @click="removeStep(index)"
          />
        </div>
      </div>
      <p v-if="!steps.length" class="note">尚未添加任务步骤，请点击下方“增加一步”。</p>
    </div>

    <el-button :icon="Plus" :disabled="!editable || steps.length >= 50" @click="addStep">增加一步</el-button>

    <div class="route-preview">
      <span class="detail-title">本次路线预览</span>
      <p>{{ missionView.previewText }}</p>
    </div>
    <p class="note">{{ missionView.calibration }}</p>

    <label class="check-line">
      <el-checkbox v-model="missionReady" />
      <span>机器人已停稳，位于首张目标卡之前且车头朝向该卡；最近卡号与第一步不同，磁条、卡位及转向空间已核对，现场有人看护。</span>
    </label>
    <div class="btn-row">
      <el-button type="primary" :disabled="missionStartDisabled" :loading="busy" @click="startMission">
        开始执行任务
      </el-button>
      <el-button type="danger" plain @click="stopMission">停止任务</el-button>
    </div>
    <p class="note" role="status">{{ missionReadinessText }}</p>

    <div class="execution-box">
      <div class="execution-metrics">
        <div><span>执行进度</span><strong>{{ missionView.progress }}</strong></div>
        <div><span>本步目标</span><strong>{{ missionView.target }}</strong></div>
        <div><span>到卡动作</span><strong>{{ missionView.action }}</strong></div>
      </div>
      <p class="note" role="status" aria-live="polite">{{ missionView.stateText }}</p>
      <p v-if="missionMessage" class="note" role="status" aria-live="polite">{{ missionMessage }}</p>
    </div>
    <p class="note hint">
      草稿保存在当前浏览器，开始时提交。沿已铺磁条行驶，{{ missionView.travelLimit }}；到卡动作随本次任务确定。
    </p>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.head-row h2 { margin: 0; font-size: 15px; }
.note { font-size: 12.5px; line-height: 1.7; color: var(--el-text-color-secondary); margin: 4px 0 8px; }
.hint { margin-top: 10px; }
.mission-rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
.mission-row {
  display: grid; grid-template-columns: 52px minmax(86px, 1fr) minmax(120px, 1.2fr) auto;
  gap: 8px; align-items: end;
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 8px 10px;
  background: var(--el-fill-color-lighter);
}
.mission-row.is-current { border-color: var(--el-color-primary); }
.mission-number { font-size: 12px; color: var(--el-text-color-secondary); padding-bottom: 8px; }
.field { display: flex; flex-direction: column; gap: 3px; min-width: 0; margin: 0; }
.field > span { font-size: 11px; color: var(--el-text-color-secondary); }
.card-input, .action-select { width: 100%; }
.row-actions { display: flex; align-items: center; gap: 0; padding-bottom: 2px; }
.row-actions :deep(.el-button + .el-button) { margin-left: 0; }
.route-preview {
  background: var(--el-fill-color-light); border-left: 3px solid var(--el-color-primary);
  border-radius: 5px; padding: 8px 12px; margin: 10px 0 6px;
}
.detail-title { font-size: 11.5px; color: var(--el-text-color-secondary); }
.route-preview p { font-size: 12.5px; line-height: 1.8; margin: 2px 0 0; }
.check-line { display: flex; align-items: flex-start; gap: 8px; margin: 10px 0; font-size: 13px; }
.btn-row { display: flex; gap: 10px; margin-top: 6px; flex-wrap: wrap; }
.execution-box { border-top: 1px solid var(--el-border-color-lighter); margin-top: 12px; padding-top: 10px; }
.execution-metrics { display: grid; grid-template-columns: 1fr 1fr 1.3fr; gap: 10px; margin-bottom: 8px; }
.execution-metrics span { display: block; font-size: 11.5px; color: var(--el-text-color-secondary); margin-bottom: 3px; }
.execution-metrics strong { font-weight: 500; font-size: 13.5px; }
@media (max-width: 700px) {
  .mission-row { grid-template-columns: 46px minmax(70px, 1fr) minmax(96px, 1.1fr); }
  .row-actions { grid-column: 1 / -1; justify-content: flex-end; }
}
</style>
