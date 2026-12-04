import { type RoomPlanSurface, roomPlanWorldPoint } from '../capture/roomplan'
import { containsPoint } from '../lib/polygon-boolean'
import type { AnyNode, AnyNodeId, WallNode } from '../schema'

type Point = [number, number]
type WallLine = Pick<WallNode, 'start' | 'end' | 'height'>
type Placement = { position: [number, number, number]; width: number; height: number }
export const GEOMETRY_TOLERANCE = 0.001

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

export function floorBoundarySide(start: Point, end: Point, polygon: Point[]) {
  const length = distance(start, end),
    dx = (end[0] - start[0]) / length,
    dz = (end[1] - start[1]) / length,
    origin = polygon[0]!
  const winding = polygon.reduce((sum, a, i) => {
    const b = polygon[(i + 1) % polygon.length]!
    return sum + (a[0] - origin[0]) * (b[1] - origin[1]) - (b[0] - origin[0]) * (a[1] - origin[1])
  }, 0)
  const sides = new Set<boolean>()
  // Floor winding identifies the interior even on slivers narrower than a normal probe.
  let coversMidpoint = false
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!,
      b = polygon[(i + 1) % polygon.length]!,
      edgeLength = distance(a, b)
    if (edgeLength < 1e-9) continue
    const alignment = (dx * (b[0] - a[0]) + dz * (b[1] - a[1])) / edgeLength
    if (Math.abs(alignment) < 0.9999) continue
    const t0 = (a[0] - start[0]) * dx + (a[1] - start[1]) * dz,
      t1 = (b[0] - start[0]) * dx + (b[1] - start[1]) * dz,
      lo = Math.max(0, Math.min(t0, t1)),
      hi = Math.min(length, Math.max(t0, t1))
    if (lo > hi) {
      if (
        Math.min(distance(start, a), distance(start, b), distance(end, a), distance(end, b)) >
        GEOMETRY_TOLERANCE
      )
        continue
    } else if (
      [lo, hi].some(
        (t) =>
          Math.abs(
            (start[0] + dx * t - a[0]) * (b[1] - a[1]) - (start[1] + dz * t - a[1]) * (b[0] - a[0]),
          ) /
            edgeLength >
          GEOMETRY_TOLERANCE,
      )
    )
      continue
    sides.add(winding > 0 === alignment > 0)
    coversMidpoint ||= lo <= length / 2 && hi >= length / 2
  }
  if (sides.size > 1) return undefined
  if (sides.size === 1) return { left: [...sides][0]!, continued: !coversMidpoint }
  const inside = (sign: number) =>
    containsPoint(
      [{ outer: polygon, holes: [] }],
      [(start[0] + end[0]) / 2 - dz * 0.01 * sign, (start[1] + end[1]) / 2 + dx * 0.01 * sign],
    )
  const left = inside(1),
    right = inside(-1)
  return left === right ? undefined : { left, continued: false }
}

/** Compare the measured rectangle with its placement on the wall reference plane. */
export function surfaceGeometryError(
  surface: RoomPlanSurface,
  wall: WallLine,
  placement: Placement,
  datum: number,
) {
  const length = distance(wall.start, wall.end),
    dx = (wall.end[0] - wall.start[0]) / length,
    dz = (wall.end[1] - wall.start[1]) / length,
    direction = surface.transform[0]! * dx + surface.transform[2]! * dz >= 0 ? 1 : -1
  const errorAt = (x: number, y: number, measured?: RoomPlanSurface['corners'][number]) => {
    const source = roomPlanWorldPoint(
      surface,
      measured ?? [(x * surface.dimensions[0]) / 2, (y * surface.dimensions[1]) / 2, 0],
    )
    const along = placement.position[0] + (x * direction * placement.width) / 2,
      across = placement.position[2]
    return Math.hypot(
      wall.start[0] + dx * along - dz * across - source[0],
      placement.position[1] + (y * placement.height) / 2 - (source[1] - datum),
      wall.start[1] + dz * along + dx * across - source[2],
    )
  }
  return {
    center: errorAt(0, 0),
    corners: Math.max(
      errorAt(-1, -1),
      errorAt(1, -1),
      errorAt(1, 1),
      errorAt(-1, 1),
      ...surface.corners.map((p) => errorAt(Math.sign(p[0]), Math.sign(p[1]), p)),
    ),
  }
}

export function openingFitsWall(
  surface: RoomPlanSurface,
  wall: WallNode,
  datum: number,
  nodes: Readonly<Record<AnyNodeId, AnyNode>>,
) {
  const center = roomPlanWorldPoint(surface, [0, 0, 0]),
    length = distance(wall.start, wall.end)
  const x =
    ((center[0] - wall.start[0]) * (wall.end[0] - wall.start[0]) +
      (center[2] - wall.start[1]) * (wall.end[1] - wall.start[1])) /
    length
  const y = center[1] - datum,
    [width, height] = surface.dimensions
  if (length < width || (wall.height ?? 0) < height) return false
  const { clampedX, clampedY, fits } = clampWindowToWall(wall, x, y, width, height, nodes)
  return (
    fits &&
    surfaceGeometryError(surface, wall, { position: [clampedX, clampedY, 0], width, height }, datum)
      .corners <= GEOMETRY_TOLERANCE
  )
}

import { clampWindowToWall } from '../building/wall-openings'
