export const gameRadarIconStyles = {
  normal: { color: '#ddd9ce', radius: 2.5, symbol: '' },
  magic: { color: '#86a9ff', radius: 3.5, symbol: '' },
  rare: { color: '#ffe378', radius: 5, symbol: '' },
  unique: { color: '#ff9c60', radius: 6, symbol: '' },
  npc: { color: '#a5e5a1', radius: 8, symbol: '人' },
  player: { color: '#90eaff', radius: 8, symbol: '友' },
  chest: { color: '#d0ab83', radius: 8, symbol: '箱' },
  strongbox: { color: '#ffd496', radius: 8, symbol: '匣' },
  shrine: { color: '#a9ece2', radius: 8, symbol: '龛' },
  breach: { color: '#ebb1ff', radius: 9, symbol: '裂' },
  delirium: { color: '#d9e0eb', radius: 9, symbol: '迷' },
  deliriumBoss: { color: '#ffb3be', radius: 9, symbol: '魇' },
  expedition: { color: '#f6c38c', radius: 9, symbol: '探' },
  expeditionRemnant: { color: '#f6c38c', radius: 9, symbol: '遗' },
  expeditionChest: { color: '#f6c38c', radius: 9, symbol: '箱' },
  ritual: { color: '#ff9fa3', radius: 9, symbol: '祭' },
  abyss: { color: '#b0ed8e', radius: 9, symbol: '渊' },
  runestone: { color: '#b0c8ff', radius: 9, symbol: '符' },
  sekhemas: { color: '#ffdc94', radius: 9, symbol: '试' },
  azmeri: { color: '#aff2e1', radius: 9, symbol: '灵' },
} as const

export type GameRadarIconKind = keyof typeof gameRadarIconStyles
export const gameRadarIconLayers = ['entities', 'mechanics', 'boss'] as const
export type GameRadarIconLayer = typeof gameRadarIconLayers[number]
export type GameRadarIconLayers = Record<GameRadarIconLayer, boolean>

export const defaultGameRadarIconLayers: GameRadarIconLayers = { entities: false, mechanics: true, boss: true }
