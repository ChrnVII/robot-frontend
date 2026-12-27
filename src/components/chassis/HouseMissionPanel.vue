<script setup>
// 全鸡舍巡检：固定路线 + SVG 鸡舍地图（6 段：2↔4、1↔6、3↔5，顶部 2-1-3 转场）、进度、
// 现场确认与启停。车辆位置/连线按 timed-turn-test 状态推导（原 mission.js 的 renderHouse）。
import { computed } from 'vue'
import { MapLocation } from '@element-plus/icons-vue'
import { useChassisMission } from '@/composables/useChassisMission'
import { useChassisTimedTurn } from '@/composables/useChassisTimedTurn'

const {
  houseView, houseRouteText, houseReady, houseStartDisabled, houseReply, busy,
  startFullHouse, stopHouse
} = useChassisMission()
const { effectiveTest, fresh: timedFresh } = useChassisTimedTurn()

const STATIONS = [
  { n: 2, cx: 76, cy: 65 }, { n: 1, cx: 230, cy: 65 }, { n: 3, cx: 384, cy: 65 },
  { n: 4, cx: 76, cy: 230 }, { n: 6, cx: 230, cy: 230 }, { n: 5, cx: 384, cy: 230 }
]

const missionInfo = computed(() => {
  const test = effectiveTest.value
  if (!test || !timedFresh.value) return '等待状态'
  if (test.mode === 'mission') return `任务 ${test.missionId || ''} · 步骤 ${test.missionStepNumber || '—'}`
  return test.mode || '—'
})
const rowText = computed(() => {
  const test = effectiveTest.value
  if (!test || !timedFresh.value) return '任务状态不可用'
  const loc = test.cameraLocation || {}
  if (typeof loc.rowNo === 'number') return `当前第 ${loc.rowNo} 排`
  return loc.kind === 'aisle' ? '排号待核对' : '当前路段不报排号'
})
const progressPercent = computed(() => {
  const total = houseView.value.total || 0
  if (!total) return 0
  return Math.min(100, Math.max(0, Math.round(houseView.value.progress / total * 100)))
})
</script>

