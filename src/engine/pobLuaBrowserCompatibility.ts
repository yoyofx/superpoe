const TRADE_HELPERS_PATCHES: Array<[string, string]> = [
  [
    ':gsub("{.-} to {.-}", string.format("(%s to %s)", numberPattern, numberPattern))',
    ':gsub("{.-} to {.-}", function()\n\t\t\t\treturn string.format("(%s to %s)", numberPattern, numberPattern)\n\t\t\tend)',
  ],
  [
    '"%%%+%?(%%%-%?" .. numberPattern .. ")")',
    'function()\n\t\t\t\t\treturn "%%%+%?(%%%-%?" .. numberPattern .. ")"\n\t\t\t\tend)',
  ],
]

const STATEMENT_BOUNDARY_KEYWORDS = new Set([
  'then',
  'do',
  'else',
  'elseif',
  'end',
  'repeat',
  'until',
])

const EXPRESSION_BOUNDARY_KEYWORDS = new Set([
  'then',
  'do',
  'else',
  'elseif',
  'end',
  'repeat',
  'until',
])

function isIdentifierStart(char: string): boolean {
  return /[A-Za-z_]/.test(char)
}

function isIdentifierPart(char: string): boolean {
  return /[A-Za-z0-9_]/.test(char)
}

function skipQuotedString(source: string, start: number): number {
  const quote = source[start]
  let index = start + 1
  while (index < source.length) {
    const char = source[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (char === quote) return index + 1
    if (char === '\n') return index
    index += 1
  }
  return source.length
}

function longBracketEquals(source: string, start: number): string | null {
  if (source[start] !== '[') return null
  let index = start + 1
  while (source[index] === '=') index += 1
  return source[index] === '[' ? source.slice(start + 1, index) : null
}

function skipLongBracket(source: string, start: number, equals: string): number {
  const close = `]${equals}]`
  const found = source.indexOf(close, start + equals.length + 2)
  return found < 0 ? source.length : found + close.length
}

function skipLuaTriviaOrString(source: string, start: number): number | null {
  const char = source[start]
  if (char === '"' || char === "'") return skipQuotedString(source, start)

  if (char === '[') {
    const equals = longBracketEquals(source, start)
    if (equals != null) return skipLongBracket(source, start, equals)
  }

  if (char === '-' && source[start + 1] === '-') {
    if (source[start + 2] === '[') {
      const equals = longBracketEquals(source, start + 2)
      if (equals != null) return skipLongBracket(source, start + 2, equals)
    }
    const newline = source.indexOf('\n', start + 2)
    return newline < 0 ? source.length : newline
  }

  return null
}

function readKeyword(source: string, start: number): string | null {
  if (!isIdentifierStart(source[start] ?? '')) return null
  let end = start + 1
  while (end < source.length && isIdentifierPart(source[end])) end += 1
  return source.slice(start, end)
}

function isKeywordAt(source: string, index: number, keywords: Set<string>): boolean {
  if (index > 0 && isIdentifierPart(source[index - 1])) return false
  const keyword = readKeyword(source, index)
  if (!keyword || !keywords.has(keyword)) return false
  const next = source[index + keyword.length]
  return !next || !isIdentifierPart(next)
}

function findExpressionEnd(source: string, start: number): number {
  let index = start
  let depth = 0
  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }
    const char = source[index]
    if (char === '(' || char === '[' || char === '{') {
      depth += 1
      index += 1
      continue
    }
    if (char === ')' || char === ']' || char === '}') {
      if (depth === 0) return index
      depth -= 1
      index += 1
      continue
    }
    if (depth === 0) {
      if (char === '\n' || char === ';') return index
      if (char === '-' && source[index + 1] === '-') return index
      if (isKeywordAt(source, index, EXPRESSION_BOUNDARY_KEYWORDS)) return index
    }
    if (isIdentifierStart(char)) {
      const keyword = readKeyword(source, index)
      index += keyword?.length ?? 1
      continue
    }
    index += 1
  }
  return source.length
}

