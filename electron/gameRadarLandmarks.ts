import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadGameHelperRuleSource, type GameHelperRuleSource } from './gameRadarRuleSource.js'
import type { GameRadarTarget } from '../src/types/gameRadar.js'

export type LandmarkDetails = Pick<GameRadarTarget, 'label' | 'kind'>

export type LandmarkRule = LandmarkDetails & { ruleId: string }
type LandmarkRules = ReadonlyMap<string, readonly LandmarkRule[]>
export type DynamicLandmarkRules = {
  entityPaths: ReadonlyMap<string, LandmarkRule>
  minimapIcons: ReadonlyMap<string, LandmarkRule>
  landmarkKeys: ReadonlyMap<string, LandmarkRule>
}
type RuleFile = {
  terrain: Map<string, LandmarkRules>
  dynamic: Map<string, DynamicLandmarkRules>
}

export function normalizeLandmarkEntityPath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/@\d+$/, '').toLowerCase()
}

const emptyDynamicRules: DynamicLandmarkRules = { entityPaths: new Map(), minimapIcons: new Map(), landmarkKeys: new Map() }
const supplementalSources = [
  { source: 'boss_arena_tgt_files', kind: 'boss' },
  { source: 'stairs_tgt_files', kind: 'stairs' },
] as const
const supplementalTerrain = new Map<GameHelperRuleSource, LandmarkRules>()
// PoE2 1.0 MapWillow, verified from the live tile table and walkability grid.
const verifiedBossTerrain = new Map<string, LandmarkRules>([
  ['MapWillow', parseSupplementalRules(
    { 'Metadata/Terrain/Maps/Willow/Tiles/arena_flat2.tdtx:4-y:4': 'Boss' },
    'boss', 'verified|MapWillow', new Map([['Boss Arena', '首领房']]),
  )],
])
const pendingRuleSources = new Map<GameHelperRuleSource, Promise<void>>()
let gameHelperRules: RuleFile | undefined
let ruleRevision = 0

function prepareRuleSource(source: GameHelperRuleSource, apply: (contents: string) => void): Promise<void> {
  const pending = pendingRuleSources.get(source)
  if (pending) return pending
  const load = loadGameHelperRuleSource(source)
    .then(contents => {
      apply(contents.toString('utf8'))
      ruleRevision++
    })
    .catch(error => { console.warn(`[Map radar] Could not load GameHelper2 ${source}:`, error) })
    .finally(() => { pendingRuleSources.delete(source) })
  pendingRuleSources.set(source, load)
  return load
}

export async function prepareLandmarkRules(): Promise<void> {
  if (gameHelperRules && supplementalTerrain.size === supplementalSources.length) return
  const translations = loadLandmarkTranslations()
  const loads: Promise<void>[] = []
  if (!gameHelperRules) {
    loads.push(prepareRuleSource('important_tgt_files', contents => {
      gameHelperRules = parseRuleFile(contents, translations)
    }))
  }
  for (const { source, kind } of supplementalSources) {
    if (supplementalTerrain.has(source)) continue
    loads.push(prepareRuleSource(source, contents => {
      const data: unknown = JSON.parse(contents.replace(/^\uFEFF/, ''))
      supplementalTerrain.set(source, parseSupplementalRules(data, kind, source, translations))
    }))
  }
  await Promise.all(loads)
}

export function getLandmarkRuleRevision(): number {
  return ruleRevision
}

export function normalizeLandmarkTerrainPath(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase().replace(/\.tdtx$/, '.tdt')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function loadLandmarkTranslations(): ReadonlyMap<string, string> {
  const filename = 'landmark-labels.zh-CN.json'
  const file = app.isPackaged
    ? join(process.resourcesPath, 'story-guide', 'map-radar', filename)
    : join(app.getAppPath(), 'src', 'data', 'storyGuide', 'map-radar', filename)
  const translations = new Map<string, string>()
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (!isRecord(data)) throw new Error('Invalid landmark translations format')
    for (const [source, translated] of Object.entries(data)) {
      if (typeof translated === 'string' && translated.trim()) translations.set(source, translated.trim())
    }
  } catch (error) {
    console.warn('[Map radar] Could not load landmark translations:', file, error)
  }
  return translations
}

function terrainRuleKey(rawKey: string): string | undefined {
  const match = /^(Metadata[\\/]Terrain[\\/].+\.tdtx?)(?::|x:)(\d{1,3})-y:(\d{1,3})$/i.exec(rawKey)
  if (!match) return
  const [, path, rawX, rawY] = match
  const x = Number(rawX)
  const y = Number(rawY)
  if (x <= 255 && y <= 255) return `${normalizeLandmarkTerrainPath(path)}/${x}/${y}`
}

