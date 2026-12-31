export const sources = {
  skills: { label: '技能与辅助', pages: ['Skill_Gems', 'Support_Gems'] },
  bosses: { label: '首领掉落', pages: ['The_Arbiter_of_Ash', 'The_King_in_the_Mists', 'Xesht%2C_We_That_Are_One', 'The_Arbiter_of_Divinity', 'Atziri%2C_the_Red_Queen'] },
  crafting: { label: '制作通货与预兆', pages: ['Crafting'] },
  catalysts: { label: '催化剂', pages: ['Catalysts'] },
  vaal_enchants: { label: '腐化附魔', pages: ['Rings', 'Amulets', 'Claws'] },
  atlas_tree: { label: '异界天赋', pages: ['atlas'] },
  waystones: { label: '引路石与地图装置', pages: ['Waystones'] },
  quest_rewards: { label: '任务与永久奖励', pages: ['Quest'] },
  spectres: { label: '灵体出处', pages: ['Monster'] },
} as const
export type Table = keyof typeof sources
export const tables = Object.keys(sources) as Table[]
export const morePages = {
  bosses: ['It_That_Was_Esh', 'It_That_Was_Tul', 'Vruun%2C_Marshal_of_Xesht', 'Queen_in_the_Mists',
    'The_Bodach', 'Kosis%2C_The_Revelation', 'Omniphobia%2C_Fear_Manifest', 'The_Raven_Trickster',
    'Medved%2C_the_Fallen_Seer', 'Uhtred%2C_the_Stardrinker', 'Vorana%2C_Last_to_Fall',
    'Olroth%2C_Origin_of_the_Fall', 'The_Aberration', 'Zarokh%2C_the_Temporal', 'The_Trialmaster', 'Vessel_of_Kulemak'],
  vaal_enchants: ['Daggers', 'Wands', 'One_Hand_Swords', 'One_Hand_Axes', 'One_Hand_Maces', 'Sceptres',
    'Spears', 'Flails', 'Bows', 'Staves', 'Two_Hand_Swords', 'Two_Hand_Axes', 'Two_Hand_Maces',
    // Shields is a landing page. Flasks and Charms have no Vaal enchantment table.
    'Quarterstaves', 'Crossbows', 'Traps', 'Talismans', 'Quivers', 'Tower_Shields', 'Crest_Shields',
    'Bucklers', 'Foci', 'Gloves', 'Boots', 'Body_Armours', 'Helmets', 'Belts', 'Jewels'],
}
export const atlasPath = '/data/atlas-skill-tree/1.0/data_cn.json'
export const pathFor = (slug: string) => slug === 'atlas' ? atlasPath : '/cn/' + slug
export const slugPattern = /^(?:[A-Za-z0-9_,'-]|%(?:2C|27|28|29|3A|20|[89A-F][A-F0-9])){1,140}$/i
