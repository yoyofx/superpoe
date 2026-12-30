import { cleanup, computed, effect, host, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { BUILD_UPDATE_SECTIONS, compareBuildXmlSteps, type BuildUpdateDiff, type BuildUpdateSection } from '@/engine/buildDiff'
import { decodeCodeToXml } from '@/engine/buildCode'
import { mergeBuildUpdateXml } from '@/engine/buildUpdateMerge'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parsePobXml } from '@/engine/pobXmlAst'
import { Action, Caption, row } from './controls'
import { Command, focusRing, Icon } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'

export interface BuildUpdateTarget {
  session: ActiveBuildSession
  revision: number
  source: 'wegame' | 'poe-ninja'
  sourceUrl: string
  sections?: BuildUpdateSection[]
}

interface UpdatePreview {
  target: BuildUpdateTarget
  baseXml: string
  remoteXml: string
  diff: BuildUpdateDiff
}

const maxXmlBytes = 30_000_000

export function BuildSourceUpdatePage(props: BuildUpdateTarget & {
  t: Translate
  locked: boolean
  previewRequest: BuildUpdateTarget | null
  onPreviewRequestUsed: () => void
  apply: (session: ActiveBuildSession, revision: number, xml: string) => boolean
}) {
  const t = props.t
  const checking = signal(false)
  const preview = signal<UpdatePreview | null>(null)
  const selected = signal<BuildUpdateSection[]>([])
  const notice = signal('')
  let request = 0
  cleanup(() => { request += 1 })

  function matches(target: BuildUpdateTarget) {
    return target.session === props.session && target.revision === props.revision
      && target.source === props.source && target.sourceUrl === props.sourceUrl
  }

  const activePreview = computed(() => {
    const value = preview()
    return value && matches(value.target) ? value : null
  })
  const changedSections = computed(() => {
    const diff = activePreview()?.diff
    return diff ? BUILD_UPDATE_SECTIONS.filter(section => {
      const { added, removed, changed } = diff[section]
      return added + removed + changed > 0
    }) : []
  })

  function cancel() {
    request += 1
    checking.set(false)
    preview.set(null)
    selected.set([])
    notice.set('')
  }

  async function check(sections?: BuildUpdateSection[]) {
    if (props.locked || checking()) return
    cancel()
    const checkId = request
    const { session, revision, source, sourceUrl } = props
    const target = { session, revision, source, sourceUrl }
    checking.set(true)
    try {
      const baseXml = session.object.toXml()
      const method = source === 'wegame' ? 'build.importWeGame' : 'build.importPoeNinja'
      const { code: remoteCode } = await host.call<{ code: string }>(method, { url: sourceUrl }, { timeout: 0 })
      if (checkId !== request || !matches(target)) return
      const remoteXml = decodeCodeToXml(remoteCode, maxXmlBytes)
      parsePobXml(remoteXml)
      const steps = compareBuildXmlSteps(baseXml, remoteXml)
      let result = steps.next()
      while (!result.done) {
        await new Promise<void>(resolve => { setTimeout(resolve, 0) })
        if (checkId !== request || !matches(target)) return
        result = steps.next()
      }
      const diff = result.value
      if (!diff.hasChanges) {
        notice.set(t('build.buildIsAlreadyUpToDate'))
        return
      }
      preview.set({ target, baseXml, remoteXml, diff })
      if (sections) selected.set(changedSections().filter(section => sections.includes(section)))
    } catch (error) {
      if (checkId === request && matches(target)) notice.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (checkId === request) checking.set(false)
    }
  }

  effect(() => {
    const target = props.previewRequest
    if (!target || !matches(target) || props.locked || checking()) return
    props.onPreviewRequestUsed()
    void check(target.sections)
  })

  function apply() {
    const value = activePreview()
    if (props.locked || !value || !selected().length) return
    try {
      const merged = mergeBuildUpdateXml(value.baseXml, value.remoteXml, new Set(selected()))
      if (props.apply(value.target.session, value.target.revision, merged)) {
        cancel()
        notice.set(t('build.sourceChangesAppliedToTheDraftSaveTheBuildTo'))
      }
    } catch (error) { notice.set(error instanceof Error ? error.message : String(error)) }
  }

  const sectionLabel = (section: BuildUpdateSection) => ({
    build: t('build.buildInfo'),
    tree: t('build.passiveTree'),
    equipment: t('toolbar.equipment'),
    skills: t('stats.skills'),
    other: t('build.otherSettings'),
  })[section]

  function sectionSummary(section: BuildUpdateSection) {
    const bucket = activePreview()?.diff[section]
    if (!bucket) return ''
    return `${sectionLabel(section)}: ${t('build.added')} ${bucket.added} · ${t('build.removed')} ${bucket.removed} · ${t('build.changed')} ${bucket.changed}`
  }

  return <View style={{ gap: 14, maxWidth: 760 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 1,
      borderColor: '#403c31', backgroundColor: '#161813' }}>
      <View style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
        borderColor: '#65583d', backgroundColor: '#201d15' }}><Icon name="RefreshCw" size={19} /></View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: '#ddceaa', fontSize: 15 }}>{t('build.sourceUpdate')}</Text>
        <Text style={{ color: '#9d927f', fontSize: 12 }}>{(props.source === 'wegame' ? 'WeGame' : 'poe.ninja') + ' · ' + props.sourceUrl}</Text>
      </View>
    </View>
    <View style={row}>
      <Command icon="RefreshCw" primary label={t('build.checkSourceUpdate')} onPress={() => void check()} disabled={props.locked || checking()} />
      <If when={checking() || preview()}>
        <Action label={t('build.cancelSourceUpdate')} onPress={cancel} />
      </If>
    </View>
    <If when={checking()}><Caption value={t('build.checkingTheSourceBuildProgress')} /></If>
    <If when={preview() && !activePreview()}><Caption color="#e2bc7b" value={t('build.theBuildChangedCheckForAnUpdateAgain')} /></If>
    <If when={activePreview()}>
      <View style={{ gap: 12, padding: 14, borderWidth: 1, borderColor: '#454034', backgroundColor: '#151713' }}>
        <View style={{ gap: 4 }}>
          <Text style={{ color: '#cbb681', fontSize: 15 }}>{t('build.remoteBuildUpdated')}</Text>
          <Caption value={t('build.changesFound', { count: activePreview()?.diff.total ?? '' })} />
        </View>
        <View style={{ ...row, justifyContent: 'space-between' }}>
          <Caption value={t('build.selectSectionsToUpdate')} />
          <View style={row}>
            <Action label={t('build.selectChangedSections')} onPress={() => selected.set(changedSections())} disabled={props.locked} />
            <Action label={t('build.clearSelection')} onPress={() => selected.set([])} disabled={props.locked || !selected().length} />
          </View>
        </View>
        <View style={{ gap: 6 }}>
          {BUILD_UPDATE_SECTIONS.map(section => <Button accessibilityLabel={sectionSummary(section)} selected={selected().includes(section)}
            disabled={props.locked || !changedSections().includes(section)} focusVisibleStyle={focusRing}
            hoverStyle={{ borderColor: '#806d4a', backgroundColor: '#211e17' }}
            onPress={() => selected.set(selected().includes(section) ? selected().filter(key => key !== section) : [...selected(), section])}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderWidth: 1,
              borderColor: selected().includes(section) ? '#8d7748' : '#403d33',
              backgroundColor: selected().includes(section) ? '#211e16' : '#10120f', opacity: changedSections().includes(section) ? 1 : 0.5 }}>
            <View style={{ width: 18, height: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
              borderColor: selected().includes(section) ? '#b3965b' : '#625b4b', backgroundColor: '#10120f' }}>
              <Text style={{ color: '#d3b977', fontSize: 12 }}>{selected().includes(section) ? '✓' : ''}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={{ color: '#d3c5a5', fontSize: 13 }}>{sectionLabel(section)}</Text>
              <Text style={{ color: '#948b7a', fontSize: 11 }}>{sectionSummary(section)}</Text>
            </View>
            <Text style={{ color: '#c2a66b', fontSize: 13 }}>{String((activePreview()?.diff[section].added ?? 0)
              + (activePreview()?.diff[section].removed ?? 0) + (activePreview()?.diff[section].changed ?? 0))}</Text>
          </Button>)}
        </View>
        <Caption color="#9e9481" value={t('build.onlySelectedSectionsWillBeReplacedTheRest')} />
        <View style={{ ...row, justifyContent: 'flex-end' }}>
          <Command icon="RefreshCw" primary label={t('build.applySelectedSections')} onPress={apply} disabled={props.locked || !selected().length} />
        </View>
      </View>
    </If>
    <If when={notice()}><View style={{ padding: 10, borderWidth: 1, borderColor: '#514a38', backgroundColor: '#1b1b15' }}><Caption value={notice()} /></View></If>
  </View>
}
