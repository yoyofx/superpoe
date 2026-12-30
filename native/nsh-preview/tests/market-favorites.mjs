// Offline fixtures for the shared listing adapter, including the Mac isolated-world invocation.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8').trim()
const favorites = source('market_favorites.js')
const snapshot = source('market_listing_snapshot.js')
const references = source('market_listing_refs.js')
const requester = source('market_request.js')
const itemIdentity = source('market_item_identity.js')
const card = dataset => ({ dataset, getClientRects: () => [1] })

// Seller identity is projected only into transient, league-confirmed listing details.
const listingDetailsFactory = runInNewContext(source('market_listing_details.js'))
for (const realm of ['cn', 'global']) {
  const { detail, canVisit } = listingDetailsFactory(realm, 'Fixture')
  const item = { league: 'Fixture' }
  assert.equal(canVisit(item, { hideout_token: 'fixture-secret-ABC_012+/=' }), true)
  for (const token of [undefined, null, '', '  ', 'bad token', 'x'.repeat(8193), 123, {}]) {
    assert.equal(canVisit(item, { hideout_token: token }), false)
  }
  assert.equal(canVisit({}, { hideout_token: 'fixture-secret' }), false)
  assert.equal(canVisit({ league: 'Other' }, { hideout_token: 'fixture-secret' }), false)
  const projected = account => JSON.parse(JSON.stringify(detail(item, { account, whisper: 'private-whisper' }, 'rare')))
  for (const [online, status, isOnline] of [
    [true, 'online', true], [' ONLINE ', 'online', true], ['true', 'online', true],
    ['afk', 'afk', true], [{ status: 'AFK' }, 'afk', true], [{ league: 'Fixture' }, 'online', true],
    [false, 'offline', false], [null, 'offline', false], [undefined, 'offline', false],
    ['other', 'offline', false], [[], 'offline', false], [{ status: 'offline' }, 'offline', false],
    [{ status: 'false' }, 'offline', false],
  ]) {
    const result = projected({ name: 'FixtureSeller#1234', online, token: 'private-account-token' })
    assert.equal(result.seller, 'FixtureSeller#1234')
    assert.equal(result.online, isOnline)
    assert.equal(result.sellerStatus, status)
    assert.doesNotMatch(JSON.stringify(result), /private-whisper|private-account-token/)
  }
  assert.equal(projected({ name: '  ', lastCharacterName: 'CharacterName' }).seller, 'CharacterName')
  assert.equal(projected({ name: 'A\u0000ccount\u007fName' }).seller, 'AccountName')
  assert.equal(projected({ name: 'A'.repeat(241) }).seller, 'A'.repeat(240))
  assert.equal(projected({ name: 'A'.repeat(239) + '😀' }).seller, 'A'.repeat(239))
  assert.equal(projected({ name: 'A'.repeat(501), lastCharacterName: 'Fallback' }).seller, 'Fallback')
  assert.equal(projected({ name: {}, lastCharacterName: [] }).seller, undefined)
  assert.equal(detail(item, { account: [] }, 'rare'), undefined)
  assert.equal(detail(item, { account: null }, 'rare'), undefined)
  assert.equal(detail({ league: 'Other' }, { account: { name: 'FixtureSeller#1234' } }, 'rare'), undefined)
  assert.equal(detail({}, { account: { name: 'FixtureSeller#1234' } }, 'rare'), undefined)
}
console.log('PASS offline listing seller: status variants, sanitization, league and privacy')

function textElement(parts, { queries = {}, children = [], pseudo = false, privateNode = false } = {}) {
  const textNodes = parts.map(part => {
    const hidden = typeof part === 'object'
    return {
      parentElement: { closest: () => hidden ? {} : null },
      get nodeValue() {
        assert.equal(hidden, false, 'private text must not be read')
        return part
      },
    }
  })
  return { textNodes, children, closest: () => privateNode ? {} : null,
    querySelector: selector => queries[selector] ?? null,
    classList: { contains: value => pseudo && value === 'item-mod--pseudo' } }
}

function displayCard(dataset, { queries = {}, mods = [], visible = true, onScroll = () => {} } = {}) {
  return { dataset, getClientRects: () => visible ? [1] : [],
    querySelector: selector => queries[selector] ?? null,
    querySelectorAll: selector => selector === '.item-mod, [class*="item-mod"]' ? mods : [],
    scrollIntoView: onScroll }
}

