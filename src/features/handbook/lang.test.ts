import { describe, it, expect } from 'vitest'
import { defaultLang, hasLang, shownLang, titleIn } from './lang'

const both = { title_zh: '请假规则', title_en: 'Leave rules' }
const zhOnly = { title_zh: '请假规则', title_en: '' }
const enOnly = { title_zh: '', title_en: 'Leave rules' }

describe('article languages', () => {
  it('a language exists once it has a title', () => {
    expect(hasLang(both, 'zh')).toBe(true)
    expect(hasLang(zhOnly, 'en')).toBe(false)
  })

  it('shows the language asked for when the article has it', () => {
    expect(shownLang(both, 'en')).toBe('en')
    expect(titleIn(both, 'zh')).toBe('请假规则')
  })

  it('falls back to the other language when the one asked for is missing', () => {
    expect(shownLang(zhOnly, 'en')).toBe('zh')
    expect(titleIn(zhOnly, 'en')).toBe('请假规则')
    expect(titleIn(enOnly, 'zh')).toBe('Leave rules')
  })

  it('starts in Chinese on a Chinese device and English anywhere else', () => {
    expect(defaultLang('zh-CN')).toBe('zh')
    expect(defaultLang('ZH-TW')).toBe('zh')
    expect(defaultLang('en-MY')).toBe('en')
    expect(defaultLang('my')).toBe('en')
    expect(defaultLang(undefined)).toBe('en')
  })
})
