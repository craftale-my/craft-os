import { useState } from 'react'

export type Lang = 'zh' | 'en'

export const LANGS: Lang[] = ['zh', 'en']
export const LANG_LABELS: Record<Lang, string> = { zh: '中文', en: 'English' }

type Titles = { title_zh: string; title_en: string }

export function otherLang(lang: Lang): Lang {
  return lang === 'zh' ? 'en' : 'zh'
}

/** A language exists for an article once it has a title in it. */
export function hasLang(a: Titles, lang: Lang): boolean {
  return a[`title_${lang}`] !== ''
}

/** The language to show: the one asked for when the article has it, otherwise the other one. */
export function shownLang(a: Titles, want: Lang): Lang {
  return hasLang(a, want) ? want : otherLang(want)
}

export function titleIn(a: Titles, want: Lang): string {
  return a[`title_${shownLang(a, want)}`]
}

/** First visit: Chinese for a Chinese-language device, English for everyone else. */
export function defaultLang(deviceLanguage: string | undefined): Lang {
  return deviceLanguage?.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

const KEY = 'handbook-lang'

function readLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'zh' || saved === 'en') return saved
  } catch { /* private window: fall through to the device language */ }
  return defaultLang(typeof navigator === 'undefined' ? undefined : navigator.language)
}

/** The reader's Handbook language, remembered on this device. */
export function useHandbookLang(): [Lang, (lang: Lang) => void] {
  const [lang, setLang] = useState<Lang>(readLang)
  return [lang, next => {
    setLang(next)
    try { localStorage.setItem(KEY, next) } catch { /* not remembered; still switches */ }
  }]
}
