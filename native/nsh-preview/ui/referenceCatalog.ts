import { DEFAULT_REFERENCE_SITES } from '@/engine/referenceSites'
import type { ReferenceSiteConfig } from '@/types/reference'

type Localized = readonly [string, string, string, string]
type Translate = (en: string, zhCN: string, zhTW: string, koKR: string) => string
export type ReferenceCategory = 'builds' | 'database' | 'trade' | 'tools' | 'official' | 'custom'
export type ReferenceCategoryFilter = 'all' | 'favorites' | ReferenceCategory

interface SiteMeta {
  category: ReferenceCategory
  icon: string
  label: Localized
  description: Localized
}

export const referenceCategories: Readonly<Record<ReferenceCategory, Localized>> = {
  builds: ['Builds', '构筑', '構築', '빌드'],
  database: ['Database', '资料库', '資料庫', '데이터베이스'],
  trade: ['Trade', '交易', '交易', '거래'],
  tools: ['Tools', '工具', '工具', '도구'],
  official: ['Official', '官方', '官方', '공식'],
  custom: ['Custom', '自定义', '自訂', '사용자 지정'],
}

const catalog: Readonly<Record<string, SiteMeta>> = {
  ninja: {
    category: 'builds', icon: 'BookOpen', label: ['Ninja builds', '忍者网', '忍者網', '닌자 빌드'],
    description: ['Browse popular PoE2 builds and import a character directly into SuperPoE2.', '浏览热门流派与角色搭配，可直接将角色构筑导入 SuperPoE2。', '瀏覽熱門流派與角色搭配，可直接將角色構築匯入 SuperPoE2。', '인기 빌드와 캐릭터 구성을 살펴보고 SuperPoE2로 바로 가져옵니다.'],
  },
  poe2db: {
    category: 'database', icon: 'Globe2', label: ['PoE2DB', '编年史', '編年史', 'PoE2DB'],
    description: ['Items, skills, modifiers and passive data for Path of Exile 2.', '装备、技能、词缀与天赋数据速查。', '裝備、技能、詞綴與天賦資料速查。', '아이템, 스킬, 옵션과 패시브 데이터를 확인합니다.'],
  },
  'poe-ninja': {
    category: 'builds', icon: 'BookOpen', label: ['poe.ninja builds', 'poe.ninja 流派', 'poe.ninja 流派', 'poe.ninja 빌드'],
    description: ['Build leaderboards and character snapshots.', '流派排行与角色快照。', '流派排行與角色快照。', '빌드 순위와 캐릭터 스냅샷을 봅니다.'],
  },
  trade: {
    category: 'trade', icon: 'Store', label: ['Official Trade', '官方交易', '官方交易', '공식 거래소'],
    description: ['Search official listings and contact sellers.', '检索官方市集挂单并联系卖家。', '檢索官方市集掛單並聯絡賣家。', '공식 거래소 매물을 검색하고 판매자에게 연락합니다.'],
  },
  qiandao: {
    category: 'trade', icon: 'Store', label: ['Qiandao', '千岛', '千島', 'Qiandao'],
    description: ['Path of Exile 2 trading and player community.', '流放之路 2 交易集市与玩家社区。', '流放之路 2 交易市集與玩家社群。', '패스 오브 엑자일 2 거래소와 플레이어 커뮤니티입니다.'],
  },
  baicai: {
    category: 'tools', icon: 'ShieldCheck', label: ['Cabbage Forge', '白菜', '白菜', 'Cabbage Forge'],
    description: ['Loot filters, crafting simulator and market prices.', '掉落过滤器、模拟做装与物价行情。', '掉落過濾器、模擬做裝與物價行情。', '아이템 필터, 제작 시뮬레이터와 시세를 제공합니다.'],
  },
  wiki: {
    category: 'database', icon: 'BookOpen', label: ['PoE2 Wiki', 'PoE2 Wiki', 'PoE2 Wiki', 'PoE2 위키'],
    description: ['Community reference for mechanics, quests and items.', '社区整理的机制、任务与物品百科。', '社群整理的機制、任務與物品百科。', '커뮤니티가 정리한 메커니즘, 퀘스트와 아이템 백과입니다.'],
  },
  craft: {
    category: 'tools', icon: 'SlidersHorizontal', label: ['Craft of Exile', 'Craft of Exile 做装', 'Craft of Exile 做裝', 'Craft of Exile 제작'],
    description: ['Crafting simulator, modifier pools and probability checks.', '制作模拟、词缀组合与概率计算。', '製作模擬、詞綴組合與機率計算。', '제작 시뮬레이션, 옵션 조합과 확률 계산을 제공합니다.'],
  },
  filterblade: {
    category: 'tools', icon: 'ListFilter', label: ['FilterBlade', 'FilterBlade 过滤器', 'FilterBlade 過濾器', 'FilterBlade 필터'],
    description: ['NeverSink filter editor with PoE2 rule presets and export.', 'NeverSink 过滤器在线编辑、规则预设与导出。', 'NeverSink 過濾器線上編輯、規則預設與匯出。', 'NeverSink 필터를 편집하고 PoE2 규칙을 내보냅니다.'],
  },
  pobr: {
    category: 'builds', icon: 'Layers', label: ['PoBR', 'PoBR 网页配装', 'PoBR 網頁配裝', 'PoBR 웹 빌드'],
    description: ['Web-based build planning, passive tree and item comparison.', '网页版 PoB，支持天赋规划与装备对比。', '網頁版 PoB，支援天賦規劃與裝備對比。', '웹 기반 빌드 계획과 패시브 트리, 아이템 비교를 제공합니다.'],
  },
  skills: {
    category: 'database', icon: 'Globe2', label: ['POE2 Skills', '技能数值', '技能數值', '스킬 수치'],
    description: ['Skill level values and support gem compatibility.', '技能等级数值与辅助宝石兼容查询。', '技能等級數值與輔助寶石相容查詢。', '스킬 레벨 수치와 보조 젬 호환성을 확인합니다.'],
  },
  storyguide: {
    category: 'tools', icon: 'BookOpen', label: ['Poe2Storyguide', '剧情流程助手', '劇情流程助手', '스토리 가이드'],
    description: ['Campaign maps, zone progression and reward reminders.', '剧情地图节点、推进流程与奖励提示。', '劇情地圖節點、推進流程與獎勵提示。', '캠페인 지도, 지역 진행과 보상 알림을 제공합니다.'],
  },
  official: {
    category: 'official', icon: 'Globe2', label: ['Path of Exile 2', 'Path of Exile 2 官网', 'Path of Exile 2 官網', 'Path of Exile 2 공식'],
    description: ['Official game news, leagues and release information.', '国际服官方公告、赛季与游戏资讯。', '國際服官方公告、賽季與遊戲資訊。', '글로벌 서버 공식 뉴스, 리그와 게임 정보를 확인합니다.'],
  },
  'official-patch-notes': {
    category: 'official', icon: 'BookOpen', label: ['Official patch notes', '官方补丁', '官方更新', '공식 패치 노트'],
    description: ['Official Path of Exile 2 patch notes.', '流放之路 2 官方更新公告。', '流亡黯道 2 官方更新公告。', 'Path of Exile 2 공식 패치 노트입니다.'],
  },
  'cn-official': {
    category: 'official', icon: 'Store', label: ['PoE2 国服官网', '流放之路 2 国服官网', '流放之路 2 國服官網', 'PoE2 중국 공식 사이트'],
    description: ['China server news, events and launcher downloads.', '国服新闻、活动与客户端下载。', '國服新聞、活動與用戶端下載。', '중국 서버 뉴스, 이벤트와 클라이언트 다운로드를 제공합니다.'],
  },
}

