import type { MarketRealm } from './market.js'
import type { FilterPlan, FilterPlanPreview } from './filterPlan.js'
import type { GameDirectoryDetectionResult } from './gameDirectory.js'

export interface LiveFilterItem {
  id: string
  name: string
  localName?: string
  category: string
  /** 交易站列表中的二级分组标签（sep 行），如 Soul Cores / Catalysts。 */
  subgroup?: string
  /** 按界面语言对齐的二级分组名。 */
  localSubgroup?: string
  /** 交易站物品图标路径（相对 pathofexile.com）。 */
  icon?: string
}

export interface LiveFilterState {
  realm: MarketRealm
  leagueId: string
  planId: string
  planName: string
  library: {
    paused: boolean
    /** 跨赛季方案清单（本区服），供方案库分组展示。 */
    plans: LiveFilterLibraryPlan[]
    /** 全局刷新间隔（分钟），对所有方案生效。 */
    intervalMinutes: number
    /** 新安装过滤器目录；未设置时使用游戏目录。 */
    filterDirectory?: string
    /** 游戏过滤器目录（全局设置或默认路径），用于展示当前生效的安装目录。 */
    defaultFilterDirectory: string
    /** 全局扫描计时器的下一轮检查时间（约每 60 秒一轮）。 */
    nextScanAt?: string
    /** 全局扫描是否正在执行（本轮检查尚未结束）。 */
    scanning: boolean
    /** 最近一轮扫描的起始时间（ISO），用于 UI 展示扫描节奏。 */
    lastScanAt?: string
  }
  plan?: FilterPlan
  planPreview?: FilterPlanPreview
  basePath?: string
  installedPath?: string
  refreshedAt?: string
  quotedAt?: string
  error?: string
  matched?: number
}

export interface LiveFilterLibraryPlan {
  id: string
  name: string
  leagueId: string
  installed: boolean
  /** 下次自动刷新的预计时间；未安装或本区服已暂停时为空。 */
  nextRefreshAt?: string
  /** 过滤器文件最近一次写入游戏目录的时间（仅已安装方案）。 */
  refreshedAt?: string
  /** 最近一次自动刷新失败的原因。 */
  lastError?: string
  /** 该方案是否正在执行自动刷新（行情拉取 → 重新生成 → 写回游戏目录）。 */
  refreshing?: boolean
  ruleCount: number
  /** 该方案是否包含价格条件，安装/刷新前需要当前赛季的新鲜行情。 */
  needsPrices: boolean
  base?: string
}

export type LiveFilterOperation = 'base' | 'save-plan' | 'preview-plan' | 'install' | 'refresh'
  | 'create-plan' | 'select-plan' | 'rename-plan' | 'duplicate-plan' | 'delete-plan' | 'pause' | 'uninstall'
  | 'set-base' | 'clear-base' | 'peek-plan' | 'set-settings'
  | 'scan-base-filters' | 'set-filter-directory' | 'clear-filter-directory' | 'inspect-base' | 'pick-base-file'

export interface LiveFilterPeekPlan {
  id: string
  name: string
  leagueId: string
  plan?: FilterPlan
  basePath?: string
  installed: boolean
  /** 下次自动刷新的预计时间；未安装或本区服已暂停时为空。 */
  nextRefreshAt?: string
  /** 过滤器文件最近一次写入游戏目录的时间（仅已安装方案）。 */
  refreshedAt?: string
}

export interface ScannedBaseFilter { name: string; path: string }

/** 过滤器目录自动检测结果：优先检查游戏默认过滤器目录，缺失时再检测游戏安装目录。 */
export interface LiveFilterDirectoryDetection {
  realm: MarketRealm
  checkedAt: string
  /** 游戏默认过滤器目录（Documents\My Games\Path of Exile 2）。 */
  defaultDirectory: string
  /** 默认目录是否存在。 */
  defaultExists: boolean
  /** 默认目录中的 .filter 文件（若存在）。 */
  filterFiles: string[]
  /** 默认目录缺失时检测的游戏安装目录结果。 */
  game?: GameDirectoryDetectionResult
}
