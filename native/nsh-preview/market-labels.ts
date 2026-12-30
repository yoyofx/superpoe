import { normalizeMarketText, type MarketTranslationLanguage } from '../../src/engine/marketPageTranslation'

export type MarketLabels = Partial<Record<MarketTranslationLanguage, Record<string, string>>>

export function lookupMarketLabel(labels: Record<string, string> | undefined, source: string) {
  if (!labels || !/[a-z]/i.test(source)) return source
  const translated = labels[normalizeMarketText(source).toLowerCase()]
  return typeof translated === 'string' ? translated : source
}

// Translate only the official search form's display nodes. Option text can be its
// submitted value, so use the label attribute instead. Never touch input values.
export function installSearchLabels() {
  const original = new WeakMap<Node, { source: string; rendered: string }>()
  const form = '.search-bar, .search-advanced, .search-panel, .filter-group'
  const attributes = ['placeholder', 'aria-label', 'title', 'data-tooltip', 'data-placeholder', 'data-label', 'data-text']
  const textFields = '.filter-title, .multiselect__single, .multiselect__option, .multiselect__placeholder, label, button'
  const fields = [textFields, 'option', ...attributes.map(name => `[${name}]`)].join(',')
  const excluded = '[contenteditable], [data-seller], [data-account], [data-character], [data-username], [data-superpoe-market-favorite]'
  let labels: Record<string, string> | undefined
  let game: Record<string, string> | undefined
  function translate(node: Node, current: string, apply: (text: string) => void, includeGame = false) {
    const previous = original.get(node)
    const source = previous?.rendered === current ? previous.source : current
    const key = source.trim()
    const ui = lookupMarketLabel(labels, key)
    const rendered = includeGame && ui === key ? lookupMarketLabel(game, key) : ui
    const next = rendered === key ? source : source.replace(key, () => rendered)
    if (next === current) return
    original.set(node, { source, rendered: next })
    apply(next)
  }
  function update(element: Element) {
    if (!element.closest(form) || element.closest(excluded)) return
    for (const name of attributes) {
      const attr = element.getAttributeNode(name)
      if (attr) translate(attr, attr.value, text => { attr.value = text })
    }
    if (element instanceof HTMLOptionElement) {
      const previous = original.get(element)
      const source = previous?.rendered === element.label ? previous.source : element.getAttribute('label') ?? ''
      const label = lookupMarketLabel(labels, source || element.text)
      if (label !== (source || element.text)) {
        original.set(element, { source, rendered: label })
        if (element.label !== label) element.label = label
      } else if (previous) {
        if (source) element.label = source
        else element.removeAttribute('label')
        original.delete(element)
      }
    } else if (element.matches(textFields)) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement!
        if (parent.closest(`option, textarea, ${excluded}`)) continue
        // League and status both use .status-select. Only status values are translatable.
        const status = parent.closest('.status-select')
        if (status && parent.closest('.multiselect__single, .multiselect__option')) {
          const input = status.querySelector('input')
          const placeholder = input?.getAttributeNode('placeholder')
          const name = placeholder && (original.get(placeholder)?.source ?? placeholder.value)
          if (!name || !/^(?:trade )?status$/i.test(name)) continue
        }
        translate(node, node.nodeValue ?? '', text => { node!.nodeValue = text },
          !!parent.closest('.filter-title, .multiselect__single, .multiselect__option'))
      }
    }
  }
  const observer = new MutationObserver(records => {
    const changed = new Set<Element>()
    for (const { target, addedNodes } of records) {
      const parent = target instanceof Element ? target : target.parentElement
      const inForm = parent?.closest(form)
      const field = inForm && parent?.closest(fields)
      if (field) changed.add(field)
      for (const node of addedNodes) if (node instanceof Element) {
        if (!inForm && !node.matches(form) && !node.querySelector(form)) continue
        if (node.matches(fields)) changed.add(node)
        node.querySelectorAll(fields).forEach(child => changed.add(child))
      }
    }
    for (const field of changed) if (field.isConnected) update(field)
  })
  return (next?: Record<string, string>, items?: string) => {
    if (next === labels) return
    observer.disconnect()
    labels = next
    game = items && JSON.parse(items)
    document.querySelectorAll(fields).forEach(update)
    if (labels) observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes })
  }
}