function treeWalker(element, type) {
  assert.equal(type, 4)
  assert.ok(Array.isArray(element.textNodes), 'never inspect whole-card text')
  let index = 0
  return { nextNode: () => element.textNodes[index++] ?? null }
}

// Run the isolated card observer without assets or the independent tier decorator.
{
  const script = source('market_cards.js').replace(/^import .*$/gm, '').replace('export function install', 'function install')
  const location = new URL('https://example.test/trade2/search/poe2/Test/first')
  const messages = [], scrolls = [], timers = []
  let observe, navigate
  const window = { scrollY: 0, scrollTo: options => scrolls.push(options.top), addEventListener() {},
    navigation: { addEventListener: (_, callback) => { navigate = callback } } }
  window.top = window
  class Element {
    constructor(id, queryId) {
      Object.assign(this, displayCard({ listingId: id, queryId }, {
        queries: { '[data-item-name]': textElement(['Ring', { private: 'do not read' }]) },
      }), { isConnected: true })
    }
    append(child) { child.parentNode = this }
    matches() { return true }
    closest(selector) { return selector === '.item-mod' ? null : this }
    getBoundingClientRect() { return { top: 120 } }
  }
  const cards = [new Element('card-one', 'first'), new Element('wrong-page', 'other')]
  const document = { head: { append() {} }, createTreeWalker: treeWalker,
    createElement: () => ({ dataset: {}, style: {}, addEventListener() {}, remove() {} }),
    querySelectorAll: selector => selector.startsWith('#trade .resultset') ? [] : cards, querySelector: () => cards[0], addEventListener() {} }
  const config = { origin: location.origin, trade: '/trade2', realm: 'global' }
  const repeatSearch = runInNewContext(script + '\ninstall(config, ' + references + '(), {idle:"Save"}, {ui:{},items:{}}); globalThis.superpoeMarketSearchComplete', {
    logo: '', marketAffixTierStyles: '', decorateAffixTiers() {}, installSearchLabels: () => () => {}, config, window, location, document, Element,
    MutationObserver: class { constructor(callback) { observe = callback } observe() {} },
    queueMicrotask: fn => fn(), setTimeout: fn => timers.push(fn),
    superpoeMarketCard: message => messages.push(JSON.parse(message)),
  })
  const flush = () => { while (timers.length) timers.shift()() }
  const published = () => messages.filter(message => message.kind === 'listings')
  const change = target => observe([{ target, addedNodes: [] }])
  change(cards[0])
  assert.equal(timers.length, 1)
  flush()
  assert.deepEqual(published()[0].listings, [{ position: 1, realm: 'global', queryId: 'first',
    listingId: 'card-one', preview: { name: 'Ring' } }])
  change(cards[0])
  flush()
  assert.equal(published().length, 1)
  cards[0].dataset.listingId = 'card-two'
  change(cards[0])
  flush()
  assert.equal(published().at(-1).listings[0].listingId, 'card-two')
  assert.deepEqual(scrolls, [108])
  location.pathname = '/trade2/search/poe2/Test/second'
  navigate()
  flush()
  assert.deepEqual(published().at(-1).listings, [])
  repeatSearch()
  cards[0].dataset.queryId = 'second'
  change(cards[0])
  flush()
  assert.deepEqual(scrolls, [108, 108])
  cards.shift().isConnected = false
  change(document)
  flush()
  assert.deepEqual(published().at(-1).listings, [])
  const empty = { getClientRects: () => [1], getBoundingClientRect: () => ({ top: 70 - window.scrollY }) }
  document.querySelectorAll = selector => selector.startsWith('#trade .resultset') ? [empty] : cards
  window.scrollTo = ({ top }) => { scrolls.push(top); window.scrollY = top }
  repeatSearch()
  flush()
  assert.deepEqual(scrolls, [108, 108, 58])
  assert.ok(messages.every(message => message.kind === 'lookup' || message.kind === 'listings'))
  console.log('PASS isolated market results: coalescing, query changes, first-card alignment and removal')
}

