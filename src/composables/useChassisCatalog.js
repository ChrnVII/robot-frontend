// 配置与预览（原 config.js 移植）：四类 catalog（routes/tasks/stations/tracking）读取/保存、
// routes/tasks 预览、CSV 文件读取（≤128KB）与导出。保存/预览均不触发底盘运动。
import { computed, reactive, ref } from 'vue'
import { chassisApi } from '@/api/chassis'

const STATION_HEADER = 'point,type,coop,x,y,yaw,backpoint,speed,height,wait,sound,photo,env,record'
const TRACKING_HEADER = 'yaw,direction(0/1),startX,startY,startYaw,setout,startcard,endcard,lift,endstop,cwccw'
const ROUTE_PLACEHOLDER = 'prevno,cardno,action,wait,obstruct,speed'

const KIND_LABELS = {
  routes: '底盘 RFID 路线',
  tasks: '任务',
  stations: '地图站点',
  tracking: '循迹配套参数'
}

const kind = ref('routes')
const records = ref([])
const selected = ref('')
const revision = ref('')
const busy = ref(false)
const message = ref('请选择配置库记录或新建；保存不触发运动。')
const output = ref('')
const form = reactive({
  id: '', name: '', csv: '', task: '', taskMode: '0', flag: '0', runType: '0', runConfig: '', cron: ''
})
let initialized = false

const isTask = computed(() => kind.value === 'tasks')
const idReadOnly = computed(() => records.value.some(r => String(r.id) === String(selected.value)))
const csvLabel = computed(() => {
  if (kind.value === 'stations') return '地图站点 CSV（含表头）'
  if (kind.value === 'tracking') return '循迹配套参数 CSV（含表头）'
  return '底盘 RFID 路线 CSV（含表头）'
})
const csvPlaceholder = computed(() => {
  if (kind.value === 'stations') return STATION_HEADER
  if (kind.value === 'tracking') return TRACKING_HEADER
  return ROUTE_PLACEHOLDER
})
const csvHint = computed(() => {
  if (kind.value === 'stations') return STATION_HEADER + '；原页面 wait 单位为毫秒。'
  if (kind.value === 'tracking') return '保留原始坐标、方向、起止卡号、升降等配套参数；direction 实际文件包含 2，参数语义待核对。'
  return 'prevno 前卡号、cardno 目标卡、action 动作码、wait 编码等待、obstruct 障碍设置、speed 速度码；不要把地图 wait 毫秒直接用于此处。'
})
const previewLabel = computed(() => (isTask.value ? '核对任务依赖' : '校验路线编码'))
const previewDisabled = computed(() => !(kind.value === 'routes' || isTask.value))

function documentValue() {
  return {
    id: form.id,
    name: form.name,
    revision: revision.value,
    csv: form.csv,
    task: form.task,
    taskMode: form.taskMode,
    flag: form.flag,
    runType: form.runType,
    runConfig: form.runConfig,
    cron: form.cron
  }
}

function selectRecord() {
  const record = records.value.find(r => String(r.id) === String(selected.value)) || null
  revision.value = record ? record.revision : ''
  form.id = record ? record.id : ''
  form.name = record ? record.name : ''
  form.csv = record ? (record.csv || '') : ''
  form.task = record ? (record.task || '') : ''
  form.taskMode = String(record ? (record.taskMode ?? '0') : '0')
  form.flag = String(record ? (record.flag ?? '0') : '0')
  form.runType = String(record ? (record.runType || 0) : '0')
  form.runConfig = record ? (record.runConfig || '') : ''
  form.cron = record ? (record.cron || '') : ''
  output.value = record ? JSON.stringify(record, null, 2) : ''
}

function unwrap(res) {
  const body = res.body || {}
  if (!res.ok || body.ok !== true) {
    throw new Error(body.message || res.error || '请求失败')
  }
  return body
}

async function action(work) {
  if (busy.value) return
  busy.value = true
  try {
    await work()
  } catch (error) {
    message.value = error?.message || '请求失败'
  } finally {
    busy.value = false
  }
}

async function loadRecords(selectedId = '') {
  const body = unwrap(await chassisApi.catalog(kind.value))
  if (!Array.isArray(body.records)) throw new Error('配置库返回格式错误')
  records.value = body.records
  selected.value = selectedId === '' || selectedId == null ? '' : String(selectedId)
  selectRecord()
}

function changeKind(next) {
  if (next) kind.value = next
  records.value = []
  selected.value = ''
  revision.value = ''
  selectRecord()
  message.value = '请选择配置库记录或新建；保存不触发运动。'
}

function refresh() {
  return action(async () => {
    await loadRecords()
    message.value = '配置库已载入'
  })
}

function readFile(file) {
  return action(async () => {
    if (!file) return
    if (file.size > 128 * 1024) throw new Error('CSV 文件须不超过 128 KB')
    form.csv = await file.text()
    message.value = '已读取文件，请校验后保存'
  })
}

function preview() {
  return action(async () => {
    const task = isTask.value
    const body = unwrap(await chassisApi.preview(task ? 'tasks' : 'routes', documentValue()))
    output.value = JSON.stringify(body.preview, null, 2)
    message.value = task
      ? '依赖核对完成，请查看各站点尚缺的执行条件；未下发底盘。'
      : '格式与编码检查通过，未下发底盘。请核对起止卡、告警和末步编码。'
  })
}

function save() {
  return action(async () => {
    const body = unwrap(await chassisApi.catalogSave(kind.value, documentValue()))
    if (!body.record || body.record.id == null) throw new Error('保存响应缺少记录')
    await loadRecords(body.record.id)
    message.value = body.message || '保存成功'
  })
}

function exportFile() {
  const task = isTask.value
  const blob = new Blob([task ? JSON.stringify(documentValue(), null, 2) : form.csv], {
    type: task ? 'application/json' : 'text/csv;charset=utf-8'
  })
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = 'chassis-config.' + (task ? 'json' : 'csv')
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function start() {
  if (initialized) return
  initialized = true
  changeKind(kind.value)
}

export function useChassisCatalog() {
  return {
    KIND_LABELS, kind, records, selected, busy, message, output, form,
    isTask, idReadOnly, csvLabel, csvPlaceholder, csvHint, previewLabel, previewDisabled,
    changeKind, selectRecord, refresh, readFile, preview, save, exportFile, start
  }
}
