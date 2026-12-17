import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { LuaFactory } from 'wasmoon'
import { applyBrowserCompatibility } from './pobLuaBrowserCompatibility'

let lua: Awaited<ReturnType<LuaFactory['createEngine']>>

beforeAll(async () => {
  const factory = new LuaFactory(resolve('node_modules/wasmoon/dist/glue.wasm'))
  lua = await factory.createEngine()
})

afterAll(() => lua?.global.close())

describe('PoB browser compatibility', () => {
  it('executes PoB compound assignments, optional indexing, lambdas and continue', () => {
    const source = `
      local total = 0
      for i = 1, 4 do
        if i == 2 then continue end
        total += i
      end
      local double = |v| -> v * 2
      local result = { value = total }
      return double(result?.value)
    `
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe(16)
  })

  it('does not rewrite syntax-looking content inside strings or comments', () => {
    const source = `-- total += 1 and continue\nreturn "foo?.bar |x| -> x"`
    expect(applyBrowserCompatibility('Modules/Test.lua', source)).toBe(source)
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe('foo?.bar |x| -> x')
  })

  it('surfaces the real headless startup error instead of reading from stdin', () => {
    const source = '__mainObject__ = { promptMsg = "startup failed" }; io.read("*l")'
    const patched = applyBrowserCompatibility('HeadlessWrapper.lua', source)
    expect(() => lua.doStringSync(patched)).toThrow('startup failed')
  })
})
