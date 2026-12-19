import { useEffect, useState } from 'react'
import { SlidersHorizontal, Sparkles } from 'lucide-react'
import { ConfigurationPanel } from '@/components/ConfigurationPanel'
import { SkillsPanel } from '@/components/SkillsPanel'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'

type SkillsWorkspacePage = 'groups' | 'configuration'

export function SkillsWorkspace({ agentFocus }: { agentFocus?: { groupId?: string; skillId?: string } }) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const [page, setPage] = useState<SkillsWorkspacePage>('groups')
  useEffect(() => { if (agentFocus) setPage('groups') }, [agentFocus])

  return <section className="skills-module">
    <header className="skills-module-header">
      <div className="skills-module-heading">
        <span className="skills-module-mark" aria-hidden="true"><Sparkles /></span>
        <div>
          <span>{l('Build loadout', '技能构筑', '技能構築', '스킬 구성')}</span>
          <h1>{l('Skills', '技能', '技能', '스킬')}</h1>
          <p>{l('Skill links, support gems and damage conditions', '技能连接、辅助宝石与伤害条件', '技能連結、輔助寶石與傷害條件', '스킬 연결, 보조 젬 및 피해 설정')}</p>
        </div>
      </div>
      <nav className="skills-module-tabs" aria-label={l('Skills workspace', '技能工作区', '技能工作區', '스킬 작업 영역')}>
        <button
          type="button"
          className={page === 'groups' ? 'active' : ''}
          aria-pressed={page === 'groups'}
          onClick={() => setPage('groups')}
        ><Sparkles />{l('Skill groups', '技能组', '技能組', '스킬 그룹')}</button>
        <button
          type="button"
          className={page === 'configuration' ? 'active' : ''}
          aria-pressed={page === 'configuration'}
          onClick={() => setPage('configuration')}
        ><SlidersHorizontal />{l('Damage configuration', '伤害配置', '傷害設定', '피해 설정')}</button>
      </nav>
    </header>
    <div className="skills-module-content">
      {page === 'groups' ? <SkillsPanel agentFocus={agentFocus} /> : <ConfigurationPanel />}
    </div>
  </section>
}
