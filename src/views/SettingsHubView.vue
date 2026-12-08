<script setup>
// 运维枢纽：运行环境 / 地图站点 / 云端接入。
// 这三页都是「偶尔来一次」的配置面，平铺在侧栏里会挤掉作业入口。
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ParametersView from './ParametersView.vue'
import MapView from './MapView.vue'
import CloudLinkView from './CloudLinkView.vue'

const TABS = [
  { key: 'env', label: '运行环境', component: ParametersView },
  { key: 'map', label: '地图站点', component: MapView },
  { key: 'cloud', label: '云端接入', component: CloudLinkView }
]

const route = useRoute()
const router = useRouter()

const active = computed(() => (TABS.some((tab) => tab.key === route.query.tab) ? String(route.query.tab) : 'env'))
const current = computed(() => TABS.find((tab) => tab.key === active.value)?.component || ParametersView)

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
