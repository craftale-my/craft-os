import { supabase } from '../../shared/lib/supabase'

/**
 * Pictures in articles. The stored HTML never holds a URL: an image is
 * `<img data-path="…">`, a path in the private bucket. Reading signs each path
 * and adds `src`; saving takes `src` off again. A signed URL saved into an
 * article would stop working a day later.
 */
export const HANDBOOK_IMAGES_BUCKET = 'handbook-images'
const SIGNED_FOR_SECONDS = 24 * 60 * 60
const MAX_EDGE = 1600

const IMG_TAG = /<img\b[^>]*>/gi
const DATA_PATH = /\bdata-path="([^"]*)"/i
const SRC_ATTR = /\s+src="[^"]*"/gi

const unescape = (s: string) => s.replace(/&amp;/g, '&')
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Every picture path the HTML refers to, once each. */
export function imagePaths(html: string): string[] {
  const paths = new Set<string>()
  for (const tag of html.match(IMG_TAG) ?? []) {
    const path = tag.match(DATA_PATH)?.[1]
    if (path) paths.add(unescape(path))
  }
  return [...paths]
}

/** Stored form: no `src` on any image. */
export function stripImageUrls(html: string): string {
  return html.replace(IMG_TAG, tag => tag.replace(SRC_ATTR, ''))
}

/** Display form: `src` set from `urls` for each image whose path has one. */
export function addImageUrls(html: string, urls: Record<string, string>): string {
  return stripImageUrls(html).replace(IMG_TAG, tag => {
    const path = tag.match(DATA_PATH)?.[1]
    const url = path ? urls[unescape(path)] : undefined
    return url ? tag.replace(/^<img\b/i, `<img src="${escapeAttr(url)}"`) : tag
  })
}

/** Signs every picture in the given bodies with one request. A failure leaves the pictures blank, not the article. */
export async function signImages(bodies: string[]): Promise<string[]> {
  const paths = [...new Set(bodies.flatMap(imagePaths))]
  if (paths.length === 0) return bodies
  const { data, error } = await supabase.storage.from(HANDBOOK_IMAGES_BUCKET).createSignedUrls(paths, SIGNED_FOR_SECONDS)
  if (error || !data) return bodies
  const urls: Record<string, string> = {}
  for (const d of data) if (d.path && d.signedUrl) urls[d.path] = d.signedUrl
  return bodies.map(b => addImageUrls(b, urls))
}

/** Phone photos are several MB; the page needs 1600 px at most. Re-encoded as JPEG on white. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no blob'))), 'image/jpeg', 0.85))
}

export type UploadResult = { ok: true; path: string; url: string } | { ok: false; reason: string }

export async function uploadImage(file: File): Promise<UploadResult> {
  if (!file.type.startsWith('image/')) return { ok: false, reason: 'Choose an image file.' }
  let blob: Blob
  try {
    blob = await shrink(file)
  } catch {
    return { ok: false, reason: "This image couldn't be read. Try a JPEG or PNG." }
  }
  const path = `${crypto.randomUUID()}.jpg`
  const bucket = supabase.storage.from(HANDBOOK_IMAGES_BUCKET)
  const { error } = await bucket.upload(path, blob, { contentType: 'image/jpeg' })
  if (error) return { ok: false, reason: "Couldn't upload the image. Try again." }
  const { data, error: signError } = await bucket.createSignedUrl(path, SIGNED_FOR_SECONDS)
  if (signError || !data) return { ok: false, reason: "Couldn't upload the image. Try again." }
  return { ok: true, path, url: data.signedUrl }
}
