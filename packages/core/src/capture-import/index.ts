import { planWallOpening } from '../building/wall-openings'
import {
  decodeRoomPlan,
  RoomPlanInputError,
  type RoomPlanSurface,
  roomPlanWorldPoint,
} from '../capture/roomplan'
import { createZone, structureChangeBatch } from '../commands/structure'
import { containsPoint } from '../lib/polygon-boolean'
import { roomFloorElevation } from '../lib/room-floor-elevation'
import { queryProceduralItem } from '../procedural-items/query'
import { boxCorners, transformPoint } from '../procedural-items/spatial'
import {
  captureRegistryVersions,
  type ExecutionContext,
  effectIds,
  openDetachedScene,
  sceneDocumentOf,
  sha256,
} from '../runtime'
import {
  type AnyNodeId,
  BuildingNode,
  generateId,
  LevelNode,
  SiteNode,
  type WallNode as Wall,
  WallNode,
} from '../schema'
import { validateBuildJson } from '../validation/validate-build-json'
import { capturedObjectNode } from './objects'

type Point = [number, number]
export type CaptureImportDiagnostic = { code: string; message: string; sourceId?: string }
export type CaptureImportOptions = { name?: string; wallThickness?: number }
export type CaptureImportReport = {
  converter: 'roomplan-single-room@2'
  sourceId: string
  sourceVersion: number
  floorDatum: number
  wallThickness: number
  provisionalStoreyHeight: number
  objectCountRetainedInSource: number
  objectCountImported: number
  sourceMap: Record<string, string[]>
  diagnostics: CaptureImportDiagnostic[]
  maxWallEndpointErrorMetres: number
  maxOpeningCenterErrorMetres: number
  maxObjectCornerErrorMetres: number
}
function fail(code: string, message: string, id?: string): never {
  throw new RoomPlanInputError(code, message, id)
}

