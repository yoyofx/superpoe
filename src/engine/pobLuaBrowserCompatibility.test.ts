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

  it('calls optional methods with their receiver and evaluates it once', () => {
    const source = `
      local calls = 0
      local object = { prefix = "hello" }
      function object:append(value) return self.prefix .. value end
      local function receiver(value) calls = calls + 1; return object end
      local result = (receiver(")"))?.:append("!")
      return result .. ":" .. calls
    `
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe('hello!:1')
  })

  it('does not evaluate optional method arguments when the receiver is nil', () => {
    const source = `
      local calls = 0
      local function argument() calls = calls + 1; return "unexpected" end
      local object = nil
      local result = object?.:append(argument())
      return tostring(result) .. ":" .. calls
    `
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe('nil:0')
  })

  it('rewrites nested optional arguments while preserving strings and comments', () => {
    const source = `
      local object = { prefix = "value:" }
      function object:append(value, tail) return self.prefix .. value .. tail end
      local values = { ["key)"] = "found" }
      return (object)?.:append(
        values?.["key)"], -- misleading ) and text?.value
        ("[" .. "]")
      )
    `
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe('value:found[]')
  })

  it('matches receiver brackets without counting brackets in strings or comments', () => {
    const source = `
      local values = { ["]"] = { name = "matched" } }
      return values[
        -- ] should not close the index
        "]"
      ]?.name
    `
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe('matched')
  })

  it('treats const declarations as local variables without changing identifiers or text', () => {
    const source = `
      local const = "original"
      local object = { const = const }
      const first, second = 2, 3
      const -- comment between declaration and name
        third = first + second
      const function readFirst() return first end
      return object.const .. ":" .. third .. ":" .. readFirst() .. ":const value"
    `
    expect(lua.doStringSync(applyBrowserCompatibility('Modules/Test.lua', source))).toBe('original:5:2:const value')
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
