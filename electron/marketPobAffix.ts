/** Convert verified trade descriptions to PoB syntax while retaining the actual rolls. */
export function marketAffixToPobText(text: string, statId?: string): string {
  return text.split(/(\r\n|\n|\r)/).map((line, index) => {
    if (index % 2 === 1) return line
    // A number followed by its displayed tier range is already rolled. A range
    // without a preceding number is valid PoB text and must be left alone.
    const rolled = line.replace(/(\d)\s+[(\uFF08]\s*[+-]?\d+(?:\.\d+)?\s*[-\u2013\u2014]\s*[+-]?\d+(?:\.\d+)?\s*[)\uFF09](?=\s|%|$)/gu, '$1')
    return rolled
      .replace(/^(Adds \d+(?:\.\d+)? to \d+(?:\.\d+)? Cold damage to Attack)$/i, '$1s')
      .replace(/^(\d+(?:\.\d+)?% reduced )Attributes Requirements$/i, '$1Attribute Requirements')
      .replace(/^(\d+(?:\.\d+)?% increased Evasion and )EnergyShield$/i, '$1Energy Shield')
      .replace(/^LifeLeech (\d+(?:\.\d+)?)% of Physical Damage as Life$/i,
        statId === 'explicit.stat_2557965901' ? 'Leech $1% of Physical Attack Damage as Life'
          : !statId || statId === 'explicit.stat_55876295' ? 'Leeches $1% of Physical Damage as Life' : '$&')
      .replace(/^([+-]?\d+(?:\.\d+)?% to )Resistances$/i,
        statId === 'explicit.stat_2901986750' ? '$1all Elemental Resistances' : '$&')
  }).join('')
}

export function repairMarketPobRaw(raw: string, statIdForText: (text: string) => string | undefined): string {
  let inModifiers = false
  return raw.split(/(\r\n|\n|\r)/).map((line, index) => {
    if (index % 2 === 1) return line
    if (!inModifiers) {
      inModifiers = /^Implicits:\s*\d+/i.test(line)
      return line
    }
    const prefix = /^(?:\{[^}\r\n]+\})*/.exec(line)?.[0] || ''
    const text = line.slice(prefix.length)
    return prefix + marketAffixToPobText(text, statIdForText(text))
  }).join('')
}
