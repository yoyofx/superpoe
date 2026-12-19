import { DamageReport } from './DamageReport'
import { SkillLevelScaling } from './SkillLevelScaling'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { getImportedCalculationMode } from '@/engine/calculationConfig'
import type { CalcResult } from '@/types/calc'
import type { Language } from '@/i18n/translationLoader'
import { cleanup, computed, effect, host, Image, Scroll, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { normalizeGemValue, parseSkillsObject } from '@/engine/skills'
import skillRowBackground from '../../../public/assets/ui/workbench/skill-row-bg-Dx4lobaU.png'
import gemBackground from '../../../public/assets/ui/workbench/buff-bg-D9XU9Qz5.png'
import gemBoxBackground from '../../../public/assets/ui/workbench/gem-box-bg-BYH1JIiN.png'
import { Action, Caption, EditField, row } from './controls'
import type { EditorProps } from './editors'
import { editorIcons, gemIconId } from './editorIcons'
import { focusRing, panel } from './WorkbenchShell'
import { rankSkillDps, type RankedSkill } from './skillMetrics'

const muted = { color: '#909090', fontSize: 12 } as const
const heading = { color: '#bababa', fontSize: 13, fontFamily: 'Georgia' } as const
const panelTitle = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  minHeight: 42, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: '#262626' } as const

function GemBadge(props: { src?: string; name: string; size: number; enabled?: boolean }) {
  return <View style={{ width: props.size, height: props.size, alignItems: 'center', justifyContent: 'center', opacity: props.enabled === false ? 0.55 : 1 }}>
    <Image src={gemBackground} style={{ position: 'absolute', width: props.size, height: props.size }} />
    <If when={props.src} else={<Text style={{ color: '#d2d2d2', fontSize: props.size * 0.4 }}>{props.name.slice(0, 1) || '?'}</Text>}>
      <Image src={props.src!} style={{ width: props.size - 4, height: props.size - 4, objectFit: 'contain', pointerEvents: 'none' }} />
    </If>
  </View>
}

interface SkillProps extends EditorProps {
  focusGroup?: { id: string }; session: ActiveBuildSession; language: Language; buildName: string
}

function GroupDamage(props: { editor: SkillProps; id: string; result: CalcResult | null; error: string }) {
  const { editor } = props
  return <If when={!!props.result} else={<Caption value={props.error || editor.t('Calculating…', '计算中…', '計算中…', '계산 중…')} />}>
    <DamageReport session={editor.session} revision={editor.revision} result={props.result} locked={editor.locked} language={editor.language} t={editor.t} buildName={editor.buildName} groupId={props.id} />
  </If>
}

