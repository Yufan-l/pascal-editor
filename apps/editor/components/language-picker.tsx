'use client'

import { usePascalI18n } from '@pascal-app/core'
import {
  bundledLocaleFor,
  bundledLocaleIds,
  loadBundledLocale,
} from '@pascal-app/editor/locales/load'
import { Languages } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { PASCAL_LOCALE_COOKIE, uiLocaleUrl } from '@/lib/ui-locale'

function localeName(locale: string): string {
  return (
    new Intl.DisplayNames([locale], { type: 'language' }).of(
      locale === 'zh-CN' ? 'zh-Hans' : locale,
    ) ?? locale
  )
}

export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const i18n = usePascalI18n()
  const router = useRouter()
  const id = useId()
  const generation = useRef(0)
  const [pending, setPending] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const label = i18n._({ id: 'app.languagePicker.language', message: 'Language' })

  // biome-ignore lint/correctness/useExhaustiveDependencies: a replaced scope must cancel its pending selection
  useEffect(() => {
    setPending(null)
    setFailed(null)
    return () => {
      generation.current++
    }
  }, [i18n])

  const changeLocale = async (locale: string) => {
    const request = ++generation.current
    setPending(locale)
    setFailed(null)
    try {
      await loadBundledLocale(locale)
      if (request !== generation.current) return
      i18n.setLocale(locale)
      document.documentElement.lang = locale
      document.cookie = `${PASCAL_LOCALE_COOKIE}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`
      window.history.replaceState(null, '', uiLocaleUrl(window.location.href, locale))
      setPending(null)
      // Refresh server-owned page copy, but never re-fetch an open editor's scene.
      if (!/^\/(?:project|scene)\//.test(window.location.pathname)) router.refresh()
    } catch {
      if (request !== generation.current) return
      setPending(null)
      setFailed(locale)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex min-w-0 items-center gap-2 text-sm" htmlFor={id}>
        <Languages aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className={compact ? 'sr-only' : 'text-muted-foreground'}>{label}</span>
        <select
          aria-busy={pending !== null}
          aria-label={label}
          className="min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-foreground text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          id={id}
          onChange={(event) => void changeLocale(event.target.value)}
          value={pending ?? bundledLocaleFor(i18n.getLocale()) ?? 'en'}
        >
          {bundledLocaleIds.map((locale) => (
            <option key={locale} value={locale}>
              {localeName(locale)}
            </option>
          ))}
        </select>
      </label>
      {pending && (
        <span className={compact ? 'sr-only' : 'text-muted-foreground text-xs'} role="status">
          {i18n._({ id: 'app.languagePicker.loading', message: 'Loading language…' })}
        </span>
      )}
      {failed && (
        <div className="flex items-center gap-2 text-destructive text-xs" role="alert">
          <span>
            {i18n._({ id: 'app.languagePicker.failed', message: 'Could not load the language.' })}
          </span>
          <button className="underline" onClick={() => void changeLocale(failed)} type="button">
            {i18n._({ id: 'app.languagePicker.retry', message: 'Retry' })}
          </button>
        </div>
      )}
    </div>
  )
}
