import { expect, test } from 'bun:test'
import { SiteNode } from '@pascal-app/core'
import { prepareBuildImport } from './prepare-build-import'

test('ordinary Pascal files still use the existing scene validation', async () => {
  const site = SiteNode.parse({})
  const result = await prepareBuildImport(
    JSON.stringify({ nodes: { [site.id]: site }, rootNodeIds: [site.id] }),
  )
  expect(result.ok).toBe(true)
  expect(result.errors).toEqual([])
})
test('invalid input and unsupported RoomPlan are review errors, not scene writes', async () => {
  expect((await prepareBuildImport('invalid')).errors[0]?.code).toBe('invalid_json')
  const result = await prepareBuildImport('{"version":99,"walls":[]}')
  expect(result.ok).toBe(false)
  expect(result.errors[0]?.message).toContain('version')
})
test('a native RoomPlan file becomes an editable scene with construction warnings', async () => {
  const points = [
    [0, 0],
    [4, 0],
    [4, 3],
    [0, 3],
  ]
  const walls = points.map((a, i) => {
    const b = points[(i + 1) % 4]!,
      len = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!),
      x = (b[0]! - a[0]!) / len,
      z = (b[1]! - a[1]!) / len
    return {
      identifier: `w${i}`,
      category: { wall: {} },
      dimensions: [len, 2.7, 0],
      polygonCorners: [],
      transform: [
        x,
        0,
        z,
        0,
        0,
        1,
        0,
        0,
        -z,
        0,
        x,
        0,
        (a[0]! + b[0]!) / 2,
        1.35,
        (a[1]! + b[1]!) / 2,
        1,
      ],
    }
  })
  const result = await prepareBuildImport(
    JSON.stringify({
      version: 2,
      walls,
      floors: [
        {
          identifier: 'floor',
          category: { floor: {} },
          dimensions: [4, 3, 0],
          polygonCorners: points.map((p) => [...p, 0]),
          transform: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1],
        },
      ],
      doors: [],
      windows: [],
      openings: [],
      objects: [
        {
          identifier: 'cabinet',
          category: { storage: {} },
          dimensions: [0.8, 1, 0.6],
          confidence: { high: {} },
          transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0.5, 1, 1],
        },
      ],
    }),
  )
  expect(result.ok).toBe(true)
  expect(result.stats.byType.wall).toBe(4)
  expect(result.stats.byType['procedural-item']).toBe(1)
  expect(result.warnings.some((w) => w.code === 'object_models')).toBe(true)
  expect(result.warnings.some((w) => w.code === 'assumed_construction')).toBe(true)
})
