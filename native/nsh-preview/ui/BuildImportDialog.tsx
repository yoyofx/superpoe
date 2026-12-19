import { Scroll, Text, View, type ViewRef } from 'nsh'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { InterfaceDialog as Dialog } from './interfaceScale'
import type { ImportPreview } from './builds'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { Command, Icon } from './WorkbenchShell'

export type ImportChoice = 'new' | 'replace' | 'existing'

export function BuildImportDialog(props: {
  t: Translate; language: Language; preview: ImportPreview; currentName?: string; locked: boolean
  input?: () => JSX.Element; cancel: () => void; choose: (choice: ImportChoice) => void
}) {
  const { t, preview } = props
  const { incoming, conflict, character, treeVersion, nodes, weaponNodes, equipment, skills } = preview
  const { metadata } = incoming
  const title = t('Build import preview', '构筑导入预览', '構築匯入預覽', '빌드 가져오기 미리보기')
  const source = { pob: 'PoB Code', wegame: 'WeGame', 'poe-ninja': 'poe.ninja', local: t('Local', '本地', '本機', '로컬') }[metadata.source]
  const realm = metadata.realm === 'cn' ? t('China', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌')
  const stat = (label: string, value: string | number) => <View style={{ width: '24%', minWidth: 100, flexGrow: 1, gap: 5,
    padding: 10, borderWidth: 1, borderColor: '#262626', backgroundColor: '#101010' }}>
    <Text style={{ color: '#938a79', fontSize: 11 }}>{label}</Text>
    <Text style={{ color: '#d7c9aa', fontSize: 14 }}>{String(value)}</Text>
  </View>
  const Input = props.input
  let cancelButton: ViewRef | undefined
  return <Dialog open role="dialog" accessibilityLabel={title} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!props.locked} onOpenChange={({ open }) => { if (!open) props.cancel() }} onOpen={() => cancelButton?.focus()}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: props.input ? 1180 : 680, flexDirection: 'row', maxHeight: '100%', gap: 10 }}>
    <If when={Input}><Scroll style={{ flex: 1, minWidth: 0 }}><Input /></Scroll></If>
    <View style={{ flex: 1, minWidth: 0, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18,
        paddingVertical: 12, borderBottomWidth: 1, borderColor: '#403b30', backgroundColor: '#161616' }}>
        <View style={{ gap: 3 }}><Text style={{ color: '#8a8170', fontSize: 11 }}>{source}</Text>
          <Text style={{ color: '#f1f1f1', fontFamily: 'Georgia', fontSize: 18 }}>{title}</Text></View>
        <Command icon="X" compact label={t('Close', '关闭', '關閉', '닫기')} disabled={props.locked} onPress={props.cancel} />
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 18, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottomWidth: 1, borderColor: '#39362e' }}>
          <View style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
            <Icon name="FileInput" size={20} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{metadata.name}</Text>
            <Text style={{ color: '#9b9180', fontSize: 12 }}>{source + ' · ' + realm + ' · ' + character.split(' · ').map(value => translateClassName(value, props.language)).join(' · ')}</Text>
          </View>
        </View>
        <Caption value={t('Tree version: ', '天赋版本：', '天賦版本：', '트리 버전: ') + treeVersion} />
        <View style={{ ...row, alignItems: 'stretch' }}>
          {stat(t('Allocated nodes', '分配节点', '已配置節點', '할당된 노드'), nodes)}
          {stat(t('Weapon nodes', '武器组节点', '武器組節點', '무기 세트 노드'), weaponNodes)}
          {stat(t('Equipped items', '已装备', '已裝備', '장착 아이템'), equipment)}
          {stat(t('Skill groups', '技能组', '技能組', '스킬 그룹'), skills)}
        </View>
        <If when={conflict}>
          <View style={{ gap: 6, padding: 10, borderWidth: 1, borderColor: '#70583a', backgroundColor: '#241c12' }}>
            <Caption color="#e2bc7b" value={t('Same ID in library: ', '库内同 ID 构筑：', '庫內相同 ID 構築：', '동일 ID 빌드: ') + conflict?.name} />
            <Caption value={t('Library revision: ', '库内修订：', '庫內修訂：', '보관함 버전: ') + conflict?.fileRevision + ' · '
              + t('File revision: ', '文件修订：', '檔案修訂：', '파일 버전: ') + incoming.fileRevision} />
          </View>
        </If>
        <If when={!conflict && props.currentName}>
          <Caption value={t('Current build: ', '当前构筑：', '目前構築：', '현재 빌드: ') + props.currentName} />
        </If>
        <Caption color="#a59b87" value={incoming.autoUpdate?.enabled
          ? t('Confirming saves the build immediately and checks its source every 5 minutes.',
            '确认导入或替换后立即保存构筑，每 5 分钟检查一次来源。', '確認匯入或取代後立即儲存構築，每 5 分鐘檢查一次來源。', '확인하면 빌드가 즉시 저장되고 5분마다 원본을 확인합니다.')
          : t('Imports and replacements open as drafts. Save the build to write to the library.',
          '导入或替换后先打开草稿，点击「保存构筑」才会写入构筑库。', '匯入或取代後先開啟草稿，按「儲存構築」才寫入構築庫。', '가져오기와 교체는 초안으로 열립니다. 빌드를 저장하면 보관함에 반영됩니다.')} />
      </Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderColor: '#403b30' }}>
        <Action label={t('Cancel import', '取消导入', '取消匯入', '가져오기 취소')} onPress={props.cancel} disabled={props.locked}
          buttonRef={button => { cancelButton = button }} />
        <View style={{ flexGrow: 1 }} />
        <If when={conflict}>
          <Action label={t('Open library version', '打开库内版本', '開啟庫內版本', '보관함 버전 열기')} disabled={props.locked} onPress={() => props.choose('existing')} />
        </If>
        <If when={conflict || props.currentName}>
          <Action label={conflict ? t('Replace library version', '替换库内版本', '取代庫內版本', '보관함 버전 교체')
            : t('Replace current build', '替换当前构筑', '取代目前構築', '현재 빌드 교체')} disabled={props.locked} onPress={() => props.choose('replace')} />
        </If>
        <Action selected label={conflict ? t('Open as copy', '作为副本打开', '以副本開啟', '복사본으로 열기')
          : t('Import as new build', '作为新构筑导入', '作為新構築匯入', '새 빌드로 가져오기')} disabled={props.locked} onPress={() => props.choose('new')} />
      </View>
    </View>
    </View>
  </Dialog>
}