function terrainPathForRule(key: string): string {
  return key.slice(0, key.lastIndexOf('/', key.lastIndexOf('/') - 1))
}

function parseRuleFile(contents: string, translations: ReadonlyMap<string, string>): RuleFile {
  const terrain = new Map<string, LandmarkRules>()
  const dynamic = new Map<string, DynamicLandmarkRules>()
  const data: unknown = JSON.parse(contents.replace(/^\uFEFF/, ''))
  if (!isRecord(data)) throw new Error('Invalid landmark rules format')
  for (const [area, rules] of Object.entries(data)) {
    if (!isRecord(rules)) continue
    const parsed = new Map<string, LandmarkRule[]>()
    const entityPaths = new Map<string, LandmarkRule>()
    const minimapIcons = new Map<string, LandmarkRule>()
    const landmarkKeys = new Map<string, LandmarkRule>()
    for (const [rawKey, rawLabel] of Object.entries(rules)) {
      if (typeof rawLabel !== 'string' || !rawLabel.trim()) continue
      const sourceLabel = rawLabel.trim()
      const label = translations.get(sourceLabel) ?? sourceLabel
      const ruleId = `${area}|${rawKey}`
      const key = terrainRuleKey(rawKey)
      if (key) {
        const path = terrainPathForRule(key)
        const kind = /(?:^|[/_])area_?transitions?(?:[/_]|\d|\.)/.test(path) ? 'exit' : 'reward'
        const rule = { label, kind, ruleId } as const
        const matches = parsed.get(key)
        if (matches) matches.push(rule)
        else parsed.set(key, [rule])
      } else if (rawKey.startsWith('entity:')) {
        for (const alias of rawKey.slice(7).split('|')) {
          entityPaths.set(alias.toLowerCase(), { label, kind: 'reward', ruleId })
        }
      } else if (rawKey.startsWith('minimap:')) {
        const name = rawKey.slice(8)
        const rule = { label, kind: 'reward', ruleId } as const
        minimapIcons.set(name + 'Active', rule)
        minimapIcons.set(name + 'Inactive', rule)
      } else if (rawKey.startsWith('landmark:')) {
        landmarkKeys.set(rawKey.slice(9), { label, kind: 'reward', ruleId })
      }
    }
    if (parsed.size) terrain.set(area, parsed)
    if (entityPaths.size || minimapIcons.size || landmarkKeys.size) dynamic.set(area, { entityPaths, minimapIcons, landmarkKeys })
  }
  return { terrain, dynamic }
}

function parseSupplementalRules(
  data: unknown, kind: 'boss' | 'stairs', source: string, translations: ReadonlyMap<string, string>,
): LandmarkRules {
  if (!isRecord(data)) throw new Error('Invalid terrain rules format')
  const rules = new Map<string, LandmarkRule[]>()
  for (const [rawKey, rawLabel] of Object.entries(data)) {
    const key = terrainRuleKey(rawKey)
    if (!key || typeof rawLabel !== 'string' || !rawLabel.trim()) throw new Error(`Invalid terrain rule: ${rawKey}`)
    const sourceLabel = kind === 'boss' && rawLabel === 'Boss' ? 'Boss Arena' : rawLabel.trim()
    const rule = { kind, label: translations.get(sourceLabel) ?? sourceLabel, ruleId: `${source}|${rawKey}` }
    const matches = rules.get(key)
    if (matches) matches.push(rule)
    else rules.set(key, [rule])
  }
  return rules
}

// GameHelper2 Radar.cs matches these two terrain prefixes at subtile 1/1.
const templeWaygatePrefix = 'metadata/terrain/leagues/incursion/tiles/features/waygates/waygatedevice'
const campaignRunestonePrefix = 'metadata/terrain/leagues/expedition/tiles/campaignrunes/'

export function getTerrainMechanicRule(path: string, x: number, y: number): LandmarkRule | undefined {
  if (x !== 1 || y !== 1) return
  if (path.startsWith(templeWaygatePrefix)) return { kind: 'temple', label: '瓦尔神庙传送门', ruleId: `temple|${path}` }
  if (path.startsWith(campaignRunestonePrefix)) return { kind: 'runestone', label: '剧情符文石', ruleId: `runestone|${path}` }
}

