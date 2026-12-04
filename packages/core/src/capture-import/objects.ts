import type { RoomPlanObject } from '../capture/roomplan'
import { ProceduralItemNode } from '../procedural-items/node'
import { RECIPE_LIMITS, type Recipe } from '../procedural-items/recipe'
import { CAPTURE_OBJECT_MODEL_CATALOG, capturedObjectModel } from './object-models'

function objectLabel(object: RoomPlanObject) {
  const category =
    object.category === 'storage' && object.attributes.StorageType === 'cabinet'
      ? 'cabinet'
      : object.category
  return category.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}
// Self-contained plan symbols use the same oriented footprint as the live recipe.
// They need no downloaded model or catalog match and remain valid after a move/resize.
function planSymbol(label: string, color: string, overhead: boolean, model?: string) {
  const text = label
    .split(' ')
    .map((word) => word.slice(0, 3))
    .join(' ')
  const bounds = `<rect x="1" y="1" width="98" height="98" fill="${model ? 'none' : color}" fill-opacity="0.65" stroke="#44403c" stroke-width="2"${overhead ? ' stroke-dasharray="7 4"' : ''}/>`
  const drawing = model
    ? `<g opacity="${overhead ? 0.4 : 0.9}">${model}</g>`
    : '<path d="M5 5L95 95M95 5L5 95" stroke="#44403c" stroke-width="1" opacity="0.2"/>'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">${model ? drawing + bounds : bounds + drawing}<text x="50" y="55" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#292524" stroke="#ffffff" stroke-width="1.5" paint-order="stroke">${text}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
export function capturedObjectNode(object: RoomPlanObject, floorDatum: number, index: number) {
  const label = objectLabel(object)
  const name = `${label[0]!.toUpperCase()}${label.slice(1)} ${index}`
  const model = capturedObjectModel(object.category)
  const color = model?.slots[0]?.color ?? '#a4acb5'
  const position: [number, number, number] = [
    object.transform[12]!,
    object.transform[13]! - object.dimensions[1] / 2 - floorDatum,
    object.transform[14]!,
  ]
  const recipe: Recipe = {
    version: 1,
    name: `Scanned ${label}`,
    description: `RoomPlan detection, ${object.confidence ?? 'unknown'} confidence. ${model ? 'Representative category model fitted to measured bounds. Shape details and finishes are illustrative.' : 'Editable bounding volume for an unrecognized category.'}`,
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
    slots: model?.slots ?? [{ id: 'bounds', label: 'Detected bounds', color }],
    parts: model?.parts ?? [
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
      floorPlanUrl: planSymbol(label, color, position[1] > 1.2, model?.plan),
      roomplan: {
        representation: model ? 'category-model' : 'detected-bounds',
        ...(model ? { modelCatalog: CAPTURE_OBJECT_MODEL_CATALOG } : {}),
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
