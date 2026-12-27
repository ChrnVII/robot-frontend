<script setup>
// 底盘状态横幅：读取失败 / 状态过期 / 连接异常时提示（3.5s 新鲜度与页面徽标一致）。
import { useChassisStatus } from '@/composables/useChassisStatus'

const { status, statusError, statusFresh, connectionState } = useChassisStatus()
</script>

<template>
  <div v-if="statusError || (status && !statusFresh) || (statusFresh && connectionState.tone === 'danger')" class="status-banner">
    <el-alert
      v-if="statusError"
      :title="`底盘状态读取失败，正在重试：${statusError}`"
      type="warning" :closable="false" show-icon
    />
    <el-alert
      v-else-if="status && !statusFresh"
      title="底盘状态已过期，控制按钮暂不可用"
      type="warning" :closable="false" show-icon
    />
    <el-alert
      v-else-if="statusFresh && connectionState.tone === 'danger'"
      :title="`${connectionState.text}：请检查底盘电源、网络与 9101 服务`"
      type="error" :closable="false" show-icon
    />
  </div>
</template>

<style scoped>
.status-banner { display: flex; flex-direction: column; gap: 8px; }
</style>
