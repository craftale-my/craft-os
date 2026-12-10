import { useState } from 'react'
import { supabase } from '../../shared/lib/supabase'
import { productThumbUrl, uploadProductPhoto } from '../pos/menu/photoUpload'

/** A menu product's photo fields: the same photo the POS and the QR menu show. */
export interface MenuProductPhotoFields {
  image_path: string | null
  image_updated_at: string | null
}

/** Small square thumbnail for lists; a soft placeholder when the product has no photo. */
export function MenuProductThumb({ photo, className = 'w-12 h-12 rounded-lg' }: {
  photo: MenuProductPhotoFields | undefined
  className?: string
}) {
  if (photo?.image_path) {
    return (
      <img
        src={productThumbUrl(photo.image_path, photo.image_updated_at)}
        alt="" loading="lazy" className={`${className} shrink-0 object-cover bg-[#F0E8DC]`}
      />
    )
  }
  return (
    <div aria-hidden className={`${className} shrink-0 bg-[#F0E8DC] grid place-items-center text-brown-faint`}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".55">
        <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
      </svg>
    </div>
  )
}

/**
 * The product photo on the costing page. Someone who may edit the menu can add or change it
 * here; it is the menu's own photo, so guests see the change on the POS and the QR menu too.
 */
export default function MenuProductPhoto({ productId, productName, photo, canEdit, onChange }: {
  productId: string
  productName: string
  photo: MenuProductPhotoFields
  canEdit: boolean
  onChange: (next: MenuProductPhotoFields) => void
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setMessage('')
    try {
      const { warning } = await uploadProductPhoto(productId, file)
      const { data, error } = await supabase
        .from('menu_products').select('image_path, image_updated_at').eq('id', productId).maybeSingle()
      if (error || !data) throw new Error('Photo saved. Reload the page to see it.')
      onChange(data as MenuProductPhotoFields)
      if (warning) setMessage(warning)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not upload the photo')
    } finally {
      setBusy(false)
    }
  }

  const input = (
    <input
      type="file" accept="image/*" className="sr-only" disabled={busy}
      aria-label={`${photo.image_path ? 'Change' : 'Add'} the photo of ${productName}`}
      onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }}
    />
  )

  return (
    <div className="shrink-0 space-y-1.5">
      {photo.image_path || !canEdit ? (
        <MenuProductThumb photo={photo} className="w-24 h-24 rounded-xl" />
      ) : (
        <label className="w-24 h-24 rounded-xl bg-[#F0E8DC] grid place-items-center text-brown-faint cursor-pointer active:bg-[#E8DDD0]">
          <span className="flex flex-col items-center gap-1 text-xs font-semibold">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
            </svg>
            {busy ? 'Uploading…' : 'Add photo'}
          </span>
          {input}
        </label>
      )}
      {canEdit && photo.image_path && (
        <label className="block text-xs font-semibold text-[#C4813A] cursor-pointer hover:underline">
          {busy ? 'Saving…' : 'Change'}
          {input}
        </label>
      )}
      {message && <p className="text-xs text-red-700 max-w-[12rem]">{message}</p>}
    </div>
  )
}
