import type { RoomPlanObject } from '../capture/roomplan'
import { ProceduralItemNode } from '../procedural-items/node'
import { RECIPE_LIMITS, type Recipe } from '../procedural-items/recipe'

const colors: Record<string, string> = {
  storage: '#b9936c',
  refrigerator: '#8baec5',
  stove: '#c88962',
  oven: '#c88962',
  sink: '#69aeb0',
  dishwasher: '#96a4b5',
  chair: '#ba976f',
  table: '#b79b7b',
  sofa: '#9ba28d',
  bed: '#a5a4bd',
  toilet: '#b6c5cc',
  bathtub: '#96babb',
}
function objectLabel(object: RoomPlanObject) {
  const category =
    object.category === 'storage' && object.attributes.StorageType === 'cabinet'
      ? 'cabinet'
      : object.category
  return category.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}
// Self-contained plan symbols use the same oriented footprint as the live recipe.
// They need no downloaded model or catalog match and remain valid after a move/resize.
function planSymbol(label: string, color: string, overhead: boolean) {
  const text = label
    .split(' ')
    .map((word) => word.slice(0, 3))
    .join(' ')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect x="1" y="1" width="98" height="98" fill="${color}" fill-opacity="0.65" stroke="#44403c" stroke-width="2"${overhead ? ' stroke-dasharray="7 4"' : ''}/><path d="M5 5L95 95M95 5L5 95" stroke="#44403c" stroke-width="1" opacity="0.2"/><text x="50" y="55" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#292524">${text}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
export function capturedObjectNode(object: RoomPlanObject, floorDatum: number, index: number) {
  const label = objectLabel(object)
  const name = `${label[0]!.toUpperCase()}${label.slice(1)} ${index}`
  const color = colors[object.category] ?? '#a4acb5'
  const position: [number, number, number] = [
    object.transform[12]!,
    object.transform[13]! - object.dimensions[1] / 2 - floorDatum,
    object.transform[14]!,
  ]
  const recipe: Recipe = {
    version: 1,
    name: `Scanned ${label}`,
    description: `RoomPlan detected bounds, ${object.confidence ?? 'unknown'} confidence. This is an editable bounding volume, not an exact furniture model.`,
    classification: {
      category: 'captured_object',
      functionTags: [],
      tags: ['roomplan', object.category],
    },
    parameters: ['width', 'height', 'depth'].map((id, axis) => ({
      id,
      label: `${id[0]!.toUpperCase()}${id.slice(1)}`,
      default: object.dimensions[axis]!,
      min: Math.min(0.001, object.dimensions[axis]!),
      max: RECIPE_LIMITS.dimension,
      step: 0.001,
      unit: 'm',
      axis: (['x', 'y', 'z'] as const)[axis]!,
    })),
    slots: [{ id: 'bounds', label: 'Detected bounds', color }],
    parts: [
      {
        id: 'bounds',
        label: 'Detected bounds',
        count: 1,
        shapes: [
          {
            id: 'bounds',
            primitive: 'box',
            slot: 'bounds',
            size: ['width', 'height', 'depth'],
            position: [0, { op: 'div', args: ['height', 2] }, 0],
          },
        ],
      },
    ],
    constraints: [],
  }
  return ProceduralItemNode.parse({
    name,
    recipe,
    position,
    rotation: [0, Math.atan2(object.transform[8]!, object.transform[0]!), 0],
    // Keep scanned elevation, including wall cabinets, instead of electing a new floor host.
    supportSlabId: 'ground',
    metadata: {
      floorPlanUrl: planSymbol(label, color, position[1] > 1.2),
      roomplan: {
        representation: 'detected-bounds',
        category: object.category,
        confidence: object.confidence,
        dimensions: [...object.dimensions],
        transform: [...object.transform],
        attributes: structuredClone(object.attributes),
        sourceIdentifier: object.id,
        parentIdentifier: object.parentId,
      },
    },
  })
}
