import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'

// Class labels are needed before the large passive/item dictionaries load. Keep
// them scoped to character UI: e.g. Shadow and Assassin are distinct in 1.0.
const labels: Record<string, [string, string, string]> = {
  Witch: ['女巫', '女巫', '위치'],
  Infernalist: ['驱炎使', '獄火師', '인퍼널리스트'],
  'Blood Mage': ['命源法师', '血法師', '블러드 메이지'],
  Lich: ['巫妖', '巫妖', '리치'],
  'Abyssal Lich': ['深渊巫妖', '深淵妖巫', '심연의 리치'],
  Ranger: ['游侠', '遊俠', '레인저'],
  Deadeye: ['锐眼', '銳眼', '데드아이'],
  Pathfinder: ['追猎者', '追獵者', '패스파인더'],
  Duelist: ['决斗者', '決鬥者', '듀얼리스트'],
  'Master at Arms': ['武器大师', '萬兵之主', '마스터 앳 암즈'],
  Knight: ['骑士', '斷罪驍騎', '나이트'],
  Shadow: ['暗影', '暗影刺客', '쉐도우'],
  Assassin: ['刺客', '刺客', '어쌔신'],
  Infiltrator: ['潜行者', '潛伏者', '인필트레이터'],
  Warrior: ['战士', '戰士', '워리어'],
  Titan: ['泰坦', '泰坦', '타이탄'],
  Warbringer: ['战争使者', '戰爭使者', '워브링어'],
  'Smith of Kitava': ['奇塔弗匠师', '奇塔弗工匠', '스미스 오브 키타바'],
  Sorceress: ['术士', '女術者', '소서리스'],
  Stormweaver: ['风暴编织者', '風暴編織者', '스톰위버'],
  Chronomancer: ['塑时术师', '時空幻術師', '크로노맨서'],
  'Disciple of Varashta': ['瓦拉煞的门徒', '瓦拉什塔門徒', '디사이플 오브 바라시타'],
  Huntress: ['猎手', '女獵人', '헌트리스'],
  Amazon: ['亚马逊', '亞馬遜', '아마존'],
  'Spirit Walker': ['灵魂行者', '魂靈行者', '스피릿 워커'],
  Ritualist: ['仪祭师', '儀式行者', '리추얼리스트'],
  Mercenary: ['佣兵', '傭兵', '머서너리'],
  Tactician: ['战术家', '智勇軍師', '택티션'],
  Witchhunter: ['猎巫人', '女巫獵人', '위치헌터'],
  'Gemling Legionnaire': ['古灵使徒', '古靈軍團', '젬링 리저네어'],
  Monk: ['武僧', '僧侶', '몽크'],
  'Martial Artist': ['武圣', '武聖', '마셜 아티스트'],
  Invoker: ['祈求者', '祈靈者', '인보커'],
  'Acolyte of Chayula': ['夏乌拉追随者', '夏烏拉侍僧', '애컬라이트 오브 차율라'],
  Druid: ['德鲁伊', '德魯伊', '드루이드'],
  Oracle: ['神谕者', '天啟先知', '오라클'],
  Shaman: ['萨满', '狂徒薩滿', '샤먼'],
}

export function translateClassName(value: string, language: Language): string {
  const key = value.trim()
  return Object.prototype.hasOwnProperty.call(labels, key) ? uiText(language, value, ...labels[key]) : value
}