function findLambdaExpressionEnd(source: string, start: number): number {
  let index = start
  let depth = 0
  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      if (source[index] === '-' && source[index + 1] === '-' && depth === 0) return index
      index = skipped
      continue
    }
    const char = source[index]
    if (char === '(' || char === '[' || char === '{') {
      depth += 1
      index += 1
      continue
    }
    if (char === ')' || char === ']' || char === '}') {
      if (depth === 0) return index
      depth -= 1
      index += 1
      continue
    }
    if (depth === 0) {
      if (char === '\n' || char === ';' || char === ',') return index
      if (isKeywordAt(source, index, EXPRESSION_BOUNDARY_KEYWORDS)) return index
    }
    if (isIdentifierStart(char)) {
      const keyword = readKeyword(source, index)
      index += keyword?.length ?? 1
      continue
    }
    index += 1
  }
  return source.length
}

function findLambdaParameterEnd(source: string, start: number): number {
  let index = start
  while (index < source.length) {
    const char = source[index]
    if (char === '|') return index
    if (!/[A-Za-z0-9_,\s.]/.test(char)) return -1
    index += 1
  }
  return -1
}

function rewriteArrowLambdas(source: string): string {
  if (!source.includes('->')) return source
  const output: string[] = []
  let cursor = 0
  let index = 0

  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }
    if (source[index] === '|' && source[index - 1] !== '|') {
      const parameterEnd = findLambdaParameterEnd(source, index + 1)
      if (parameterEnd > index) {
        let arrowIndex = parameterEnd + 1
        while (arrowIndex < source.length && /\s/.test(source[arrowIndex])) arrowIndex += 1
        if (source.startsWith('->', arrowIndex)) {
          const expressionStart = arrowIndex + 2
          const expressionEnd = findLambdaExpressionEnd(source, expressionStart)
          const parameters = source.slice(index + 1, parameterEnd).trim()
          const expression = rewriteArrowLambdas(source.slice(expressionStart, expressionEnd).trim())
          output.push(
            source.slice(cursor, index),
            `function(${parameters}) return ${expression} end`,
          )
          cursor = expressionEnd
          index = expressionEnd
          continue
        }
      }
    }
    index += 1
  }

  if (cursor === 0) return source
  output.push(source.slice(cursor))
  return output.join('')
}

function rewriteCompoundAssignments(source: string): string {
  if (!source.includes('=')) return source
  const output: string[] = []
  let cursor = 0
  let boundary = 0
  let index = 0

  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }

    let operator: string | null = null
    let operatorLength = 2
    if (source.startsWith('..=', index)) {
      operator = '..'
      operatorLength = 3
    } else if ('+-*/%^'.includes(source[index])
      && source[index + 1] === '='
      && source[index + 2] !== '=') {
      operator = source[index]
    }

    if (operator && (index === 0 || !'+-*/%^='.includes(source[index - 1]))) {
      const segment = source.slice(boundary, index)
      const lhsMatch = /([A-Za-z_][A-Za-z0-9_]*(?:\s*(?:\.\s*[A-Za-z_][A-Za-z0-9_]*|\[[^\[\]]*\]))*)\s*$/.exec(segment)
      if (lhsMatch) {
        const lhsStart = boundary + lhsMatch.index
        const lhs = lhsMatch[1].trim()
        const expressionStart = index + operatorLength
        const expressionEnd = findExpressionEnd(source, expressionStart)
        const expression = source.slice(expressionStart, expressionEnd).trim()
        if (expression) {
          const rewrittenExpression = rewriteCompoundAssignments(expression)
          output.push(
            source.slice(cursor, lhsStart),
            `${lhs} = ${lhs} ${operator} (${rewrittenExpression})`,
          )
          cursor = expressionEnd
          index = expressionEnd
          boundary = expressionEnd
          continue
        }
      }
    }

    const char = source[index]
    if (char === '\n' || char === ';') {
      boundary = index + 1
      index += 1
      continue
    }
    if (isIdentifierStart(char)) {
      const keyword = readKeyword(source, index) ?? ''
      index += keyword.length
      if (STATEMENT_BOUNDARY_KEYWORDS.has(keyword)) boundary = index
      continue
    }
    index += 1
  }

  if (cursor === 0) return source
  output.push(source.slice(cursor))
  return output.join('')
}