const { matches } = runInNewContext(itemIdentity + '()')
const unique = { name: 'The Everlasting Gaze', base: 'Azure Amulet', rarity: 'unique' }
const foil = { ...unique, rarity: 'uniquefoil' }
const amulet = { name: unique.name, baseType: unique.base, frameTypeId: 'Unique' }
for (const [fields, expected] of [
  [{}, 'unique'], [{ foilVariation: 0 }, 'uniquefoil'], [{ isRelic: true }, 'uniquefoil'],
  [{ frameType: 9 }, 'uniquefoil'], [{ frameType: 10 }, 'uniquefoil'],
  [{ foilVariation: '0' }, null], [{ foilVariation: -1 }, null], [{ isRelic: 'true' }, null],
  [{ frameType: 2, foilVariation: 1 }, null], [{ frameTypeId: 'Rare', isRelic: true }, null], [{ identified: false }, null],
]) {
  assert.equal(matches({ ...amulet, ...fields }, unique), expected === 'unique')
  assert.equal(matches({ ...amulet, ...fields }, foil), expected === 'uniquefoil')
}
console.log('PASS offline unique identity: zero-valued foil, relic, legacy frames and contradictory metadata')

const snapshotListing = (item, options = {}) => JSON.parse(JSON.stringify(runInNewContext(
  '(' + snapshot + ')(' + JSON.stringify({ id: 'listing-id', item, listing: {} }) + ', ' + JSON.stringify(options) + ')')))
const structured = {
  league: 'Fixture', name: 'Test Ring', baseType: 'Gold Ring', frameType: 2,
  implicitMods: ['+10 to Dexterity'],
  explicitMods: [{ description: '+128 [Armour|护甲]', hash: 'stat.explicit.stat_809229260',
    mods: [{ name: 'Test', tier: 'P6', magnitudes: [{ min: 108, max: 140 }] }] },
  { text: '+20 to maximum Life' }, { displayText: '+10% to Fire Resistance' }],
}
const display = snapshotListing(structured)
assert.deepEqual(display.explicitMods, ['+128 [Armour|护甲]', '+20 to maximum Life', '+10% to Fire Resistance'])
assert.deepEqual(display.explicitTiers, [{ index: 0, rank: 6, kind: 'prefix' }])
assert.equal(display.evidence.complete, true)
assert.deepEqual(snapshotListing(structured, { canonical: true }).explicitMods,
  ['+128 Armour', '+20 to maximum Life', '+10% to Fire Resistance'])
const tierLine = (tier, hash = 'stat.explicit.stat_1234') => ({ description: '+22 to maximum Life', hash, mods: [{ tier }] })
const tierSnapshot = explicitMods => snapshotListing({ ...structured, explicitMods })
assert.deepEqual(tierSnapshot([tierLine(undefined)]).explicitTiers, [{ index: 0, statId: 'explicit.stat_1234' }])
assert.deepEqual(tierSnapshot([{}, tierLine('S2'), tierLine('Tier 1')]).explicitTiers,
  [{ index: 0, rank: 2, kind: 'suffix' }, { index: 1, rank: 1 }])
for (const raw of [tierLine('P0'), tierLine('P100'), tierLine('P-1'), tierLine('P1', 'implicit.stat_123'),
  tierLine('P1', 'stat.explicit.stat_bad'), tierLine('unknown'), { ...tierLine('P1'), mods: [] },
  { ...tierLine('P1'), mods: [{ tier: 'P1' }, {}] },
  { ...tierLine('P1'), mods: [{ tier: 'P1' }, { tier: 'P2' }] },
  { ...tierLine('P1'), mods: [{ tier: 'P1' }, { tier: 'S1' }] }]) {
  assert.equal(tierSnapshot([raw]).explicitTiers, undefined)
}
assert.deepEqual(tierSnapshot([{ ...tierLine('P1'), mods: [{ tier: 'P1' }, { tier: 'P1' }] }]).explicitTiers,
  [{ index: 0, rank: 1, kind: 'prefix' }])
assert.equal(snapshotListing({ ...structured, explicitMods: [{}] }).evidence.complete, false)
assert.equal(snapshotListing({ ...structured, explicitMods: [{ description: 'line one\nline two' }] }).evidence.complete, false)
assert.equal(snapshotListing({ ...structured, explicitMods: Array(65).fill('Life') }).evidence.complete, false)
assert.equal(snapshotListing({ ...structured, socketedItems: [{ baseType: 'Starborn Onslaught' }] }).evidence.complete, true)
for (const socketedItems of [[{ socket: 0, baseType: 'Rune' }], [{}], [null], 'invalid']) {
  assert.equal(snapshotListing({ ...structured, socketedItems }).evidence.complete, false)
}
const socketed = { ...structured, sockets: [{ type: 'rune' }, { type: 'rune' }, { type: 'rune' }],
  socketedItems: [{ socket: 2, baseType: 'Greater Iron Rune' }, { baseType: 'Starborn Onslaught' },
    { socket: 0, baseType: 'Greater Vision Rune' }],
  runeMods: ['18% increased Armour, Evasion and Energy Shield', { description: 'Bonded: +40 to maximum Life' }] }
