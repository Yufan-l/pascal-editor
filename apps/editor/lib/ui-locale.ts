export const PASCAL_LOCALE_HEADER = 'x-pascal-locale'
export const PASCAL_LOCALE_COOKIE = 'pascal-locale'

export function resolveUiLocale(value: string | null | undefined, saved?: string | null): string {
  for (const candidate of [value, saved]) {
    if (!candidate?.trim()) continue
    try {
      return Intl.getCanonicalLocales(candidate.trim())[0] ?? 'en'
    } catch {
      // Ignore a malformed URL or cookie and try the next preference.
    }
  }
  return 'en'
}

export function uiLocaleUrl(href: string, locale: string): string {
  const url = new URL(href)
  if (url.searchParams.has('lang')) url.searchParams.set('lang', locale)
  return `${url.pathname}${url.search}${url.hash}`
}