<template>
  <el-card shadow="never" class="block">
    <template #header>
      <div class="head-row">
        <span class="title"><el-icon><MapLocation /></el-icon><h2>全鸡舍巡检</h2></span>
        <el-tag :type="houseView.complete ? 'success' : houseView.active ? 'warning' : 'info'" effect="plain">
          {{ houseView.phaseText }}
        </el-tag>
      </div>
    </template>

    <div class="house-layout">
      <svg
        class="house-map" :class="{ 'at-junction': houseView.atJunction }"
        viewBox="0 0 460 290" role="img"
        aria-label="三条巡检通道分别连接 2 和 4、1 和 6、3 和 5，上方通过 2、1、3 转场"
      >
        <defs>
          <linearGradient id="chassis-shell" x2="0.85" y2="1">
            <stop offset="0" class="shell-stop-1" /><stop offset="1" class="shell-stop-2" />
          </linearGradient>
          <g id="chassis-vehicle">
            <g class="wheel">
              <rect x="-18" y="-18" width="7" height="14" rx="3" />
              <rect x="11" y="-18" width="7" height="14" rx="3" />
              <rect x="-18" y="6" width="7" height="14" rx="3" />
              <rect x="11" y="6" width="7" height="14" rx="3" />
            </g>
            <rect class="car-body" x="-14" y="-23" width="28" height="47" rx="9" fill="url(#chassis-shell)" stroke-width="2" />
            <rect class="car-window" x="-10" y="-18" width="20" height="8" rx="3" />
            <circle class="car-light" cx="5" cy="-14" r="2" />
            <rect class="car-cargo" x="-8" y="-5" width="16" height="17" rx="5" />
            <path class="car-line" d="M-5 16h10" stroke-width="2" stroke-linecap="round" />
            <path class="vehicle-arrow" d="M0 -47 L10 -35 H4 V-28 H-4 V-35 H-10 Z" stroke-linejoin="round" />
          </g>
        </defs>
        <path class="road" d="M76 230V65H384V230 M230 65V230" fill="none" stroke-width="6" stroke-linecap="round" />
        <line
          class="leg"
          :x1="houseView.line.x1" :y1="houseView.line.y1"
          :x2="houseView.line.x2" :y2="houseView.line.y2"
          :visibility="houseView.lineVisible ? 'visible' : 'hidden'"
          stroke-width="9" stroke-linecap="round"
        />
        <g class="stations">
          <g v-for="station in STATIONS" :key="station.n">
            <circle :cx="station.cx" :cy="station.cy" r="14" />
            <text :x="station.cx" :y="station.cy + 5">{{ station.n }}</text>
          </g>
        </g>
        <use
          href="#chassis-vehicle"
          :transform="houseView.carTransform"
          :visibility="houseView.carVisible ? 'visible' : 'hidden'"
        />
      </svg>

      <div class="house-detail">
        <p class="meta">{{ houseRouteText }}</p>
        <p class="meta">任务 / 排号：{{ missionInfo }} · {{ rowText }}</p>
        <p class="step-text" role="status">{{ houseView.stepText }}</p>
        <el-progress :percentage="progressPercent" :show-text="false" :stroke-width="8" class="progress" />
        <label class="check-line">
          <el-checkbox v-model="houseReady" />
          <span>已确认机器人停在 6 号卡，车头朝向 1 号卡，通道和转向空间畅通。</span>
        </label>
        <div class="btn-row">
          <el-button type="primary" :disabled="houseStartDisabled" :loading="busy" @click="startFullHouse">
            启动全鸡舍巡检
          </el-button>
          <el-button type="danger" plain @click="stopHouse">停止任务</el-button>
        </div>
        <p v-if="houseReply" class="note" role="status">{{ houseReply }}</p>
        <p class="note" role="status">{{ houseView.message }}</p>
      </div>
    </div>
  </el-card>
</template>

<style scoped>
.block { border-radius: 10px; }
.head-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.title { display: inline-flex; align-items: center; gap: 6px; }
.title h2 { margin: 0; font-size: 15px; }
.house-layout { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 18px; align-items: center; }
.house-map { width: 100%; background: var(--el-fill-color-lighter); border-radius: 12px; display: block; }
.road { stroke: var(--el-border-color); }
.leg { stroke: var(--el-color-primary); }
.stations circle { fill: var(--el-bg-color); stroke: var(--el-text-color-secondary); stroke-width: 2; }
.stations text { fill: var(--el-text-color-primary); font-size: 15px; font-weight: 700; text-anchor: middle; }
.shell-stop-1 { stop-color: var(--el-bg-color); }
.shell-stop-2 { stop-color: var(--el-fill-color-darker); }
.wheel { fill: var(--el-text-color-primary); }
.car-body { stroke: var(--el-text-color-primary); }
.car-window { fill: var(--el-text-color-primary); }
.car-light { fill: var(--el-color-success); }
.car-cargo { fill: var(--el-fill-color-dark); }
.car-line { stroke: var(--el-text-color-secondary); }
.vehicle-arrow { fill: var(--el-color-warning); stroke: var(--el-text-color-primary); }
.at-junction .vehicle-arrow { display: none; }
.meta { color: var(--el-text-color-secondary); font-size: 12.5px; margin: 2px 0; }
.step-text { margin: 8px 0 4px; font-size: 13.5px; color: var(--el-text-color-primary); }
.progress { margin: 6px 0 12px; }
.check-line { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0; font-size: 13px; }
.btn-row { display: flex; gap: 10px; margin-top: 6px; flex-wrap: wrap; }
.note { font-size: 13px; margin: 8px 0 0; color: var(--el-text-color-regular); }
@media (max-width: 900px) { .house-layout { grid-template-columns: 1fr; } }
</style>