export function referenceSiteMeta(site: ReferenceSiteConfig): SiteMeta {
  const known = catalog[site.id]
  return known ? { ...known, category: site.category ?? known.category } : {
    category: site.category ?? 'custom', icon: 'Globe2', label: [site.name, site.name, site.name, site.name],
    description: ['A custom HTTPS reference site.', '自定义 HTTPS 资料站。', '自訂 HTTPS 資料站。', '사용자 지정 HTTPS 참고 사이트입니다.'],
  }
}

export function referenceSiteLabel(site: ReferenceSiteConfig, t: Translate): string {
  const original = DEFAULT_REFERENCE_SITES.find(item => item.id === site.id)
  return site.builtIn && site.name === original?.name && catalog[site.id]
    ? t(...catalog[site.id].label) : site.name
}

export function filterReferenceSites(sites: readonly ReferenceSiteConfig[], category: ReferenceCategoryFilter, query: string, t: Translate): ReferenceSiteConfig[] {
  const needle = query.trim().toLocaleLowerCase()
  return sites.filter(site => {
    const meta = referenceSiteMeta(site)
    if (category === 'favorites' && !site.favorite) return false
    if (category !== 'all' && category !== 'favorites' && meta.category !== category) return false
    return !needle || [site.name, site.url, referenceSiteLabel(site, t), t(...meta.label),
      t(...meta.description), t(...referenceCategories[meta.category])].join('\n').toLocaleLowerCase().includes(needle)
  }).sort((left, right) => Number(Boolean(right.favorite)) - Number(Boolean(left.favorite)))
}
