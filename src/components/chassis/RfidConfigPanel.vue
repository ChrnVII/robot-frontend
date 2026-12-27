<script setup>
// RFID 卡片配置：卡号 → 位置名称 / 用途 / 对应过道；保存到机器人 9101（不写入 RFID 卡）。
// 已保存列表点击行或“编辑”回填（原 app.js 表单与表格逻辑）。
import { Collection } from '@element-plus/icons-vue'
import { useChassisRfid } from '@/composables/useChassisRfid'

const {
  purposes, aisles, locations, locationsReady, locationsLoaded, sortedLocations,
  settingsMessage, saving, form,
  loadLocations, saveLocation, editCard, selectCard
} = useChassisRfid()

function purposeText(row) {
  return purposes[row.purpose] || '未设置'
}
function aisleText(row) {
  return aisles[String(row.aisle ?? '')] || '未设置'
}
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <span class="title"><el-icon><Collection /></el-icon><h2>RFID 卡片配置</h2></span>
        <el-tag :type="locationsReady ? 'info' : (locationsLoaded ? 'danger' : 'info')" effect="plain">
          {{ !locationsLoaded ? '读取中' : (locationsReady ? `已配置 ${locations.length} 张卡` : '配置读取失败') }}
        </el-tag>
      </div>
    </template>

    <p class="note">
      名称、用途和过道只用于识别位置；转向与掉头由任务中的步骤决定。配置保存在机器人上，不写入 RFID 卡。
    </p>

    <div class="rfid-grid">
      <el-form label-position="top" class="rfid-form" @submit.prevent="saveLocation">
        <div class="form-row">
          <el-form-item label="RFID 卡号">
            <el-input
              v-model="form.id" placeholder="例如 3" :disabled="saving"
              inputmode="numeric" @input="selectCard"
            />
          </el-form-item>
          <el-form-item label="位置名称">
            <el-input
              v-model="form.name" maxlength="100" placeholder="可不填，例如第1过道路口" :disabled="saving"
            />
          </el-form-item>
        </div>
        <div class="form-row">
          <el-form-item label="卡片用途">
            <el-select v-model="form.purpose" :disabled="saving">
              <el-option v-for="(label, value) in purposes" :key="value" :value="value" :label="label" />
            </el-select>
          </el-form-item>
          <el-form-item label="对应过道">
            <el-select v-model="form.aisle" :disabled="saving">
              <el-option v-for="(label, value) in aisles" :key="value" :value="value" :label="label" />
            </el-select>
          </el-form-item>
        </div>
        <div class="btn-row">
          <el-button type="primary" native-type="submit" :loading="saving" :disabled="!locationsReady || saving">
            保存卡片配置
          </el-button>
          <el-button :disabled="saving" @click="loadLocations">重新读取</el-button>
        </div>
      </el-form>

      <div class="table-wrap">
        <p class="table-caption">已保存的卡片 · 点击编辑可回填</p>
        <el-table
          :data="sortedLocations" size="small" :max-height="260"
          :empty-text="locationsReady ? '暂无卡片配置，可在左侧添加。' : '配置暂不可用，请刷新重试。'"
          @row-click="editCard"
        >
          <el-table-column prop="id" label="卡号" width="70" />
          <el-table-column prop="name" label="位置名称">
            <template #default="{ row }">{{ row.name || '未设置' }}</template>
          </el-table-column>
          <el-table-column label="用途 / 过道" min-width="130">
            <template #default="{ row }">{{ purposeText(row) }} / {{ aisleText(row) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="68" align="center">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click.stop="editCard(row)">编辑</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>
    <p class="note" role="status">{{ settingsMessage }}</p>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.title { display: inline-flex; align-items: center; gap: 6px; }
.title h2 { margin: 0; font-size: 15px; }
.note { font-size: 12.5px; line-height: 1.7; color: var(--el-text-color-secondary); margin: 4px 0 10px; }
.rfid-grid { display: flex; flex-direction: column; gap: 12px; }
.form-row { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr); gap: 10px; }
.rfid-form :deep(.el-form-item) { margin-bottom: 10px; }
.rfid-form :deep(.el-select) { width: 100%; }
.btn-row { display: flex; gap: 8px; flex-wrap: wrap; }
.table-caption { font-size: 11.5px; color: var(--el-text-color-secondary); margin: 0 0 6px; }
.table-wrap { min-width: 0; }
.table-wrap :deep(.el-table__row) { cursor: pointer; }
@media (max-width: 640px) { .form-row { grid-template-columns: 1fr; } }
</style>
