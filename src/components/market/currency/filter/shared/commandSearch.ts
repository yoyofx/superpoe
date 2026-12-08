import type { FilterPlanRule } from '@/types/filterPlan'

export function searchFilterCommands<T extends { label: string; keywords?: string }>(commands: readonly T[], query: string) {
  const needle = query.trim().toLocaleLowerCase()
  return needle ? commands.filter(command => `${command.label} ${command.keywords ?? ''}`.toLocaleLowerCase().includes(needle)) : commands
}

export function filterRuleCommandKeywords(rule: Pick<FilterPlanRule, 'enabled' | 'hidden'>) {
  return `${rule.enabled ? '启用' : '停用'} ${rule.hidden ? '隐藏' : '显示'}`
}