const plan = (surface: RoomPlanSurface, x: number): Point => {
  const p = roomPlanWorldPoint(surface, [x, 0, 0])
  return [p[0], p[2]]
}
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
const project = (p: Point, a: Point, b: Point) => {
  const dx = b[0] - a[0],
    dz = b[1] - a[1],
    length = Math.hypot(dx, dz)
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (length * length)
  return { t, distance: Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / length }
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
/** Compile one native RoomPlan room into a new, isolated, editable Pascal document. No file IO. */
export function prepareCaptureImport(input: {
  room: unknown
  sourceId: string
  importId: string
  context: ExecutionContext
  options?: CaptureImportOptions
}) {
  if (!/^[\x21-\x7e]{1,44}$/.test(input.sourceId))
    fail('invalid_source_id', 'A printable source id of at most 44 characters is required.')
  if (!input.importId) fail('invalid_import_id', 'A stable import action id is required.')
  const room = decodeRoomPlan(input.room)
  const thickness = input.options?.wallThickness ?? 0.1
  if (!Number.isFinite(thickness) || thickness < 0.02 || thickness > 1)
    fail('invalid_thickness', 'Wall thickness must be between 0.02 and 1 metre.')
  const floors = room.surfaces.filter((s) => s.kind === 'floor')
  const walls = room.surfaces.filter((s) => s.kind === 'wall')
  if (floors.length !== 1 || floors[0]!.corners.length < 3)
    fail(
      'unsupported_floor',
      'Exactly one detected floor polygon is required; a rectangle is never invented.',
    )
  if (!walls.length) fail('missing_walls', 'No observed walls were supplied.')
  const floor = floors[0]!
  const vertices = floor.corners.map((p) => roomPlanWorldPoint(floor, p))
  const datum = vertices[0]![1]
  if (vertices.some((p) => Math.abs(p[1] - datum) > 0.001))
    fail('nonplanar_floor', 'Floor vertices are not coplanar.', floor.id)
  const polygon: Point[] = vertices.map((p) => [p[0], p[2]])
  // RoomPlan repeats/retains collinear polygon vertices; only numerical degeneracy is removed.
  let removed = true
  while (removed && polygon.length > 3) {
    removed = false
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[(i + polygon.length - 1) % polygon.length]!,
        b = polygon[i]!,
        c = polygon[(i + 1) % polygon.length]!
      if (
        distance(a, c) > 1e-9 &&
        project(b, a, c).distance <= 1e-6 &&
        project(b, a, c).t >= 0 &&
        project(b, a, c).t <= 1
      ) {
        polygon.splice(i, 1)
        removed = true
        break
      }
    }
  }
  const report: CaptureImportReport = {
    converter: 'roomplan-single-room@2',
    sourceId: input.sourceId,
    sourceVersion: room.version,
    floorDatum: datum,
    wallThickness: thickness,
    provisionalStoreyHeight: Math.max(...walls.map((w) => w.dimensions[1])),
    objectCountRetainedInSource: room.objectCount,
    objectCountImported: room.objects.length,
    sourceMap: {},
    maxWallEndpointErrorMetres: 0,
    maxOpeningCenterErrorMetres: 0,
    maxObjectCornerErrorMetres: 0,
    diagnostics: [
      {
        code: 'assumed_construction',
        message: `Wall thickness ${thickness} m and floor construction 0.1 m are inferred. Storey height is provisional; ceilings and a surveyed site are not generated. Opening appearance uses Pascal defaults.`,
      },
    ],
  }
  if (room.objectCount)
    report.diagnostics.push({
      code: 'object_bounds',
      message: `${room.objectCount} detected objects imported as editable bounding volumes with plan symbols. Categories, confidence and source references are retained. Shapes and colors are illustrative; exact furniture models are not inferred.`,
    })
  const refs = (id: string) => ({ refs: [{ ns: `cap:${input.sourceId}`, id }] })
  const scene = openDetachedScene(
    {
      nodes: {},
      rootNodeIds: [],
      collections: {},
      materials: {},
      installedPlugins: ['pascal:core'],
      hasExplicitPluginInstallState: true,
    },
    {
      base: { kind: 'draft', id: input.importId, updatedAt: '1970-01-01T00:00:00.000Z' },
      context: input.context,
      ids: effectIds(input.importId),
    },
  )
  try {
    return scene.run(() => {
      const site = SiteNode.parse({
        name: 'RoomPlan capture',
        showGround: false,
        polygon: { type: 'polygon', points: [] },
      })
      const building = BuildingNode.parse({
        name: input.options?.name ?? 'Scanned room',
        parentId: site.id,
      })
      const level = LevelNode.parse({
        name: 'Scanned level',
        parentId: building.id,
        level: 0,
        height: report.provisionalStoreyHeight,
      })
      scene.host().applyChanges({
        create: [
          { node: site },
          { node: building, parentId: site.id },
          { node: level, parentId: building.id },
        ],
      })
      const sourceWalls = new Map<string, Wall>()
      const records = walls.map((s) => {
        const start = plan(s, -s.dimensions[0] / 2),
          end = plan(s, s.dimensions[0] / 2),
          mid = plan(s, 0)
        const normal: Point = [
          -(end[1] - start[1]) / distance(start, end),
          (end[0] - start[0]) / distance(start, end),
        ]
        const inside = (sign: number) =>
          containsPoint(
            [{ outer: polygon, holes: [] }],
            [mid[0] + normal[0] * 0.01 * sign, mid[1] + normal[1] * 0.01 * sign],
          )
        const a = inside(1),
          b = inside(-1)
        if (a === b)
          fail(
            'ambiguous_wall_face',
            'Cannot establish which observed wall face bounds this floor.',
            s.id,
          )
        const base = s.transform[13]! - s.dimensions[1] / 2 - datum
        if (Math.abs(base) > 0.001)
          fail(
            'unsupported_wall_base',
            'Wall base differs from the detected floor datum by more than 1 mm.',
            s.id,
          )
        const node = WallNode.parse({
          parentId: level.id,
          name: `Scanned wall ${sourceWalls.size + 1}`,
          start,
          end,
          height: s.dimensions[1],
          thickness,
          justification: a ? 'b' : 'a',
          provenance: refs(s.id),
        })
        sourceWalls.set(s.id, node)
        report.sourceMap[s.id] = [node.id]
        return { node, parentId: level.id }
      })
      scene.host().applyChanges({ create: records })
      const zone = createZone(scene.store.getState().nodes, {
        levelId: level.id,
        polygon,
        name: input.options?.name ?? 'Scanned room',
        enclose: false,
        intent: { hasCeiling: false, floor: { elevation: 0, thickness: 0.1 } },
        mintId: generateId,
      })
      if (zone.conflicts?.length)
        fail('room_conflict', zone.conflicts.map((c) => c.message).join(' '))
      scene.host().applyChanges(structureChangeBatch(zone.changes))
      scene.host().applyChanges({
        update: [{ id: zone.zoneId as never, data: { provenance: refs(floor.id) } }],
      })
      report.sourceMap[floor.id] = [zone.zoneId]
      const separators = Object.values(scene.store.getState().nodes).filter(
        (n) => n.type === 'separator',
      )
      if (separators.length)
        report.diagnostics.push({
          code: 'unobserved_boundaries',
          message: `${separators.length} floor boundary span(s) have no observed wall. They are nonphysical separators, not invented walls.`,
        })
      const nodes = () => scene.store.getState().nodes
      const openingChecks: {
        id: AnyNodeId
        sourceId: string
        x: number
        y: number
        width: number
        height: number
      }[] = []
      for (const s of room.surfaces.filter(
        (s) => s.kind === 'door' || s.kind === 'window' || s.kind === 'opening',
      )) {
        const center = plan(s, 0)
        let host = s.parentId ? sourceWalls.get(s.parentId) : undefined
        if (s.parentId && !host) fail('missing_parent', 'Opening references an unknown wall.', s.id)
        if (!host) {
          const candidates = [...sourceWalls.values()].filter((w) => {
            const p = project(center, w.start, w.end)
            return p.distance <= 0.01 && p.t >= 0 && p.t <= 1
          })
          if (candidates.length !== 1)
            fail('ambiguous_opening', 'Opening must have exactly one compatible host wall.', s.id)
          host = candidates[0]!
        }
        const p = project(center, host.start, host.end)
        if (p.distance > 0.01 || p.t < 0 || p.t > 1)
          fail('opening_off_wall', 'Opening center does not lie on its host wall.', s.id)
        const axis = s.transform
        const direction: Point = [host.end[0] - host.start[0], host.end[1] - host.start[1]]
        if (
          Math.abs(
            (axis[0]! * direction[0] + axis[2]! * direction[1]) / distance(host.start, host.end),
          ) < 0.9999
        )
          fail('opening_orientation', 'Opening and host wall are not parallel.', s.id)
        const bottom = s.transform[13]! - s.dimensions[1] / 2 - datum
        const planned = planWallOpening(nodes(), {
          kind: s.kind === 'window' ? 'window' : 'door',
          openingKind: s.kind === 'opening' ? 'opening' : undefined,
          wallId: host.id,
          t: p.t,
          width: s.dimensions[0],
          height: s.dimensions[1],
          sillHeight: Math.abs(bottom) < 1e-6 ? 0 : bottom,
        })
        const desiredY = s.transform[13]! - datum
        if (
          Math.abs(planned.node.position[0] - p.t * distance(host.start, host.end)) > 0.001 ||
          Math.abs(planned.node.position[1] - desiredY) > 0.001
        )
          fail(
            'opening_would_move',
            'Pascal would move this opening more than 1 mm; conversion is blocked.',
            s.id,
          )
        const node = { ...planned.node, provenance: refs(s.id) }
        scene.host().applyChanges({ create: [{ node, parentId: host.id }] })
        report.sourceMap[s.id] = [node.id]
        openingChecks.push({
          id: node.id,
          sourceId: s.id,
          x: p.t * distance(host.start, host.end),
          y: desiredY,
          width: s.dimensions[0],
          height: s.dimensions[1],
        })
      }
      const objectLabels = new Map<string, number>()
      scene.host().applyChanges({
        create: room.objects.map((object) => {
          const index = (objectLabels.get(object.category) ?? 0) + 1
          objectLabels.set(object.category, index)
          const node = capturedObjectNode(object, datum, index)
          node.parentId = level.id
          node.provenance = refs(object.id)
          report.sourceMap[object.id] = [node.id]
          return { node, parentId: level.id }
        }),
      })
      scene.host().reconcile()
      if (Math.abs(roomFloorElevation(nodes(), zone.zoneId)) > 0.001)
        fail('floor_datum_changed', 'Reconciliation shifted the walking surface.')
      for (const check of openingChecks) {
        const node = nodes()[check.id]
        if (node?.type !== 'door' && node?.type !== 'window')
          fail('opening_removed', 'Reconciliation removed an opening.', check.sourceId)
        const error = Math.hypot(node.position[0] - check.x, node.position[1] - check.y)
        report.maxOpeningCenterErrorMetres = Math.max(report.maxOpeningCenterErrorMetres, error)
        if (
          error > 0.001 ||
          Math.abs(node.width - check.width) > 0.001 ||
          Math.abs(node.height - check.height) > 0.001
        )
          fail(
            'opening_geometry_changed',
            'Reconciliation changed an observed opening.',
            check.sourceId,
          )
      }
      for (const [id, wall] of sourceWalls) {
        const result = nodes()[wall.id]
        if (result?.type === 'wall')
          report.maxWallEndpointErrorMetres = Math.max(
            report.maxWallEndpointErrorMetres,
            distance(result.start, wall.start),
            distance(result.end, wall.end),
          )
        if (
          result?.type !== 'wall' ||
          distance(result.start, wall.start) > 0.001 ||
          distance(result.end, wall.end) > 0.001 ||
          Math.abs((result.height ?? 0) - (wall.height ?? 0)) > 0.001
        )
          fail('wall_geometry_changed', 'Reconciliation changed an observed wall.', id)
      }
      for (const object of room.objects) {
        const result = nodes()[report.sourceMap[object.id]![0]! as AnyNodeId]
        if (result?.type !== 'procedural-item')
          fail('object_removed', 'Reconciliation removed an observed object.', object.id)
        const q = queryProceduralItem(result, nodes())
        const half = object.dimensions.map((n) => n / 2) as [number, number, number]
        for (const corner of boxCorners(half.map((n) => -n) as [number, number, number], half)) {
          const expected = roomPlanWorldPoint(object, corner)
          expected[1] -= datum
          const actual = transformPoint(q.frame, [corner[0], corner[1] + half[1], corner[2]])
          const error = Math.hypot(...actual.map((v, i) => v - expected[i]!))
          report.maxObjectCornerErrorMetres = Math.max(report.maxObjectCornerErrorMetres, error)
          if (error > 0.001)
            fail(
              'object_geometry_changed',
              'Conversion changed observed object bounds by more than 1 mm.',
              object.id,
            )
        }
      }
      const document = structuredClone(sceneDocumentOf(scene.store))
      const validation = validateBuildJson(document)
      if (!validation.ok || validation.schemaIssueCount)
        fail(
          'invalid_scene',
          [
            ...validation.errors.map((e) => e.message),
            ...validation.schemaIssues.map((e) => e.message),
          ].join(' '),
        )
      report.diagnostics.push(
        ...validation.warnings.map((w) => ({ code: w.code, message: w.message })),
      )
      const fingerprint = Array.from(
        sha256(
          canonical({
            converter: report.converter,
            room: input.room,
            sourceId: input.sourceId,
            importId: input.importId,
            options: input.options ?? {},
            context: input.context,
          }),
        ),
        (n) => n.toString(16).padStart(2, '0'),
      ).join('')
      return {
        document,
        report,
        fingerprint,
        patch: scene.patch(),
        dependencies: scene.dependencies(),
      }
    })
  } finally {
    scene.dispose()
  }
}
export { decodeRoomPlan, RoomPlanInputError } from '../capture/roomplan'
export { captureRegistryVersions }

/** Full SHA-256 in base64url: fits the provenance namespace without truncating the digest. */
export function roomPlanSourceId(text: string): string {
  return btoa(String.fromCharCode(...sha256(text)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}
