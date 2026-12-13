import { View, type ViewRef } from 'nsh'
import { InterfaceDialog as Dialog } from './interfaceScale'
import type { ImportPreview } from './builds'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

export type ImportChoice = 'new' | 'replace' | 'existing'

export function BuildImportDialog(props: {
  t: Translate; preview: ImportPreview; currentName?: string; locked: boolean
  cancel: () => void; choose: (choice: ImportChoice) => void
}) {
  const { t, preview } = props
  const { incoming, conflict, character, treeVersion, nodes, weaponNodes, equipment, skills } = preview
  const { metadata } = incoming
  const title = t('Build import preview', '构筑导入预览', '構築匯入預覽', '빌드 가져오기 미리보기')
  const source = { pob: 'PoB Code', wegame: 'WeGame', 'poe-ninja': 'poe.ninja', local: t('Local', '本地', '本機', '로컬') }[metadata.source]
  const realm = metadata.realm === 'cn' ? t('China', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌')
  let cancelButton: ViewRef | undefined
  return <Dialog open role="dialog" accessibilityLabel={title} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!props.locked} onOpenChange={({ open }) => { if (!open) props.cancel() }} onOpen={() => cancelButton?.focus()}
    backdropStyle={{ backgroundColor: '#101822aa' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 580, gap: 10, padding: 16, borderRadius: 6, backgroundColor: '#192536' }}>
      <Caption value={title} color="#ffffff" />
      <Caption value={metadata.name + ' · ' + source + ' · ' + realm} />
      <Caption value={character + ' · ' + t('Tree version: ', '天赋版本：', '天賦版本：', '트리 버전: ') + treeVersion} />
      <View style={row}>
        <Caption value={t('Allocated nodes: ', '分配节点：', '已配置節點：', '할당된 노드: ') + nodes} />
        <Caption value={t('Weapon nodes: ', '武器组节点：', '武器組節點：', '무기 세트 노드: ') + weaponNodes} />
        <Caption value={t('Equipped items: ', '已装备：', '已裝備：', '장착 아이템: ') + equipment} />
        <Caption value={t('Skill groups: ', '技能组：', '技能組：', '스킬 그룹: ') + skills} />
      </View>
      <If when={conflict}>
        <Caption color="#fed394" value={t('Same ID in library: ', '库内同 ID 构筑：', '庫內相同 ID 構築：', '동일 ID 빌드: ') + conflict?.name} />
        <Caption value={t('Library revision: ', '库内修订：', '庫內修訂：', '보관함 버전: ') + conflict?.fileRevision + ' · '
          + t('File revision: ', '文件修订：', '檔案修訂：', '파일 버전: ') + incoming.fileRevision} />
      </If>
      <If when={!conflict && props.currentName}>
        <Caption value={t('Current build: ', '当前构筑：', '目前構築：', '현재 빌드: ') + props.currentName} />
      </If>
      <Caption value={incoming.autoUpdate?.enabled
        ? t('Confirming saves the build immediately and checks its source every 5 minutes.',
          '确认导入或替换后立即保存构筑，每 5 分钟检查一次来源。', '確認匯入或取代後立即儲存構築，每 5 分鐘檢查一次來源。', '확인하면 빌드가 즉시 저장되고 5분마다 원본을 확인합니다.')
        : t('Imports and replacements open as drafts. Save the build to write to the library.',
        '导入或替换后先打开草稿，点击「保存构筑」才会写入构筑库。', '匯入或取代後先開啟草稿，按「儲存構築」才寫入構築庫。', '가져오기와 교체는 초안으로 열립니다. 빌드를 저장하면 보관함에 반영됩니다.')} />
      <View style={row}>
        <Action label={t('Cancel import', '取消导入', '取消匯入', '가져오기 취소')} onPress={props.cancel} disabled={props.locked}
          buttonRef={button => { cancelButton = button }} />
        <If when={conflict}>
          <Action label={t('Open library version', '打开库内版本', '開啟庫內版本', '보관함 버전 열기')} disabled={props.locked} onPress={() => props.choose('existing')} />
        </If>
        <If when={conflict || props.currentName}>
          <Action label={conflict ? t('Replace library version', '替换库内版本', '取代庫內版本', '보관함 버전 교체')
            : t('Replace current build', '替换当前构筑', '取代目前構築', '현재 빌드 교체')} disabled={props.locked} onPress={() => props.choose('replace')} />
        </If>
        <Action label={conflict ? t('Open as copy', '作为副本打开', '以副本開啟', '복사본으로 열기')
          : t('Import as new build', '作为新构筑导入', '作為新構築匯入', '새 빌드로 가져오기')} disabled={props.locked} onPress={() => props.choose('new')} />
      </View>
    </View>
  </Dialog>
}
