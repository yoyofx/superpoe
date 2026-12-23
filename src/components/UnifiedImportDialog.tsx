import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, ClipboardPaste, FileCode2, FileSearch, Globe2, Link2, LoaderCircle, X } from 'lucide-react'
import { decodeBuildCode } from '@/engine/buildCode'
import { parseEquipmentXml } from '@/engine/equipment'
import { isPoe2dbDesktopImportAvailable, requestPoe2dbImport } from '@/engine/poe2dbImport'
import { resolveTreeAscendancy, resolveTreeClass, type AscendancyIdentifiers, type ClassIdentifiers } from '@/engine/treeClassResolution'
import { translateGameText, type Language } from '@/i18n/translationLoader'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { useTreeStore } from '@/store/treeStore'
import type { BuildRealm, TreeData } from '@/types/tree'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { isPoeNinjaImportAvailable, requestPoeNinjaImport } from '@/engine/poeNinjaImport'

export type ImportKind = 'pob' | 'wegame' | 'poe-ninja'
export type ImportMode = 'new' | 'replace'

export interface ImportConfirmation {
  kind: ImportKind
  mode: ImportMode
  value: string
  code?: string
  suggestedName: string
  realm: BuildRealm
  sourceUrl?: string
  autoUpdate?: boolean
}

interface ImportPreview {
  className: string
  ascendancyName: string
  treeVersion: string
  nodeCount: number
  weaponNodeCount: number
  equipmentCount: number
  skillCount: number
  source: string
  suggestedName?: string
}

interface UnifiedImportDialogProps {
  open: boolean
  hasCurrentBuild: boolean
  defaultRealm: BuildRealm
  onClose: () => void
  onConfirm: (confirmation: ImportConfirmation) => Promise<void>
}

const previewTreeCache = new Map<string, Promise<TreeData>>()

const IMPORT_TABS = [
  {
    id: 'pob' as const,
    label: 'PoB Code',
    icon: FileCode2,
    description: {
      en: 'Paste a PoB2 export code',
      'zh-rCN': '粘贴 PoB2 导出代码',
      'zh-rTW': '貼上 PoB2 匯出代碼',
      'ko-KR': 'PoB2 내보내기 코드 붙여넣기',
    },
  },
  {
    id: 'wegame' as const,
    label: 'WeGame',
    icon: Link2,
    description: {
      en: 'Convert a share link',
      'zh-rCN': '转换 WeGame 分享链接',
      'zh-rTW': '轉換 WeGame 分享連結',
      'ko-KR': 'WeGame 공유 링크 변환',
    },
  },
  {
    id: 'poe-ninja' as const,
    label: 'poe.ninja',
    icon: Globe2,
    description: {
      en: 'Load a character build link',
      'zh-rCN': '读取角色构筑链接',
      'zh-rTW': '讀取角色構築連結',
      'ko-KR': '캐릭터 빌드 링크 불러오기',
    },
  },
] satisfies ReadonlyArray<{
  id: ImportKind
  label: string
  icon: typeof FileCode2
  description: Record<Language, string>
}>

async function loadPreviewTreeData(version: string, currentTreeData: TreeData | null, language: Language): Promise<TreeData> {
  if (!version || !/^\d+_\d+$/.test(version)) throw new Error(uiText(language, 'The imported build has an invalid passive tree version', '导入构筑的天赋树版本无效', '匯入構築的天賦樹版本無效', '가져온 빌드의 패시브 트리 버전이 올바르지 않습니다'))
  if (currentTreeData?.version.version === version) return currentTreeData
  let pending = previewTreeCache.get(version)
  if (!pending) {
    pending = fetch(`/data/tree-web-${version}.json`).then(async (response) => {
      if (!response.ok) throw new Error(uiText(language, `Passive tree data ${version} is unavailable`, `天赋树数据 ${version} 不可用`, `天賦樹資料 ${version} 無法使用`, `패시브 트리 데이터 ${version}을 사용할 수 없습니다`))
      return parseTreeDataResource(await response.json(), version)
    })
    previewTreeCache.set(version, pending)
  }
  try {
    return await pending
  } catch (reason) {
    previewTreeCache.delete(version)
    throw reason
  }
}

