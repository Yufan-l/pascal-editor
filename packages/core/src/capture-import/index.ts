import { planWallOpening } from '../building/wall-openings'
import {
  decodeRoomPlan,
  RoomPlanInputError,
  type RoomPlanSurface,
  roomPlanWorldPoint,
} from '../capture/roomplan'
import { createZone, structureChangeBatch } from '../commands/structure'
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
import {
  floorBoundarySide,
  GEOMETRY_TOLERANCE,
  openingFitsWall,
  surfaceGeometryError,
} from './geometry'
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
  maxOpeningCornerErrorMetres: number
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
    sourceMap: Object.create(null),
    maxWallEndpointErrorMetres: 0,
    maxOpeningCenterErrorMetres: 0,
    maxOpeningCornerErrorMetres: 0,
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
      code: 'object_models',
      message: `${room.objectCount} detected objects imported as editable category models where available, with bounding volumes for unknown categories. Measured dimensions, categories, confidence and source references are retained. Shape details and finishes are illustrative.`,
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
          end = plan(s, s.dimensions[0] / 2)
        const side = floorBoundarySide(start, end, polygon)
        if (side?.continued)
          report.diagnostics.push({
            code: 'wall_face_continuation',
            sourceId: s.id,
            message:
              'Wall thickness side is inferred from a connected or overlapping, aligned floor edge. Observed wall endpoints and the detected floor polygon are preserved.',
          })
        if (!side)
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
          justification: side.left ? 'b' : 'a',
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
        surface: RoomPlanSurface
      }[] = []
      for (const s of room.surfaces.filter(
        (s) => s.kind === 'door' || s.kind === 'window' || s.kind === 'opening',
      )) {
        const center = plan(s, 0)
        let host = s.parentId ? sourceWalls.get(s.parentId) : undefined
        if (s.parentId && !host) fail('missing_parent', 'Opening references an unknown wall.', s.id)
        if (!host) {
          const candidates = [...sourceWalls.values()].filter((w) =>
            openingFitsWall(s, w, datum, nodes()),
          )
          if (candidates.length !== 1)
            fail('ambiguous_opening', 'Opening must have exactly one compatible host wall.', s.id)
          host = candidates[0]!
        }
        const p = project(center, host.start, host.end)
        if (p.distance > GEOMETRY_TOLERANCE || p.t < 0 || p.t > 1)
          fail(
            'opening_off_wall',
            'Opening center is more than 1 mm from its host wall or outside its span.',
            s.id,
          )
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
        const error = surfaceGeometryError(s, host, planned.node, datum)
        if (error.corners > GEOMETRY_TOLERANCE)
          fail(
            'opening_would_move',
            'Pascal would change this opening geometry by more than 1 mm; conversion is blocked.',
            s.id,
          )
        const node = { ...planned.node, provenance: refs(s.id) }
        scene.host().applyChanges({ create: [{ node, parentId: host.id }] })
        report.sourceMap[s.id] = [node.id]
        openingChecks.push({
          id: node.id,
          surface: s,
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
        const sourceId = check.surface.id
        if (node?.type !== 'door' && node?.type !== 'window')
          fail('opening_removed', 'Reconciliation removed an opening.', sourceId)
        const host = node.parentId ? nodes()[node.parentId as AnyNodeId] : undefined
        if (host?.type !== 'wall') fail('opening_removed', 'Opening lost its host wall.', sourceId)
        const error = surfaceGeometryError(check.surface, host, node, datum)
        report.maxOpeningCenterErrorMetres = Math.max(
          report.maxOpeningCenterErrorMetres,
          error.center,
        )
        report.maxOpeningCornerErrorMetres = Math.max(
          report.maxOpeningCornerErrorMetres,
          error.corners,
        )
        if (
          error.corners > GEOMETRY_TOLERANCE ||
          Math.abs(node.width - check.surface.dimensions[0]) > GEOMETRY_TOLERANCE ||
          Math.abs(node.height - check.surface.dimensions[1]) > GEOMETRY_TOLERANCE
        )
          fail('opening_geometry_changed', 'Reconciliation changed an observed opening.', sourceId)
      }
      for (const surface of walls) {
        const result = nodes()[sourceWalls.get(surface.id)!.id]
        if (result?.type !== 'wall')
          fail('wall_geometry_changed', 'Reconciliation removed an observed wall.', surface.id)
        const height = result.height ?? 0
        const error = surfaceGeometryError(
          surface,
          result,
          {
            position: [distance(result.start, result.end) / 2, height / 2, 0],
            width: distance(result.start, result.end),
            height,
          },
          datum,
        )
        report.maxWallEndpointErrorMetres = Math.max(
          report.maxWallEndpointErrorMetres,
          error.corners,
        )
        if (error.corners > GEOMETRY_TOLERANCE)
          fail(
            'wall_geometry_changed',
            'Conversion changed observed wall geometry by more than 1 mm.',
            surface.id,
          )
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
