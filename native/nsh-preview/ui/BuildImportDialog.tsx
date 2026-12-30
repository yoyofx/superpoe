import { Scroll, Text, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { InterfaceDialog as Dialog } from './interfaceScale'
import type { ImportPreview } from './builds'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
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
      <View style={{ flex: 1, gap: 4 }}><Text style={{ fontSize: 18, color: '#f1f1f1' }}>{t('common.importBuild')}</Text>
        <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('build.chooseASourceParseItThenConfirmTheImport')}</Text></View>
      <Command compact icon="X" label={t('common.cancel')} disabled={props.locked} onPress={props.cancel} />
    </View>
    {step('1', t('build.chooseAnImportSource'))}
    <View style={{ ...row, alignItems: 'stretch' }}>
      {source('code', 'FileInput', t('build.pobCode'), t('build.pasteAPoB2ExportCode'))}
      {source('wegame', 'Copy', 'WeGame', t('build.convertAShareLink'))}
      {source('link', 'Globe2', 'poe.ninja', t('build.loadACharacterLink'))}
    </View>
    <View style={{ flexDirection: twoColumns() ? 'row' : 'column', alignItems: 'stretch', gap: 14 }}>
    <View style={{ flex: twoColumns() ? 6 : undefined, minWidth: 0, gap: 12, padding: 14, borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#0a0a0a' }}>
      {step('2', t('build.enterAndParse'), t('build.chooseTheGameRealmAndEnterTheSource'))}
      <View style={{ ...row, padding: 10, borderWidth: 1, borderRadius: 10, borderColor: '#333333' }}>
        <Text style={{ color: '#d2d2d2', fontSize: 13 }}>{t('build.gameRealm')}</Text>
        <View style={{ flexGrow: 1 }} />
        <Action label={t('common.tencentCn')} selected={(props.mode === 'wegame') || (props.mode === 'code' && props.realm === 'cn')}
          disabled={props.locked || props.mode !== 'code'} onPress={() => props.setRealm('cn')} />
        <Action label={t('common.global')} selected={(props.mode === 'link') || (props.mode === 'code' && props.realm === 'global')}
          disabled={props.locked || props.mode !== 'code'} onPress={() => props.setRealm('global')} />
      </View>
      <If when={props.mode === 'code'}><View style={{ gap: 6 }}>
        <Text style={{ color: '#f1f1f1', fontSize: 13 }}>{t('build.pob2BuildCode')}</Text>
        <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('build.copyTheCompleteExportCodeFromPoB2AndPasteItBelow')}</Text>
        <View style={row}><Field label={t('build.pobCode')} value={props.code} onChange={props.setCode} multiline minHeight={132} maxHeight={144} disabled={props.locked} /></View>
      </View></If>
      <If when={props.mode === 'link'}><View style={row}><Field label={t('build.poeNinjaCharacterLink')}
        placeholder="https://poe.ninja/poe2/profile/.../character/..." value={props.ninjaUrl} onChange={props.setNinjaUrl} disabled={props.locked} /></View></If>
      <If when={props.mode === 'wegame'}><View style={row}><Field label={t('build.weGameShareLink')}
        placeholder="https://www.wegame.com.cn/helper/poe2/#/share/..." value={props.wegameUrl} onChange={props.setWegameUrl} disabled={props.locked} /></View></If>
      <If when={props.mode !== 'code'}><Action label={t('common.autoUpdateEvery5Min')}
        selected={props.autoUpdate} disabled={props.locked} onPress={() => props.setAutoUpdate(!props.autoUpdate)} /></If>
      <If when={props.mode === 'code'}><Command icon="FileInput" label={t('build.parsePreview')}
        accessibilityLabel={t('build.importPoBCode')} primary disabled={props.locked || !props.code.trim()} onPress={props.importCode} /></If>
      <If when={props.mode === 'link'}><Command icon="FileInput" label={t('build.parsePreview')}
        accessibilityLabel={t('build.importPoeNinjaCharacter')} primary disabled={props.locked || !props.ninjaUrl.trim()} onPress={() => props.importRemote('poe-ninja')} /></If>
      <If when={props.mode === 'wegame'}><Command icon="FileInput" label={t('build.parsePreview')}
        accessibilityLabel={t('build.importWeGameBuild')} primary disabled={props.locked || !props.wegameUrl.trim()} onPress={() => props.importRemote('wegame')} /></If>
      <If when={props.message}><Caption value={props.message} color="#f0b996" /></If>
    </View>
    <If when={!props.hasPreview}><View style={{ flex: twoColumns() ? 4 : undefined, minWidth: 0, gap: 12, padding: 14, borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#0a0a0a' }}>
      {step('3', t('build.reviewAndConfirm'), t('build.checkTheParsedBuildBeforeChoosingHowToImportIt'))}
      <View style={{ flexGrow: 1, minHeight: twoColumns() ? 252 : 150, padding: 20, gap: 12, borderWidth: 1, borderRadius: 10, borderColor: '#333333', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#161616' }}><Icon name="FileInput" size={22} /></View>
        <Text style={{ color: '#f1f1f1', fontSize: 15, textAlign: 'center' }}>{t('build.waitingForAParsedBuild')}</Text>
        <Text style={{ color: '#aaaaaa', fontSize: 12, textAlign: 'center' }}>{t('build.theSummaryAppearsAfterParsingNothingIs')}</Text>
        <View style={{ ...row, justifyContent: 'center', gap: 5 }}>
          {[t('build.classAndAscendancy'), t('build.treeNodes'), t('build.gearSkills')].map(label => <Text style={{ color: '#aaaaaa', fontSize: 11, paddingHorizontal: 7, paddingVertical: 3, borderWidth: 1, borderRadius: 10, borderColor: '#333333' }}>{label}</Text>)}
        </View>
      </View>
    </View></If>
    </View>
    <View style={{ ...row, paddingTop: 12, borderTopWidth: 1, borderColor: '#333333' }}>
      <If when={!props.hasPreview}><Action label={t('build.cancelImport')} disabled={props.locked} onPress={props.cancel} /></If>
      <Command icon="FolderOpen" label={t('common.openSpoeProgress')} disabled={props.locked} onPress={props.pickFile} />
      <If when={!props.hasPreview}>
        <View style={{ flexGrow: 1, minWidth: 100 }}><Text style={{ color: '#aaaaaa', fontSize: 11 }}>{t('build.parseAPreviewFirstThenChooseHowToImport')}</Text></View>
        <Action label={t('build.importAsNewBuild')} disabled onPress={() => {}} />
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
  const source = () => ({ pob: t('build.pobCode'), wegame: 'WeGame', 'poe-ninja': 'poe.ninja', local: t('build.local') })[metadata.source]
  const realm = () => metadata.realm === 'cn' ? t('common.china') : t('common.global')
  const stat = (label: string, value: string | number) => <View style={{ width: '24%', minWidth: 100, flexGrow: 1, gap: 5,
    padding: 10, borderWidth: 1, borderRadius: 10, borderColor: '#333333', backgroundColor: '#101010' }}>
    <Text style={{ color: '#aaaaaa', fontSize: 11 }}>{label}</Text>
    <Text style={{ color: '#f1f1f1', fontSize: 14 }}>{String(value)}</Text>
  </View>
  const Input = props.input
  let cancelButton: ViewRef | undefined
  return <Dialog open role="dialog" accessibilityLabel={t('build.reviewAndConfirm')} animation="none" closeOnBackdropPress={false}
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
          <View style={{ gap: 3 }}><Text style={{ color: '#f1f1f1', fontSize: 16 }}>{t('build.reviewAndConfirm')}</Text>
            <Text style={{ color: '#aaaaaa', fontSize: 11 }}>{t('build.checkTheParsedBuildBeforeImporting')}</Text></View></View>
        <Command icon="X" compact label={t('common.close')} disabled={props.locked} onPress={props.cancel} />
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 18, gap: 12 }}>
        <Text style={{ color: '#a9d4ae', fontSize: 12 }}>{t('build.parsedSuccessfully')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottomWidth: 1, borderColor: '#333333' }}>
          <View style={{ width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
            <Icon name="FileInput" size={20} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{metadata.name}</Text>
            <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{source() + ' · ' + realm() + ' · ' + character.split(' · ').map(value => translateClassName(value, props.language)).join(' · ')}</Text>
          </View>
        </View>
        <Caption value={t('build.treeVersionLabel') + treeVersion} />
        <View style={{ ...row, alignItems: 'stretch' }}>
          {stat(t('build.allocatedNodes'), nodes)}
          {stat(t('build.weaponNodes'), weaponNodes)}
          {stat(t('build.equippedItems'), equipment)}
          {stat(t('build.skillGroups'), skills)}
        </View>
        <If when={conflict}>
          <View style={{ gap: 6, padding: 10, borderWidth: 1, borderColor: '#70583a', backgroundColor: '#241c12' }}>
            <Caption color="#e2bc7b" value={t('build.sameIdInLibraryLabel') + conflict?.name} />
            <Caption value={t('build.libraryRevisionLabel') + conflict?.fileRevision + ' · '
              + t('build.fileRevisionLabel') + incoming.fileRevision} />
          </View>
        </If>
        <If when={!conflict && props.currentName}>
          <Caption value={t('common.currentBuildLabel') + props.currentName} />
        </If>
        <Caption color="#aaaaaa" value={incoming.autoUpdate?.enabled
          ? t('build.confirmingSavesTheBuildImmediatelyAndChecks')
          : t('build.importsAndReplacementsOpenAsDraftsSaveThe')} />
      </Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderColor: '#333333' }}>
        <Action label={t('build.cancelImport')} onPress={props.cancel} disabled={props.locked}
          buttonRef={button => { cancelButton = button }} />
        <View style={{ flexGrow: 1 }} />
        <If when={conflict}>
          <Action label={t('build.openLibraryVersion')} disabled={props.locked} onPress={() => props.choose('existing')} />
        </If>
        <If when={conflict || props.currentName}>
          <Action label={conflict ? t('build.replaceLibraryVersion')
            : t('build.replaceCurrentBuild')} disabled={props.locked} onPress={() => props.choose('replace')} />
        </If>
        <Action selected label={conflict ? t('build.openAsCopy')
          : t('build.importAsNewBuild')} disabled={props.locked} onPress={() => props.choose('new')} />
      </View>
    </View>
    </View>
  </Dialog>
}