assert.deepEqual(snapshotListing(socketed).evidence.sockets, {
  runes: ['Greater Vision Rune', 'None', 'Greater Iron Rune'],
  modifiers: ['18% increased Armour, Evasion and Energy Shield', 'Bonded: +40 to maximum Life'],
})
assert.equal(snapshotListing(socketed).evidence.complete, true)
const emptySocket = snapshotListing({ ...structured, sockets: [{ type: 'rune' }],
  socketedItems: [{ baseType: 'Starborn Onslaught' }] })
assert.equal(emptySocket.evidence.complete, true)
assert.deepEqual(emptySocket.evidence.sockets, { runes: ['None'], modifiers: [] })
for (const partial of [
  { ...socketed, socketedItems: undefined },
  { ...socketed, runeMods: undefined },
  { ...socketed, sockets: [{ type: 'jewel' }] },
  { ...socketed, sockets: [{}], socketedItems: [] },
  { ...socketed, sockets: [{ type: 'rune', sColour: 'J' }], socketedItems: [] },
  { ...socketed, sockets: Array(7).fill({ type: 'rune' }) },
  { ...socketed, socketedItems: [{ socket: 0, name: 'Iron Rune' }, { socket: 0, name: 'Iron Rune' }] },
  { ...socketed, socketedItems: [{ socket: 3, name: 'Iron Rune' }] },
  { ...socketed, socketedItems: [{ socket: 0, name: 'Iron\nRune' }] },
  { ...socketed, runeMods: ['18% increased Armour\n+20 Life'] },
  { ...socketed, runeMods: [{}] },
]) assert.equal(snapshotListing(partial).evidence.complete, false)
assert.equal(snapshotListing({ ...structured, explicitMods: [{ description: 'line one\nline two' }],
  frameType: 9, foilVariation: 0 }, { uniqueRarity: 'uniquefoil' }).evidence.complete, false)
console.log('PASS offline snapshots: structured modifiers, indexed runes, empty sockets, and ambiguous socket rejection')

