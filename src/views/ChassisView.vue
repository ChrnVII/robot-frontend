<script setup>
// 底盘巡检（9101 控制台融合版）：全部接口走平台代理 /api/v1/chassis/*，浏览器不直连 9101。
// 手柄和底盘状态服务由 App.vue 持有，切换路由不会卸载控制；本页只管理巡检页面自己的任务和 RFID 资源。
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
import { useChassisRfid } from '@/composables/useChassisRfid'
import { useChassisMission } from '@/composables/useChassisMission'
import { useChassisCatalog } from '@/composables/useChassisCatalog'

const { connectionState, updatedText } = useChassisStatus()
const rfid = useChassisRfid()
const mission = useChassisMission()
const catalog = useChassisCatalog()

onMounted(() => {
  mission.start()
  catalog.start()
  void rfid.loadLocations()
})

onBeforeUnmount(() => {
  // 这里只清理页面专属任务资源。底盘状态、手柄轮询与安全停止监听由 App.vue 常驻管理。
  mission.stop()
})
</script>

<template>
  <div class="chassis-page">
    <PageHeader
      title="底盘巡检"
      description="全鸡舍巡检与任务编排。底盘状态持续监测，手柄控制可跨页面使用。"
      :status-text="connectionState.text"
      :status-type="connectionState.tone"
      :updated-at="updatedText"
    />

    <ChassisStatusBanner />

    <section class="page-section overview-section" aria-label="底盘状态总览">
      <div class="section-heading">
        <div><h2>运行状态</h2><p>底盘反馈与安全信号</p></div>
        <span class="section-caption">{{ connectionState.text }} · {{ updatedText }}</span>
      </div>
      <OverviewPanel />
    </section>

    <section class="page-section mission-section" aria-label="巡检任务">
      <div class="section-heading">
        <div><h2>巡检任务</h2><p>启动全鸡舍巡检或编辑单次任务</p></div>
      </div>
      <div class="chassis-columns">
      <HouseMissionPanel />
      <MissionEditor />
      </div>
    </section>

    <section class="page-section controls-section" aria-label="现场工具">
      <div class="section-heading">
        <div><h2>现场工具</h2><p>网页方向键、RFID 读卡与设备配置</p></div>
        <span class="section-caption">全站手柄入口固定在右下角</span>
      </div>
      <div class="chassis-columns">
      <ManualControlPanel />
      <div class="side-stack">
        <LastCardCard />
        <details class="tool-disclosure">
          <summary>RFID 与巡检位置配置</summary>
          <RfidConfigPanel />
        </details>
      </div>
      </div>
    </section>

    <details class="catalog-disclosure">
      <summary><span>高级配置库</span><small>路线、任务、地图站点与循迹配套参数</small></summary>
      <CatalogPanel />
    </details>
  </div>
</template>

<style scoped>
.chassis-page { display: flex; flex-direction: column; gap: 14px; }
.page-section { min-width: 0; }
.section-heading {
  min-height: 42px; margin: 0 2px 9px; display: flex; align-items: center;
  justify-content: space-between; gap: 12px;
}
.section-heading h2 { color: var(--app-text); font-size: 16px; font-weight: 650; letter-spacing: -.015em; }
.section-heading p { margin-top: 2px; color: var(--app-text-muted); font-size: 12px; }
.section-caption { color: var(--app-text-muted); font-size: 11.5px; text-align: right; }
.chassis-columns {
  display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 14px; align-items: start;
}
.side-stack { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.tool-disclosure, .catalog-disclosure {
  overflow: hidden; border: 1px solid var(--app-border); border-radius: var(--app-radius);
  background: var(--app-surface); box-shadow: var(--app-shadow-sm);
}
.tool-disclosure > summary, .catalog-disclosure > summary {
  min-height: 48px; padding: 13px 16px; display: flex; align-items: center; gap: 10px;
  color: var(--app-text); cursor: pointer; font-size: 13px; font-weight: 600; list-style: none;
}
.tool-disclosure > summary::-webkit-details-marker, .catalog-disclosure > summary::-webkit-details-marker { display: none; }
.tool-disclosure > summary::before, .catalog-disclosure > summary::before {
  content: '›'; display: inline-grid; place-items: center; width: 18px; height: 18px; flex: 0 0 18px;
  border-radius: 50%; background: var(--app-surface-3); color: var(--app-text-secondary); font-size: 17px; line-height: 1;
  transition: transform .16s ease;
}
.tool-disclosure[open] > summary::before, .catalog-disclosure[open] > summary::before { transform: rotate(90deg); }
.tool-disclosure > summary:hover, .catalog-disclosure > summary:hover { background: var(--app-surface-2); }
.tool-disclosure > :deep(.el-card) { border: 0; border-top: 1px solid var(--app-border); border-radius: 0; box-shadow: none; }
.catalog-disclosure > summary { padding-inline: 18px; }
.catalog-disclosure > summary small { color: var(--app-text-muted); font-size: 11px; font-weight: 400; }
.catalog-disclosure > :deep(.el-card) { border: 0; border-top: 1px solid var(--app-border); border-radius: 0; box-shadow: none; }
@media (max-width: 1100px) {
  .chassis-columns { grid-template-columns: 1fr; }
}
@media (max-width: 700px) {
  .section-caption { max-width: 42%; }
  .catalog-disclosure > summary { align-items: flex-start; flex-wrap: wrap; gap: 1px 8px; }
}
</style>
