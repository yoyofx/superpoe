import { describe, expect, it } from 'vitest'
import { normalizeAgentModelInput } from '../agent/core/modelSettingsInput'

describe('agent model endpoint settings', () => {
  it.each([
    'http://192.168.1.20:8000/v1',
    'http://models.example.test/v1',
    'https://models.example.test/v1',
  ])('accepts and normalizes %s', (baseUrl) => {
    const model = 'example-model'
    expect(normalizeAgentModelInput({ baseUrl: `${baseUrl}/chat/completions`, model })).toEqual({ baseUrl, model })
    expect(normalizeAgentModelInput({ baseUrl, model }, true)).toEqual({ baseUrl, model })
  })

  it.each([
    'ftp://models.example.test/v1',
    'http://user:password@models.example.test/v1',
    'http://models.example.test/v1?token=example',
  ])('rejects %s', (baseUrl) => {
    expect(normalizeAgentModelInput({ baseUrl, model: 'example-model' })).toBe('invalid-address')
  })
})
