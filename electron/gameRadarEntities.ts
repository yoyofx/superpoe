import type { GameRadarIconKind } from '../src/types/gameRadarIcons.js'

export const monsterRadarIcons: readonly GameRadarIconKind[] = ['normal', 'magic', 'rare', 'unique']

// GameHelper2 4f3cd48, Settings/State.cs and the Radar entity rules.
const mechanicsByPath: readonly [string, GameRadarIconKind][] = [
  ['metadata/miscellaneousobjects/expedition/expeditionmarker', 'expedition'],
  ['metadata/miscellaneousobjects/expedition/expeditionrelic', 'expeditionRemnant'],
  ['metadata/terrain/gallows/leagues/expedition/objects/expedition', 'expedition'],
  ['metadata/chests/leaguesexpedition', 'expeditionChest'],
  ['metadata/miscellaneousobjects/expedition2/expedition2encounter', 'runestone'],
  ['metadata/terrain/leagues/ritual/ritualruneobject', 'ritual'],
  ['metadata/miscellaneousobjects/brequel/brequelinitiator', 'breach'],
  ['metadata/chests/breach', 'breach'],
  ['metadata/terrain/leagues/sanctum/objects/sanctummote', 'sekhemas'],
  ['metadata/miscellaneousobjects/delirium/deliriumshardboss', 'deliriumBoss'],
  ['metadata/miscellaneousobjects/delirium/deliriumshardseethingchyme', 'delirium'],
  ['metadata/monsters/tormentedspirits/tormentedspiritofthe', 'azmeri'],
]

export function classifyRadarMechanic(path: string): GameRadarIconKind | undefined {
  if (path.startsWith('metadata/miscellaneousobjects/abyss') && (path.includes('abysscrack') || path.includes('abyssfinalnodebase'))) return 'abyss'
  if (path.startsWith('metadata/monsters/leaguedelirium/doodaddaemons/doodaddaemon') && path.includes('shardpack')) return 'delirium'
  return mechanicsByPath.find(([prefix]) => path.startsWith(prefix))?.[1]
}
