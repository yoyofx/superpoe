import { translateEquipmentItemName } from '@/components/equipment/EquipmentItemInspector'
import { normalizeDisplayTags } from '@/i18n/translationLoader'
import type { OfferReport } from '@/types/agent'
import { uiText, LANGUAGE_LOCALES } from '@/i18n/uiLocale'
import { translateGameText, type Language } from '@/i18n/translationLoader'
import { useTranslation } from '@/i18n/useTranslation'

const terms: Record<string, [string, string, string, string]> = {
  compare_supports:['Support and boss trials','辅助与首领试算','輔助與首領試算','보조 젬 및 보스 비교'],
  export_build_code:['Export a build copy','导出构筑副本','匯出流派副本','빌드 사본 내보내기'],
  optimize_loadout: ['Compare sets','联合换装','聯合換裝','장비 조합 비교'],
  optimize_build: ['Optimize build','构筑联合优化','流派聯合優化','빌드 최적화'],
  plan_craft: ['Check crafting','核验制作条件','核對製作條件','제작 조건 확인'],
  render_ui:['Arrange cards','编排结果卡片','編排結果卡片','결과 카드 배치'],
  read_guide:['Consult guide','查阅分析指南','查閱分析指南','가이드 확인'],
  update_goal: ['Update goals','更新任务目标','更新任務目標','목표 업데이트'],
  ManaBalance: ['Mana per second (net)','每秒魔力净值','每秒魔力淨值','초당 순 마나'],
  MovementSpeed: ['Movement speed','移动速度','移動速度','이동 속도'],
  inspect_equipped_item: ['Inspect gear','查看当前装备','查看目前裝備','장비 확인'],
  probe_modifier: ['Probe modifier','试算词缀收益','試算詞綴收益','속성 효과 분석'],
  '集市报价':['Listings','集市报价','市集報價','거래소 매물'],
  search_market: ['Search trade','搜索官方集市','搜尋官方市集','거래소 검색'],
  fetch_listings: ['Inspect listings','查看挂牌详情','查看商品詳情','매물 상세 확인'],
  simulate_equipment: ['Simulate selected gear','试穿选中装备','試穿選取裝備','선택 장비 비교'],
  compare_results: ['Compare trials','对比试穿结果','比較試穿結果','착용 결과 비교'],
  search_official_offers: ['Trade search and trial','集市搜索与试穿','市集搜尋與試穿','거래소 검색 및 장비 비교'],
  lookup_trade_modifiers: ['Find trade modifiers','查询集市词缀','查詢市集詞綴','거래소 속성 검색'],
  skill_game_knowledge:['Look up game knowledge','查询游戏知识','查詢遊戲知識','게임 지식 조회'],
  lookup_game_knowledge:['Read PoE2DB article','查阅 PoE2DB 机制','查閱 PoE2DB 機制','PoE2DB 문서 조회'],
  search_poe2db:['Search PoE2DB','搜索 PoE2DB','搜尋 PoE2DB','PoE2DB 검색'],
  get_related_entities:['Related entries','查询关联条目','查詢相關條目','관련 항목 조회'],
  tool_budget_exceeded:['Tool limit reached','工具调用额度已用完','工具呼叫額度已用完','도구 호출 한도 소진'],
  no_matches:['No matches','未找到匹配项','找不到符合項目','일치 없음'],
  source_unavailable:['Source unavailable','资料源不可用','資料來源無法使用','자료 사용 불가'],
  invalid_arguments:['Invalid arguments','参数不符合要求','參數不符合要求','잘못된 인수'],
  catalog_unavailable:['Index unavailable','知识索引不可用','知識索引無法使用','색인 사용 불가'],
  search_entities: ['Search knowledge','搜索知识库','搜尋知識庫','지식 검색'],
  get_entity: ['Read entry','阅读条目','閱讀條目','항목 보기'],
  get_build_summary: ['Check build stats','核对构筑数值','核對構築數值','빌드 수치 확인'],
  resolve_damage_basis: ['Verify damage basis','核验伤害基准','核驗傷害基準','피해 기준 검증'],
  evaluate_equipment_removal: ['Remove gear independently','独立摘装试算','獨立卸裝試算','장비 개별 제거'],
  compare_plan_revisions: ['Compare revisions','对比方案','比較方案','계획 비교'],
  plan_growth: ['Leveling route','升级路线','升級路線','레벨링 경로'],
  plan_refunds: ['Refunds','天赋洗点','天賦洗點','포인트 반환'],
  plan_passives: ['Plan passives','规划天赋','規劃天賦','패시브 계획'],
  总览: ['Overview', '总览', '總覽', '개요'],
  装备: ['Equipment', '装备', '裝備', '장비'],
  技能: ['Skills', '技能', '技能', '스킬'],
  天赋: ['Passives', '天赋', '天賦', '패시브'],
  分析: ['Analysis', '分析', '分析', '분석'],
  预算: ['Budget', '预算', '預算', '예산'],
  生存优先: ['Defence', '生存优先', '生存優先', '생존 우선'],
  输出优先: ['Damage', '输出优先', '輸出優先', '피해 우선'],
  RequirementsMet:['Requirements met','满足需求','滿足需求','요구 사항 충족'],
  Spirit: ['Spirit','精魂','精魂','정신력'],
  SpiritUnreserved: ['Available Spirit','可用精魂','可用精魂','사용 가능 정신력'],
  SkillDPS: ['Skill DPS', '技能 DPS', '技能 DPS', '스킬 DPS'],
  FullDPS: ['Full DPS', '完整 DPS', '完整 DPS', '전체 DPS'],
  TotalDPS: ['Total DPS', '总 DPS', '總 DPS', '총 DPS'],
  TotalEHP: ['Effective life', '有效生命', '有效生命', '유효 생명력'],
  Life: ['Life', '生命', '生命', '생명력'],
  Mana: ['Mana', '魔力', '魔力', '마나'],
  EnergyShield: ['Energy shield', '能量护盾', '能量護盾', '에너지 보호막'],
  Armour: ['Armour', '护甲', '護甲', '방어도'],
  Evasion: ['Evasion', '闪避', '閃避', '회피'],
  FireResist: ['Fire resistance', '火焰抗性', '火焰抗性', '화염 저항'],
  ColdResist: ['Cold resistance', '冰霜抗性', '冰冷抗性', '냉기 저항'],
  LightningResist: ['Lightning resistance', '闪电抗性', '閃電抗性', '번개 저항'],
  ChaosResist: ['Chaos resistance', '混沌抗性', '混沌抗性', '카오스 저항'],
  divine: ['Divine Orb', '神圣', '神聖石', '신성한 오브'],
  exalted: ['Exalted Orb', '崇高', '崇高石', '엑잘티드 오브'],
  chaos: ['Chaos Orb', '混沌石', '混沌石', '카오스 오브'],
  COMBAT: ['Combat', '战斗', '戰鬥', '전투'],
  UNBUFFED: ['Unbuffed', '无增益', '無增益', '버프 없음'],
  EFFECTIVE: ['Effective', '有效伤害', '有效傷害', '유효 피해'],
  model: ['Model', '模型', '模型', '모델'],
  knowledge: ['Knowledge', '资料', '資料', '자료'],
  pob: ['PoB', 'PoB', 'PoB', 'PoB'],
  换装对比: ['Equipment', '换装对比', '換裝比較', '장비 비교'],
  成长路线: ['Progression', '成长路线', '成長路線', '성장 경로'],
  天赋与方案: ['Passives', '天赋与方案', '天賦與方案', '패시브 계획'],
  构筑讲解: ['Guide', '构筑讲解', '流派解說', '빌드 설명'],
  构筑图解: ['Images', '构筑图解', '流派圖解', '빌드 이미지'],
  计算对比: ['Comparison', '计算对比', '計算比較', '계산 비교'],
  技能诊断: ['Skills', '技能诊断', '技能診斷', '스킬 분석'],
  构筑体检: ['Build check', '构筑体检', '流派檢查', '빌드 검사'],
  智能构筑: ['Build design', '智能构筑', '智慧構築', '빌드 설계'],
  知识查询: ['Knowledge', '知识查询', '知識查詢', '지식 검색'],
  资料与证据: ['References', '资料与证据', '資料與證據', '자료 및 근거'],
}
export function term(key: string, lang: Language): string {
  if (Object.prototype.hasOwnProperty.call(terms, key)) return uiText(lang, ...terms[key])
  if(key.endsWith('ResistTotal'))return term(key.slice(0,-5),lang)+uiText(lang,' (uncapped)','（未封顶）','（未封頂）',' (최대치 적용 전)')
  if (/^Missing.+Resist$/.test(key))
    return term(key.slice(7), lang) + uiText(lang, ' deficit', '缺口', '缺口', ' 부족')
  return translateGameText(key, lang) || key
}
export function offerName(item:OfferReport['candidates'][number],lang:Language){
  return normalizeDisplayTags(translateEquipmentItemName(item.name,item.rarity||'',lang))
}
export function useResultText() {
  const { lang } = useTranslation()
  const l = (...v: [string, string, string, string]) => uiText(lang, ...v)
  const locale = LANGUAGE_LOCALES[lang]
  const fmt = (n?: number | null) =>
    n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(locale, { maximumFractionDigits: 2 })
  return { lang, l, locale, fmt,
    itemName:(item:OfferReport['candidates'][number])=>offerName(item,lang),
    itemText:(value:string)=>normalizeDisplayTags(translateGameText(value,lang)),
    label: (key: string) => term(key, lang) }
}

export function activityReason(row:{code?:string;error?:string},label:(key:string)=>string){
  const key=row.code || row.error
  return key && Object.prototype.hasOwnProperty.call(terms,key) ? label(key) : ''
}
