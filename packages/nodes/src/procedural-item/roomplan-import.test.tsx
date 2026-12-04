import { expect, test } from 'bun:test'
import { loadPlugin, nodeRegistry, sceneRegistry, useScene } from '@pascal-app/core'
import { captureRegistryVersions, prepareCaptureImport } from '@pascal-app/core/capture-import'
import { renderPlugin } from '@pascal-app/nodes/render'
import { FloorElevationSystem } from '@pascal-app/viewer'
import { create } from '@react-three/test-renderer'
import { Box3, Matrix4, Mesh, Vector3 } from 'three'

globalThis.requestAnimationFrame ??= () => 0
globalThis.cancelAnimationFrame ??= () => {}

const points = [
  [0, 0],
  [4, 0],
  [4, 3],
  [0, 3],
]
const yaw = 0.63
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
  'storage',
]
const source = {
  version: 2,
  walls: points.map((a, i) => {
    const b = points[(i + 1) % 4]!,
      length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!),
      x = (b[0]! - a[0]!) / length,
      z = (b[1]! - a[1]!) / length
    return {
      identifier: `wall-${i}`,
      category: { wall: {} },
      dimensions: [length, 3, 0],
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
        -0.5,
        (a[1]! + b[1]!) / 2,
        1,
      ],
    }
  }),
  floors: [
    {
      identifier: 'floor',
      category: { floor: {} },
      dimensions: [4, 3, 0],
      polygonCorners: points.map((p) => [...p, 0]),
      transform: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, -2, 0, 1],
    },
  ],
  doors: [],
  windows: [],
  openings: [],
  objects: categories.map((category, i) => ({
    identifier: `object-${i}`,
    category: { [category]: {} },
    confidence: { low: {} },
    attributes: { StorageType: 'cabinet' },
    dimensions: [0.8, 0.6, 0.35],
    transform: [
      Math.cos(yaw),
      0,
      -Math.sin(yaw),
      0,
      0,
      1,
      0,
      0,
      Math.sin(yaw),
      0,
      Math.cos(yaw),
      0,
      1 + i,
      -1.7 + (i === categories.length - 1 ? 1.8 : 0),
      1.5,
      1,
    ],
  })),
}

test('RoomPlan category models fit their source frames in 3D and rotated plan symbols, including raised cabinets', async () => {
  const previous = useScene.getState(),
    restore = nodeRegistry._snapshot()
  await loadPlugin(renderPlugin)
  const converted = prepareCaptureImport({
    room: source,
    sourceId: 'render-fixture',
    importId: 'render-fixture',
    context: {
      activeLevelId: null,
      selection: [],
      units: 'metric',
      catalogVersion: 'test',
      registryVersions: captureRegistryVersions(),
    },
  })
  const objects = source.objects.map(
    (object) => converted.document.nodes[converted.report.sourceMap[object.identifier]![0]!],
  )
  useScene.setState({
    nodes: converted.document.nodes,
    rootNodeIds: converted.document.rootNodeIds,
    installedPlugins: ['pascal:core'],
  })
  const rendererSource = nodeRegistry.get('procedural-item')!.renderer!
  if (rendererSource.kind !== 'parametric') throw Error('Missing object renderer')
  const ObjectRenderer = (await rendererSource.module()).default
  const renderer = await create(
    <>
      {objects.map((node) => (
        <ObjectRenderer key={node!.id} node={node!} />
      ))}
      <FloorElevationSystem />
    </>,
  )
  try {
    await renderer.advanceFrames(2, 1 / 60)
    for (const [i, raw] of source.objects.entries()) {
      const node = objects[i]!
      const root = sceneRegistry.nodes.get(node.id)
      expect(root).toBeDefined()
      const matrix = new Matrix4().fromArray(raw.transform)
      const corners = [-1, 1].flatMap((x) =>
        [-1, 1].flatMap((y) =>
          [-1, 1].map((z) => {
            const p = new Vector3(
              (x * raw.dimensions[0]!) / 2,
              (y * raw.dimensions[1]!) / 2,
              (z * raw.dimensions[2]!) / 2,
            ).applyMatrix4(matrix)
            p.y += 2
            return p
          }),
        ),
      )
      matrix.setPosition(new Vector3().setFromMatrixPosition(matrix).add(new Vector3(0, 2, 0)))
      const inverse = matrix.invert(),
        actual = new Box3()
      let vertices = 0
      root!.updateMatrixWorld(true)
      root!.traverse((object) => {
        if (!(object instanceof Mesh)) return
        const position = object.geometry.getAttribute('position')
        vertices += position.count
        for (let vertex = 0; vertex < position.count; vertex++)
          actual.expandByPoint(
            new Vector3()
              .fromBufferAttribute(position, vertex)
              .applyMatrix4(object.matrixWorld)
              .applyMatrix4(inverse),
          )
      })
      expect(vertices).toBeGreaterThan(36)
      for (const [axis, dimension] of ['x', 'y', 'z'].entries()) {
        expect(actual.min[dimension as 'x' | 'y' | 'z']).toBeCloseTo(-raw.dimensions[axis]! / 2, 5)
        expect(actual.max[dimension as 'x' | 'y' | 'z']).toBeCloseTo(raw.dimensions[axis]! / 2, 5)
      }
      const glyph = nodeRegistry.get(node.type)!.floorplan!(node, {
        resolve: (id) => converted.document.nodes[id],
        parent: converted.document.nodes[node.parentId!],
        children: [],
        siblings: [],
      })
      expect(glyph?.kind).toBe('group')
      if (glyph?.kind !== 'group') throw Error('Missing plan object')
      const outline = glyph.children.find((g) => g.kind === 'polygon')
      const image = glyph.children.find((g) => g.kind === 'image')
      if (outline?.kind !== 'polygon' || image?.kind !== 'image') throw Error('Missing plan symbol')
      expect(image.url).toStartWith('data:image/svg+xml,')
      expect(image.rotation).toBeCloseTo(-yaw)
      expect(image.width).toBeCloseTo(0.8)
      expect(image.height).toBeCloseTo(0.35)
      const sourceCorner = corners[0]!
      expect(outline.points[0]![0]).toBeCloseTo(sourceCorner.x)
      expect(outline.points[0]![1]).toBeCloseTo(sourceCorner.z)
    }
    expect(converted.report.maxObjectCornerErrorMetres).toBeLessThan(0.001)
  } finally {
    await renderer.unmount()
    useScene.setState(previous, true)
    restore()
  }
})
