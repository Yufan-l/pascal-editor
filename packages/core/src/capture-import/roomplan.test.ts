import { describe, expect, test } from 'bun:test'
import { decodeRoomPlan, roomPlanWorldPoint } from '../capture/roomplan'
import { area } from '../lib/polygon-boolean'
import { roomFloorElevation } from '../lib/room-floor-elevation'
import { evaluateRecipe } from '../procedural-items/recipe'
import {
  captureRegistryVersions,
  createSceneEnvironment,
  createSceneStore,
  sceneDocumentOf,
} from '../runtime'
import useScene from '../store/use-scene'
import { getWallFaceLine } from '../systems/wall/wall-frame'
import { prepareCaptureImport } from './index'

type P = [number, number]
const polygon: P[] = [
  [0, 0],
  [4, 0],
  [4, 3],
  [0, 3],
]
// A deliberately asymmetric world transform: 90 degrees around Y, translated, floor below origin.
const world = (p: P): P => [10 + p[1], -3 - p[0]]
function surface(
  id: string,
  kind: string,
  a: P,
  b: P,
  height = 2.7,
  parent: string | null = null,
  bottom = -1,
) {
  const start = world(a),
    end = world(b),
    length = Math.hypot(end[0] - start[0], end[1] - start[1])
  const dx = (end[0] - start[0]) / length,
    dz = (end[1] - start[1]) / length
  return {
    identifier: id,
    category: { [kind]: {} },
    dimensions: [length, height, 0],
    polygonCorners: [],
    parentIdentifier: parent,
    curve: null,
    story: 0,
    transform: [
      dx,
      0,
      dz,
      0,
      0,
      1,
      0,
      0,
      -dz,
      0,
      dx,
      0,
      (start[0] + end[0]) / 2,
      bottom + height / 2,
      (start[1] + end[1]) / 2,
      1,
    ],
  }
}
function fixture() {
  return {
    version: 2,
    walls: polygon.map((a, i) => surface(`source-wall-${i}`, 'wall', a, polygon[(i + 1) % 4]!)),
    floors: [
      {
        identifier: 'source-floor',
        category: { floor: {} },
        dimensions: [4, 3, 0],
        polygonCorners: polygon.map((p) => [p[0], p[1], 0]),
        parentIdentifier: null,
        curve: null,
        story: 0,
        transform: [0, 0, -1, 0, 1, 0, 0, 0, 0, -1, 0, 0, 10, -1, -3, 1],
      },
    ],
    doors: [surface('source-door', 'door', [1, 0], [1.9, 0], 2.1, 'source-wall-0')],
    windows: [surface('source-window', 'window', [3, 3], [1.8, 3], 1, 'source-wall-2', 0)],
    openings: [surface('source-passage', 'opening', [0, 2], [0, 1.2], 2.2, 'source-wall-3')],
    objects: [
      {
        identifier: 'source-cabinet',
        category: { storage: {} },
        confidence: { medium: {} },
        attributes: { StorageType: 'cabinet' },
        dimensions: [0.8, 0.6, 0.4],
        story: 0,
        parentIdentifier: 'source-wall-0',
        transform: [
          Math.cos(0.4),
          0,
          -Math.sin(0.4),
          0,
          0,
          1,
          0,
          0,
          Math.sin(0.4),
          0,
          Math.cos(0.4),
          0,
          11,
          1,
          -4,
          1,
        ],
      },
    ],
    unknownFutureField: 17,
  }
}
const context = () => ({
  activeLevelId: null,
  selection: [],
  units: 'metric' as const,
  catalogVersion: 'test',
  registryVersions: captureRegistryVersions(),
})
const convert = (room: unknown = fixture()) =>
  prepareCaptureImport({
    room,
    sourceId: 'synthetic-room',
    importId: 'synthetic-import',
    context: context(),
  })