function findMatchingOpenBracket(source: string, closeIndex: number, openChar: string, closeChar: string): number {
  const opens: number[] = []
  let index = 0
  while (index <= closeIndex) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }
    const char = source[index]
    if (char === openChar) opens.push(index)
    else if (char === closeChar) {
      const open = opens.pop()
      if (index === closeIndex) return open ?? -1
    }
    index += 1
  }
  return -1
}

function findMatchingCloseBracket(source: string, openIndex: number, openChar: string, closeChar: string): number {
  let depth = 0
  let index = openIndex
  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }
    const char = source[index]
    if (char === openChar) depth += 1
    else if (char === closeChar) {
      depth -= 1
      if (depth === 0) return index
    }
    index += 1
  }
  return -1
}

function findPostfixExpressionStart(source: string, operatorIndex: number): number {
  let pos = operatorIndex - 1
  while (pos >= 0 && /\s/.test(source[pos])) pos -= 1
  let start = -1
  while (pos >= 0) {
    if (source[pos] === ']') {
      const open = findMatchingOpenBracket(source, pos, '[', ']')
      if (open < 0) break
      start = open
      pos = open - 1
      while (pos >= 0 && /\s/.test(source[pos])) pos -= 1
      continue
    }
    if (source[pos] === ')') {
      const open = findMatchingOpenBracket(source, pos, '(', ')')
      if (open < 0) break
      start = open
      pos = open - 1
      while (pos >= 0 && /\s/.test(source[pos])) pos -= 1
      continue
    }
    if (isIdentifierPart(source[pos])) {
      let identStart = pos
      while (identStart >= 0 && isIdentifierPart(source[identStart])) identStart -= 1
      identStart += 1
      if (LUA_KEYWORDS.has(source.slice(identStart, pos + 1))) break
      start = identStart
      pos = identStart - 1
      while (pos >= 0 && /\s/.test(source[pos])) pos -= 1
      if (source[pos] === '.' || source[pos] === ':') {
        pos -= 1
        while (pos >= 0 && /\s/.test(source[pos])) pos -= 1
        continue
      }
      break
    }
    break
  }
  return start
}

function rewriteOptionalChaining(source: string): string {
  if (!source.includes('?.')) return source
  const output: string[] = []
  let cursor = 0
  let index = 0

  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }
    if (source.startsWith('?.', index) && source[index + 2] !== '.') {
      const baseStart = findPostfixExpressionStart(source, index)
      if (baseStart >= 0) {
        const baseText = rewriteOptionalChaining(source.slice(baseStart, index).trim())
        let suffix = ''
        let endIndex = index + 2
        if (source[endIndex] === '[') {
          const close = findMatchingCloseBracket(source, endIndex, '[', ']')
          if (close < 0) {
            index += 2
            continue
          }
          const keyExpression = rewriteOptionalChaining(source.slice(endIndex + 1, close))
          suffix = `[${keyExpression}]`
          endIndex = close + 1
        } else if (source[endIndex] === ':') {
          endIndex += 1
          while (endIndex < source.length && /\s/.test(source[endIndex])) endIndex += 1
          const method = readKeyword(source, endIndex)
          if (!method) {
            index += 2
            continue
          }
          endIndex += method.length
          while (endIndex < source.length && /\s/.test(source[endIndex])) endIndex += 1
          if (source[endIndex] !== '(') {
            index += 2
            continue
          }
          const close = findMatchingCloseBracket(source, endIndex, '(', ')')
          if (close < 0) {
            index += 2
            continue
          }
          const argumentsText = rewriteOptionalChaining(source.slice(endIndex + 1, close))
          suffix = `:${method}(${argumentsText})`
          endIndex = close + 1
        } else {
          while (endIndex < source.length && /\s/.test(source[endIndex])) endIndex += 1
          if (!isIdentifierStart(source[endIndex] ?? '')) {
            index += 2
            continue
          }
          const propertyEnd = readKeyword(source, endIndex)
          if (!propertyEnd) {
            index += 2
            continue
          }
          suffix = `.${propertyEnd}`
          endIndex += propertyEnd.length
        }
        const replacement = `(function() local __superpoe_opt = ${baseText}; if __superpoe_opt == nil then return nil end; return __superpoe_opt${suffix} end)()`
        output.push(source.slice(cursor, baseStart), replacement)
        cursor = endIndex
        index = endIndex
        continue
      }
    }
    index += 1
  }

  if (cursor === 0) return source
  output.push(source.slice(cursor))
  return output.join('')
}

