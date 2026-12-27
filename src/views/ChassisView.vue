<script setup>
// 底盘巡检（9101 控制台融合版）：全部接口走平台代理 /api/v1/chassis/*，浏览器不直连 9101。
// 原页是单文件常驻脚本；这里拆成 composable + 卡片组件，保留全部安全行为（现场确认、3.5s 状态新鲜度、
// 手动按住/心跳/失焦立即停止、停止机器人原文提示、9101 错误原样展示），并跟随系统亮/暗主题。
import { onBeforeUnmount, onMounted } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import ChassisStatusBanner from '@/components/chassis/ChassisStatusBanner.vue'
import OverviewPanel from '@/components/chassis/OverviewPanel.vue'
import HouseMissionPanel from '@/components/chassis/HouseMissionPanel.vue'
import MissionEditor from '@/components/chassis/MissionEditor.vue'
import ManualControlPanel from '@/components/chassis/ManualControlPanel.vue'
import LastCardCard from '@/components/chassis/LastCardCard.vue'
import RfidConfigPanel from '@/components/chassis/RfidConfigPanel.vue'
import CatalogPanel from '@/components/chassis/CatalogPanel.vue'
import { useChassisStatus } from '@/composables/useChassisStatus'
import { useChassisTimedTurn } from '@/composables/useChassisTimedTurn'
import { useChassisManual } from '@/composables/useChassisManual'
import { useChassisRfid } from '@/composables/useChassisRfid'
import { useChassisMission } from '@/composables/useChassisMission'
import { useChassisCatalog } from '@/composables/useChassisCatalog'

const { connectionState, updatedText, start: startStatus, stop: stopStatus } = useChassisStatus()
const { start: startTimed, stop: stopTimed } = useChassisTimedTurn()
const manual = useChassisManual()
const rfid = useChassisRfid()
const mission = useChassisMission()
const catalog = useChassisCatalog()

onMounted(() => {
  startStatus()
  startTimed()
  manual.start()
  mission.start()
  catalog.start()
  void rfid.loadLocations()
})

onBeforeUnmount(() => {
  // 离开页面：停手动会话（keepalive stop）、清所有轮询/定时器/手柄监听
  manual.stop()
  stopTimed()
  stopStatus()
  mission.stop()
})
</script>

<template>
  <div class="chassis-page">
    <PageHeader
      title="底盘巡检"
      description="底盘控制台（9101 服务经平台代理）：运行概览、全鸡舍巡检、任务编排、手动控制、RFID 与配置"
      :status-text="connectionState.text"
      :status-type="connectionState.tone"
      :updated-at="updatedText"
    />

    <ChassisStatusBanner />
    <OverviewPanel />

    <div class="chassis-columns">
      <HouseMissionPanel />
      <MissionEditor />
    </div>

    <div class="chassis-columns">
      <ManualControlPanel />
      <div class="side-stack">
        <LastCardCard />
        <RfidConfigPanel />
      </div>
    </div>

    <CatalogPanel />
  </div>
</template>

<style scoped>
.chassis-page { display: flex; flex-direction: column; gap: 14px; }
.chassis-columns {
  display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 14px; align-items: start;
}
.side-stack { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
@media (max-width: 1100px) {
  .chassis-columns { grid-template-columns: 1fr; }
}
</style>
