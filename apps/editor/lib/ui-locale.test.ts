import { expect, test } from 'bun:test'
import { resolveUiLocale, uiLocaleUrl } from './ui-locale'

test('uses an explicit locale before the saved preference and ignores invalid values', () => {
  expect(resolveUiLocale('en', 'zh-CN')).toBe('en')
  expect(resolveUiLocale(undefined, 'zh-CN')).toBe('zh-CN')
  expect(resolveUiLocale('', 'fr')).toBe('fr')
  expect(resolveUiLocale('not_a_locale', 'ja')).toBe('ja')
  expect(resolveUiLocale(null, 'invalid_locale')).toBe('en')
})

test('updates explicit locale links while preserving editor query flags and hash', () => {
  expect(
    uiLocaleUrl('https://pascal.example/project/abc?lang=en&disable=postFx#wall', 'zh-CN'),
  ).toBe('/project/abc?lang=zh-CN&disable=postFx#wall')
  expect(uiLocaleUrl('https://pascal.example/project/abc?disable=postFx', 'zh-CN')).toBe(
    '/project/abc?disable=postFx',
  )
})
