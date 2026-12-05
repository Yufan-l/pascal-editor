import { expect, test } from 'bun:test'
import { createI18n, defaultI18n } from '@pascal-app/core'
import { bundledLocaleFor, loadBundledLocale } from '@pascal-app/editor/locales/load'

test('loads Simplified Chinese aliases once without changing locale selection', async () => {
  const locale = defaultI18n.getLocale()
  const loading = loadBundledLocale('zh-CN')
  expect(loadBundledLocale('zh-Hans-CN')).toBe(loading)
  await loading
  const i18n = createI18n({ locale: 'en' })
  const other = createI18n({ locale: 'en' })
  const label = () => i18n._({ id: 'viewer.display.title', message: 'Display settings' })
  try {
    expect(label()).toBe('Display settings')
    i18n.setLocale('zh-CN')
    expect(label()).toBe('显示设置')
    i18n.setLocale('en')
    expect(label()).toBe('Display settings')
    expect(other.getLocale()).toBe('en')
    expect(defaultI18n.getLocale()).toBe(locale)
    expect(loadBundledLocale('zh-CN')).toBe(loading)
  } finally {
    i18n.destroy()
    other.destroy()
  }
})

test('keeps the other bundled packs and respects script-specific fallback', async () => {
  for (const locale of ['fr-CA', 'es-MX', 'ja-JP']) {
    expect(bundledLocaleFor(locale)).toBe(locale.slice(0, 2))
    await loadBundledLocale(locale)
  }
  expect(bundledLocaleFor('en-XA')).toBe('en')
  for (const locale of ['zh-TW', 'zh-Hant', 'zh-Hant-CN', 'not_a_locale']) {
    expect(bundledLocaleFor(locale)).toBeUndefined()
    await loadBundledLocale(locale)
  }
})