interface LuaToken {
  type: 'keyword' | 'symbol' | 'identifier'
  value: string
  start: number
  end: number
}

interface LuaBlock {
  keyword: string
  start: number
  closeStart?: number
  awaitingDo?: boolean
  continueLabel?: string
}

const LUA_KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'goto', 'if',
  'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
  'continue',
])

function tokenizeLua(source: string): LuaToken[] {
  const tokens: LuaToken[] = []
  let index = 0
  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      index = skipped
      continue
    }
    const char = source[index]
    if (/\s/.test(char ?? '')) {
      index += 1
      continue
    }
    if (isIdentifierStart(char ?? '')) {
      const word = readKeyword(source, index) ?? ''
      tokens.push({
        type: LUA_KEYWORDS.has(word) ? 'keyword' : 'identifier',
        value: word,
        start: index,
        end: index + word.length,
      })
      index += word.length
      continue
    }
    if (char === ':' && source[index + 1] === ':') {
      tokens.push({ type: 'symbol', value: '::', start: index, end: index + 2 })
      index += 2
      continue
    }
    tokens.push({ type: 'symbol', value: char ?? '', start: index, end: index + 1 })
    index += 1
  }
  return tokens
}

function rewriteConstDeclarations(source: string): string {
  if (!source.includes('const')) return source
  const expressionPrefixes = new Set([
    'local', 'function', 'return', 'and', 'or', 'not', 'in',
    '.', ':', '=', ',', '(', '[', '+', '-', '*', '/', '%', '^', '<', '>', '~', '#',
  ])
  const output: string[] = []
  let cursor = 0
  let index = 0
  let previous = ''
  while (index < source.length) {
    const skipped = skipLuaTriviaOrString(source, index)
    if (skipped != null) {
      if (source[index] !== '-') previous = '<literal>'
      index = skipped
      continue
    }
    if (/\s/.test(source[index])) {
      index += 1
      continue
    }
    if (isIdentifierStart(source[index])) {
      const word = readKeyword(source, index) ?? ''
      if (word === 'const' && !expressionPrefixes.has(previous)) {
        let next = index + word.length
        while (next < source.length) {
          if (/\s/.test(source[next])) {
            next += 1
          } else if (source.startsWith('--', next)) {
            next = skipLuaTriviaOrString(source, next) ?? next + 1
          } else {
            break
          }
        }
        const name = readKeyword(source, next)
        if (name && (name === 'function' || !LUA_KEYWORDS.has(name))) {
          output.push(source.slice(cursor, index), 'local')
          cursor = index + word.length
        }
      }
      previous = word
      index += word.length
      continue
    }
    previous = source[index]
    index += 1
  }
  if (cursor === 0) return source
  output.push(source.slice(cursor))
  return output.join('')
}

