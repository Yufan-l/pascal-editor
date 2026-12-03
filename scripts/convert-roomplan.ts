import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loadPlugin } from '@pascal-app/core'
import {
  captureRegistryVersions,
  prepareCaptureImport,
  RoomPlanInputError,
  roomPlanSourceId,
} from '@pascal-app/core/capture-import'
import { renderPlugin } from '@pascal-app/nodes/render'

const [source, output, ...rest] = process.argv.slice(2)
if (!source || !output || rest.length) {
  console.error('Usage: bun scripts/convert-roomplan.ts <native-room.json> <new-output-directory>')
  process.exit(2)
}
try {
  const path = resolve(source)
  if ((await stat(path)).size > 32 * 1024 * 1024)
    throw Error('Room JSON exceeds the 32 MB input limit.')
  const text = await readFile(path, 'utf8')
  const sourceId = roomPlanSourceId(text)
  await loadPlugin(renderPlugin)
  const result = prepareCaptureImport({
    room: JSON.parse(text),
    sourceId,
    importId: `roomplan:${sourceId}`,
    context: {
      activeLevelId: null,
      selection: [],
      units: 'metric',
      catalogVersion: 'local',
      registryVersions: captureRegistryVersions(),
    },
  })
  const directory = resolve(output)
  // Refuse an existing directory, so running the converter never overwrites a person's edits.
  await mkdir(directory)
  await writeFile(resolve(directory, 'source-room.json'), text, { flag: 'wx' })
  await writeFile(
    resolve(directory, 'room.pascal.json'),
    `${JSON.stringify(result.document, null, 2)}\n`,
    { flag: 'wx' },
  )
  await writeFile(
    resolve(directory, 'import-report.json'),
    `${JSON.stringify({ fingerprint: result.fingerprint, ...result.report }, null, 2)}\n`,
    { flag: 'wx' },
  )
  console.log(
    JSON.stringify(
      {
        ok: true,
        scene: resolve(directory, 'room.pascal.json'),
        report: resolve(directory, 'import-report.json'),
        diagnostics: result.report.diagnostics,
      },
      null,
      2,
    ),
  )
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      code: error instanceof RoomPlanInputError ? error.code : 'conversion_failed',
      message: error instanceof Error ? error.message : String(error),
    }),
  )
  process.exitCode = 1
}
