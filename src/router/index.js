import { createRouter, createWebHistory } from 'vue-router'

// 每条路由带 meta.title：浏览器标签页标题随路由变化，
// 多开几个标签（总览 / 告警 / 摄像头）时才分得清谁是谁。
const routes = [
  {
    path: '/',
    redirect: '/home'
  },
  {
    path: '/home', // 运行总览
    name: 'home',
    meta: { title: '运行总览' },
    component: () => import('../views/HomeView.vue')
  },
  {
    path: '/capture', // 手动采集（不依赖巡检任务）
    name: 'capture',
    meta: { title: '手动采集' },
    component: () => import('../views/CaptureView.vue')
  },
  {
    path: '/tasks', // 任务枢纽：任务管理 / 默认任务 / 运行数据
    name: 'tasks',
    meta: { title: '任务' },
    component: () => import('../views/TaskHubView.vue')
  },
  {
    path: '/devices', // 设备枢纽：升降 / 移动底盘
    name: 'devices',
    meta: { title: '设备' },
    component: () => import('../views/DeviceHubView.vue')
  },
  {
    path: '/settings', // 运维枢纽：运行环境 / 地图站点 / 云端接入
    name: 'settings',
    meta: { title: '设置' },
    component: () => import('../views/SettingsHubView.vue')
  },
  {
    path: '/map', // 地图站点（旧入口，已并入设置）
    name: 'map',
    redirect: (to) => ({ path: '/settings', query: { ...to.query, tab: 'map' } })
  },
  {
    path: '/agv', // 移动底盘（旧入口，已并入设备）
    name: 'agv',
    redirect: (to) => ({ path: '/devices', query: { ...to.query, tab: 'agv' } })
  },
  {
    path: '/chassis', // 底盘巡检（9101 控制台，经平台白名单代理）
    name: 'chassis',
    meta: { title: '底盘巡检' },
    component: () => import('../views/ChassisView.vue')
  },
  {
    path: '/track', // 旧的底盘循迹入口，兼容书签并转入移动底盘页
    name: 'track-legacy',
    redirect: (to) => ({ path: '/devices', query: { ...to.query, tab: 'agv' } })
  },
  {
    path: '/runs', // 运行数据（旧入口，已并入任务）
    name: 'runs',
    redirect: (to) => ({ path: '/tasks', query: { ...to.query, tab: 'runs' } })
  },
  {
    path: '/alerts', // 告警数据
    name: 'alerts',
    meta: { title: '告警数据' },
    component: () => import('../views/AlertsView.vue')
  },
  {
    path: '/task-tmpl', // 默认任务（旧入口，已并入任务）
    name: 'taskTemplates',
    redirect: (to) => ({ path: '/tasks', query: { ...to.query, tab: 'templates' } })
  },
  {
    path: '/cam', // 球形摄像
    name: 'camera',
    meta: { title: '球形摄像' },
    component: () => import('../views/CameraView.vue')
  },
  {
    path: '/detect', // 智能检测
    name: 'detections',
    meta: { title: '智能检测' },
    component: () => import('../views/DetectionsView.vue')
  },
  {
    path: '/cloud-link', // 云端接入（旧入口，已并入设置）
    name: 'cloud-link',
    redirect: (to) => ({ path: '/settings', query: { ...to.query, tab: 'cloud' } })
  },
  {
    path: '/params', // 运行环境（旧入口，已并入设置）
    name: 'parameters',
    redirect: (to) => ({ path: '/settings', query: { ...to.query, tab: 'env' } })
  },
  {
    path: '/lift', // 升降控制（旧入口，已并入设备）
    name: 'lift',
    redirect: (to) => ({ path: '/devices', query: { ...to.query, tab: 'lift' } })
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    meta: { title: '页面不存在' },
    redirect: '/home'
  }
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior(to, from, savedPosition) {
    // 页面内部的滚动由应用外壳按路由和子标签恢复。
    if (savedPosition) return savedPosition
    return { top: 0 }
  }
})

const APP_NAME = '巡检机器人控制系统'

router.afterEach((to) => {
  const title = to.meta?.title
  document.title = title ? `${title} · ${APP_NAME}` : APP_NAME
})

export default router
