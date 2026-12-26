import { Scroll, Text, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { InterfaceDialog as Dialog } from './interfaceScale'
import type { ImportPreview } from './builds'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { Command, focusRing, Icon } from './WorkbenchShell'

export type ImportChoice = 'new' | 'replace' | 'existing'
export type ImportMode = 'code' | 'wegame' | 'link'

export function BuildImportForm(props: {
  t: Translate; mode: ImportMode; setMode: (mode: ImportMode) => void; locked: boolean; hasPreview: boolean; wide: boolean
  realm: 'cn' | 'global'; setRealm: (realm: 'cn' | 'global') => void
  code: string; setCode: (value: string) => void; wegameUrl: string; setWegameUrl: (value: string) => void
  ninjaUrl: string; setNinjaUrl: (value: string) => void; autoUpdate: boolean; setAutoUpdate: (value: boolean) => void
  message: string; cancel: () => void; pickFile: () => void; importCode: () => void; importRemote: (source: 'wegame' | 'poe-ninja') => void
}) {
  const { t } = props
  const twoColumns = () => props.wide && !props.hasPreview
  const source = (mode: ImportMode, icon: string, label: string, description: string) => <Button
    accessibilityLabel={label} selected={props.mode === mode} disabled={props.locked} onPress={() => props.setMode(mode)}
    focusVisibleStyle={focusRing} hoverStyle={{ borderColor: '#626262' }}
    style={{ flexGrow: 1, flexBasis: 130, minHeight: 68, padding: 10, gap: 8, flexDirection: 'row', alignItems: 'center',
      borderWidth: 1, borderRadius: 12, borderColor: props.mode === mode ? '#777777' : '#333333', backgroundColor: props.mode === mode ? '#292929' : '#161616' }}>
    <Icon name={icon} size={18} />
    <View style={{ flex: 1, gap: 4 }}><Text style={{ color: '#f1f1f1', fontSize: 13 }}>{label}</Text><Text style={{ color: '#aaaaaa', fontSize: 11, numberOfLines: 2 }}>{description}</Text></View>
  </Button>
  const step = (number: string, title: string, detail?: string) => <View style={{ ...row, alignItems: 'flex-start' }}>
    <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#292929' }}><Text style={{ color: '#f1f1f1', fontSize: 12 }}>{number}</Text></View>
    <View style={{ flex: 1, gap: 4 }}><Text style={{ color: '#f1f1f1', fontSize: 15 }}>{title}</Text><If when={detail}><Text style={{ color: '#aaaaaa', fontSize: 12 }}>{detail}</Text></If></View>
  </View>
  return <View style={{ width: '100%', maxWidth: props.wide ? 1180 : 590, padding: 20, gap: 14, borderWidth: props.hasPreview ? 0 : 1, borderRadius: props.hasPreview ? 0 : 18, borderColor: '#333333', backgroundColor: '#101010' }}>
    <View style={row}>
      <Icon name="FileInput" size={22} />
      <View style={{ flex: 1, gap: 4 }}><Text style={{ fontSize: 18, color: '#f1f1f1' }}>{t('Import build', '导入构筑', '匯入構築', '빌드 가져오기')}</Text>
        <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('Choose a source, parse it, then confirm the import.', '选择来源并解析预览，然后确认导入方式。', '選擇來源並解析預覽，然後確認匯入方式。', '원본을 선택하고 분석한 뒤 가져오기 방식을 확인하세요.')}</Text></View>
      <Command compact icon="X" label={t('Cancel', '取消', '取消', '취소')} disabled={props.locked} onPress={props.cancel} />
    </View>
    {step('1', t('Choose an import source', '选择导入方式', '選擇匯入方式', '가져오기 방식 선택'))}
    <View style={{ ...row, alignItems: 'stretch' }}>
      {source('code', 'FileInput', 'PoB Code', t('Paste a PoB2 export code', '粘贴 PoB2 导出代码', '貼上 PoB2 匯出代碼', 'PoB2 코드 붙여넣기'))}
      {source('wegame', 'Copy', 'WeGame', t('Convert a share link', '转换分享链接', '轉換分享連結', '공유 링크 변환'))}
      {source('link', 'Globe2', 'poe.ninja', t('Load a character link', '读取角色链接', '讀取角色連結', '캐릭터 링크 불러오기'))}
    </View>
    <View style={{ flexDirection: twoColumns() ? 'row' : 'column', alignItems: 'stretch', gap: 14 }}>
    <View style={{ flex: twoColumns() ? 6 : undefined, minWidth: 0, gap: 12, padding: 14, borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#0a0a0a' }}>
      {step('2', t('Enter and parse', '填写并解析', '填寫並解析', '입력 및 분석'), t('Choose the game realm and enter the source.', '选择游戏区服并填写来源。', '選擇遊戲區服並填寫來源。', '게임 리전을 선택하고 원본을 입력하세요.'))}
      <View style={{ ...row, padding: 10, borderWidth: 1, borderRadius: 10, borderColor: '#333333' }}>
        <Text style={{ color: '#d2d2d2', fontSize: 13 }}>{t('Game realm', '游戏区服', '遊戲區服', '게임 리전')}</Text>
        <View style={{ flexGrow: 1 }} />
        <Action label={t('Tencent CN', '腾讯服（国服）', '騰訊服（中國服）', 'Tencent 중국')} selected={(props.mode === 'wegame') || (props.mode === 'code' && props.realm === 'cn')}
          disabled={props.locked || props.mode !== 'code'} onPress={() => props.setRealm('cn')} />
        <Action label={t('Global', '国际服', '國際服', '글로벌')} selected={(props.mode === 'link') || (props.mode === 'code' && props.realm === 'global')}
          disabled={props.locked || props.mode !== 'code'} onPress={() => props.setRealm('global')} />
      </View>
      <If when={props.mode === 'code'}><View style={{ gap: 6 }}>
        <Text style={{ color: '#f1f1f1', fontSize: 13 }}>{t('PoB2 build code', 'PoB2 构筑代码', 'PoB2 構築代碼', 'PoB2 빌드 코드')}</Text>
        <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('Copy the complete export code from PoB2 and paste it below.', '复制 PoB2 完整导出代码并粘贴到下方。', '複製 PoB2 完整匯出代碼並貼到下方。', 'PoB2의 전체 내보내기 코드를 아래에 붙여넣으세요.')}</Text>
        <View style={row}><Field label="PoB Code" value={props.code} onChange={props.setCode} multiline minHeight={132} maxHeight={144} disabled={props.locked} /></View>
      </View></If>
      <If when={props.mode === 'link'}><View style={row}><Field label={t('poe.ninja character link', 'poe.ninja 角色链接', 'poe.ninja 角色連結', 'poe.ninja 캐릭터 링크')}
        placeholder="https://poe.ninja/poe2/profile/.../character/..." value={props.ninjaUrl} onChange={props.setNinjaUrl} disabled={props.locked} /></View></If>
      <If when={props.mode === 'wegame'}><View style={row}><Field label={t('WeGame share link', 'WeGame 分享链接', 'WeGame 分享連結', 'WeGame 공유 링크')}
        placeholder="https://www.wegame.com.cn/helper/poe2/#/share/..." value={props.wegameUrl} onChange={props.setWegameUrl} disabled={props.locked} /></View></If>
      <If when={props.mode !== 'code'}><Action label={t('Auto-update every 5 min', '每 5 分钟自动更新', '每 5 分鐘自動更新', '5분마다 자동 업데이트')}
        selected={props.autoUpdate} disabled={props.locked} onPress={() => props.setAutoUpdate(!props.autoUpdate)} /></If>
      <If when={props.mode === 'code'}><Command icon="FileInput" label={t('Parse preview', '解析预览', '解析預覽', '미리 보기 분석')}
        accessibilityLabel={t('Import PoB Code', '导入 PoB Code', '匯入 PoB Code', 'PoB Code 가져오기')} primary disabled={props.locked || !props.code.trim()} onPress={props.importCode} /></If>
      <If when={props.mode === 'link'}><Command icon="FileInput" label={t('Parse preview', '解析预览', '解析預覽', '미리 보기 분석')}
        accessibilityLabel={t('Import poe.ninja character', '导入 poe.ninja 角色', '匯入 poe.ninja 角色', 'poe.ninja 캐릭터 가져오기')} primary disabled={props.locked || !props.ninjaUrl.trim()} onPress={() => props.importRemote('poe-ninja')} /></If>
      <If when={props.mode === 'wegame'}><Command icon="FileInput" label={t('Parse preview', '解析预览', '解析預覽', '미리 보기 분석')}
        accessibilityLabel={t('Import WeGame build', '导入 WeGame 构筑', '匯入 WeGame 構築', 'WeGame 빌드 가져오기')} primary disabled={props.locked || !props.wegameUrl.trim()} onPress={() => props.importRemote('wegame')} /></If>
      <If when={props.message}><Caption value={props.message} color="#f0b996" /></If>
    </View>
    <If when={!props.hasPreview}><View style={{ flex: twoColumns() ? 4 : undefined, minWidth: 0, gap: 12, padding: 14, borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#0a0a0a' }}>
      {step('3', t('Review and confirm', '预览并确认', '預覽並確認', '미리 보고 확인'), t('Check the parsed build before choosing how to import it.', '核对解析结果，再选择导入方式。', '核對解析結果，再選擇匯入方式。', '분석 결과를 확인한 뒤 가져오기 방식을 선택하세요.'))}
      <View style={{ flexGrow: 1, minHeight: twoColumns() ? 252 : 150, padding: 20, gap: 12, borderWidth: 1, borderRadius: 10, borderColor: '#333333', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#161616' }}><Icon name="FileInput" size={22} /></View>
        <Text style={{ color: '#f1f1f1', fontSize: 15, textAlign: 'center' }}>{t('Waiting for a parsed build', '等待解析构筑', '等待解析構築', '분석된 빌드 대기')}</Text>
        <Text style={{ color: '#aaaaaa', fontSize: 12, textAlign: 'center' }}>{t('The summary appears after parsing. Nothing is imported until you confirm.', '解析后显示构筑概况，确认前不会导入或覆盖。', '解析後顯示構築概況，確認前不會匯入或覆蓋。', '분석 후 요약이 표시되며 확인 전에는 가져오지 않습니다.')}</Text>
        <View style={{ ...row, justifyContent: 'center', gap: 5 }}>
          {[t('Class & ascendancy', '职业与升华', '職業與昇華', '클래스와 전직'), t('Tree & nodes', '天赋与节点', '天賦與節點', '패시브와 노드'), t('Gear & skills', '装备与技能', '裝備與技能', '장비와 스킬')].map(label => <Text style={{ color: '#aaaaaa', fontSize: 11, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderRadius: 10, borderColor: '#333333' }}>{label}</Text>)}
        </View>
      </View>
    </View></If>
    </View>
    <View style={{ ...row, paddingTop: 12, borderTopWidth: 1, borderColor: '#333333' }}>
      <If when={!props.hasPreview}><Action label={t('Cancel import', '取消导入', '取消匯入', '가져오기 취소')} disabled={props.locked} onPress={props.cancel} /></If>
      <Command icon="FolderOpen" label={t('Open .spoe…', '打开 .spoe…', '開啟 .spoe…', '.spoe 열기…')} disabled={props.locked} onPress={props.pickFile} />
      <If when={!props.hasPreview}>
        <View style={{ flexGrow: 1, minWidth: 100 }}><Text style={{ color: '#aaaaaa', fontSize: 11 }}>{t('Parse a preview first, then choose how to import.', '请先解析预览，再选择导入方式。', '請先解析預覽，再選擇匯入方式。', '먼저 미리 보기를 분석한 뒤 가져오기 방식을 선택하세요.')}</Text></View>
        <Action label={t('Import as new build', '作为新构筑导入', '作為新構築匯入', '새 빌드로 가져오기')} disabled onPress={() => {}} />
      </If>
    </View>
  </View>
}

export function BuildImportDialog(props: {
  t: Translate; language: Language; preview: ImportPreview; currentName?: string; locked: boolean
  input?: () => JSX.Element; cancel: () => void; choose: (choice: ImportChoice) => void
}) {
  const { t, preview } = props
  const { incoming, conflict, character, treeVersion, nodes, weaponNodes, equipment, skills } = preview
  const { metadata } = incoming
  const title = t('Review and confirm', '预览并确认', '預覽並確認', '미리 보고 확인')
  const source = { pob: 'PoB Code', wegame: 'WeGame', 'poe-ninja': 'poe.ninja', local: t('Local', '本地', '本機', '로컬') }[metadata.source]
  const realm = metadata.realm === 'cn' ? t('China', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌')
  const stat = (label: string, value: string | number) => <View style={{ width: '24%', minWidth: 100, flexGrow: 1, gap: 5,
    padding: 10, borderWidth: 1, borderRadius: 10, borderColor: '#333333', backgroundColor: '#101010' }}>
    <Text style={{ color: '#aaaaaa', fontSize: 11 }}>{label}</Text>
    <Text style={{ color: '#f1f1f1', fontSize: 14 }}>{String(value)}</Text>
  </View>
  const Input = props.input
  let cancelButton: ViewRef | undefined
  return <Dialog open role="dialog" accessibilityLabel={title} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!props.locked} onOpenChange={({ open }) => { if (!open) props.cancel() }} onOpen={() => cancelButton?.focus()}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: props.input ? 1180 : 680, flexDirection: 'row', maxHeight: '100%',
      borderWidth: props.input ? 1 : 0, borderRadius: 18, overflow: 'hidden', borderColor: '#333333', backgroundColor: '#101010' }}>
    <If when={Input}><Scroll style={{ flex: 6, minWidth: 0 }}><Input /></Scroll></If>
    <View style={{ flex: props.input ? 4 : 1, minWidth: 0, maxHeight: '100%', borderRadius: props.input ? 0 : 18, overflow: 'hidden',
      borderWidth: props.input ? 0 : 1, borderLeftWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18,
        paddingVertical: 12, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
        <View style={{ ...row, gap: 10 }}><View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#292929' }}><Text style={{ color: '#f1f1f1', fontSize: 12 }}>3</Text></View>
          <View style={{ gap: 3 }}><Text style={{ color: '#f1f1f1', fontSize: 16 }}>{title}</Text>
            <Text style={{ color: '#aaaaaa', fontSize: 11 }}>{t('Check the parsed build before importing.', '导入前请核对解析结果。', '匯入前請核對解析結果。', '가져오기 전에 분석 결과를 확인하세요.')}</Text></View></View>
        <Command icon="X" compact label={t('Close', '关闭', '關閉', '닫기')} disabled={props.locked} onPress={props.cancel} />
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 18, gap: 12 }}>
        <Text style={{ color: '#a9d4ae', fontSize: 12 }}>{t('Parsed successfully', '解析成功', '解析成功', '분석 성공')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottomWidth: 1, borderColor: '#333333' }}>
          <View style={{ width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
            <Icon name="FileInput" size={20} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{metadata.name}</Text>
            <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{source + ' · ' + realm + ' · ' + character.split(' · ').map(value => translateClassName(value, props.language)).join(' · ')}</Text>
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
        <Caption color="#aaaaaa" value={incoming.autoUpdate?.enabled
          ? t('Confirming saves the build immediately and checks its source every 5 minutes.',
            '确认导入或替换后立即保存构筑，每 5 分钟检查一次来源。', '確認匯入或取代後立即儲存構築，每 5 分鐘檢查一次來源。', '확인하면 빌드가 즉시 저장되고 5분마다 원본을 확인합니다.')
          : t('Imports and replacements open as drafts. Save the build to write to the library.',
          '导入或替换后先打开草稿，点击「保存构筑」才会写入构筑库。', '匯入或取代後先開啟草稿，按「儲存構築」才寫入構築庫。', '가져오기와 교체는 초안으로 열립니다. 빌드를 저장하면 보관함에 반영됩니다.')} />
      </Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderColor: '#333333' }}>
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
