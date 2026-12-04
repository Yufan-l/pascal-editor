import type { Expr, Recipe, Vec3 } from '../procedural-items/recipe'

export const CAPTURE_OBJECT_MODEL_CATALOG = 'roomplan-objects@1'

const materials = {
  body: { label: 'Body', color: '#c7ccd1' },
  panel: { label: 'Panel', color: '#e8ebe8' },
  wood: { label: 'Wood', color: '#a16e45', finish: 'wood' },
  fabric: { label: 'Fabric', color: '#5c8294' },
  metal: { label: 'Metal', color: '#8f96a1', finish: 'metal' },
  dark: { label: 'Dark details', color: '#0e1113' },
  glass: { label: 'Glass', color: '#1f303d', finish: 'glass' },
} as const
type Slot = keyof typeof materials
type Shape = {
  primitive: 'box' | 'cylinder'
  center: Vec3
  size: Vec3
  slot: Slot
  frontFacing?: boolean
}

function modelShapes(category: string): Shape[] | null {
  const shapes: Shape[] = []
  const box = (center: Vec3, size: Vec3, slot: Slot = 'body') =>
    shapes.push({ primitive: 'box', center, size, slot })
  const cylinder = (
    center: Vec3,
    radius: number,
    height: number,
    slot: Slot = 'dark',
    frontFacing = false,
  ) =>
    shapes.push({
      primitive: 'cylinder',
      center,
      size: frontFacing ? [radius * 2, radius * 2, height] : [radius * 2, height, radius * 2],
      slot,
      frontFacing,
    })
  const handle = (x: number, y: number, height = 0.25) =>
    box([x, y, 0.475], [0.025, height, 0.05], 'metal')
  const legs = (top = 0.38) => {
    for (const x of [-0.42, 0.42])
      for (const z of [-0.4, 0.4]) box([x, (top - 0.5) / 2, z], [0.08, top + 0.5, 0.08], 'wood')
  }
  const basin = () => {
    box([0, -0.45, 0], [1, 0.1, 1], 'panel')
    for (const x of [-0.46, 0.46]) box([x, -0.05, 0], [0.08, 0.7, 1], 'panel')
    for (const z of [-0.46, 0.46]) box([0, -0.05, z], [0.84, 0.7, 0.08], 'panel')
    cylinder([0, -0.39, 0], 0.06, 0.02, 'metal')
  }
  switch (category) {
    case 'storage':
      box([0, 0, -0.04], [1, 1, 0.92], 'wood')
      for (const x of [-0.245, 0.245]) box([x, 0, 0.44], [0.475, 0.95, 0.04], 'panel')
      handle(-0.07, 0)
      handle(0.07, 0)
      break
    case 'refrigerator':
      box([0, 0, -0.025], [1, 1, 0.95])
      box([0, 0.335, 0.46], [0.96, 0.29, 0.04], 'panel')
      box([0, -0.155, 0.46], [0.96, 0.65, 0.04], 'panel')
      handle(-0.35, 0.33, 0.15)
      handle(-0.35, -0.12, 0.36)
      break
    case 'oven':
      box([0, 0, -0.02], [1, 1, 0.96], 'metal')
      box([0, -0.09, 0.465], [0.87, 0.66, 0.025], 'dark')
      box([0, -0.09, 0.483], [0.68, 0.43, 0.012], 'glass')
      box([0, 0.25, 0.48], [0.72, 0.04, 0.04], 'metal')
      for (const x of [-0.3, -0.1, 0.1, 0.3]) cylinder([x, 0.4, 0.48], 0.04, 0.04, 'dark', true)
      break
    case 'dishwasher':
      box([0, 0, -0.02], [1, 1, 0.96], 'metal')
      box([0, -0.05, 0.47], [0.94, 0.86, 0.03], 'panel')
      box([0, 0.38, 0.475], [0.94, 0.1, 0.04], 'dark')
      box([0, 0.27, 0.48], [0.65, 0.035, 0.04], 'metal')
      break
    case 'stove':
      box([0, -0.05, 0], [1, 0.9, 1], 'metal')
      box([0, 0.41, 0], [0.98, 0.02, 0.98], 'dark')
      for (const x of [-0.26, 0.26])
        for (const z of [-0.23, 0.23]) {
          cylinder([x, 0.45, z], 0.17, 0.06, 'metal')
          cylinder([x, 0.48, z], 0.11, 0.04)
        }
      break
    case 'sink':
      basin()
      cylinder([0, 0.28, -0.38], 0.035, 0.4, 'metal')
      box([0, 0.455, -0.23], [0.07, 0.05, 0.3], 'metal')
      break
    case 'bathtub':
      basin()
      box([0, 0.38, -0.45], [1, 0.24, 0.1], 'panel')
      break
    case 'washerDryer':
      box([0, 0, -0.02], [1, 1, 0.96], 'panel')
      cylinder([0, -0.05, 0.46], 0.33, 0.06, 'metal', true)
      cylinder([0, -0.05, 0.495], 0.25, 0.01, 'glass', true)
      cylinder([0.27, 0.39, 0.48], 0.055, 0.04, 'dark', true)
      break
    case 'table':
      legs()
      box([0, 0.44, 0], [1, 0.12, 1], 'wood')
      break
    case 'chair':
      legs(-0.03)
      box([0, 0.03, 0], [1, 0.12, 1], 'fabric')
      box([0, 0.31, -0.44], [1, 0.38, 0.12], 'fabric')
      break
    case 'sofa':
      box([0, -0.36, 0], [1, 0.28, 1], 'wood')
      box([0, 0.12, -0.4], [1, 0.76, 0.2], 'fabric')
      for (const x of [-0.44, 0.44]) box([x, -0.02, 0], [0.12, 0.6, 1], 'fabric')
      for (const x of [-0.245, 0.245]) box([x, -0.12, 0.1], [0.47, 0.2, 0.75], 'fabric')
      break
    case 'bed':
      box([0, -0.34, 0], [1, 0.32, 1], 'wood')
      box([0, 0.1, -0.46], [1, 0.8, 0.08], 'wood')
      box([0, -0.06, 0.02], [0.96, 0.24, 0.94], 'panel')
      for (const x of [-0.24, 0.24]) box([x, 0.1, -0.3], [0.4, 0.12, 0.22], 'fabric')
      break
    case 'toilet':
      box([0, -0.28, 0], [0.5, 0.44, 0.65], 'panel')
      cylinder([0, -0.02, 0.11], 0.38, 0.1, 'panel')
      cylinder([0, 0.04, 0.11], 0.25, 0.02)
      box([0, 0.1, -0.37], [0.85, 0.8, 0.26], 'panel')
      break
    case 'television':
      box([0, 0.02, 0], [1, 0.96, 0.14], 'dark')
      box([0, 0.02, 0.075], [0.94, 0.88, 0.01], 'glass')
      box([0, -0.47, 0], [0.5, 0.06, 1], 'metal')
      break
    case 'fireplace':
      box([0, -0.46, 0], [1, 0.08, 1], 'wood')
      for (const x of [-0.43, 0.43]) box([x, 0, 0], [0.14, 0.84, 1], 'wood')
      box([0, 0.43, 0], [1, 0.14, 1], 'wood')
      box([0, -0.03, -0.46], [0.72, 0.78, 0.08], 'dark')
      break
    case 'stairs':
      for (let i = 0; i < 8; i++) {
        const height = (i + 1) / 8
        box([0, -0.5 + height / 2, -0.5 + (i + 0.5) / 8], [1, height, 0.125], 'wood')
      }
      break
    default:
      return null
  }
  return shapes
}

