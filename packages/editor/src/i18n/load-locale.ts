import { registerCompiledMessages } from '@pascal-app/core'
import type { BundledLocale } from './locales'

const loaders = {
  en: () => import('./locales/en/messages'),
  'zh-CN': () => import('./locales/zh-CN/messages'),
  fr: () => import('./locales/fr/messages'),
  es: () => import('./locales/es/messages'),
  ja: () => import('./locales/ja/messages'),
} satisfies Record<BundledLocale, () => Promise<{ messages: Record<string, unknown> }>>

export const bundledLocaleIds: readonly BundledLocale[] = Object.freeze(
  Object.keys(loaders) as BundledLocale[],
)

const catalogLoads = new Map<BundledLocale, Promise<void>>()
const ready = Promise.resolve()

/** Find the bundled fallback without mapping Traditional Chinese to Simplified Chinese. */
export function bundledLocaleFor(locale: string): BundledLocale | undefined {
  try {
    const parsed = new Intl.Locale(locale)
    if (parsed.language === 'zh') {
      return parsed.script === 'Hans' || (!parsed.script && parsed.region === 'CN')
        ? 'zh-CN'
        : undefined
    }
    return Object.hasOwn(loaders, parsed.language) ? (parsed.language as BundledLocale) : undefined
  } catch {
    return undefined
  }
}

/** Load and register one compiled catalog; locale selection stays with the caller's scope. */
export function loadBundledLocale(locale: string): Promise<void> {
  const bundled = bundledLocaleFor(locale)
  if (!bundled) return ready
  const existing = catalogLoads.get(bundled)
  if (existing) return existing

  const loading = loaders[bundled]()
    .then(({ messages }) => registerCompiledMessages(bundled, '', messages))
    .catch((error: unknown) => {
      catalogLoads.delete(bundled)
      throw error
    })
  catalogLoads.set(bundled, loading)
  return loading
}