export function SkillEditor(props: SkillProps) {
  const { t } = props
  const xmlSkills = computed(() => { props.revision; return parseSkillsObject(props.object) })
  const runtime = signal<{ session: ActiveBuildSession; revision: number; result: CalcResult } | null>(null)
  const runtimeError = signal('')
  const skills = computed(() => {
    const parsed = xmlSkills()
    const current = runtime()
    const snapshot = current?.session === props.session && current.revision === props.revision
      && current.result.SkillGroups?.activeSkillSetId === parsed.activeSkillSetId ? current.result.SkillGroups : undefined
    const groups = Array.isArray(snapshot?.groups) && snapshot.groups.length ? snapshot.groups : parsed.groups
    const populated = groups.filter(group => Array.isArray(group.gems) && group.gems.length > 0)
    return { ...parsed, groups: populated.length ? populated : groups, activeGroupId: snapshot?.mainGroupId || parsed.activeGroupId }
  })
  const damage = signal(false)
  const levelScaling = signal(false)
  const groupId = signal('')
  const skillChoice = signal<{ groupId: string; index: number } | null>(null)
  const gemIndex = signal(0)
  const width = signal(1000)
  const compact = () => width() < 890
  const stacked = () => width() < 650
  const selectedGroup = () => skills().groups.find(item => item.id === groupId())
    ?? skills().groups.find(item => item.id === skills().activeGroupId) ?? skills().groups[0]
  const selectedGemIndex = () => Math.min(gemIndex(), Math.max(0, (selectedGroup()?.gems.length ?? 0) - 1))
  const selectedGem = () => selectedGroup()?.gems[selectedGemIndex()]
  const selectedIndex = () => skillChoice()?.groupId === selectedGroup()?.id ? skillChoice()?.index : undefined
  const selectedCalculation = signal<{ session: ActiveBuildSession; revision: number; groupId: string; index?: number; result?: CalcResult; error?: string } | null>(null)
  const currentCalculation = () => {
    const current = selectedCalculation()
    return current?.session === props.session && current.revision === props.revision
      && current.groupId === selectedGroup()?.id && current.index === selectedIndex() ? current : null
  }
  const ranking = computed(() => {
    const current = runtime()
    return rankSkillDps(current?.session === props.session && current.revision === props.revision ? current.result : null)
  })
  const image = editorIcons(() => [
    ...skills().groups.map(group => gemIconId(group.gems[0])),
    ...(selectedGroup()?.gems.map(gemIconId) ?? []),
  ])
  const selectedKey = () => `${skills().activeSkillSetId}:${selectedGroup()?.id ?? ''}:${selectedGemIndex()}`
  effect(() => {
    const session = props.session, revision = props.revision
    let active = true
    cleanup(() => { active = false })
    runtime.set(null)
    runtimeError.set('')
    const { xml } = session.object.snapshot()
    void host.call<CalcResult>('build.calculate', { xml, calcMode: getImportedCalculationMode(xml) }, { timeout: 0 })
      .then(value => {
        if (active && session.revision === revision) runtime.set({ session, revision, result: value })
      }, reason => { if (active && session.revision === revision) runtimeError.set(String(reason)) })
  })
  effect(() => {
    const session = props.session, revision = props.revision, id = selectedGroup()?.id, index = selectedIndex()
    const baseline = runtime(), baselineFailure = runtimeError()
    let active = true
    cleanup(() => { active = false })
    if (!id) { selectedCalculation.set(null); return }
    const target = { session, revision, groupId: id, index }
    selectedCalculation.set(target)
    if (!baseline && !baselineFailure) return
    if (baseline?.session === session && baseline.revision === revision && baseline.result.SkillGroups?.mainGroupId === id
      && baseline.result.SkillDetails && (!index || baseline.result.SkillDetails.activeSkillIndex === index)) {
      selectedCalculation.set({ ...target, result: baseline.result })
      return
    }
    const { xml } = session.object.snapshot()
    void host.call<CalcResult>('build.calculate', {
      xml, skillGroupId: id, calcMode: getImportedCalculationMode(xml), ...(index ? { activeSkillIndex: index } : {}),
    }, { timeout: 0 }).then(result => {
      if (active && session.revision === revision) selectedCalculation.set({ ...target, result })
    }, reason => {
      if (active) selectedCalculation.set({ ...target, error: String(reason) })
    })
  })
  effect(() => { props.object; groupId.set(''); skillChoice.set(null); gemIndex.set(0) })
  effect(() => {
    const focus = props.focusGroup
    if (focus) { groupId.set(focus.id); skillChoice.set(null); gemIndex.set(0) }
  })
  const chooseGroup = (id: string) => { groupId.set(id); skillChoice.set(null); gemIndex.set(0) }
  const chooseRanked = (entry: RankedSkill) => {
    if (!entry.groupId || !skills().groups.some(group => group.id === entry.groupId)) return
    groupId.set(entry.groupId)
    skillChoice.set(entry.activeSkillIndex && Number.isInteger(entry.activeSkillIndex) && entry.activeSkillIndex > 0
      ? { groupId: entry.groupId, index: entry.activeSkillIndex } : null)
    gemIndex.set(0)
  }
  const target = () => ({ skillSetId: selectedGroup()?.skillSetId || skills().activeSkillSetId, skillIndex: (selectedGroup()?.xmlIndex ?? 0) - 1, section: 'skills' })
  const groupEditable = () => Boolean(selectedGroup()?.editable && selectedGroup()?.xmlIndex)
  const gemEditable = () => groupEditable() && Array.isArray(selectedGroup()?.editableGemIndexes)
    && selectedGroup()!.editableGemIndexes.includes(selectedGemIndex())
  const updateGroup = (name: string, value: boolean) => {
    if (!props.locked && groupEditable()) props.apply({ type: 'update-skill-group', ...target(), attributes: { [name]: String(value) } })
  }
  const updateGem = (name: string, value: string) => {
    if (!props.locked && selectedGem() && gemEditable()) props.apply({ type: 'update-skill-gem', ...target(), gemIndex: selectedGemIndex(), attributes: { [name]: value } })
  }
  const validateNumber = (value: string) => /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()) && Number.isFinite(Number(value))
    ? undefined : t('Enter a number.', '请输入数字。', '請輸入數字。', '숫자를 입력하세요.')
  const applyLabel = () => t('Apply', '应用', '套用', '적용')
  const noGroup = () => t('No skill groups. Import a complete build, or add skills in PoB and reimport.', '暂无技能组。请导入完整构筑，或在 PoB 中添加技能后重新导入。', '暫無技能組。請匯入完整構築，或在 PoB 中新增技能後重新匯入。', '스킬 그룹이 없습니다. 전체 빌드를 가져오거나 PoB에서 스킬을 추가한 뒤 다시 가져오세요.')
  const groupName = () => selectedGroup()?.gems[0]?.name || t('Unknown skill', '未知技能', '未知技能', '알 수 없는 스킬')
  const rankingList = () => <View style={panel}>
    <View style={panelTitle}>
      <Text style={heading}>{t('Skill DPS ranking', '技能 DPS 排名', '技能 DPS 排名', '스킬 DPS 순위')}</Text>
      <Text style={muted}>{String(ranking().length)}</Text>
    </View>
    <View style={{ gap: 4, padding: 8 }}>
      {ranking().map((entry, index) => <Button accessibilityLabel={`${entry.name} · ${Number(entry.totalDps.toFixed(1))} DPS`}
        selected={entry.groupId === selectedGroup()?.id && entry.activeSkillIndex === (selectedIndex() ?? currentCalculation()?.result?.SkillDetails?.activeSkillIndex)}
        disabled={!entry.groupId || !skills().groups.some(group => group.id === entry.groupId)}
        onPress={() => chooseRanked(entry)} focusVisibleStyle={focusRing}
        style={{ position: 'relative', overflow: 'hidden', padding: 7, gap: 3, borderRadius: 10, borderWidth: 1, borderColor: '#262626', backgroundColor: '#161616' }}
        hoverStyle={{ borderColor: '#626262' }} disabledStyle={{ opacity: 0.6 }}>
        <Text style={{ color: '#d2d2d2', fontSize: 12, numberOfLines: 1 }}>{`${index + 1}. ${entry.name}`}</Text>
        <Text style={{ color: '#f1f1f1', fontSize: 12 }}>{`${Number(entry.totalDps.toFixed(1))} DPS${entry.count > 1 ? ` · ×${entry.count}` : ''}`}</Text>
        <View style={{ height: 2, width: `${Math.max(3, entry.totalDps / ranking()[0].totalDps * 100)}%`, backgroundColor: '#626262' }} />
      </Button>)}
      <If when={!ranking().length}><Text style={muted}>{runtimeError()
        ? t('Calculation failed: ', '计算失败：', '計算失敗：', '계산 실패: ') + runtimeError()
        : runtime() ? t('No positive skill DPS available.', '暂无可用的正数技能 DPS。', '暫無可用的正數技能 DPS。', '사용 가능한 양수 스킬 DPS가 없습니다.')
          : t('Calculating…', '计算中…', '計算中…', '계산 중…')}</Text></If>
    </View>
  </View>
  const groupList = () => <View style={panel}>
    <View style={panelTitle}>
      <Text style={heading}>{t('Skill groups', '技能组', '技能組', '스킬 그룹')}</Text>
      <Text style={muted}>{String(skills().groups.length)}</Text>
    </View>
    <View style={{ gap: 5, padding: 8 }}>
      {skills().groups.map(item => <Button accessibilityLabel={`${item.xmlIndex ?? item.runtimeIndex ?? '—'} · ${item.gems[0]?.name || groupName()}${item.editable ? '' : ` · ${t('Generated', '生成', '生成', '생성됨')}`}`}
        selected={item.id === selectedGroup()?.id} onPress={() => chooseGroup(item.id)} focusVisibleStyle={focusRing}
        style={{ ...row, flexWrap: 'nowrap', gap: compact() ? 10 : 12, position: 'relative', overflow: 'hidden', minHeight: 56, padding: 7,
          borderRadius: 10, borderWidth: 1, borderColor: item.id === selectedGroup()?.id ? '#626262' : '#262626',
          backgroundColor: item.id === selectedGroup()?.id ? '#202020' : '#101010' }} hoverStyle={{ borderColor: '#626262' }}>
        <Image src={skillRowBackground} style={{ position: 'absolute', width: '100%', height: '100%', left: 0, top: 0, opacity: 0.25 }} />
        <GemBadge src={image(gemIconId(item.gems[0]))} name={item.gems[0]?.name || ''} size={34} enabled={item.enabled} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: '#d2d2d2', fontSize: 13, numberOfLines: 1 }}>{item.gems[0]?.name || groupName()}</Text>
          <Text style={{ ...muted, fontSize: 11, numberOfLines: 1 }}>{`${t('Group', '技能组', '技能組', '그룹')} ${item.xmlIndex ?? item.runtimeIndex ?? '—'} · ${item.gems.length} ${t('gems', '宝石', '寶石', '젬')}`}</Text>
        </View>
        <Text style={{ width: 12, flexShrink: 0, textAlign: 'center', color: item.enabled ? '#8ab89a' : '#909090', fontSize: 12 }}>{item.enabled ? '●' : '○'}</Text>
      </Button>)}
      <If when={!skills().groups.length}><Text style={muted}>{noGroup()}</Text></If>
    </View>
  </View>
  const stage = () => <View style={{ ...panel, flexGrow: 1 }}>
    <View style={panelTitle}>
      <Text style={heading}>{t('Skill links', '技能连接', '技能連結', '스킬 연결')}</Text>
      <Text style={muted}>{selectedGroup() ? `${t('Group', '技能组', '技能組', '그룹')} ${selectedGroup()?.xmlIndex ?? selectedGroup()?.runtimeIndex ?? '—'}` : '—'}</Text>
    </View>
    <If when={selectedGroup()} else={<View style={{ padding: 20 }}><Text style={muted}>{noGroup()}</Text></View>}>
      <View style={{ alignItems: 'center', paddingHorizontal: compact() ? 5 : 14, paddingTop: compact() ? 10 : 30, paddingBottom: 18 }}>
        <Button accessibilityLabel={selectedGroup()?.gems[0]?.name || groupName()} selected={selectedGemIndex() === 0}
          onPress={() => gemIndex.set(0)} focusVisibleStyle={focusRing}
          style={{ width: 180, maxWidth: '100%', minHeight: compact() ? 106 : 146, padding: compact() ? 6 : 12, alignItems: 'center', justifyContent: 'center', gap: 6,
            borderWidth: 1, borderColor: selectedGemIndex() === 0 ? '#909090' : '#333333', backgroundColor: '#161616' }}
          hoverStyle={{ borderColor: '#d2d2d2' }}>
          <GemBadge src={image(gemIconId(selectedGroup()?.gems[0]))} name={groupName()} size={54} enabled={selectedGroup()?.gems[0]?.enabled} />
          <Text style={{ color: '#d2d2d2', fontSize: 14, textAlign: 'center', numberOfLines: 2 }}>{groupName()}</Text>
          <Text style={muted}>{`Lv. ${selectedGroup()?.gems[0]?.level ?? '—'}`}</Text>
        </Button>
        <View style={{ width: 1, height: compact() ? 14 : 28, backgroundColor: '#333333' }} />
        <View style={{ width: '100%', maxWidth: 720, minHeight: 118, padding: compact() ? 8 : 18, alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
          <Image src={gemBoxBackground} style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', objectFit: 'fill' }} />
          <View style={{ ...row, gap: 5, justifyContent: 'center' }}>
            {selectedGroup()?.gems.slice(1).map((item, index) => <Button accessibilityLabel={item.name}
              selected={selectedGemIndex() === index + 1} onPress={() => gemIndex.set(index + 1)} focusVisibleStyle={focusRing}
              style={{ width: compact() ? 82 : 92, minHeight: 84, padding: compact() ? 2 : 5, alignItems: 'center', justifyContent: 'center', gap: 3,
                borderWidth: 1, borderColor: selectedGemIndex() === index + 1 ? '#626262' : '#00000000',
                backgroundColor: selectedGemIndex() === index + 1 ? '#202020' : '#00000000' }} hoverStyle={{ borderColor: '#626262' }}>
              <GemBadge src={image(gemIconId(item))} name={item.name} size={39} enabled={item.enabled} />
              <Text style={{ color: '#bababa', fontSize: 11, numberOfLines: 2, textAlign: 'center' }}>{item.name}</Text>
              <Text style={{ ...muted, fontSize: 10 }}>{`Lv. ${item.level}`}</Text>
            </Button>)}
            <If when={(selectedGroup()?.gems.length ?? 0) <= 1}><Text style={muted}>{t('No support gems', '暂无辅助宝石', '暫無輔助寶石', '보조 젬 없음')}</Text></If>
          </View>
        </View>
      </View>
    </If>
  </View>
  const inspector = () => <View style={panel}>
    <View style={panelTitle}><Text style={heading}>{t('Skill details', '技能详情', '技能詳情', '스킬 상세')}</Text></View>
    <If when={selectedGroup()}>
      <View style={{ padding: 12, gap: 12 }}>
        <View style={{ gap: 4 }}>
          <Text style={{ color: '#d2d2d2', fontSize: 16 }}>{selectedGem()?.name || groupName()}</Text>
          <Text style={muted}>{selectedGemIndex() === 0 ? t('Main gem', '主技能宝石', '主技能寶石', '주 스킬 젬')
            : t('Support gem', '辅助宝石', '輔助寶石', '보조 젬')}</Text>
          <If when={selectedGemIndex() === 0}>
            <Text style={muted}>{t('Calculation skill', '计算技能', '計算技能', '계산 스킬') + ': ' + (currentCalculation()?.result?.SkillDetails?.activeSkills?.find(option => option.index === currentCalculation()?.result?.SkillDetails?.activeSkillIndex)?.label || '—')}</Text>
            <Text style={muted}>{t('Effective level', '实际等级', '實際等級', '유효 레벨') + ': ' + (currentCalculation()?.result?.SkillLevel ?? '—')}</Text>
            <Text style={muted}>{t('Variant', '变体', '變體', '변형') + ': ' + (selectedGem()?.variantId || '—')}</Text>
          </If>
        </View>
        <View style={{ gap: 6 }}>
          <Action label={t('Main skill', '主技能', '主技能', '주 스킬')} selected={selectedGroup()?.id === skills().activeGroupId}
            disabled={props.locked || !groupEditable()} onPress={() => { if (groupEditable()) props.apply({ type: 'set-main-socket-group', groupId: String(selectedGroup()!.xmlIndex), section: 'skills' }) }} />
          <Action label={t('Enable group', '启用技能组', '啟用技能組', '스킬 그룹 사용')} selected={selectedGroup()?.enabled}
            disabled={props.locked || !groupEditable()} onPress={() => updateGroup('enabled', !selectedGroup()?.enabled)} />
          <Action label={t('Include in Full DPS', '计入总伤害', '計入總傷害', '전체 DPS에 포함')} selected={selectedGroup()?.includeInFullDps}
            disabled={props.locked || !groupEditable()} onPress={() => updateGroup('includeInFullDPS', !selectedGroup()?.includeInFullDps)} />
        </View>
        <If when={selectedGem()}>
          <View style={{ borderTopWidth: 1, borderColor: '#262626', paddingTop: 12, gap: 10 }}>
            <Text style={heading}>{t('Gem settings', '宝石设置', '寶石設定', '젬 설정')}</Text>
            <EditField label={t('Gem level', '宝石等级', '寶石等級', '젬 레벨')} value={String(selectedGem()?.level ?? '')}
              resetKey={selectedKey()} validate={validateNumber} normalize={value => String(normalizeGemValue('level', Number(value)))}
              applyLabel={applyLabel()} disabled={props.locked || !gemEditable()} apply={value => updateGem('level', value)} />
            <EditField label={t('Gem quality', '宝石品质', '寶石品質', '젬 퀄리티')} value={String(selectedGem()?.quality ?? '')}
              resetKey={selectedKey()} validate={validateNumber} normalize={value => String(normalizeGemValue('quality', Number(value)))}
              applyLabel={applyLabel()} disabled={props.locked || !gemEditable()} apply={value => updateGem('quality', value)} />
            <Action label={t('Enable gem', '启用宝石', '啟用寶石', '젬 사용')} selected={selectedGem()?.enabled}
              disabled={props.locked || !gemEditable()} onPress={() => updateGem('enabled', String(!selectedGem()?.enabled))} />
          </View>
        </If>
      </View>
    </If>
  </View>
  return <View style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <If when={skills().skillSets.length > 0}>
      <View style={{ ...row, paddingHorizontal: 8, paddingVertical: 6 }}>
        <Caption value={t('Skill set', '技能套组', '技能套組', '스킬 세트')} />
        {skills().skillSets.map(set => <Action label={set.title} selected={set.id === skills().activeSkillSetId}
          disabled={props.locked} onPress={() => { props.apply({ type: 'set-active-skill-set', skillSetId: set.id, section: 'skills' }); chooseGroup('') }} />)}
      </View>
    </If>
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 6 }}>
      <View style={{ width: compact() ? 168 : 220, minHeight: 0, gap: 6, backgroundColor: '#101010' }}>
        <Scroll style={{ flexShrink: 1, maxHeight: '42%' }}>{rankingList()}</Scroll>
        <Scroll style={{ flex: 1, minHeight: 0 }}>{groupList()}</Scroll>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <View style={row}>
        <Action label={t('Overview', '概览', '概覽', '개요')} selected={!damage()} onPress={() => damage.set(false)} />
        <Action label={t('Damage calculation', '伤害计算', '傷害計算', '피해 계산')} selected={damage() && !levelScaling()} disabled={props.locked || !selectedGroup()} onPress={() => { levelScaling.set(false); damage.set(true) }} />
        <Action label={t('Level scaling', '等级成长', '等級成長', '레벨 성장')} selected={damage() && levelScaling()} disabled={props.locked || !selectedGroup()} onPress={() => { levelScaling.set(true); damage.set(true) }} />
      </View>
      <If when={damage() && !levelScaling() && !!selectedGroup()}><GroupDamage editor={props} id={selectedGroup()?.id ?? ''} result={currentCalculation()?.result ?? null} error={currentCalculation()?.error ?? ''} /></If>
      <If when={damage() && levelScaling() && !!selectedGroup()}>
        <If when={!!currentCalculation()?.result} else={<Caption value={currentCalculation()?.error || t('Calculating…', '计算中…', '計算中…', '계산 중…')} />}>
          <SkillLevelScaling result={currentCalculation()!.result!} language={props.language} t={t} />
        </If>
      </If>
      <If when={!damage() || !selectedGroup()}>
      <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ flexGrow: 1 }}>
        <View style={{ flexGrow: 1, flexDirection: stacked() ? 'column' : 'row', gap: 6 }}>
          <View style={{ flex: stacked() ? undefined : 1, minWidth: 0 }}>{stage()}</View>
          <View style={{ width: stacked() ? '100%' : compact() ? 220 : 290, backgroundColor: '#101010' }}>{inspector()}</View>
        </View>
      </Scroll>
      </If>
      </View>
    </View>
  </View>
}