for (const [realm, foreign, host] of [['cn', 'global', 'poe.game.qq.com'], ['global', 'cn', 'www.pathofexile.com']]) {
  const input = { realm, origin: 'https://' + host, pagePath: '/trade2/search/poe2/Fixture/query-id', queryId: 'query-id' }
  const cards = [card({ listingId: 'listing-id', realm, queryId: 'query-id' }),
    card({ listingId: 'foreign-id', realm: foreign }), card({ listingId: 'wrong-query-id', queryId: 'other-query' })]
  const location = new URL(input.pagePath, input.origin)
  let calls = 0
  const item = { league: 'Fixture', name: 'Offline Ring', baseType: 'Gold Ring', frameType: 2 }
  const result = { id: 'listing-id', item, listing: { price: { amount: 2, currency: 'divine' },
    account: { name: 'FixtureSeller#1234', online: { status: 'afk' }, token: 'private-account-token' }, whisper: 'private-whisper' } }
  let entries = [result]
  const fetch = async (url, init) => {
    ++calls
    assert.equal(url.origin, input.origin)
    assert.equal(url.pathname, '/api/trade2/fetch/listing-id')
    assert.equal(url.searchParams.get('query'), input.queryId)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'error')
    return new Response(JSON.stringify({ result: entries }), { headers: { 'content-type': 'application/json' } })
  }
  const document = { querySelectorAll: () => cards, createTreeWalker: treeWalker }
  async function evaluate(args) {
    const expression = favorites + '(' + JSON.stringify(args) + ', ' + requester + '(' + JSON.stringify(input.origin) + '), ' + references + '(), ' + snapshot + ', ' + itemIdentity + '())'
    return JSON.parse(JSON.stringify(await runInNewContext(expression, { location, document, fetch, URL, URLSearchParams, AbortSignal, TextDecoder })))
  }
  assert.deepEqual(await evaluate(input), [{ position: 1, realm, queryId: 'query-id', listingId: 'listing-id' }])
  assert.equal(calls, 0)
  const name = textElement(['  ' + 'N'.repeat(150) + '  ', { private: 'seller name' }])
  const base = textElement(['B'.repeat(150)])
  const amount = textElement(['12'])
  const currency = textElement(['D'.repeat(140)])
  const price = textElement([], { children: [amount, currency], queries: { '.currency-image': currency } })
  const mod = value => textElement([], { queries: {
    '[data-field^="stat."], .s.lc': textElement([value, { private: 'whisper content' }]),
  } })
  const mods = [mod('M'.repeat(200)), mod('M'.repeat(200)), textElement(['not a modifier'], { pseudo: true }),
    ...Array.from({ length: 7 }, (_, index) => mod('Mod ' + index))]
  let scrolled = 0
  const candidate = displayCard({ listingId: 'listing-id', realm, queryId: 'query-id' }, {
    queries: {
      '.item-popup__header--item .item-popup__header-line:first-of-type': name,
      '.item-popup__header--item .item-popup__header-line:nth-of-type(2)': base,
      '.right .price [data-field="price"], .price [data-field="price"]': price,
    }, mods, onScroll: options => { assert.equal(options.block, 'center'); scrolled++ },
  })
  cards[0] = candidate
  const listing = (await evaluate(input))[0]
  assert.deepEqual(listing.preview, { name: 'N'.repeat(120), baseType: 'B'.repeat(120),
    price: '12 × ' + 'D'.repeat(115), mods: ['M'.repeat(160), 'Mod 0', 'Mod 1', 'Mod 2', 'Mod 3', 'Mod 4'] })
  assert.equal(calls, 0)
  assert.equal(await evaluate({ ...input, focusListingId: 'listing-id' }), true)
  assert.equal(scrolled, 1)
  assert.equal(calls, 0)
  cards.push(displayCard({ listingId: 'listing-id', realm }, { visible: false }))
  cards.push(displayCard({ listingId: 'listing-id', realm: foreign }))
  cards.push(displayCard({ listingId: 'listing-id', queryId: 'wrong-query' }))
  assert.equal(await evaluate({ ...input, focusListingId: 'listing-id' }), true)
  assert.equal(scrolled, 2)
  cards.push(displayCard({ listingId: 'listing-id', realm }))
  assert.equal(await evaluate({ ...input, focusListingId: 'listing-id' }), false)
  assert.equal(scrolled, 2)
  cards.pop()
  const many = Array.from({ length: 100 }, (_, index) => displayCard({ listingId: `extra-${index}`, realm }))
  cards.push(...many, displayCard({ listingId: 'listing-id', realm }))
  assert.equal(await evaluate({ ...input, focusListingId: 'listing-id' }), false)
  assert.equal(scrolled, 2)
  cards.length -= many.length + 1
  for (const focusListingId of [null, 42, '', 'abc', 'listing-id ', 'bad/id', 'absent-id', 'x'.repeat(161)]) {
    assert.equal(await evaluate({ ...input, focusListingId }), false)
  }
  assert.equal(await evaluate({ ...input, origin: 'https://example.test', focusListingId: 'listing-id' }), false)
  assert.equal(await evaluate({ ...input, pagePath: '/different', focusListingId: 'listing-id' }), false)
  assert.equal(calls, 0)
  cards.length = 3
  cards[0] = displayCard({ listingId: 'listing-id', realm }, { queries: {
    '[data-item-name]': textElement(['seller'], { privateNode: true }),
    '.price .value': textElement(['  ']),
  }, mods: [mod('   ')] })
  assert.deepEqual(await evaluate(input), [{ position: 1, realm, queryId: 'query-id', listingId: 'listing-id' }])
  assert.equal(calls, 0)
  cards[0] = displayCard({ listingId: 'listing-id', realm }, { queries: {
    '.item-name .name': textElement(['Fallback Ring']),
    '.item-name .type-line': textElement(['Gold Ring']),
    '.right .price, .price': textElement(['Asking Price: 2 divine Fee: 1', { private: 'seller' }]),
  }, onScroll: () => { throw new Error('scroll failed') } })
  assert.deepEqual((await evaluate(input))[0].preview, { name: 'Fallback Ring', baseType: 'Gold Ring', price: '2 divine' })
  assert.equal(await evaluate({ ...input, focusListingId: 'listing-id' }), false)
  assert.equal(calls, 0)
  const favorite = { ...input, listingId: 'listing-id', fetchPrefix: '/api/trade2/fetch/' }
  assert.equal((await evaluate(favorite)).id, 'listing-id')
  entries = [{ ...result, item: { ...item, explicitMods: [tierLine('P6')] } }]
  const structuredFavorite = await evaluate(favorite)
  assert.deepEqual(structuredFavorite.explicitMods, ['+22 to maximum Life'])
  assert.deepEqual(structuredFavorite.explicitTiers, [{ index: 0, rank: 6, kind: 'prefix' }])
  assert.equal(structuredFavorite.evidence.complete, true)
  assert.doesNotMatch(JSON.stringify(structuredFavorite), /FixtureSeller#1234|private-account-token|private-whisper/)
  const findBetterInput = { origin: input.origin, pagePath: input.pagePath, realm, league: 'Fixture',
    fetchPrefix: '/api/trade2/fetch/', maxResultBytes: 220000,
    batches: [{ queryId: 'query-id', listingIds: ['listing-id'] }] }
  const findBetter = runInNewContext(source('market_find_better.js'), { location, URLSearchParams, TextEncoder })
  const listingSnapshot = runInNewContext('(' + snapshot + ')')
  const listingDetails = runInNewContext(source('market_listing_details.js'))
  const better = JSON.parse(JSON.stringify(await findBetter(findBetterInput, async () => ({ result: entries }), listingSnapshot, null, listingDetails)))
  assert.equal(better.state, 'find-better-ready')
  assert.deepEqual(better.candidates[0].snapshot.explicitMods, ['+22 to maximum Life'])
  assert.deepEqual(better.candidates[0].snapshot.explicitTiers, structuredFavorite.explicitTiers)
  assert.equal(better.candidates[0].snapshot.evidence.complete, true)
  assert.equal(better.candidates[0].detail.seller, 'FixtureSeller#1234')
  assert.equal(better.candidates[0].detail.online, true)
  assert.equal(better.candidates[0].detail.sellerStatus, 'afk')
  assert.doesNotMatch(JSON.stringify(better.candidates[0].snapshot), /FixtureSeller#1234|private-account-token|private-whisper/)
  assert.doesNotMatch(JSON.stringify(better), /private-account-token|private-whisper/)
  const noDetail = JSON.parse(JSON.stringify(await findBetter({ ...findBetterInput, maxResultBytes: 0 },
    async () => ({ result: entries }), listingSnapshot, null, listingDetails)))
  assert.equal(noDetail.candidates[0].detail, undefined)
  assert.doesNotMatch(JSON.stringify(noDetail), /FixtureSeller#1234|private-account-token|private-whisper/)
  const wrongLeague = JSON.parse(JSON.stringify(await findBetter(findBetterInput,
    async () => ({ result: [{ ...result, item: { ...item, league: 'Other' } }] }), listingSnapshot, null, listingDetails)))
  assert.deepEqual(wrongLeague.candidates, [])
  const wrongRealm = JSON.parse(JSON.stringify(await findBetter(findBetterInput,
    async () => ({ result: [{ ...result, realm: foreign }] }), listingSnapshot, null, listingDetails)))
  assert.deepEqual(wrongRealm.candidates, [])
  entries = [{ ...result, item: { ...item, sockets: [{ type: 'rune' }, { type: 'rune' }],
    socketedItems: [{ socket: 1, baseType: 'Greater Iron Rune' }],
    runeMods: ['18% increased Armour, Evasion and Energy Shield', 'Bonded: +20 to maximum Life', 'Bonded: +20 to maximum Mana'] } }]
  const socketFavorite = await evaluate(favorite)
  const socketBetter = JSON.parse(JSON.stringify(await findBetter(findBetterInput, async () => ({ result: entries }), listingSnapshot, null, listingDetails)))
  assert.deepEqual(socketFavorite.evidence.sockets.runes, ['None', 'Greater Iron Rune'])
  assert.deepEqual(socketBetter.candidates[0].snapshot.evidence.sockets, socketFavorite.evidence.sockets)
  assert.equal(socketBetter.candidates[0].snapshot.evidence.complete, true)
  entries = [{ ...result, id: 'different-id' }]
  assert.equal(await evaluate(favorite), null)
  entries = [result, result]
  assert.equal(await evaluate(favorite), null)
  assert.equal(calls, 5)
  assert.equal(await evaluate({ ...favorite, origin: 'https://example.test' }), null)
  assert.equal(calls, 5)
  console.log('PASS offline favorite: same-realm Fetch, foreign cards/origin and mismatched listing ID rejected:', realm)
}
