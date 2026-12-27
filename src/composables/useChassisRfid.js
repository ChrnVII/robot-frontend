// RFID 卡片配置（原 app.js 的 loadLocations/保存/回填 + 最近读卡信息展示）。
import { computed, reactive, ref, watch } from 'vue'
import { chassisApi } from '@/api/chassis'
import { cardNumber, useChassisStatus } from '@/composables/useChassisStatus'

const PURPOSES = { '': '未设置', junction: '路口卡', endpoint: '端点卡' }
const AISLES = {
  '': '未设置', '1': '第 1 条过道', '2': '第 2 条过道', '3': '第 3 条过道',
  '4': '第 4 条过道', '5': '第 5 条过道', '6': '第 6 条过道'
}

const { status, statusError } = useChassisStatus()

const locations = ref([])          // 记录列表（保持 9101 返回顺序；表格展示时按卡号升序）
const locationsReady = ref(false)
const locationsLoaded = ref(false)
const settingsMessage = ref('正在读取配置…')
const saving = ref(false)
const editRevision = ref('')
const form = reactive({ id: '', name: '', purpose: '', aisle: '' })

const lastCard = ref(null)
const rfidMessage = ref('正在读取卡号…')
const rfidMessageState = ref('')

const locationsMap = computed(() => {
  const map = new Map()
  for (const record of locations.value) {
    const card = cardNumber(record.id)
    if (card !== null) map.set(card, record)
  }
  return map
})
const sortedLocations = computed(() => [...locations.value].sort((a, b) => Number(a.id) - Number(b.id)))

const currentLocation = computed(() => (lastCard.value === null ? null : locationsMap.value.get(lastCard.value) || null))
const lastCardName = computed(() => {
  if (lastCard.value === null) return '等待读卡'
  if (!locationsReady.value) return '位置名称暂不可用'
  return currentLocation.value?.name || '未设置位置名称'
})
const lastCardPurpose = computed(() => {
  if (lastCard.value === null) return '等待读卡'
  if (!locationsReady.value) return '卡片用途暂不可用'
  return PURPOSES[currentLocation.value?.purpose ?? ''] || '卡片用途暂不可用'
})
const lastCardAisle = computed(() => {
  if (lastCard.value === null) return '等待读卡'
  if (!locationsReady.value) return '对应过道暂不可用'
  return AISLES[currentLocation.value?.aisle ?? ''] || '对应过道暂不可用'
})
const magStateText = computed(() => {
  if (!status.value) return '无法确认'
  const mag = status.value.magDetected
  return mag === true ? '1（仅供参考）' : (mag === false ? '0（仅供参考）' : '未接入')
})

// 最近读卡：离卡后保留最近一次有效卡号；状态读取失败也保留
watch([status, statusError], ([value, error]) => {
  if (value && typeof value === 'object') {
    const card = cardNumber(value.posMag)
    if (card !== null) {
      lastCard.value = card
      rfidMessage.value = '已获取卡号，等待下一张卡。'
      rfidMessageState.value = 'ready'
    } else if (lastCard.value !== null) {
      rfidMessage.value = '本次未获取有效卡号，保留上一次卡号。'
      rfidMessageState.value = 'stale'
    } else {
      rfidMessage.value = '暂未获取有效卡号，等待读卡。'
      rfidMessageState.value = 'waiting'
    }
  } else if (error) {
    rfidMessage.value = lastCard.value === null
      ? '卡号读取失败，正在重试。'
      : '卡号读取失败，保留上一次卡号，正在重试。'
    rfidMessageState.value = 'stale'
  }
})

function selectCard() {
  const card = cardNumber(form.id)
  const record = card === null ? null : locationsMap.value.get(card)
  editRevision.value = record?.revision || ''
  form.name = record?.name || ''
  const rawPurpose = record?.purpose ?? ''
  form.purpose = Object.prototype.hasOwnProperty.call(PURPOSES, rawPurpose) ? rawPurpose : ''
  const rawAisle = String(record?.aisle ?? '')
  form.aisle = Object.prototype.hasOwnProperty.call(AISLES, rawAisle) ? rawAisle : ''
}

function editCard(row) {
  form.id = String(row.id)
  selectCard()
}

async function loadLocations() {
  try {
    const res = await chassisApi.rfidLocations(5000)
    const body = res.body || {}
    if (!res.ok || body.ok !== true || !Array.isArray(body.records)) {
      throw new Error(body.message || '名称配置请求失败')
    }
    const loaded = []
    for (const record of body.records) {
      const card = cardNumber(record.id)
      if (card === null || typeof record.name !== 'string' || typeof record.revision !== 'string') {
        throw new Error('名称配置格式错误')
      }
      loaded.push(record)
    }
    locations.value = loaded
    locationsReady.value = true
    selectCard()
    settingsMessage.value = '可以新增配置；输入已配置的卡号可修改名称、用途和对应过道。'
  } catch {
    locationsReady.value = false
    settingsMessage.value = '名称配置读取失败，请刷新页面重试；卡号显示不受影响。'
  } finally {
    locationsLoaded.value = true
  }
}

async function saveLocation() {
  if (saving.value || !locationsReady.value) return
  const card = cardNumber(form.id)
  const name = String(form.name || '').trim()
  const purpose = form.purpose
  const aisle = form.aisle
  if (card === null || name.length > 100
    || !Object.prototype.hasOwnProperty.call(PURPOSES, purpose)
    || !Object.prototype.hasOwnProperty.call(AISLES, aisle)) {
    settingsMessage.value = '请填写有效卡号；名称最多 100 字，用途和对应过道请从列表选择。'
    return
  }
  saving.value = true
  try {
    const res = await chassisApi.saveRfidLocation({ id: card, name, purpose, aisle, revision: editRevision.value })
    const body = res.body || {}
    if (!res.ok || body.ok !== true) {
      const error = new Error(body.message || '名称配置请求失败')
      error.status = res.status
      throw error
    }
    const record = body.record
    if (!record || String(record.id) !== card || typeof record.revision !== 'string'
      || record.purpose !== purpose || record.aisle !== aisle) {
      throw new Error('保存响应无效，请刷新页面确认')
    }
    const next = locations.value.filter(item => String(item.id) !== card)
    next.push(record)
    locations.value = next
    if (cardNumber(form.id) === card) editRevision.value = record.revision
    settingsMessage.value = '已保存：' + card + '｜' + (record.name || '未设置位置名称') + '｜'
      + PURPOSES[purpose] + '｜' + AISLES[aisle]
  } catch (error) {
    settingsMessage.value = error?.status === 409
      ? '名称已被其他页面修改，请刷新页面后重新编辑。'
      : '保存未确认：' + (error?.message || '请求失败') + '。'
  } finally {
    saving.value = false
  }
}

export function useChassisRfid() {
  return {
    purposes: PURPOSES, aisles: AISLES,
    locations, locationsReady, locationsLoaded, sortedLocations, settingsMessage, saving, form,
    lastCard, rfidMessage, rfidMessageState,
    lastCardName, lastCardPurpose, lastCardAisle, magStateText,
    loadLocations, saveLocation, editCard, selectCard
  }
}
