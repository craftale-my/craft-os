/** Item photos: resize in the browser, upload to the public item-images bucket, point the
 *  item at the new file, then delete the file it replaced. Still pictures only. The resize
 *  and the input rules are the menu photos' (pos/menu/photo.ts, photoResize.ts). */
import { supabase } from '../../shared/lib/supabase'
import { photoInputProblem, versionedPhotoUrl, type PhotoMime } from '../pos/menu/photo'
import { resizePhoto } from '../pos/menu/photoResize'

export const ITEM_PHOTO_BUCKET = 'item-images'

export interface ItemPhoto {
  image_path: string | null
  image_updated_at: string | null
}

/** items/<item id>/<random>.webp|.jpg — the only shape the items table accepts. */
export function itemPhotoPath(itemId: string, mime: PhotoMime, random: string): string {
  const name = random.replace(/[^A-Za-z0-9]/g, '').slice(0, 64)
  if (name.length < 8) throw new Error('A photo name needs at least 8 letters or digits')
  return `items/${itemId}/${name}.${mime === 'image/jpeg' ? 'jpg' : 'webp'}`
}

/** The public URL of an item's photo, versioned by when it was set; null when it has none. */
export function itemPhotoUrl(item: ItemPhoto): string | null {
  if (!item.image_path) return null
  const url = supabase.storage.from(ITEM_PHOTO_BUCKET).getPublicUrl(item.image_path).data.publicUrl
  return versionedPhotoUrl(url, item.image_updated_at)
}

/** Points the item at `path` (null = no photo). Returns the new photo fields. */
async function setItemImage(itemId: string, path: string | null): Promise<ItemPhoto> {
  const next: ItemPhoto = { image_path: path, image_updated_at: path ? new Date().toISOString() : null }
  const { data, error } = await supabase.from('items').update(next).eq('id', itemId).select('id')
  if (error) throw new Error(`Could not save the photo: ${error.message}`)
  // No row back = the update was not allowed (only Manage Procurement may edit items).
  if (!data || data.length === 0) throw new Error('You are not allowed to change this item\'s photo')
  return next
}

/** Resizes and uploads the file and makes it the item's photo. The file it replaces is
 *  deleted last; if only that clean-up fails the photo is still saved (a stray file is harmless). */
export async function uploadItemPhoto(itemId: string, oldPath: string | null, file: Blob): Promise<ItemPhoto> {
  const problem = photoInputProblem(file)
  if (problem) throw new Error(problem)
  const { blob, mime } = await resizePhoto(file)
  const path = itemPhotoPath(itemId, mime, crypto.randomUUID())
  const bucket = supabase.storage.from(ITEM_PHOTO_BUCKET)
  const up = await bucket.upload(path, blob, { contentType: mime, cacheControl: '31536000', upsert: false })
  if (up.error) throw new Error(`Upload failed: ${up.error.message}`)
  let next: ItemPhoto
  try {
    next = await setItemImage(itemId, path)
  } catch (e) {
    // The item keeps its old photo. The bucket refuses to delete a file an item points at,
    // so this is safe even if the update did land and only its answer was lost.
    await bucket.remove([path])
    throw e
  }
  if (oldPath && oldPath !== path) await bucket.remove([oldPath])
  return next
}

/** Takes the photo off the item, then deletes its file. */
export async function removeItemPhoto(itemId: string, oldPath: string | null): Promise<ItemPhoto> {
  const next = await setItemImage(itemId, null)
  if (oldPath) await supabase.storage.from(ITEM_PHOTO_BUCKET).remove([oldPath])
  return next
}
