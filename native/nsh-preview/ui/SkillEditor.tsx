import { DamageReport } from './DamageReport'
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
import { focusRing } from './WorkbenchShell'

const muted = { color: '#908675', fontSize: 12 } as const
const heading = { color: '#bbaa83', fontSize: 13, fontFamily: 'Georgia' } as const
const panel = { borderWidth: 1, borderColor: '#454137', backgroundColor: '#10120f' } as const
const panelTitle = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  minHeight: 42, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: '#39362f' } as const

function GemBadge(props: { src?: string; name: string; size: number; enabled?: boolean }) {
  return <View style={{ width: props.size, height: props.size, alignItems: 'center', justifyContent: 'center', opacity: props.enabled === false ? 0.55 : 1 }}>
    <Image src={gemBackground} style={{ position: 'absolute', width: props.size, height: props.size }} />
    <If when={props.src} else={<Text style={{ color: '#c9ad74', fontSize: props.size * 0.4 }}>{props.name.slice(0, 1) || '?'}</Text>}>
      <Image src={props.src!} style={{ width: props.size - 4, height: props.size - 4, objectFit: 'contain', pointerEvents: 'none' }} />
    </If>
  </View>
}

interface SkillProps extends EditorProps {
  focusGroup?: { id: string }; session: ActiveBuildSession; language: Language; buildName: string
}

function GroupDamage(props: { editor: SkillProps; id: string }) {
  const { editor } = props
  const result = signal<CalcResult | null>(null)
  const error = signal('')
  effect(() => {
    const session = editor.session, revision = editor.revision, skillGroupId = props.id
    let active = true
    cleanup(() => { active = false })
    result.set(null)
    error.set('')
    if (!skillGroupId) return
    const { xml } = session.object.snapshot()
    void host.call<CalcResult>('build.calculate', { xml, skillGroupId, calcMode: getImportedCalculationMode(xml) }, { timeout: 0 })
      .then(value => { if (active && session.revision === revision) result.set(value) }, reason => { if (active) error.set(String(reason)) })
  })
  return <If when={!!result()} else={<Caption value={error() || editor.t('Calculating…', '计算中…', '計算中…', '계산 중…')} />}>
    <DamageReport session={editor.session} revision={editor.revision} result={result()} locked={editor.locked} language={editor.language} t={editor.t} buildName={editor.buildName} groupId={props.id} />
  </If>
}

