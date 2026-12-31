import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Archive,
  BarChart3,
  BookOpen,
  ChevronDown,
  CircleDollarSign,
  FileText,
  Gamepad2,
  Headphones,
  Home,
  Info,
  Keyboard,
  Layers3,
  Menu,
  Sparkles,
  Store,
  Swords,
} from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'

export type GlobalNavigationTarget =
  | 'ai-workbench'
  | 'center'
  | 'reference'
  | 'about'
  | 'changelog'
  | 'library'
  | 'editor'
  | 'trade'
  | 'community'
  | 'campaign-stats'
  | 'currency'
  | 'game-overlays'
  | 'controller-coop'
  | 'macros'

export type GlobalNavigationMode = 'menu' | 'workspace'

interface GlobalNavigationContextValue {
  active: GlobalNavigationTarget
  canOpenEditor: boolean
  onNavigate: (target: GlobalNavigationTarget) => void
}

interface GlobalNavigationProviderProps {
  active: GlobalNavigationTarget
  canOpenEditor?: boolean
  onNavigate: (target: GlobalNavigationTarget) => void
  children: ReactNode
}

const GlobalNavigationContext = createContext<GlobalNavigationContextValue | null>(null)

export function useGlobalNavigation() {
  return useContext(GlobalNavigationContext)
}

export function GlobalNavigationProvider({ active, canOpenEditor = false, onNavigate, children }: GlobalNavigationProviderProps) {
  return <GlobalNavigationContext.Provider value={{ active, canOpenEditor, onNavigate }}>{children}</GlobalNavigationContext.Provider>
}

interface NavigationEntry {
  target: GlobalNavigationTarget
  icon: typeof Home
  label: [string, string, string, string]
}

const NAVIGATION_ENTRIES: NavigationEntry[] = [
  { target: 'center', icon: Home, label: ['Build Center', '构筑中心', '構築中心', '빌드 센터'] },
  { target: 'editor', icon: Swords, label: ['Build Editor', '构筑编辑器', '構築編輯器', '빌드 편집기'] },
  { target: 'reference', icon: BookOpen, label: ['Reference', '资料参考', '資料參考', '참고 자료'] },
  { target: 'library', icon: Archive, label: ['Equipment Library', '装备仓库', '裝備倉庫', '장비 라이브러리'] },
  { target: 'trade', icon: Store, label: ['Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화'] },
  { target: 'currency', icon: CircleDollarSign, label: ['Currency Market', '通货行情', '通貨行情', '화폐 시세'] },
  { target: 'campaign-stats', icon: BarChart3, label: ['Campaign Statistics', '竞速统计', '競速統計', '캠페인 통계'] },
  { target: 'game-overlays', icon: Layers3, label: ['In-Game Overlays', '游戏浮层', '遊戲浮層', '게임 오버레이'] },
  { target: 'controller-coop', icon: Gamepad2, label: ['Controller', '手柄', '手柄', '컨트롤러'] },
  { target: 'macros', icon: Keyboard, label: ['Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트'] },
  { target: 'community', icon: Headphones, label: ['Voice Community', '语音社区', '語音社群', '음성 커뮤니티'] },
  { target: 'ai-workbench', icon: Sparkles, label: ['AI Workspace', 'AI 工作台', 'AI 工作台', 'AI 작업 공간'] },
  { target: 'changelog', icon: FileText, label: ['Release Notes', '更新说明', '更新說明', '업데이트 내역'] },
  { target: 'about', icon: Info, label: ['About', '关于', '關於', '정보'] },
]

import {useWorkspaceEnabled} from '@/agent/workspaceFlag'
export function GlobalNavigation({ mode = 'menu' }: { mode?: GlobalNavigationMode }) {
  const enabled=useWorkspaceEnabled()
  const context = useGlobalNavigation()
  const { lang } = useTranslation()
  const [open, setOpen] = useState(false)
  const navigationRef = useRef<HTMLDivElement>(null)
  const l = (entry: NavigationEntry) => uiText(lang, ...entry.label)
  const menuLabel = uiText(lang, 'Open navigation', '打开导航', '開啟導覽', '탐색 열기')
  const closeLabel = uiText(lang, 'Close navigation', '关闭导航', '關閉導覽', '탐색 닫기')

  useEffect(() => {
    if (!open) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!navigationRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  if (!context) return null

  const handleNavigate = (target: GlobalNavigationTarget) => {
    if (target === 'editor' && !context.canOpenEditor) return
    setOpen(false)
    context.onNavigate(target)
  }

  if (mode === 'workspace') {
    const workspaceEntries = NAVIGATION_ENTRIES.filter(({ target }) => target !== 'about' && target !== 'changelog' && target !== 'ai-workbench')
    return <>
      <i className="workspace-tabs-divider" aria-hidden="true" />
      {workspaceEntries.map((entry) => {
        const { target, icon: Icon } = entry
        const label = l(entry)
        const active = context.active === target
        return (
          <button
            key={target}
            type="button"
            className={`workspace-global-entry${active ? ' active' : ''}`}
            aria-current={active ? 'page' : undefined}
            disabled={target === 'editor' && !context.canOpenEditor}
            onClick={() => handleNavigate(target)}
            title={label}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </button>
        )
      })}
    </>
  }

  return (
    <div className="global-navigation" ref={navigationRef}>
      <button
        type="button"
        className={`global-navigation-trigger${open ? ' is-open' : ''}`}
        onClick={() => setOpen((current) => !current)}
        aria-label={open ? closeLabel : menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={open ? closeLabel : menuLabel}
      >
        <Menu aria-hidden="true" />
        <span>{uiText(lang, 'Navigate', '导航', '導覽', '탐색')}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <div className="global-navigation-menu" role="menu" aria-label={menuLabel}>
          {NAVIGATION_ENTRIES.filter(e=>enabled||e.target!=='ai-workbench').map((entry) => {
            const { target, icon: Icon } = entry
            const label = l(entry)
            const active = context.active === target
            const disabled = target === 'editor' && !context.canOpenEditor
            return (
              <button
                key={target}
                type="button"
                role="menuitem"
                className={active ? 'active' : ''}
                aria-current={active ? 'page' : undefined}
                disabled={disabled}
                onClick={() => handleNavigate(target)}
              >
                <Icon aria-hidden="true" />
                <span>{label}</span>
                {active && <small>{uiText(lang, 'Current', '当前', '目前', '현재')}</small>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
