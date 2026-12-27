<script setup>
// 最近读卡信息：卡片用途 / 对应过道 / 磁条状态位 + 读卡提示原文。
import { useChassisRfid } from '@/composables/useChassisRfid'

const {
  lastCard, lastCardPurpose, lastCardAisle, magStateText, rfidMessage
} = useChassisRfid()
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <h2>最近读卡信息</h2>
        <el-tag v-if="lastCard !== null" type="info" effect="plain">{{ lastCard }} 号卡</el-tag>
      </div>
    </template>
    <div class="location-list">
      <div><span>卡片用途</span><strong>{{ lastCardPurpose }}</strong></div>
      <div><span>对应过道</span><strong>{{ lastCardAisle }}</strong></div>
      <div><span>磁条相关状态位</span><strong>{{ magStateText }}</strong></div>
    </div>
    <p class="note" role="status">{{ rfidMessage }}</p>
    <p class="note hint">离卡后保留最近卡号，不代表当前仍在该位置。isMag 状态位仅供参考，尚不能据此判定是否在轨。</p>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.head-row h2 { margin: 0; font-size: 15px; }
.location-list { display: flex; flex-direction: column; }
.location-list > div {
  display: flex; justify-content: space-between; gap: 12px; padding: 8px 0;
  border-bottom: 1px solid var(--el-border-color-lighter); font-size: 12.5px;
}
.location-list span { color: var(--el-text-color-secondary); }
.location-list strong { font-weight: 500; text-align: right; }
.note { font-size: 12.5px; line-height: 1.7; color: var(--el-text-color-secondary); margin: 8px 0 0; }
.hint { font-size: 11.5px; }
</style>