export function SkillEditor(props: SkillProps) {
  const { t } = props
  const skills = computed(() => { props.revision; return parseSkillsObject(props.object) })
  const damage = signal(false)
  const groupId = signal('')
  const gemIndex = signal(0)
  const width = signal(1000)
  const compact = () => width() < 890
  const stacked = () => width() < 650
  const selectedGroup = () => skills().groups.find(item => item.id === groupId())
    ?? skills().groups.find(item => item.id === skills().activeGroupId) ?? skills().groups[0]
  const selectedGemIndex = () => Math.min(gemIndex(), Math.max(0, (selectedGroup()?.gems.length ?? 0) - 1))
  const selectedGem = () => selectedGroup()?.gems[selectedGemIndex()]
  const image = editorIcons(() => [
    ...skills().groups.map(group => gemIconId(group.gems[0])),
    ...(selectedGroup()?.gems.map(gemIconId) ?? []),
  ])
  const selectedKey = () => `${skills().activeSkillSetId}:${selectedGroup()?.id ?? ''}:${selectedGemIndex()}`
  effect(() => { props.object; groupId.set(''); gemIndex.set(0) })
  effect(() => {
    const focus = props.focusGroup
    if (focus) { groupId.set(focus.id); gemIndex.set(0) }
  })
  const chooseGroup = (id: string) => { groupId.set(id); gemIndex.set(0) }
  const target = () => ({ skillSetId: skills().activeSkillSetId, skillIndex: Number(selectedGroup()?.id) - 1, section: 'skills' })
  const updateGroup = (name: string, value: boolean) => {
    if (!props.locked && selectedGroup()) props.apply({ type: 'update-skill-group', ...target(), attributes: { [name]: String(value) } })
  }
  const updateGem = (name: string, value: string) => {
    if (!props.locked && selectedGem()) props.apply({ type: 'update-skill-gem', ...target(), gemIndex: selectedGemIndex(), attributes: { [name]: value } })
  }
  const validateNumber = (value: string) => /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()) && Number.isFinite(Number(value))
    ? undefined : t('Enter a number.', '请输入数字。', '請輸入數字。', '숫자를 입력하세요.')
  const applyLabel = () => t('Apply', '应用', '套用', '적용')
  const noGroup = () => t('No skill groups in this build.', '此构筑暂无技能组。', '此構築暫無技能組。', '이 빌드에 스킬 그룹이 없습니다.')
  const groupName = () => selectedGroup()?.gems[0]?.name || t('Unknown skill', '未知技能', '未知技能', '알 수 없는 스킬')
  const groupList = () => <View style={panel}>
    <View style={panelTitle}>
      <Text style={heading}>{t('Skill groups', '技能组', '技能組', '스킬 그룹')}</Text>
      <Text style={muted}>{String(skills().groups.length)}</Text>
    </View>
    <View style={{ gap: 5, padding: 8 }}>
      {skills().groups.map(item => <Button accessibilityLabel={item.id + ' · ' + (item.gems[0]?.name || groupName())}
        selected={item.id === selectedGroup()?.id} onPress={() => chooseGroup(item.id)} focusVisibleStyle={focusRing}
        style={{ ...row, flexWrap: 'nowrap', position: 'relative', overflow: 'hidden', minHeight: 56, padding: 7,
          borderWidth: 1, borderColor: item.id === selectedGroup()?.id ? '#816d45' : '#39352d',
          backgroundColor: item.id === selectedGroup()?.id ? '#211d14' : '#10120f' }} hoverStyle={{ borderColor: '#816d45' }}>
        <Image src={skillRowBackground} style={{ position: 'absolute', width: '100%', height: '100%', left: 0, top: 0, opacity: 0.25 }} />
        <GemBadge src={image(gemIconId(item.gems[0]))} name={item.gems[0]?.name || ''} size={34} enabled={item.enabled} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: '#d1c3a7', fontSize: 13, numberOfLines: 1 }}>{item.gems[0]?.name || groupName()}</Text>
          <Text style={{ ...muted, fontSize: 11, numberOfLines: 1 }}>{`${t('Group', '技能组', '技能組', '그룹')} ${item.id} · ${item.gems.length} ${t('gems', '宝石', '寶石', '젬')}`}</Text>
        </View>
        <Text style={{ color: item.enabled ? '#8ab89a' : '#786e61', fontSize: 12 }}>{item.enabled ? '●' : '○'}</Text>
      </Button>)}
      <If when={!skills().groups.length}><Text style={muted}>{noGroup()}</Text></If>
    </View>
  </View>
  const stage = () => <View style={{ ...panel, flexGrow: 1 }}>
    <View style={panelTitle}>
      <Text style={heading}>{t('Skill links', '技能连接', '技能連結', '스킬 연결')}</Text>
      <Text style={muted}>{selectedGroup() ? `${t('Group', '技能组', '技能組', '그룹')} ${selectedGroup()?.id}` : '—'}</Text>
    </View>
    <If when={selectedGroup()} else={<View style={{ padding: 20 }}><Text style={muted}>{noGroup()}</Text></View>}>
      <View style={{ alignItems: 'center', paddingHorizontal: compact() ? 5 : 14, paddingTop: compact() ? 10 : 30, paddingBottom: 18 }}>
        <Button accessibilityLabel={selectedGroup()?.gems[0]?.name || groupName()} selected={selectedGemIndex() === 0}
          onPress={() => gemIndex.set(0)} focusVisibleStyle={focusRing}
          style={{ width: 180, maxWidth: '100%', minHeight: compact() ? 106 : 146, padding: compact() ? 6 : 12, alignItems: 'center', justifyContent: 'center', gap: 6,
            borderWidth: 1, borderColor: selectedGemIndex() === 0 ? '#a38a58' : '#655a43', backgroundColor: '#181914' }}
          hoverStyle={{ borderColor: '#c0a66b' }}>
          <GemBadge src={image(gemIconId(selectedGroup()?.gems[0]))} name={groupName()} size={54} enabled={selectedGroup()?.gems[0]?.enabled} />
          <Text style={{ color: '#d5c69f', fontSize: 14, textAlign: 'center', numberOfLines: 2 }}>{groupName()}</Text>
          <Text style={muted}>{`Lv. ${selectedGroup()?.gems[0]?.level ?? '—'}`}</Text>
        </Button>
        <View style={{ width: 1, height: compact() ? 14 : 28, backgroundColor: '#66583a' }} />
        <View style={{ width: '100%', maxWidth: 720, minHeight: 118, padding: compact() ? 8 : 18, alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
          <Image src={gemBoxBackground} style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', objectFit: 'fill' }} />
          <View style={{ ...row, gap: 5, justifyContent: 'center' }}>
            {selectedGroup()?.gems.slice(1).map((item, index) => <Button accessibilityLabel={item.name}
              selected={selectedGemIndex() === index + 1} onPress={() => gemIndex.set(index + 1)} focusVisibleStyle={focusRing}
              style={{ width: compact() ? 82 : 92, minHeight: 84, padding: compact() ? 2 : 5, alignItems: 'center', justifyContent: 'center', gap: 3,
                borderWidth: 1, borderColor: selectedGemIndex() === index + 1 ? '#816d45' : '#00000000',
                backgroundColor: selectedGemIndex() === index + 1 ? '#1c1a14' : '#00000000' }} hoverStyle={{ borderColor: '#816d45' }}>
              <GemBadge src={image(gemIconId(item))} name={item.name} size={39} enabled={item.enabled} />
              <Text style={{ color: '#c0b39a', fontSize: 11, numberOfLines: 2, textAlign: 'center' }}>{item.name}</Text>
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
          <Text style={{ color: '#d0c19d', fontSize: 16 }}>{selectedGem()?.name || groupName()}</Text>
          <Text style={muted}>{selectedGemIndex() === 0 ? t('Main gem', '主技能宝石', '主技能寶石', '주 스킬 젬')
            : t('Support gem', '辅助宝石', '輔助寶石', '보조 젬')}</Text>
        </View>
        <View style={{ gap: 6 }}>
          <Action label={t('Main skill', '主技能', '主技能', '주 스킬')} selected={selectedGroup()?.id === skills().activeGroupId}
            disabled={props.locked} onPress={() => { if (selectedGroup()) props.apply({ type: 'set-main-socket-group', groupId: selectedGroup()!.id, section: 'skills' }) }} />
          <Action label={t('Enable group', '启用技能组', '啟用技能組', '스킬 그룹 사용')} selected={selectedGroup()?.enabled}
            disabled={props.locked} onPress={() => updateGroup('enabled', !selectedGroup()?.enabled)} />
          <Action label={t('Include in Full DPS', '计入总伤害', '計入總傷害', '전체 DPS에 포함')} selected={selectedGroup()?.includeInFullDps}
            disabled={props.locked} onPress={() => updateGroup('includeInFullDPS', !selectedGroup()?.includeInFullDps)} />
        </View>
        <If when={selectedGem()}>
          <View style={{ borderTopWidth: 1, borderColor: '#39362f', paddingTop: 12, gap: 10 }}>
            <Text style={heading}>{t('Gem settings', '宝石设置', '寶石設定', '젬 설정')}</Text>
            <EditField label={t('Gem level', '宝石等级', '寶石等級', '젬 레벨')} value={String(selectedGem()?.level ?? '')}
              resetKey={selectedKey()} validate={validateNumber} normalize={value => String(normalizeGemValue('level', Number(value)))}
              applyLabel={applyLabel()} disabled={props.locked} apply={value => updateGem('level', value)} />
            <EditField label={t('Gem quality', '宝石品质', '寶石品質', '젬 퀄리티')} value={String(selectedGem()?.quality ?? '')}
              resetKey={selectedKey()} validate={validateNumber} normalize={value => String(normalizeGemValue('quality', Number(value)))}
              applyLabel={applyLabel()} disabled={props.locked} apply={value => updateGem('quality', value)} />
            <Action label={t('Enable gem', '启用宝石', '啟用寶石', '젬 사용')} selected={selectedGem()?.enabled}
              disabled={props.locked} onPress={() => updateGem('enabled', String(!selectedGem()?.enabled))} />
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
      <Scroll style={{ width: compact() ? 168 : 220, backgroundColor: '#10120f' }}>{groupList()}</Scroll>
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <View style={row}>
        <Action label={t('Overview', '概览', '概覽', '개요')} selected={!damage()} onPress={() => damage.set(false)} />
        <Action label={t('Damage calculation', '伤害计算', '傷害計算', '피해 계산')} selected={damage()} disabled={props.locked || !selectedGroup()} onPress={() => damage.set(true)} />
      </View>
      <If when={damage() && !!selectedGroup()}><GroupDamage editor={props} id={selectedGroup()?.id ?? ''} /></If>
      <If when={!damage() || !selectedGroup()}>
      <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ flexGrow: 1 }}>
        <View style={{ flexGrow: 1, flexDirection: stacked() ? 'column' : 'row', gap: 6 }}>
          <View style={{ flex: stacked() ? undefined : 1, minWidth: 0 }}>{stage()}</View>
          <View style={{ width: stacked() ? '100%' : compact() ? 220 : 290, backgroundColor: '#10120f' }}>{inspector()}</View>
        </View>
      </Scroll>
      </If>
      </View>
    </View>
  </View>
}
