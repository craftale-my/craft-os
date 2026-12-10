import { useState } from 'react'
import ItemPhotoBox from './ItemPhotoBox'
import { removeItemPhoto, uploadItemPhoto, type ItemPhoto } from './itemPhoto'

/**
 * An item's photo with its controls: tap the empty box to add one, then Change or Remove.
 * It is the item's one photo, the same picture the order page and the Item page show.
 */
export default function ItemPhotoEdit({ item, canEdit, onChange, className = 'w-24 h-24 rounded-xl' }: {
  item: ItemPhoto & { id: string; name: string }
  canEdit: boolean
  onChange: (next: ItemPhoto) => void
  /** Size and shape of the photo box. */
  className?: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(work: () => Promise<ItemPhoto>) {
    setBusy(true)
    setError('')
    try {
      onChange(await work())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the photo')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="shrink-0 space-y-1.5">
      <ItemPhotoBox
        item={item}
        canEdit={canEdit}
        onChange={next => { setError(''); onChange(next) }}
        onError={setError}
        className={className}
      />
      {canEdit && item.image_path && (
        <div className="flex gap-3 text-xs font-semibold">
          <label className="text-[#C4813A] cursor-pointer hover:underline">
            {busy ? 'Saving…' : 'Change'}
            <input
              type="file" accept="image/*" className="sr-only" disabled={busy}
              aria-label={`Change the photo of ${item.name}`}
              onChange={e => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) run(() => uploadItemPhoto(item.id, item.image_path, f))
              }}
            />
          </label>
          <button
            type="button" disabled={busy}
            onClick={() => run(() => removeItemPhoto(item.id, item.image_path))}
            className="text-brown-faint hover:text-brown-dark disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-700 max-w-[12rem]">{error}</p>}
    </div>
  )
}
