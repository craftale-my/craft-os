import { describe, it, expect, vi } from 'vitest'

vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))

import { addImageUrls, imagePaths, stripImageUrls } from './images'

const stored = '<p>Pull the pin.</p><img data-path="seed/a.png" alt="Step 1"><img data-path="b.jpg">'

describe('handbook pictures', () => {
  it('lists each picture path once', () => {
    expect(imagePaths(stored + '<img data-path="b.jpg">')).toEqual(['seed/a.png', 'b.jpg'])
    expect(imagePaths('<p>No pictures</p>')).toEqual([])
  })

  it('adds a signed URL to the pictures it has one for', () => {
    const shown = addImageUrls(stored, { 'seed/a.png': 'https://x.test/a?token=1&v=2' })
    expect(shown).toContain('<img src="https://x.test/a?token=1&amp;v=2" data-path="seed/a.png" alt="Step 1">')
    expect(shown).toContain('<img data-path="b.jpg">')
  })

  it('saving takes every URL off again, so a round trip gives back what was stored', () => {
    const shown = addImageUrls(stored, { 'seed/a.png': 'https://x.test/a', 'b.jpg': 'https://x.test/b' })
    expect(stripImageUrls(shown)).toBe(stored)
  })

  it('signing twice does not stack two src attributes', () => {
    const once = addImageUrls(stored, { 'b.jpg': 'https://x.test/old' })
    const twice = addImageUrls(once, { 'b.jpg': 'https://x.test/new' })
    expect(twice.match(/src=/g)).toHaveLength(1)
    expect(twice).toContain('https://x.test/new')
  })
})
