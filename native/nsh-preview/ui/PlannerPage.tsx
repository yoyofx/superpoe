import { computed, host, signal, View } from 'nsh'
import { encodeXmlToCode } from '@/engine/buildCode'
import { cleanAttributeSelections } from '@/engine/attributeNodes'
import { generateGameBuildPlanner, hasGameBuildPlannerErrors, type GameBuildPlannerExport } from '@/engine/gameBuildPlanner'
import { validateGameBuildPayload } from '@/engine/gameBuildPlannerFile'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import type { GameAssetFetch, Language } from '@/i18n/translationLoader'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { projectPassiveTree } from './treeEdits'

const fetchPlannerAsset: GameAssetFetch = async path => {
  const data = await host.call<string | null>('build.plannerAsset', { path })
  return { ok: data !== null, text: async () => data ?? '', json: async () => JSON.parse(data ?? 'null') }
}

export function PlannerPage(props: {
  session: ActiveBuildSession
  revision: number
  name: string
  sourceUrl?: string
  language: Language
  locked: boolean
  t: Translate
  runFileAction: (action: () => Promise<void>) => Promise<void>
}) {
  const t = props.t
  const draft = signal<{
    session: ActiveBuildSession; revision: number; name: string; language: Language; sourceUrl?: string; result: GameBuildPlannerExport
  } | null>(null)
  const saved = signal(false)

  const planner = computed(() => {
    const value = draft()
    return value?.session === props.session && value.revision === props.revision && value.name === props.name
      && value.language === props.language && value.sourceUrl === props.sourceUrl ? value.result : null
  })

  function generate() {
    void props.runFileAction(async () => {
      draft.set(null)
      saved.set(false)
      const { session, name, language, sourceUrl } = props
      const snapshot = session.object.snapshot()
      const tree = session.object.getTreeState()
      const treeVersion = tree.treeVersion
      const text = await host.call<string>('tree.data', { version: treeVersion })
      const treeData = parseTreeDataResource(JSON.parse(text), treeVersion)
      if (treeData.version.version !== treeVersion) throw new Error('Passive tree version does not match the active spec')
      const { context, allocated, weapon, attributes } = projectPassiveTree(treeData, tree)
      const ascendancy = tree.ascendancyInternalId || tree.ascendClassId
      if (ascendancy && !['0', 'nil'].includes(ascendancy.toLowerCase()) && !context.selectedAscendancyId) {
        throw new Error(`The imported ascendancy "${ascendancy}" could not be resolved`)
      }
      const result = await generateGameBuildPlanner({
        name, sourceUrl, language, treeVersion, ...context,
        allocatedNodes: allocated, nodeWeaponSets: weapon, nodeAttributeSelections: cleanAttributeSelections(treeData.nodes, allocated, attributes),
        importedBuildCode: encodeXmlToCode(snapshot.xml),
      }, fetchPlannerAsset)
      draft.set({ session, revision: snapshot.revision, name, language, sourceUrl, result })
    })
  }

  function save() {
    void props.runFileAction(async () => {
      const build = planner()
      if (!build || hasGameBuildPlannerErrors(build)) return
      saved.set(false)
      const payload = validateGameBuildPayload({ content: build.json, fileName: build.fileName })
      saved.set(await host.call<boolean>('build.exportPlanner', payload, { timeout: 0 }))
    })
  }

  const stats = () => planner()?.stats
  const skippedSkills = () => [...new Set(planner()?.skippedSkills.map(item => item.name))].join(', ')
  const omittedSlots = () => [...new Set(planner()?.omittedInventorySlots)].join(', ')
  return <View style={{ gap: 10 }}>
    <Caption value={t('Generate a .build file for the in-game Build Planner.', '生成游戏内构筑规划器可读取的 .build 文件。', '產生遊戲內構築規劃器可讀取的 .build 檔案。', '게임 내 빌드 플래너에서 읽을 수 있는 .build 파일을 생성합니다.')} />
    <View style={row}>
      <Action label={t('Generate planner file', '生成规划器文件', '產生規劃器檔案', '플래너 파일 생성')} onPress={generate} disabled={props.locked} />
      <If when={planner()}>
        <Action label={t('Save .build…', '另存 .build…', '另存 .build…', '.build 저장…')} onPress={save}
          disabled={props.locked || !planner() || hasGameBuildPlannerErrors(planner()!)} />
      </If>
    </View>
    <If when={planner()}>
      <View style={row}>
        <Caption value={t('Passives: ', '天赋：', '天賦：', '패시브: ') + stats()?.passives} />
        <Caption value={t('Weapon-set passives: ', '武器组天赋：', '武器組天賦：', '무기 세트 패시브: ') + stats()?.weaponSetPassives} />
        <Caption value={t('Skills: ', '技能：', '技能：', '스킬: ') + stats()?.skills} />
        <Caption value={t('Supports: ', '辅助：', '輔助：', '보조: ') + stats()?.supports} />
        <Caption value={t('Equipment hints: ', '装备提示：', '裝備提示：', '장비 힌트: ') + stats()?.inventorySlots} />
      </View>
      <If when={planner()?.missingPassiveIds.length}>
        <Caption value={t('Unmapped passives: ', '未映射的天赋：', '未對應的天賦：', '매핑되지 않은 패시브: ') + planner()?.missingPassiveIds.slice(0, 8).join(', ')} />
      </If>
      <If when={planner()?.missingSkills.length}>
        <Caption value={t('Unmapped skills: ', '未映射的技能：', '未對應的技能：', '매핑되지 않은 스킬: ') + planner()?.missingSkills.join(', ')} />
      </If>
      <If when={skippedSkills()}><Caption value={t('Skipped skills: ', '已跳过的技能：', '已略過的技能：', '건너뛴 스킬: ') + skippedSkills()} /></If>
      <If when={omittedSlots()}><Caption value={t('Omitted slots: ', '已省略的装备槽：', '已省略的裝備欄：', '생략된 장비 슬롯: ') + omittedSlots()} /></If>
      <If when={saved()}><Caption value={t('Saved Game Build Planner file.', '已保存游戏规划器文件。', '已儲存遊戲規劃器檔案。', '게임 빌드 플래너 파일을 저장했습니다.')} /></If>
    </If>
  </View>
}
