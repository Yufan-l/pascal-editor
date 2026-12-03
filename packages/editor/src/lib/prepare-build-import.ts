import { type ValidateBuildJsonResult, validateBuildJson } from '@pascal-app/core'

const failure = (code: string, message: string): ValidateBuildJsonResult => ({
  ok: false,
  parsed: null,
  stats: { total: 0, byType: {}, pluginTypes: {}, unknownTypes: {}, floorAreaM2: 0 },
  errors: [{ severity: 'error', code, message }],
  warnings: [],
  schemaIssues: [],
  schemaIssueCount: 0,
})
/** Load Build review accepts Pascal scenes or one native processed RoomPlan JSON file. */
export async function prepareBuildImport(text: string): Promise<ValidateBuildJsonResult> {
  if (new TextEncoder().encode(text).length > 32 * 1024 * 1024)
    return failure('file_too_large', 'File exceeds the 32 MB import limit.')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return failure('invalid_json', 'File could not be parsed as JSON.')
  }
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    'walls' in parsed &&
    'version' in parsed &&
    !('nodes' in parsed)
  ) {
    try {
      const { prepareCaptureImport, roomPlanSourceId, captureRegistryVersions } = await import(
        '@pascal-app/core/capture-import'
      )
      const sourceId = roomPlanSourceId(text)
      const converted = prepareCaptureImport({
        room: parsed,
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
      const result = validateBuildJson(converted.document)
      result.warnings.push(
        ...converted.report.diagnostics.map((d) => ({
          severity: 'warning' as const,
          code: d.code,
          message: d.message,
        })),
      )
      return result
    } catch (error) {
      return failure(
        'roomplan_conversion_failed',
        error instanceof Error ? error.message : 'RoomPlan conversion failed.',
      )
    }
  }
  return validateBuildJson(parsed)
}