describe('RoomPlan conversion', () => {
  test('preserves asymmetric coordinates, floor datum and opening sizes as editable nodes', () => {
    const { document, report } = convert()
    const nodes = Object.values(document.nodes)
    const site = nodes.find((n) => n.type === 'site')
    if (site?.type !== 'site') throw Error('site missing')
    expect(site.polygon.points).toEqual([])
    expect(nodes.filter((n) => n.type === 'wall')).toHaveLength(4)
    expect(nodes.filter((n) => n.type === 'door')).toHaveLength(2)
    expect(nodes.filter((n) => n.type === 'window')).toHaveLength(1)
    expect(nodes.filter((n) => n.type === 'ceiling')).toHaveLength(0)
    const wall = document.nodes[report.sourceMap['source-wall-0']![0]!]
    if (wall?.type !== 'wall') throw Error('wall missing')
    expect(wall.start).toEqual([10, -3])
    expect(wall.end).toEqual([10, -7])
    expect(wall.height).toBeCloseTo(2.7)
    expect(getWallFaceLine(wall, 'a').start).toEqual({ x: 10, y: -3 })
    const zone = nodes.find((n) => n.type === 'zone')!
    expect(roomFloorElevation(document.nodes, zone.id)).toBeCloseTo(0)
    const door = document.nodes[report.sourceMap['source-door']![0]!]
    if (door?.type !== 'door') throw Error('door missing')
    expect(door.width).toBeCloseTo(0.9)
    expect(door.height).toBeCloseTo(2.1)
    expect(door.position[1]).toBeCloseTo(1.05)
    expect(door.parentId).toBe(wall.id)
    const window = document.nodes[report.sourceMap['source-window']![0]!]
    if (window?.type !== 'window') throw Error('window missing')
    expect(window.position[1]).toBeCloseTo(1.5)
    expect(report.floorDatum).toBeCloseTo(-1)
    expect(report.objectCountRetainedInSource).toBe(1)
    expect(report.objectCountImported).toBe(1)
    const object = document.nodes[report.sourceMap['source-cabinet']![0]!]
    expect(object?.type).toBe('procedural-item')
    expect(object?.parentId).toBe(nodes.find((n) => n.type === 'level')!.id)
    expect(object?.metadata.roomplan).toMatchObject({
      category: 'storage',
      confidence: 'medium',
      representation: 'category-model',
    })
    if (object?.type !== 'procedural-item') throw Error('object missing')
    expect(object.position).toEqual([11, 1.7, -4])
    expect(object.rotation[1]).toBeCloseTo(0.4)
    expect(object.supportSlabId).toBe('ground')
  })
  test('is deterministic, preserves input and leaves the live editor untouched', () => {
    const input = fixture(),
      saved = structuredClone(input),
      before = sceneDocumentOf(useScene)
    const a = convert(input),
      b = convert(input)
    expect(a).toEqual(b)
    expect(input).toEqual(saved)
    expect(sceneDocumentOf(useScene)).toEqual(before)
    input.walls.reverse()
    input.objects.reverse()
    expect(convert(input).document).toEqual(a.document)
  })
  test('survives the real scene load path and remains editable after JSON round-trip', async () => {
    const result = convert(),
      store = createSceneStore(createSceneEnvironment('RoomPlan load test'))
    const saved = JSON.parse(JSON.stringify(result.document))
    store
      .getState()
      .setScene(saved.nodes, saved.rootNodeIds, { installedPlugins: saved.installedPlugins })
    for (let i = 0; i < 6; i++) await Promise.resolve()
    const id = result.report.sourceMap['source-wall-0']![0]!
    expect(store.getState().nodes[id]?.type).toBe('wall')
    store.getState().updateNode(id as never, { height: 3 })
    expect((store.getState().nodes[id] as { height: number }).height).toBe(3)
    expect(JSON.parse(JSON.stringify(sceneDocumentOf(store))).nodes[id].height).toBe(3)
    const objectId = result.report.sourceMap['source-cabinet']![0]!
    store.getState().updateNode(objectId as never, { parameters: { width: 1.2 } })
    const object = store.getState().nodes[objectId]
    if (object?.type !== 'procedural-item') throw Error('object missing after load')
    for (const [axis, expected] of [1.2, 0.6, 0.4].entries())
      expect(evaluateRecipe(object.recipe, object.parameters).dimensions[axis]).toBeCloseTo(
        expected,
        6,
      )
    expect(
      JSON.parse(JSON.stringify(sceneDocumentOf(store))).nodes[objectId].metadata.roomplan
        .confidence,
    ).toBe('medium')
    expect(Object.values(store.getState().nodes).filter((n) => n.type === 'door')).toHaveLength(2)
  })
  test('imports every object, preserves unknown categories and allows rooms without objects', () => {
    const room = fixture()
    room.objects.push({
      ...room.objects[0]!,
      identifier: 'future-object',
      category: { robotVacuum: {} } as never,
      parentIdentifier: 'source-cabinet',
      representation: 'detected-bounds',
    })
    const result = convert(room)
    expect(result.report.objectCountImported).toBe(2)
    expect(result.report.maxObjectCornerErrorMetres).toBeLessThan(0.001)
    expect(
      Object.values(result.document.nodes).filter((n) => n.type === 'procedural-item'),
    ).toHaveLength(2)
    const id = result.report.sourceMap['future-object']![0]!
    expect(result.document.nodes[id]?.metadata.roomplan).toMatchObject({
      category: 'robotVacuum',
      parentIdentifier: 'source-cabinet',
    })
    room.objects.reverse()
    expect(convert(room).document).toEqual(result.document)
    room.objects = []
    expect(convert(room).report.objectCountImported).toBe(0)
  })
  test('imports every supported object category as a recognizable, resizable model inside its scanned bounds', () => {
    const categories = [
      'storage',
      'refrigerator',
      'stove',
      'bed',
      'sink',
      'washerDryer',
      'toilet',
      'bathtub',
      'oven',
      'dishwasher',
      'table',
      'sofa',
      'chair',
      'fireplace',
      'television',
      'stairs',
    ]
    const room = fixture()
    room.objects = categories.map((category) => ({
      ...room.objects[0]!,
      identifier: `object-${category}`,
      category: { [category]: {} } as never,
    }))
    const { document, report } = convert(room)
    expect(report.objectCountImported).toBe(categories.length)
    for (const category of categories) {
      const node = document.nodes[report.sourceMap[`object-${category}`]![0]!]
      if (node?.type !== 'procedural-item') throw Error(`Missing ${category}`)
      expect(node.metadata.roomplan).toMatchObject({
        category,
        representation: 'category-model',
        modelCatalog: 'roomplan-objects@1',
      })
      for (const dimensions of [
        [0.8, 0.6, 0.4],
        [1.2, 0.9, 0.7],
        [0.3, 0.2, 0.015],
      ]) {
        const parameters = Object.fromEntries(
          ['width', 'height', 'depth'].map((key, i) => [key, dimensions[i]!]),
        )
        const evaluated = evaluateRecipe(node.recipe, parameters)
        expect(evaluated.shapes.length).toBeGreaterThan(1)
        for (let axis = 0; axis < 3; axis++) {
          expect(evaluated.dimensions[axis]).toBeCloseTo(dimensions[axis]!, 6)
          expect(evaluated.min[axis]).toBeCloseTo(axis === 1 ? 0 : -dimensions[axis]! / 2, 6)
        }
      }
      expect(node.position).toEqual([11, 1.7, -4])
      expect(node.rotation[1]).toBeCloseTo(0.4)
      expect(node.recipe.slots.every((slot) => /^#[0-9a-f]{6}$/i.test(slot.color))).toBe(true)
      expect(decodeURIComponent(node.metadata.floorPlanUrl as string)).toContain('<svg')
    }
    expect(report.maxObjectCornerErrorMetres).toBeLessThan(0.001)
    expect(report.diagnostics.some((d) => d.code === 'object_models')).toBe(true)
  })
  test('does not invent walls where detection is incomplete', () => {
    const room = fixture()
    room.walls.pop()
    room.openings = []
    const { document, report } = convert(room)
    expect(Object.values(document.nodes).filter((n) => n.type === 'wall')).toHaveLength(3)
    expect(report.diagnostics.some((d) => d.code === 'unobserved_boundaries')).toBe(true)
  })
  test('retains a detected wall continuing beyond a floor corner without extending the floor', () => {
    for (const [corner, tip] of [
      [
        [4, 0],
        [4.126, -0.0006],
      ],
      [
        [3.9, 0],
        [4.3, 0],
      ],
    ] as [P, P][])
      for (const reverseFloor of [false, true])
        for (const reverseWall of [false, true]) {
          const room = fixture()
          if (corner[0] < 4) room.walls[0] = surface('source-wall-0', 'wall', [0, 0], corner)
          if (reverseFloor) room.floors[0]!.polygonCorners.reverse()
          const start = reverseWall ? tip : corner,
            end = reverseWall ? corner : tip
          room.walls.push(surface('source-extension', 'wall', start, end))
          const { document, report } = convert(room)
          const nodes = Object.values(document.nodes)
          expect(nodes.filter((n) => n.type === 'wall')).toHaveLength(5)
          const wall = document.nodes[report.sourceMap['source-extension']![0]!]
          if (wall?.type !== 'wall') throw Error('extension missing')
          for (const [actual, expected] of [
            [wall.start, world(start)],
            [wall.end, world(end)],
          ]) {
            expect(actual![0]).toBeCloseTo(expected![0]!, 6)
            expect(actual![1]).toBeCloseTo(expected![1]!, 6)
          }
          const face = getWallFaceLine(wall, reverseWall ? 'b' : 'a')
          expect(face.start).toEqual({ x: wall.start[0], y: wall.start[1] })
          expect(face.end).toEqual({ x: wall.end[0], y: wall.end[1] })
          const zone = nodes.find((n) => n.type === 'zone')
          if (zone?.type !== 'zone') throw Error('floor missing')
          expect(area([{ outer: zone.polygon, holes: zone.holes }])).toBeCloseTo(12, 6)
          expect(zone.polygon).toEqual(expect.arrayContaining(polygon.map(world)))
          expect(report.diagnostics).toContainEqual({
            code: 'wall_face_continuation',
            sourceId: 'source-extension',
            message: expect.any(String),
          })
          expect(report.maxWallEndpointErrorMetres).toBeLessThan(0.001)
        }
  })
  test('resolves wall sides on a small detected floor sliver', () => {
    const points: P[] = [
      [0, 0],
      [4, 0],
      [4, 3],
      [0, 3],
      [0, 0.015],
      [-0.04, 0],
    ]
    const room = fixture()
    room.floors[0]!.polygonCorners = points.map((p) => [...p, 0])
    room.walls = points.map((p, i) =>
      surface(`wall-${i}`, 'wall', p, points[(i + 1) % points.length]!),
    )
    room.doors = []
    room.windows = []
    room.openings = []
    const { document } = convert(room)
    const walls = Object.values(document.nodes).filter((n) => n.type === 'wall')
    expect(walls).toHaveLength(points.length)
    expect(walls.every((w) => w.justification === 'b')).toBe(true)
  })
  test('chooses an implicit opening host only among walls containing its complete bounds', () => {
    for (const [start, end] of [
      [
        [1.4, 0],
        [1.5, 0],
      ],
      [
        [1.00025, 0],
        [1.89975, 0],
      ],
      [
        [1.0008, 0.0008],
        [1.901, 0.0008],
      ],
    ] as [P, P][]) {
      const room = fixture()
      room.doors[0]!.parentIdentifier = null
      room.walls.push(surface('wall-fragment', 'wall', start, end))
      const { document, report } = convert(room)
      const door = document.nodes[report.sourceMap['source-door']![0]!]
      expect(door?.parentId).toBe(report.sourceMap['source-wall-0']![0])
    }
  })
  test('rejects opening projection or rotation that changes measured geometry by more than 1 mm', () => {
    for (const rotate of [false, true]) {
      const room = fixture()
      const m = room.doors[0]!.transform
      if (rotate) {
        const dx = m[0]!,
          dz = m[2]!,
          c = Math.cos(0.01),
          s = Math.sin(0.01)
        m[0] = dx * c - dz * s
        m[2] = dx * s + dz * c
        m[8] = -m[2]
        m[10] = m[0]
      } else m[12]! += 0.009
      expect(() => convert(room)).toThrow('more than 1 mm')
    }
  })
  test('reports the actual world-space opening center error within the conversion tolerance', () => {
    const room = fixture()
    room.doors[0]!.transform[12]! += 0.0005
    const { report } = convert(room)
    expect(report.maxOpeningCenterErrorMetres).toBeCloseTo(0.0005, 6)
  })
  test('checks measured surface corners as well as their bounding dimensions', () => {
    const room = fixture(),
      wall = room.walls[0]!,
      x = wall.dimensions[0]! / 2,
      y = wall.dimensions[1]! / 2
    wall.polygonCorners = [
      [-x, -y, 0],
      [x, -y, 0],
      [x + 0.0008, y + 0.0008, 0],
      [-x, y, 0],
    ] as never
    expect(() => convert(room)).toThrow('more than 1 mm')
  })
  test('serializes every source mapping including identifiers matching object prototype keys', () => {
    const room = fixture()
    room.objects[0]!.identifier = '__proto__'
    const { report, document } = convert(room)
    const sourceId = room.objects[0]!.identifier
    const id = report.sourceMap[sourceId]![0]!
    expect(document.nodes[id]?.type).toBe('procedural-item')
    expect(JSON.parse(JSON.stringify(report)).sourceMap[sourceId]).toEqual([id])
    expect(Object.hasOwn(report.sourceMap, '__proto__')).toBe(true)
  })
  test('imports unknown categories even when their names match object prototype keys', () => {
    for (const category of ['constructor', 'toString']) {
      const room = fixture()
      room.objects[0]!.category = { [category]: {} } as never
      const { document, report } = convert(room)
      const item = document.nodes[report.sourceMap['source-cabinet']![0]!]
      expect(item?.type).toBe('procedural-item')
      expect(item?.metadata.roomplan).toMatchObject({ category })
    }
  })
  test('transforms floor-local XY corners onto world XZ', () => {
    const floor = decodeRoomPlan(fixture()).surfaces.find((s) => s.kind === 'floor')!
    expect(roomPlanWorldPoint(floor, [4, 3, 0])).toEqual([13, -1, -7])
  })
  test('refuses walls without an identifiable floor side', () => {
    for (const [start, end] of [
      [
        [4.1, 0],
        [4.3, 0],
      ],
      [
        [1, 1],
        [3, 1],
      ],
      [
        [0, 0],
        [3, 0.03],
      ],
    ] as [P, P][]) {
      const room = fixture()
      room.walls.push(surface('ambiguous-wall', 'wall', start, end))
      expect(() => convert(room)).toThrow(
        'Cannot establish which observed wall face bounds this floor.',
      )
    }
  })
  for (const [label, change] of [
    [
      'slightly tilted wall',
      (r: ReturnType<typeof fixture>) => {
        const m = r.walls[0]!.transform,
          c = Math.cos(0.01),
          s = Math.sin(0.01)
        const x = m.slice(0, 3)
        for (let i = 0; i < 3; i++) {
          const y = i === 1 ? 1 : 0
          m[i] = x[i]! * c + y * s
          m[i + 4] = -x[i]! * s + y * c
        }
      },
    ],
    [
      'degenerate rectangular surface corners',
      (r: ReturnType<typeof fixture>) => {
        const w = r.walls[0]!
        w.polygonCorners = Array.from({ length: 4 }, () => [
          w.dimensions[0]! / 2,
          w.dimensions[1]! / 2,
          0,
        ]) as never
      },
    ],
    [
      'crossed rectangular surface perimeter',
      (r: ReturnType<typeof fixture>) => {
        const w = r.walls[0]!,
          x = w.dimensions[0]! / 2,
          y = w.dimensions[1]! / 2
        w.polygonCorners = [
          [-x, -y, 0],
          [x, y, 0],
          [-x, y, 0],
          [x, -y, 0],
        ] as never
      },
    ],
    [
      'non-finite geometry',
      (r: any) => {
        r.walls[0].transform[12] = NaN
      },
    ],
    [
      'scaled matrix',
      (r: any) => {
        r.walls[0].transform[0] = 2
      },
    ],
    [
      'unsupported version',
      (r: any) => {
        r.version = 99
      },
    ],
    [
      'curved wall',
      (r: any) => {
        r.walls[0].curve = { radius: 2 }
      },
    ],
    [
      'missing floor',
      (r: any) => {
        r.floors = []
      },
    ],
    [
      'duplicate identifiers',
      (r: any) => {
        r.walls[1].identifier = r.walls[0].identifier
      },
    ],
    [
      'malformed object geometry',
      (r: any) => {
        r.objects[0].dimensions[0] = -1
      },
    ],
    [
      'non-finite object matrix',
      (r: any) => {
        r.objects[0].transform[12] = Infinity
      },
    ],
    [
      'duplicate object identifier',
      (r: any) => {
        r.objects[0].identifier = r.walls[0].identifier
      },
    ],
    [
      'multiple object storeys',
      (r: any) => {
        r.objects[0].story = 1
      },
    ],
    [
      'tilted object',
      (r: any) => {
        r.objects[0].transform = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 11, 1, -4, 1]
      },
    ],
    [
      'unknown parent',
      (r: any) => {
        r.doors[0].parentIdentifier = 'unknown'
      },
    ],
    [
      'opening requiring resize',
      (r: any) => {
        r.doors[0].dimensions[0] = 5
      },
    ],
    [
      'nonrectangular wall',
      (r: any) => {
        r.walls[0].polygonCorners = [
          [0, 0, 0],
          [1, 1, 0],
          [2, 0, 0],
        ]
      },
    ],
    [
      'multiple storeys',
      (r: any) => {
        r.walls[0].story = 1
      },
    ],
  ] as const)
    test(`refuses ${label} rather than emitting partial scene`, () => {
      const room = fixture()
      change(room)
      expect(() => convert(room)).toThrow()
    })
})
