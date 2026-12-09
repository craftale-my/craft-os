// Files attached to a draft (a supplier's bill as a photo or PDF). They stay in Craft OS: AutoCount's API takes no attachments.
// Named attachmentsApi, not attachments: next to Attachments.tsx that name collides on a case-insensitive disk.
import { supabase } from '../../shared/lib/supabase'

export interface Attachment {
  id: string
  draft_id: string
  path: string
  file_name: string
  mime_type: string
  size_bytes: number
  created_at: string
}

export const ATTACH_MAX_BYTES = 10 * 1024 * 1024
export const ATTACH_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']

const BUCKET = 'ac-attachments'
const COLUMNS = 'id, draft_id, path, file_name, mime_type, size_bytes, created_at'
const TYPE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' }
const EXT_TYPE: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf' }

// Browsers often give an iPhone's HEIC photo no type at all (or octet-stream), so the file name decides then.
function typeOf(file: File): string {
  const t = file.type.toLowerCase()
  if (t === 'image/heif') return 'image/heic'
  if (t && t !== 'application/octet-stream') return t
  return EXT_TYPE[/\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase() ?? ''] ?? ''
}

/** Why a file cannot be attached, or null when it can. The bucket enforces the same limits. */
export function fileProblem(file: File): string | null {
  if (!ATTACH_TYPES.includes(typeOf(file))) return `${file.name} is not a photo or PDF`
  if (file.size > ATTACH_MAX_BYTES) return `${file.name} is over 10 MB`
  return null
}

export async function fetchAttachments(draftId: string): Promise<Attachment[]> {
  const { data, error } = await supabase.from('ac_attachments').select(COLUMNS).eq('draft_id', draftId).order('created_at')
  if (error) throw new Error(`Loading files failed: ${error.message}`)
  return (data ?? []) as unknown as Attachment[]
}

/** Upload the object, then record it; an object whose record fails is removed again so nothing is left unlisted. */
export async function uploadAttachment(draftId: string, file: File): Promise<Attachment> {
  const mime = typeOf(file)
  // Lower case: the bucket's policy compares the folder with the draft's id as the database writes it.
  const path = `${draftId.toLowerCase()}/${crypto.randomUUID()}.${TYPE_EXT[mime] ?? 'bin'}`
  const bucket = supabase.storage.from(BUCKET)
  const up = await bucket.upload(path, file, { contentType: mime })
  if (up.error) throw new Error(`Uploading ${file.name} failed: ${up.error.message}`)
  const { data, error } = await supabase.from('ac_attachments')
    .insert({ draft_id: draftId, path, file_name: file.name, mime_type: mime, size_bytes: file.size }).select(COLUMNS).single()
  if (error) {
    await bucket.remove([path])
    throw new Error(`Saving ${file.name} failed: ${error.message}`)
  }
  return data as unknown as Attachment
}

/** Record first: if it may not be deleted (the draft is frozen), the object must stay too. */
export async function removeAttachment(a: Attachment): Promise<void> {
  const { error } = await supabase.from('ac_attachments').delete().eq('id', a.id)
  if (error) throw new Error(`Removing ${a.file_name} failed: ${error.message}`)
  const gone = await supabase.storage.from(BUCKET).remove([a.path])
  if (gone.error) console.error(`[accounts] attachment object not removed: ${a.path}`, gone.error.message)
}

/** A link to the private file that works for one minute. */
export async function attachmentUrl(a: Attachment): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(a.path, 60)
  if (error || !data?.signedUrl) throw new Error(`Opening ${a.file_name} failed: ${error?.message ?? 'no link'}`)
  return data.signedUrl
}
