<script setup>
// 任务枢纽：任务管理 / 默认任务 / 运行数据 三个原本平级的入口收成一个。
// 旧路径（/task-tmpl、/runs）由路由 redirect 到这里的 ?tab=，书签不会失效。
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MissionsView from './MissionsView.vue'
import TaskTmplView from './TaskTmplView.vue'
import RunsView from './RunsView.vue'

const TABS = [
  { key: 'missions', label: '任务管理', component: MissionsView },
  { key: 'templates', label: '默认任务', component: TaskTmplView },
  { key: 'runs', label: '运行数据', component: RunsView }
]

const route = useRoute()
const router = useRouter()

const active = computed(() => (TABS.some((tab) => tab.key === route.query.tab) ? String(route.query.tab) : 'missions'))
const current = computed(() => TABS.find((tab) => tab.key === active.value)?.component || MissionsView)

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
