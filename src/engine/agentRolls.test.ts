import { expect, it } from 'vitest'
import { rollOptions, rollPreview } from '../knowledge/rolls'
it('selects a single version and variant before previewing ranges', () => {
  const lines = [
    '版本 1 · Old',
    '版本 2 · Current',
    '变体 1 · Fire',
    '变体 2 · Cold',
    '【版本 1】+(40-50)%',
    '【版本 1,2】【变体 2】(-12--5)% Cold',
    '【变体 1】Fire',
    '(1.2-1.5) seconds',
    'Level 12',
  ]
  expect(rollOptions(lines, '版本')[1]).toEqual({ id: '2', label: 'Current' })
  expect(rollPreview(lines, '2', '2', '中点')).toEqual(['-8.5% Cold', '1.35 seconds', 'Level 12'])
  expect(rollPreview(lines, '2', '1', '上限')).toEqual(['Fire', '1.5 seconds', 'Level 12'])
  expect(rollPreview(lines, '1', '1', '下限')[0]).toBe('+40%')
  expect(rollPreview(lines, '1', '1', '原始')[0]).toBe('+(40-50)%')
})
