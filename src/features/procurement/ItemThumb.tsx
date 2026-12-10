import { useEffect, useState } from 'react'
import { itemPhotoUrl, type ItemPhoto } from './itemPhoto'

/**
 * A small square photo of a stock item for list rows (count, receiving). A tap shows it
 * large, so staff can check they hold the right product. With no photo it is a quiet
 * placeholder of the same size, so rows stay aligned.
 */
export default function ItemThumb({ item, className = 'w-14 h-14' }: {
  item: (ItemPhoto & { name: string }) | null | undefined
  /** Size (e.g. "w-14 h-14"). */
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const url = item ? itemPhotoUrl(item) : null

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!url || !item) {
    return <div aria-hidden data-testid="item-thumb-empty" className={`${className} rounded-lg shrink-0 bg-[#F0E8DC]`} />
  }
  return (
    <>
      <button
        type="button"
        aria-label={`Show the photo of ${item.name}`}
        onClick={() => setOpen(true)}
        className={`${className} rounded-lg shrink-0 overflow-hidden bg-[#F0E8DC]`}
      >
        <img src={url} alt="" loading="lazy" className="w-full h-full object-cover" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={item.name}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[60] bg-black/80 flex flex-col items-center justify-center p-4"
        >
          <img src={url} alt={item.name} className="max-w-full max-h-[80vh] rounded-2xl object-contain" />
          <p className="mt-3 text-white text-base font-semibold text-center">{item.name}</p>
          <button type="button" className="mt-3 h-11 px-6 rounded-xl bg-white text-sm font-bold text-brown-dark">Close</button>
        </div>
      )}
    </>
  )
}