function rewriteContinueStatements(source: string): string {
  if (!source.includes('continue')) return source
  const tokens = tokenizeLua(source)
  const blocks: LuaBlock[] = []
  const closedBlocks: LuaBlock[] = []
  const continueSites: Array<{ token: LuaToken; label: string }> = []
  let labelCounter = 0

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token.type === 'keyword') {
      if (token.value === 'function' || token.value === 'if' || token.value === 'repeat') {
        blocks.push({ keyword: token.value, start: token.start, awaitingDo: false })
      } else if (token.value === 'for' || token.value === 'while') {
        blocks.push({ keyword: token.value, start: token.start, awaitingDo: true })
      } else if (token.value === 'do') {
        const top = blocks[blocks.length - 1]
        if (top?.awaitingDo) {
          top.awaitingDo = false
        } else {
          blocks.push({ keyword: 'do', start: token.start, awaitingDo: false })
        }
      } else if (token.value === 'end') {
        const popped = blocks.pop()
        if (popped) {
          popped.closeStart = token.start
          closedBlocks.push(popped)
        }
      } else if (token.value === 'until') {
        while (blocks.length > 0) {
          const popped = blocks.pop()
          if (!popped) break
          popped.closeStart = token.start
          closedBlocks.push(popped)
          if (popped.keyword === 'repeat') {
            break
          }
        }
      } else if (token.value === 'continue') {
        const previous = tokens[index - 1]
        const next = tokens[index + 1]
        const previousChar = previous?.type === 'symbol' ? previous.value : ''
        const nextChar = next?.type === 'symbol' ? next.value : ''
        if (previous?.type === 'keyword' && previous.value === 'goto') continue
        if (previousChar === '::' || nextChar === '::' || previousChar === ':' || nextChar === ':') continue
        for (let blockIndex = blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
          const block = blocks[blockIndex]
          if (block.keyword === 'for' || block.keyword === 'while' || block.keyword === 'repeat') {
            block.continueLabel ??= `__superpoe_continue_${++labelCounter}`
            continueSites.push({ token, label: block.continueLabel })
            break
          }
        }
      }
    }
  }

  if (continueSites.length === 0) return source
  const edits: Array<{ start: number; end: number; text: string }> = []
  for (const site of continueSites) {
    edits.push({ start: site.token.start, end: site.token.end, text: `goto ${site.label}` })
  }
  for (const block of closedBlocks) {
    if (!block.continueLabel || block.closeStart == null) continue
    const lineStart = source.lastIndexOf('\n', block.closeStart - 1) + 1
    const prefix = source.slice(lineStart, block.closeStart)
    if (/^\s*$/.test(prefix)) {
      edits.push({ start: lineStart, end: lineStart, text: `${prefix}::${block.continueLabel}::\n` })
    } else {
      edits.push({ start: block.closeStart, end: block.closeStart, text: `::${block.continueLabel}:: ` })
    }
  }

  edits.sort((left, right) => left.start - right.start || left.end - right.end)
  const output: string[] = []
  let cursor = 0
  for (const edit of edits) {
    output.push(source.slice(cursor, edit.start), edit.text)
    cursor = edit.end
  }
  output.push(source.slice(cursor))
  return output.join('')
}

export function applyBrowserCompatibility(path: string, source: string): string {
  let patched = source
  if (path === 'HeadlessWrapper.lua') {
    // Preserve the startup error because the browser has no interactive stdin.
    patched = patched.replace('io.read("*l")', 'error(__mainObject__.promptMsg)')
  }
  if (path === 'Classes/TradeHelpers.lua') {
    for (const [original, replacement] of TRADE_HELPERS_PATCHES) {
      if (!patched.includes(original)) throw new Error(`Browser compatibility patch no longer matches: ${path}`)
      patched = patched.replace(original, replacement)
    }
  }
  if (path === 'Modules/CalcOffence.lua') {
    for (const expression of ['entry.distance', 'entry.capped', 'entry.excess']) {
      const original = `string.len(${expression})`
      const replacement = `string.len(tostring(${expression}))`
      if (!patched.includes(original)) throw new Error(`Browser compatibility patch no longer matches: ${path}`)
      patched = patched.split(original).join(replacement)
    }
  }
  return rewriteContinueStatements(
    rewriteOptionalChaining(rewriteCompoundAssignments(rewriteArrowLambdas(rewriteConstDeclarations(patched)))),
  )
}
