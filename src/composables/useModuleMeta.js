// 模块元数据：侧边栏与首页功能模块共用同一份图标 / 标签定义。
// 此前 App.vue 和 HomeView.vue 各写了一份 MODULE_ICONS，
// 且「运行总览」和「智能检测」都用了 Odometer、「任务管理」和「默认任务」都用 Document，
// 侧栏出现两个一模一样的图标。这里统一收敛并给每个入口配唯一图标。
import {
  Bell, Connection, Cpu, DataLine, Document, Files, Film, Guide, MapLocation, Monitor,
  Operation, Setting, Van, VideoCamera
} from '@element-plus/icons-vue'

/** 侧边栏分组：作业 / 设备 / 数据 / 运维，9 个入口。 */
export const NAV_GROUPS = [
  { key: 'work', label: '作业' },
  { key: 'device', label: '设备' },
  { key: 'data', label: '数据' },
  { key: 'ops', label: '运维' }
]

/** 每个导航项的图标与分组，key 与 api/dashboard.js 的 DASHBOARD_MODULES 一一对应。 */
export const MODULE_META = {
  home: { icon: Monitor, group: 'work' },
  detect: { icon: Cpu, group: 'work' },
  capture: { icon: Film, group: 'work' },
  cam: { icon: VideoCamera, group: 'device' },
  devices: { icon: Operation, group: 'device' },
  track: { icon: Guide, group: 'device' },
  chassis: { icon: Van, group: 'device' },
  tasks: { icon: Document, group: 'data' },
  alerts: { icon: Bell, group: 'data' },
  settings: { icon: Setting, group: 'ops' },
  // 下面几个不再单独出现在侧栏（已并进 tasks / devices / settings），
  // 保留映射是为了首页卡片、旧书签跳转时图标不会退化成默认值。
  lift: { icon: Operation, group: 'device' },
  agv: { icon: Van, group: 'device' },
  runs: { icon: DataLine, group: 'data' },
  'task-tmpl': { icon: Files, group: 'data' },
  map: { icon: MapLocation, group: 'ops' },
  params: { icon: Setting, group: 'ops' },
  cloud: { icon: Connection, group: 'ops' }
}

/** 取图标，未登记的 key 回退到 Document，保证侧栏不会渲染空白。 */
export function moduleIcon(key) {
  return MODULE_META[key]?.icon || Document
}

/** 取分组 key，未登记的归到「配置」。 */
export function moduleGroup(key) {
  return MODULE_META[key]?.group || 'config'
}
