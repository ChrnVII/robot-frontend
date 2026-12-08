<script setup>
// 设备枢纽：升降 / 移动底盘。两个页面原本各占一个侧栏位，实际是同一类操作。
// 「底盘循迹」不并入：它对接独立后端（9100），有自带登录遮罩与整页布局。
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LiftView from './LiftView.vue'
import AgvView from './AgvView.vue'

const TABS = [
  { key: 'lift', label: '升降控制', component: LiftView },
  { key: 'agv', label: '移动底盘', component: AgvView }
]

const route = useRoute()
const router = useRouter()

const active = computed(() => (TABS.some((tab) => tab.key === route.query.tab) ? String(route.query.tab) : 'lift'))
const current = computed(() => TABS.find((tab) => tab.key === active.value)?.component || LiftView)

function select(key) {
  if (key === active.value) return
  router.replace({ path: route.path, query: { ...route.query, tab: key } })
}
</script>

<template>
  <div class="hub-page">
    <el-tabs :model-value="active" class="hub-tabs" @update:model-value="select">
      <el-tab-pane v-for="tab in TABS" :key="tab.key" :label="tab.label" :name="tab.key" />
    </el-tabs>
    <component :is="current" :key="active" />
  </div>
</template>

<style scoped>
.hub-tabs { margin-bottom: 4px; }
</style>
