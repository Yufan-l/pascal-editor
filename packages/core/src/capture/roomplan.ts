export type RoomPlanPoint = [number, number, number]
export type RoomPlanSurface = {
  id: string
  kind: 'wall' | 'floor' | 'door' | 'window' | 'opening'
  dimensions: RoomPlanPoint
  transform: number[]
  corners: RoomPlanPoint[]
  parentId: string | null
}
export type RoomPlanObject = {
  id: string
  category: string
  confidence: 'low' | 'medium' | 'high' | null
  attributes: Record<string, unknown>
  dimensions: RoomPlanPoint
  transform: number[]
  parentId: string | null
}
export type RoomPlanRoom = {
  version: number
  surfaces: RoomPlanSurface[]
  objectCount: number
  objects: RoomPlanObject[]
}
export class RoomPlanInputError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly sourceId?: string,
  ) {
    super(sourceId ? `${message} Source: ${sourceId}.` : message)
    this.name = 'RoomPlanInputError'
  }
}
const invalid = (message: string): never => {
  throw new RoomPlanInputError('invalid_roomplan', message)
}
function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid(`${path} must be an object.`)
  return value as Record<string, unknown>
}
function numbers(value: unknown, length: number, path: string): number[] {
  if (
    !Array.isArray(value) ||
    value.length !== length ||
    !value.every((n) => typeof n === 'number' && Number.isFinite(n))
  )
    invalid(`${path} must contain ${length} finite numbers.`)
  return value as number[]
}
function identifier(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,160}$/.test(value))
    invalid(`${path} must be a printable source identifier.`)
  return value as string
}
function rigid(matrix: number[], path: string) {
  const close = (a: number, b: number) => Math.abs(a - b) <= 0.0001
  if (![3, 7, 11].every((i) => close(matrix[i]!, 0)) || !close(matrix[15]!, 1))
    invalid(`${path} is not an affine column-major transform.`)
  const axes = [matrix.slice(0, 3), matrix.slice(4, 7), matrix.slice(8, 11)]
  for (let i = 0; i < 3; i++)
    for (let j = i; j < 3; j++) {
      const dot = axes[i]!.reduce((sum, n, k) => sum + n * axes[j]![k]!, 0)
      if (!close(dot, i === j ? 1 : 0))
        invalid(`${path} must be a rigid transform without scale or shear.`)
    }
  const [a, b, c] = axes as [number[], number[], number[]]
  const determinant =
    a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) -
    b[0]! * (a[1]! * c[2]! - a[2]! * c[1]!) +
    c[0]! * (a[1]! * b[2]! - a[2]! * b[1]!)
  if (!close(determinant, 1)) invalid(`${path} must be right-handed.`)
}
function upright(matrix: number[]) {
  return (
    Math.abs(matrix[5]! - 1) <= 0.0001 && [1, 4, 6, 9].every((i) => Math.abs(matrix[i]!) <= 0.0001)
  )
}
/** Decode native processed CapturedRoom JSON, never the phone's derived observations.json. */
export function decodeRoomPlan(input: unknown): RoomPlanRoom {
  const room = record(input, 'room')
  if (!Number.isInteger(room.version) || (room.version as number) < 0)
    invalid('room.version must be a nonnegative integer.')
  if (room.version !== 2)
    throw new RoomPlanInputError(
      'unsupported_version',
      'Only native RoomPlan schema version 2 is supported.',
    )
  const surfaces: RoomPlanSurface[] = []
  const ids = new Set<string>()
  const stories = new Set<number>()
  for (const [plural, kind] of [
    ['walls', 'wall'],
    ['floors', 'floor'],
    ['doors', 'door'],
    ['windows', 'window'],
    ['openings', 'opening'],
  ] as const) {
    const entries = room[plural]
    if (!Array.isArray(entries) || entries.length > 10000)
      invalid(`room.${plural} must be a bounded array.`)
    for (const [index, value] of (entries as unknown[]).entries()) {
      const path = `room.${plural}[${index}]`
      const item = record(value, path)
      if (!(kind in record(item.category, `${path}.category`)))
        invalid(`${path}.category does not match ${kind}.`)
      const id = identifier(item.identifier, `${path}.identifier`)
      if (ids.has(id)) invalid(`Duplicate source identifier: ${id}`)
      ids.add(id)
      if (item.story !== undefined) {
        if (!Number.isInteger(item.story)) invalid(`${path}.story must be an integer.`)
        stories.add(item.story as number)
      }
      if (item.curve != null)
        throw new RoomPlanInputError(
          'unsupported_curve',
          'Curved surfaces require a separate conversion path.',
          id,
        )
      const dimensions = numbers(item.dimensions, 3, `${path}.dimensions`) as RoomPlanPoint
      if (dimensions[0] <= 0 || dimensions[1] <= 0 || dimensions[2] < 0)
        invalid(`${path}.dimensions must describe a positive surface.`)
      const transform = numbers(item.transform, 16, `${path}.transform`)
      rigid(transform, `${path}.transform`)
      if (kind !== 'floor' && !upright(transform))
        throw new RoomPlanInputError('unsupported_tilt', 'Only upright surfaces are supported.', id)
      if (
        kind === 'floor' &&
        (Math.abs(Math.abs(transform[9]!) - 1) > 0.0001 ||
          [1, 5, 8, 10].some((i) => Math.abs(transform[i]!) > 0.0001))
      )
        throw new RoomPlanInputError(
          'unsupported_floor',
          'Only horizontal floors are supported.',
          id,
        )
      if (!Array.isArray(item.polygonCorners)) invalid(`${path}.polygonCorners must be an array.`)
      if ((item.polygonCorners as unknown[]).length > 512)
        invalid(`${path}.polygonCorners exceeds the import limit.`)
      const corners = (item.polygonCorners as unknown[]).map(
        (p, i) => numbers(p, 3, `${path}.polygonCorners[${i}]`) as RoomPlanPoint,
      )
      if (
        kind !== 'floor' &&
        corners.length &&
        (corners.length !== 4 ||
          new Set(corners.map((p) => `${Math.sign(p[0])}:${Math.sign(p[1])}`)).size !== 4 ||
          corners.some((p, i) => {
            const next = corners[(i + 1) % corners.length]!
            return Math.sign(p[0]) !== Math.sign(next[0]) && Math.sign(p[1]) !== Math.sign(next[1])
          }) ||
          corners.some(
            (p) =>
              p[0] === 0 ||
              p[1] === 0 ||
              Math.abs(Math.abs(p[0]) - dimensions[0] / 2) > 0.001 ||
              Math.abs(Math.abs(p[1]) - dimensions[1] / 2) > 0.001 ||
              Math.abs(p[2]) > 0.001,
          ))
      )
        throw new RoomPlanInputError(
          'unsupported_polygon',
          'Nonrectangular wall/opening polygons are not yet supported.',
          id,
        )
      surfaces.push({
        id,
        kind,
        dimensions,
        transform,
        corners,
        parentId:
          item.parentIdentifier == null
            ? null
            : identifier(item.parentIdentifier, `${path}.parentIdentifier`),
      })
    }
  }
  if (!Array.isArray(room.objects) || room.objects.length > 10000)
    invalid('room.objects must be a bounded array.')
  const objects = (room.objects as unknown[]).map((value, index): RoomPlanObject => {
    const path = `room.objects[${index}]`
    const item = record(value, path)
    const id = identifier(item.identifier, `${path}.identifier`)
    if (ids.has(id)) invalid(`Duplicate source identifier: ${id}`)
    ids.add(id)
    if (item.story !== undefined) {
      if (!Number.isInteger(item.story)) invalid(`${path}.story must be an integer.`)
      stories.add(item.story as number)
    }
    const categories = Object.keys(record(item.category, `${path}.category`))
    if (categories.length !== 1 || !/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(categories[0]!))
      invalid(`${path}.category must contain one object category.`)
    const dimensions = numbers(item.dimensions, 3, `${path}.dimensions`) as RoomPlanPoint
    if (dimensions.some((n) => n <= 0 || n > 30))
      invalid(`${path}.dimensions must be positive and within the 30 metre item limit.`)
    const transform = numbers(item.transform, 16, `${path}.transform`)
    rigid(transform, `${path}.transform`)
    if (!upright(transform))
      throw new RoomPlanInputError(
        'unsupported_object_tilt',
        'Only upright object bounds are supported.',
        id,
      )
    let confidence: RoomPlanObject['confidence'] = null
    if (item.confidence != null) {
      const values = Object.keys(record(item.confidence, `${path}.confidence`))
      if (values.length !== 1 || !['low', 'medium', 'high'].includes(values[0]!))
        invalid(`${path}.confidence must be low, medium or high.`)
      confidence = values[0] as RoomPlanObject['confidence']
    }
    return {
      id,
      category: categories[0]!,
      confidence,
      attributes: item.attributes == null ? {} : record(item.attributes, `${path}.attributes`),
      dimensions,
      transform,
      parentId:
        item.parentIdentifier == null
          ? null
          : identifier(item.parentIdentifier, `${path}.parentIdentifier`),
    }
  })
  if (stories.size > 1)
    throw new RoomPlanInputError('multiple_storeys', 'Import one room on one storey at a time.')
  return {
    version: room.version as number,
    surfaces: surfaces.sort((a, b) => a.id.localeCompare(b.id)),
    objectCount: objects.length,
    objects: objects.sort((a, b) => a.id.localeCompare(b.id)),
  }
}
export function roomPlanWorldPoint(
  surface: Pick<RoomPlanSurface, 'transform'>,
  point: RoomPlanPoint,
): RoomPlanPoint {
  const m = surface.transform
  return [0, 1, 2].map(
    (row) => m[row]! * point[0] + m[4 + row]! * point[1] + m[8 + row]! * point[2] + m[12 + row]!,
  ) as RoomPlanPoint
}