const scale = (value: number, parameter: Expr): Expr =>
  value === 0 ? 0 : value === 1 ? parameter : { op: 'mul', args: [value, parameter] }

export function capturedObjectModel(category: string) {
  const shapes = modelShapes(category)
  if (!shapes) return null
  const min = [0, 1, 2].map((axis) =>
    Math.min(...shapes.map((s) => s.center[axis]! - s.size[axis]! / 2)),
  ) as Vec3
  const max = [0, 1, 2].map((axis) =>
    Math.max(...shapes.map((s) => s.center[axis]! + s.size[axis]! / 2)),
  ) as Vec3
  const span = max.map((v, axis) => v - min[axis]!) as Vec3
  const parameters = ['width', 'height', 'depth']
  const parts: Recipe['parts'] = [
    {
      id: 'model',
      label: 'Category model',
      count: 1,
      shapes: shapes.map((s, i) => {
        const size = s.size.map(
          (v, axis): Expr => ({
            op: 'max',
            args: [0.001, scale(v / span[axis]!, parameters[axis]!)],
          }),
        ) as [Expr, Expr, Expr]
        // Thin details stay inside the measured envelope at the recipe's 1 mm primitive limit.
        const position = s.center.map((v, axis): Expr => {
          const parameter = parameters[axis]!,
            half = scale(0.5, size[axis]!)
          const center =
            axis === 1
              ? (v - min[axis]!) / span[axis]!
              : (v - (min[axis]! + max[axis]!) / 2) / span[axis]!
          const lo: Expr = axis === 1 ? half : { op: 'add', args: [scale(-0.5, parameter), half] }
          const hi: Expr = { op: 'sub', args: [scale(axis === 1 ? 1 : 0.5, parameter), half] }
          return { op: 'min', args: [hi, { op: 'max', args: [lo, scale(center, parameter)] }] }
        }) as [Expr, Expr, Expr]
        return {
          id: `shape_${i}`,
          primitive: s.primitive,
          slot: s.slot,
          position,
          size: s.frontFacing ? [size[0], size[2], size[1]] : size,
          ...(s.frontFacing ? { rotation: [Math.PI / 2, 0, 0] as [number, number, number] } : {}),
        }
      }),
    },
  ]
  const slots: Recipe['slots'] = [...new Set(shapes.map((s) => s.slot))].map((id) => ({
    id,
    ...materials[id],
  }))
  const plan = [...shapes]
    .sort((a, b) => a.center[1] + a.size[1] / 2 - b.center[1] - b.size[1] / 2)
    .map((s) => {
      const x = ((s.center[0] - s.size[0] / 2 - min[0]) / span[0]) * 100,
        y = ((s.center[2] - s.size[2] / 2 - min[2]) / span[2]) * 100,
        width = (s.size[0] / span[0]) * 100,
        height = (s.size[2] / span[2]) * 100
      const style = `fill="${materials[s.slot].color}" stroke="#44403c" stroke-width="0.6"`
      return s.primitive === 'cylinder' && !s.frontFacing
        ? `<ellipse cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}" ${style}/>`
        : `<rect x="${x}" y="${y}" width="${width}" height="${height}" ${style}/>`
    })
    .join('')
  return { parts, slots, plan }
}