function countEquipment(xml: string): number {
  const equipment = parseEquipmentXml(xml)
  const active = equipment?.itemSets.find((set) => set.id === equipment.activeItemSetId) || equipment?.itemSets[0]
  return active?.slots.filter((slot) => slot.itemId && !slot.name.endsWith(' Swap')).length || 0
}

function countSkills(xml: string): number {
  return (xml.match(/<Skill\b[^>]*enabled="true"/g) || xml.match(/<Skill\b/g) || []).length
}

export function UnifiedImportDialog({ open, hasCurrentBuild, defaultRealm, onClose, onConfirm }: UnifiedImportDialogProps) {
  const { lang } = useTranslation()
  const treeData = useTreeStore((state) => state.treeData)
  const [kind, setKind] = useState<ImportKind>('pob')
  const [value, setValue] = useState('')
  const [convertedCode, setConvertedCode] = useState<string | undefined>()
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const parseRequest = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [realm, setRealm] = useState<BuildRealm>('global')
  const [autoUpdate, setAutoUpdate] = useState(false)
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const wegameAvailable = isPoe2dbDesktopImportAvailable()
  const poeNinjaAvailable = isPoeNinjaImportAvailable()
  const canAutoUpdate = (kind === 'poe-ninja' && poeNinjaAvailable) || (kind === 'wegame' && wegameAvailable)

  useEffect(() => {
    if (!open) return
    setKind('pob')
    setValue('')
    setConvertedCode(undefined)
    setPreview(null)
    setError(null)
    setLoading(false)
    setRealm(defaultRealm)
    setAutoUpdate(false)
    return () => { parseRequest.current++ }
  }, [defaultRealm, open])

  if (!open) return null

  const resolveNames = (previewTreeData: TreeData, classIds: ClassIdentifiers, ascendancyIds: AscendancyIdentifiers) => {
    const classEntry = resolveTreeClass(previewTreeData, classIds)
    const cls = classEntry?.[1]
    const resolvedAscendancyId = resolveTreeAscendancy(cls, ascendancyIds)
    const asc = cls?.ascendancies.find((item) => (item.id || item.name) === resolvedAscendancyId)
    return {
      className: cls ? translateGameText(cls.displayName || cls.name, lang) : classIds.classInternalId || classIds.classId || '-',
      ascendancyName: asc ? translateGameText(asc.displayName || asc.name, lang) : ascendancyIds.ascendancyInternalId || ascendancyIds.ascendClassId || l('None', '未选择', '未選擇', '선택 안 함'),
    }
  }

  const previewCode = async (code: string, source: string, suggestedName?: string) => {
    const data = decodeBuildCode(code)
    if (!data.nodes.length) throw new Error(l('The build has no passive nodes', '构筑中没有天赋节点', '構築中沒有天賦節點', '빌드에 패시브 노드가 없습니다'))
    const previewTreeData = await loadPreviewTreeData(data.treeVersion, treeData, lang)
    const names = resolveNames(previewTreeData, data, data)
    return {
      ...names,
      treeVersion: (data.treeVersion || '-').replace('_', '.'),
      nodeCount: data.nodes.length,
      weaponNodeCount: Object.keys(data.nodeWeaponSets).length,
      equipmentCount: countEquipment(data.xml),
      skillCount: countSkills(data.xml),
      source,
      suggestedName,
    }
  }

  const handleParse = async () => {
    const trimmed = value.trim()
    if (!trimmed) return
    const request = ++parseRequest.current
    setLoading(true)
    setError(null)
    setPreview(null)
    setConvertedCode(undefined)
    try {
      let result: ImportPreview
      let code: string | undefined
      if (kind === 'wegame') {
        if (!wegameAvailable) throw new Error(l('WeGame import is available only in Electron', 'WeGame 导入仅在 Electron 桌面版可用', 'WeGame 匯入僅限 Electron 桌面版使用', 'WeGame 가져오기는 Electron 데스크톱 앱에서만 사용할 수 있습니다'))
        const converted = await requestPoe2dbImport(trimmed)
        code = converted.code
        result = await previewCode(code, 'WeGame')
      } else if (kind === 'poe-ninja') {
        if (!poeNinjaAvailable) throw new Error(l('poe.ninja import is available only in Electron', 'poe.ninja 导入仅在 Electron 桌面版可用', 'poe.ninja 匯入僅限 Electron 桌面版使用', 'poe.ninja 가져오기는 Electron 데스크톱 앱에서만 사용할 수 있습니다'))
        const converted = await requestPoeNinjaImport(trimmed)
        code = converted.code
        result = await previewCode(code, 'poe.ninja', converted.suggestedName)
      } else {
        result = await previewCode(trimmed, 'PoB Code')
      }
      if (request === parseRequest.current) {
        setConvertedCode(code)
        setPreview(result)
      }
    } catch (reason) {
      if (request === parseRequest.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (request === parseRequest.current) setLoading(false)
    }
  }

  const submit = async (mode: ImportMode) => {
    if (!preview) return
    setLoading(true)
    setError(null)
    try {
      await onConfirm({
        kind,
        mode,
        value: value.trim(),
        code: convertedCode,
        realm,
        sourceUrl: kind === 'pob' ? undefined : value.trim(),
        autoUpdate: canAutoUpdate ? autoUpdate : undefined,
        suggestedName: preview.suggestedName || `${preview.className}${preview.ascendancyName !== '-' ? ` · ${preview.ascendancyName}` : ''}`,
      })
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoading(false)
    }
  }

  const inputLabel = kind === 'pob'
    ? l('PoB2 build code', 'PoB2 构筑代码', 'PoB2 構築代碼', 'PoB2 빌드 코드')
    : kind === 'wegame'
      ? l('WeGame share link', 'WeGame 分享链接', 'WeGame 分享連結', 'WeGame 공유 링크')
      : l('poe.ninja character link', 'poe.ninja 角色链接', 'poe.ninja 角色連結', 'poe.ninja 캐릭터 링크')
  const inputHint = kind === 'pob'
    ? l('Copy the complete export code from PoB2 and paste it below.', '从 PoB2 复制完整的导出代码并粘贴到下方。', '從 PoB2 複製完整的匯出代碼並貼到下方。', 'PoB2에서 전체 내보내기 코드를 복사해 아래에 붙여넣으세요.')
    : kind === 'wegame'
      ? l('Paste the WeGame build share URL.', '粘贴 WeGame 构筑分享链接。', '貼上 WeGame 構築分享連結。', 'WeGame 빌드 공유 URL을 붙여넣으세요.')
      : l('Paste a poe.ninja character profile URL.', '粘贴 poe.ninja 角色资料页链接。', '貼上 poe.ninja 角色資料頁連結。', 'poe.ninja 캐릭터 프로필 URL을 붙여넣으세요.')
  const inputPlaceholder = kind === 'pob'
    ? l('Paste PoB2 export code', '粘贴 PoB2 导出代码', '貼上 PoB2 匯出代碼', 'PoB2 내보내기 코드를 붙여넣으세요')
    : kind === 'wegame'
      ? 'https://www.wegame.com.cn/helper/poe2/#/share/...'
      : 'https://poe.ninja/poe2/profile/.../character/...'

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="workflow-dialog import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-dialog-title">
        <header className="dialog-header import-header">
          <div className="import-title-group">
            <span className="import-title-mark" aria-hidden="true"><ClipboardPaste /></span>
            <div>
              <span>{l('Unified import', '统一导入', '統一匯入', '통합 가져오기')}</span>
              <h2 id="import-dialog-title">{l('Import build', '导入构筑', '匯入構築', '빌드 가져오기')}</h2>
              <p>{l('Choose a source, parse the content, then confirm how to import it.', '选择来源并粘贴内容，解析预览后再决定导入方式。', '選擇來源並貼上內容，解析預覽後再決定匯入方式。', '원본을 선택하고 내용을 분석한 뒤 가져오기 방식을 결정하세요.')}</p>
            </div>
          </div>
          <button type="button" className="icon-command import-close" onClick={onClose} aria-label={l('Close', '关闭', '關閉', '닫기')}><X /></button>
        </header>

        <section className="import-source-section" aria-labelledby="import-source-heading">
          <div className="import-source-heading">
            <span className="import-step-index" aria-hidden="true">1</span>
            <strong id="import-source-heading">{l('Choose an import source', '选择导入方式', '選擇匯入方式', '가져오기 방식 선택')}</strong>
          </div>
          <nav className="import-tabs" role="tablist" aria-label={l('Import source', '导入来源', '匯入來源', '가져오기 원본')}>
            {IMPORT_TABS.map((tab) => {
              const Icon = tab.icon
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={kind === tab.id}
                  disabled={loading}
                  className={kind === tab.id ? 'active' : ''}
                  onClick={() => {
                    setKind(tab.id)
                    setRealm(tab.id === 'wegame' ? 'cn' : tab.id === 'poe-ninja' ? 'global' : defaultRealm)
                    setValue('')
                    setPreview(null)
                    setError(null)
                    setAutoUpdate(false)
                  }}
                >
                  <span className="import-tab-icon" aria-hidden="true"><Icon /></span>
                  <span className="import-tab-copy">
                    <strong>{tab.label}</strong>
                    <small>{tab.description[lang]}</small>
                  </span>
                </button>
              )
            })}
          </nav>
        </section>

        <div className="dialog-body import-body">
          <section className="import-input-panel" aria-labelledby="import-input-heading">
            <div className="import-panel-heading">
              <span className="import-step-index" aria-hidden="true">2</span>
              <div>
                <h3 id="import-input-heading">{l('Enter and parse', '填写并解析', '填寫並解析', '입력 및 분석')}</h3>
                <p>{l('Choose the game realm, paste the source, then parse a preview.', '先选择游戏区服并粘贴内容，再点击解析预览。', '先選擇遊戲區服並貼上內容，再點擊解析預覽。', '게임 리전을 선택하고 원본을 붙여넣은 뒤 미리 보기를 분석하세요.')}</p>
              </div>
            </div>

            <div className="import-realm-row" role="group" aria-labelledby="import-realm-label">
              <span id="import-realm-label">{l('Game realm', '游戏区服', '遊戲區服', '게임 리전')}</span>
              <div className="realm-selector">
                <button type="button" disabled={loading} className={realm === 'cn' ? 'active cn' : ''} aria-pressed={realm === 'cn'} onClick={() => setRealm('cn')}>
                  <span>{l('Tencent CN', '腾讯服（国服）', '騰訊服（中國服）', 'Tencent 중국')}</span>
                  {realm === 'cn' && <Check aria-hidden="true" />}
                </button>
                <button type="button" disabled={loading} className={realm === 'global' ? 'active global' : ''} aria-pressed={realm === 'global'} onClick={() => setRealm('global')}>
                  <span>{l('Global', '国际服', '國際服', '글로벌')}</span>
                  {realm === 'global' && <Check aria-hidden="true" />}
                </button>
              </div>
            </div>

            <label className="import-source-field">
              <span className="import-field-copy">
                <strong>{inputLabel}</strong>
                <small>{inputHint}</small>
              </span>
              {kind === 'pob'
                ? <textarea disabled={loading} value={value} onChange={(event) => { setValue(event.target.value); setPreview(null); setError(null) }} rows={7} placeholder={inputPlaceholder} />
                : <input disabled={loading} value={value} onChange={(event) => { setValue(event.target.value); setPreview(null); setError(null) }} placeholder={inputPlaceholder} />}
            </label>
            {kind === 'wegame' && <p className="import-notice">{wegameAvailable ? l('The link is converted to a complete PoB build through PoE2DB.', '链接将通过 PoE2DB 转换为完整 PoB 构筑。', '連結將透過 PoE2DB 轉換為完整 PoB 構築。', '링크는 PoE2DB를 통해 완전한 PoB 빌드로 변환됩니다.') : l('PoE2DB conversion requires the Electron app.', '当前不是 Electron 环境，无法请求 PoE2DB。', '目前不是 Electron 環境，無法請求 PoE2DB。', 'PoE2DB 변환에는 Electron 앱이 필요합니다.')}</p>}
            {kind === 'poe-ninja' && <p className="import-notice">{poeNinjaAvailable ? l('Reads the official Import Code for Path of Building from the character page.', '从角色页面读取官方 Import Code for Path of Building。', '從角色頁面讀取官方 Import Code for Path of Building。', '캐릭터 페이지에서 공식 Path of Building 가져오기 코드를 읽습니다.') : l('poe.ninja import requires the Electron app.', '当前不是 Electron 环境，无法请求 poe.ninja。', '目前不是 Electron 環境，無法請求 poe.ninja。', 'poe.ninja 가져오기에는 Electron 앱이 필요합니다.')}</p>}
            {canAutoUpdate && <div className="import-auto-update-option">
              <div>
                <strong id="import-auto-update-label">{l('Auto-update', '自动更新', '自動更新', '자동 업데이트')}</strong>
                <small id="import-auto-update-description">{l('Save to My builds on import and check for updates every 5 minutes.', '导入时保存到「我的构筑」，每 5 分钟检查更新。', '匯入時儲存到「我的構築」，每 5 分鐘檢查更新。', '가져올 때 내 빌드에 저장하고 5분마다 업데이트를 확인합니다.')}</small>
              </div>
              <button type="button" role="switch" className="import-auto-update-switch" aria-checked={autoUpdate}
                aria-labelledby="import-auto-update-label" aria-describedby="import-auto-update-description" disabled={loading}
                onClick={() => setAutoUpdate((enabled) => !enabled)}>
                <span className="build-sync-switch" aria-hidden="true"><span /></span>
              </button>
            </div>}
            <button type="button" className="primary-command parse-command" onClick={() => void handleParse()} disabled={loading || !value.trim()}>
              {loading ? <LoaderCircle className="animate-spin" /> : <FileSearch />}
              <span>{loading ? l('Parsing…', '正在解析…', '正在解析…', '분석 중…') : l('Parse preview', '解析预览', '解析預覽', '미리 보기 분석')}</span>
              {!loading && value.trim() && <ArrowRight />}
            </button>
            {error && <div className="inline-error"><AlertTriangle /><span><strong>{l('Unable to parse build', '无法解析构筑', '無法解析構築', '빌드를 분석할 수 없음')}</strong><small>{error}</small></span></div>}
          </section>

          <aside className="import-preview-panel" aria-labelledby="import-preview-heading">
            <div className="import-panel-heading">
              <span className="import-step-index" aria-hidden="true">3</span>
              <div>
                <h3 id="import-preview-heading">{l('Review and confirm', '预览并确认', '預覽並確認', '미리 보고 확인')}</h3>
                <p>{l('Check the parsed build before choosing how to import it.', '核对解析结果，再决定作为新构筑导入或替换当前构筑。', '核對解析結果，再決定作為新構築匯入或取代目前構築。', '분석 결과를 확인한 뒤 새 빌드로 가져오거나 현재 빌드를 교체하세요.')}</p>
              </div>
            </div>
            {preview ? <>
              <div className="preview-success"><Check /><span>{l('Parsed successfully', '解析成功', '解析成功', '분석 성공')}</span></div>
              <dl className="preview-grid">
                <div><dt>{l('Class', '职业', '職業', '클래스')}</dt><dd>{preview.className}</dd></div>
                <div><dt>{l('Ascendancy', '升华', '昇華', '전직')}</dt><dd>{preview.ascendancyName}</dd></div>
                <div><dt>{l('Tree version', '天赋版本', '天賦版本', '트리 버전')}</dt><dd>{preview.treeVersion}</dd></div>
                <div><dt>{l('Allocated nodes', '分配节点', '已配置節點', '할당된 노드')}</dt><dd>{preview.nodeCount}</dd></div>
                <div><dt>{l('Weapon nodes', '武器组节点', '武器組節點', '무기 세트 노드')}</dt><dd>{preview.weaponNodeCount}</dd></div>
                <div><dt>{l('Equipment', '装备数量', '裝備數量', '장비')}</dt><dd>{preview.equipmentCount}</dd></div>
                <div><dt>{l('Skill groups', '技能组数量', '技能組數量', '스킬 그룹')}</dt><dd>{preview.skillCount}</dd></div>
                <div><dt>{l('Source', '来源', '來源', '출처')}</dt><dd>{preview.source}</dd></div>
              </dl>
            </> : <div className="preview-empty">
              <span className="preview-empty-mark" aria-hidden="true"><FileCode2 /></span>
              <strong>{l('Waiting for a parsed build', '等待解析构筑', '等待解析構築', '분석된 빌드 대기')}</strong>
              <span>{l('The parsed summary will appear here before anything is imported.', '解析完成后，这里会先显示构筑概况，不会直接导入或覆盖。', '解析完成後，這裡會先顯示構築概況，不會直接匯入或覆蓋。', '분석이 끝나면 가져오거나 덮어쓰기 전에 빌드 요약이 여기에 표시됩니다.')}</span>
              <div className="preview-empty-points" aria-hidden="true">
                <em>{l('Class & ascendancy', '职业与升华', '職業與昇華', '클래스와 전직')}</em>
                <em>{l('Tree & nodes', '天赋与节点', '天賦與節點', '패시브와 노드')}</em>
                <em>{l('Gear & skills', '装备与技能', '裝備與技能', '장비와 스킬')}</em>
              </div>
            </div>}
          </aside>
        </div>

        <footer className="dialog-footer import-footer">
          <button type="button" className="secondary-command" disabled={loading} onClick={onClose}>{l('Cancel', '取消', '取消', '취소')}</button>
          <span className="import-footer-hint" aria-live="polite">
            {preview
              ? l('Parsed. Choose how to import this build.', '解析完成，请选择导入方式。', '解析完成，請選擇匯入方式。', '분석 완료. 가져오기 방식을 선택하세요.')
              : l('Parse a preview first, then choose how to import.', '请先解析预览，再选择导入方式。', '請先解析預覽，再選擇匯入方式。', '먼저 미리 보기를 분석한 뒤 가져오기 방식을 선택하세요.')}
          </span>
          <div className="import-footer-actions">
            {hasCurrentBuild && <button type="button" className="secondary-command import-replace-command" disabled={!preview || loading} onClick={() => void submit('replace')}>{l('Replace current build', '替换当前构筑', '取代目前構築', '현재 빌드 교체')}</button>}
            <button type="button" className="primary-command import-submit-command" disabled={!preview || loading} onClick={() => void submit('new')}>
              <ArrowRight aria-hidden="true" />
              <span>{l('Import as new build', '作为新构筑导入', '作為新構築匯入', '새 빌드로 가져오기')}</span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}
