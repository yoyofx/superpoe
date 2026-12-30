import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { listingSeller, listingTime, priceResultForAgent, tradeEvidence, type VerifiedPriceResult } from './agentTrade.ts'

import { desktopMessages } from '@/i18n/desktop'
import { createUiTranslator } from '@/i18n/uiLocale'

const english = createUiTranslator(desktopMessages, () => 'en')
const chinese = createUiTranslator(desktopMessages, () => 'zh-rCN')
const traditional = createUiTranslator(desktopMessages, () => 'zh-rTW')
const korean = createUiTranslator(desktopMessages, () => 'ko-KR')

test('seller labels distinguish online, away, offline and unavailable status', () => {
  assert.equal(listingSeller(english, { seller: 'Example#1234', online: true }), 'Seller: Example#1234 · Online')
  assert.equal(listingSeller(chinese, { seller: '示例#1234', online: false }), '卖家：示例#1234 · 离线')
  assert.equal(listingSeller(english, { seller: 'Example#1234', online: true, sellerStatus: 'afk' }), 'Seller: Example#1234 · Away')
  assert.equal(listingSeller(chinese, { seller: '示例#1234', online: true, sellerStatus: 'afk' }), '卖家：示例#1234 · 暂离')
  assert.equal(listingSeller(traditional, { seller: '示例#1234', sellerStatus: 'afk' }), '賣家：示例#1234 · 暫離')
  assert.equal(listingSeller(korean, { seller: 'Example#1234', sellerStatus: 'afk' }), '판매자: Example#1234 · 자리 비움')
  assert.equal(listingSeller(english, { seller: 'Example#1234', sellerStatus: 'online' }), 'Seller: Example#1234 · Online')
  assert.equal(listingSeller(english, { seller: 'Example#1234', sellerStatus: 'offline' }), 'Seller: Example#1234 · Offline')
  assert.equal(listingSeller(english, { seller: '  Example#1234  ' }), 'Seller: Example#1234')
  assert.equal(listingSeller(english, { seller: '   ' }), 'Seller: Unknown seller')
  assert.equal(listingSeller(english), 'Seller: Unknown seller')
})

test('verified listing adapter passes AFK through to the displayed seller in both realms', () => {
  const source = readFileSync(new URL('../src/market_listing_details.js', import.meta.url), 'utf8')
  const factory = runInNewContext(source)
  for (const realm of ['cn', 'global']) {
    const result = factory(realm, 'Fixture').detail({ league: 'Fixture' }, {
      account: { name: 'Example#1234', online: { status: 'afk' } },
    }, 'rare')
    assert.equal(result.sellerStatus, 'afk')
    assert.equal(result.online, true)
    assert.equal(listingSeller(english, result), 'Seller: Example#1234 · Away')
  }
})

test('listing time matches Electron relative-time boundaries and locales', () => {
  const now = Date.parse('2026-12-17T12:00:00Z')
  const ago = (milliseconds: number) => new Date(now - milliseconds).toISOString()
  assert.equal(listingTime(english, undefined, now), 'Unknown time')
  assert.equal(listingTime(chinese, undefined, now), '时间未知')
  assert.equal(listingTime(english, 'invalid', now), 'invalid')
  assert.equal(listingTime(english, ago(-60_000), now), 'Just now')
  assert.equal(listingTime(english, ago(59_999), now), 'Just now')
  assert.equal(listingTime(english, ago(60_000), now), '1m ago')
  assert.equal(listingTime(chinese, ago(59 * 60_000), now), '59 分钟前')
  assert.equal(listingTime(traditional, ago(60 * 60_000), now), '1 小時前')
  assert.equal(listingTime(english, ago(23 * 60 * 60_000), now), '23h ago')
  assert.equal(listingTime(korean, ago(24 * 60 * 60_000), now), '1일 전')
  assert.equal(listingTime(chinese, ago(48 * 60 * 60_000), now), '2 天前')
})

test('agent price projection excludes seller, status, listing detail and unexpected fields', () => {
  const result = {
    realm: 'global', league: 'League', base: 'Ring', name: 'Sample', rarity: 'rare',
    total: 7, affixCount: 1, unexpected: 'private-root',
    listings: [
      { id: '1', currency: 'chaos', amount: 3, detail: { name: 'Item', seller: 'private-seller', online: true, sellerStatus: 'afk', indexedAt: 'private-date' }, token: 'private-token' },
      { id: '2', currency: 'chaos', amount: 6, detail: { seller: 'other-seller', online: false } },
    ],
  } as VerifiedPriceResult
  const projected = priceResultForAgent(result)
  assert.deepEqual(projected.listings, [
    { id: '1', currency: 'chaos', amount: 3 }, { id: '2', currency: 'chaos', amount: 6 },
  ])
  assert.doesNotMatch(JSON.stringify(projected), /private|seller|online/)
  const summary = tradeEvidence(projected)
  assert.deepEqual(summary.prices, [{ currency: 'chaos', count: 2, min: 3, max: 6 }])
  assert.equal(summary.fetched, 2)
  assert.doesNotMatch(JSON.stringify(summary), /private|seller|online/)
})