export function getDynamicLandmarkRules(areaId: string): DynamicLandmarkRules {
  return gameHelperRules?.dynamic.get(areaId) ?? emptyDynamicRules
}

export function getLandmarkRules(areaId: string): readonly LandmarkRules[] {
  const area = gameHelperRules?.terrain.get(areaId)
  const common = areaId === 'common' ? undefined : gameHelperRules?.terrain.get('common')
  const boss = supplementalTerrain.get('boss_arena_tgt_files')
  const stairs = supplementalTerrain.get('stairs_tgt_files')
  const verifiedBoss = verifiedBossTerrain.get(areaId)
  const fallback = verifiedBoss && new Map([...verifiedBoss].filter(([key]) => !boss?.has(key)))
  return [area, common, boss, stairs, fallback?.size ? fallback : undefined].filter(rule => rule !== undefined)
}

export type LandmarkPosition = { gridX: number; gridY: number; height: number }
export type LandmarkEntrance = LandmarkPosition & { kind: 'exit' | 'arena' }
export type TerrainLandmark = LandmarkDetails & LandmarkPosition & {
  tileIndex: number
  ruleId?: string
  estimated?: boolean
  approachRadius?: number
}
export type LandmarkFootprint = { id: number; height: number }

type FootprintTile = { file: number; rotation: number; x: number; y: number; height: number }

export function indexLandmarkFootprints(width: number, height: number, seeds: readonly number[], tileAt: (index: number) => FootprintTile): Map<number, LandmarkFootprint> {
  const footprints = new Map<number, LandmarkFootprint>()
  for (const seed of seeds) {
    if (footprints.has(seed)) continue
    const seedTile = tileAt(seed)
    footprints.set(seed, { id: seed, height: seedTile.height })
    const pending = [seed]
    while (pending.length) {
      const index = pending.pop()!
      const column = index % width
      const tile = tileAt(index)
      const neighbors = [
        column > 0 ? index - 1 : -1,
        column + 1 < width ? index + 1 : -1,
        index - width,
        index + width,
      ]
      for (const next of neighbors) {
        if (next < 0 || next >= width * height || footprints.has(next)) continue
        const candidate = tileAt(next)
        // Neighboring subtiles of a placement advance one local index, regardless of rotation.
        if (candidate.file !== tile.file || candidate.rotation !== tile.rotation ||
            Math.abs(candidate.x - tile.x) + Math.abs(candidate.y - tile.y) !== 1) continue
        footprints.set(next, { id: seed, height: candidate.height })
        pending.push(next)
      }
    }
  }
  return footprints
}

export function matchLandmarkEntrances(
  landmarks: readonly TerrainLandmark[],
  entrances: Iterable<LandmarkEntrance>,
  footprints: ReadonlyMap<number, LandmarkFootprint>,
  tileWidth: number,
  tileSize: number,
  heightTolerance: number,
): Map<TerrainLandmark, LandmarkEntrance> {
  const anchors = new Map<string, TerrainLandmark | null>()
  const bossAnchors = new Map<string, TerrainLandmark | null>()
  for (const landmark of landmarks) {
    if (landmark.kind !== 'exit' && landmark.kind !== 'reward' && landmark.kind !== 'boss') continue
    const footprint = footprints.get(landmark.tileIndex)
    if (!footprint) continue
    const type = landmark.kind === 'exit' ? 'exit' : 'arena'
    const key = `${footprint.id}:${type}`
    const group = landmark.kind === 'boss' ? bossAnchors : anchors
    group.set(key, group.has(key) ? null : landmark)
  }
  for (const [key, boss] of bossAnchors) anchors.set(key, boss)

  const candidates = new Map<string, LandmarkEntrance | null>()
  for (const entrance of entrances) {
    const tileX = Math.floor(entrance.gridX / tileSize)
    const tileY = Math.floor(entrance.gridY / tileSize)
    if (tileX < 0 || tileX >= tileWidth || tileY < 0) continue
    const footprint = footprints.get(tileY * tileWidth + tileX)
    if (!footprint || Math.abs(footprint.height - entrance.height) > heightTolerance) continue
    const key = `${footprint.id}:${entrance.kind}`
    if (anchors.get(key)) candidates.set(key, candidates.has(key) ? null : entrance)
  }
  const matches = new Map<TerrainLandmark, LandmarkEntrance>()
  for (const [key, entrance] of candidates) {
    const landmark = anchors.get(key)
    if (landmark && entrance) {
      matches.set(landmark, entrance)
    }
  }
  return matches
}
