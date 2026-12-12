import { cleanup, computed, effect, host, signal, View } from 'nsh'
import { BUILD_UPDATE_SECTIONS, compareBuildXmlSteps, type BuildUpdateDiff, type BuildUpdateSection } from '@/engine/buildDiff'
import { decodeCodeToXml } from '@/engine/buildCode'
import { mergeBuildUpdateXml } from '@/engine/buildUpdateMerge'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parsePobXml } from '@/engine/pobXmlAst'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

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
        notice.set(t('Build is already up to date.', '构筑已是最新版本。', '構築已是最新版本。', '빌드가 최신 버전입니다.'))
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
        notice.set(t('Source changes applied to the draft. Save the build to keep them.', '来源更新已应用到草稿，点击「保存构筑」后才会写入。', '來源更新已套用至草稿，點選「儲存構築」後才會寫入。', '원본 변경 사항을 초안에 적용했습니다. 빌드를 저장하면 변경 사항이 유지됩니다.'))
      }
    } catch (error) { notice.set(error instanceof Error ? error.message : String(error)) }
  }

  const sectionLabel = (section: BuildUpdateSection) => ({
    build: t('Build info', '构筑信息', '構築資訊', '빌드 정보'),
    tree: t('Passive tree', '天赋树', '天賦樹', '패시브 트리'),
    equipment: t('Equipment', '装备', '裝備', '장비'),
    skills: t('Skills', '技能', '技能', '스킬'),
    other: t('Other settings', '其它设置', '其他設定', '기타 설정'),
  })[section]

  function sectionSummary(section: BuildUpdateSection) {
    const bucket = activePreview()?.diff[section]
    if (!bucket) return ''
    return `${sectionLabel(section)}: ${t('Added', '新增', '新增', '추가')} ${bucket.added} · ${t('Removed', '移除', '移除', '제거')} ${bucket.removed} · ${t('Changed', '修改', '變更', '변경')} ${bucket.changed}`
  }

  return <View style={{ gap: 8 }}>
    <Caption value={t('Source: ', '来源：', '來源：', '출처: ') + (props.source === 'wegame' ? 'WeGame' : 'poe.ninja')} />
    <View style={row}>
      <Action label={t('Check source update', '检查来源更新', '檢查來源更新', '원본 업데이트 확인')} onPress={() => void check()} disabled={props.locked || checking()} />
      <If when={checking() || preview()}>
        <Action label={t('Cancel source update', '取消来源更新', '取消來源更新', '원본 업데이트 취소')} onPress={cancel} />
      </If>
    </View>
    <If when={checking()}><Caption value={t('Checking the source build…', '正在检查来源构筑…', '正在檢查來源構築…', '원본 빌드를 확인하는 중…')} /></If>
    <If when={preview() && !activePreview()}><Caption value={t('The build changed. Check for an update again.', '构筑已变化，请重新检查更新。', '構築已變更，請重新檢查更新。', '빌드가 변경되었습니다. 업데이트를 다시 확인하세요.')} /></If>
    <If when={activePreview()}>
      <Caption value={t(`${activePreview()?.diff.total} changes found`, `共 ${activePreview()?.diff.total} 项变化`, `共 ${activePreview()?.diff.total} 項變更`, `변경 사항 ${activePreview()?.diff.total}개`)} />
      <View style={row}>
        <Action label={t('Select changed sections', '选择所有变化分区', '選擇所有變更分區', '변경된 섹션 모두 선택')} onPress={() => selected.set(changedSections())} disabled={props.locked} />
        <Action label={t('Clear selection', '清空选择', '清除選擇', '선택 지우기')} onPress={() => selected.set([])} disabled={props.locked || !selected().length} />
      </View>
      {BUILD_UPDATE_SECTIONS.map(section => <Action label={sectionSummary(section)} selected={selected().includes(section)}
        disabled={props.locked || !changedSections().includes(section)} onPress={() => selected.set(selected().includes(section)
          ? selected().filter(key => key !== section) : [...selected(), section])} />)}
      <Action label={t('Apply selected sections', '应用所选分区', '套用所選分區', '선택한 섹션 적용')} onPress={apply} disabled={props.locked || !selected().length} />
    </If>
    <If when={notice()}><Caption value={notice()} /></If>
  </View>
}
