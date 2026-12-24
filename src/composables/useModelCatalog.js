// 模型目录：把 `/inspections/config` 的 models 段收敛成下拉选项与默认值。
//
// 之前检测页和采集页各写一份「拉配置 → 过滤 enabled → 拼 label」，
// 两边的默认值逻辑还不一样（检测页会校验 defaultCapability 是否可用，采集页直接空）。
// 现在只有这一份，默认值语义也统一：**后端 default_capability 可用就用它，否则空**。
import { computed } from 'vue'
import { getInspectionConfig } from '@/api/inspection'
import { unwrap } from '@/api/envelope'
import { useAsyncData } from '@/composables/useAsyncData'

export function useModelCatalog() {
  const { data: runtime, loading, error, load } = useAsyncData(async () => {
    try {
      return unwrap(await getInspectionConfig({ configType: 'inspection' }), {}) || {}
    } catch {
      // 配置读不到不该挡住页面：任务实际用哪个模型由后端校验。
      return {}
    }
  }, { initialData: {} })

  const options = computed(() => (runtime.value.models || [])
    .filter((item) => item.enabled !== false && item.capability)
    .map((item) => ({
      value: item.capability,
      label: item.displayName || item.id,
      profile: item.profile || null
    })))

  /** 后端默认能力；不在可选列表里（被禁用/改名）时返回空，交给后端兜底。 */
  const defaultCapability = computed(() => {
    const preferred = runtime.value?.defaultCapability || ''
    return options.value.some((item) => item.value === preferred) ? preferred : ''
  })

  /** 能力名 → 展示名；找不到就原样返回，便于直接排查。 */
  function labelOf(value) {
    return options.value.find((item) => item.value === value)?.label || value
  }

  /** 能力名 → 行为档案（死鸡双视角/成组保存）；普通模型返回 null。 */
  function profileOf(value) {
    return options.value.find((item) => item.value === value)?.profile || null
  }

  return { runtime, options, defaultCapability, labelOf, profileOf, loading, error, load }
}
