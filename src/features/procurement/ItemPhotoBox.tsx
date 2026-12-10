import { useState } from 'react'
import { itemPhotoUrl, uploadItemPhoto, type ItemPhoto } from './itemPhoto'

/**
 * The square photo of a stock item. With no photo it is a soft placeholder; for someone
 * who may edit items the placeholder is a tap target that opens the camera or the photo
 * library and uploads the picture.
 */
export default function ItemPhotoBox({ item, canEdit, onChange, onError, className = '' }: {
  item: ItemPhoto & { id: string; name: string }
  canEdit: boolean
  /** The item's new photo fields, after an upload. */
  onChange: (next: ItemPhoto) => void
  onError: (message: string) => void
  /** Size and shape (e.g. "aspect-square w-full rounded-xl"). */
  className?: string
}) {
  const [busy, setBusy] = useState(false)
  const url = itemPhotoUrl(item)

  if (url) return <img src={url} alt="" loading="lazy" className={`${className} object-cover bg-[#F0E8DC]`} />

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      onChange(await uploadItemPhoto(item.id, item.image_path, file))
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not upload the photo')
    } finally {
      setBusy(false)
    }
  }

  const box = `${className} bg-[#F0E8DC] grid place-items-center text-brown-faint`
  if (!canEdit) {
    return (
      <div aria-hidden className={box}>
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".55">
          <path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z" /><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8" />
        </svg>
      </div>
    )
  }
  return (
    <label className={`${box} cursor-pointer active:bg-[#E8DDD0]`}>
      <span className="flex flex-col items-center gap-1 text-xs font-semibold">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
          <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
        </svg>
        {busy ? 'Uploading…' : 'Add photo'}
      </span>
      <input
        type="file"
        accept="image/*"
        aria-label={`Add a photo of ${item.name}`}
        disabled={busy}
        className="sr-only"
        onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }}
      />
    </label>
  )
}
