import { useCallback, useEffect, useRef, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { deleteFile, loadFiles, signFiles, uploadFile } from './api'
import { ErrorNote, attempt, linkBtn, smallBtn } from './ui'
import type { FileOwnerKind, LaunchFile } from './types'

const MAX_BYTES = 25 * 1024 * 1024

/** The files of one idea, testing round, task or review: pictures as
 *  thumbnails, anything else as a link. Read through signed URLs only. */
export function LaunchFiles({ kind, ownerId, canAdd, canDeleteAny = false, addLabel = 'Add file', emptyText = 'No files yet.' }: {
  kind: FileOwnerKind
  ownerId: string
  canAdd: boolean
  canDeleteAny?: boolean
  addLabel?: string
  emptyText?: string
}) {
  const { staff } = useAuth()
  const [files, setFiles] = useState<LaunchFile[] | null>(null)
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const rows = await loadFiles(kind, [ownerId])
    if (!rows) { setFailed(true); return }
    setFailed(false)
    setFiles(rows)
    setUrls(await signFiles(rows.map(r => r.storage_path)))
  }, [kind, ownerId])

  useEffect(() => {
    let live = true
    void (async () => {
      const rows = await loadFiles(kind, [ownerId])
      if (!live) return
      if (!rows) { setFailed(true); return }
      setFailed(false)
      setFiles(rows)
      const signed = await signFiles(rows.map(r => r.storage_path))
      if (live) setUrls(signed)
    })()
    return () => { live = false }
  }, [kind, ownerId])

  async function add(list: FileList | null) {
    if (!list || list.length === 0 || busy) return
    setBusy(true)
    setError('')
    const problems: string[] = []
    for (const file of Array.from(list)) {
      if (file.size > MAX_BYTES) { problems.push(`${file.name} is over 25 MB.`); continue }
      const outcome = await attempt(() => uploadFile(kind, ownerId, file))
      if (!outcome.ok) problems.push(`${file.name}: ${outcome.reason}`)
    }
    if (input.current) input.current.value = ''
    await load()
    setBusy(false)
    if (problems.length > 0) setError(`Couldn't add: ${problems.join(' ')}`)
  }

  async function remove(file: LaunchFile) {
    if (busy || !window.confirm(`Remove ${file.file_name ?? 'this file'}?`)) return
    setBusy(true)
    setError('')
    const outcome = await attempt(() => deleteFile(file))
    await load()
    setBusy(false)
    if (!outcome.ok) setError(`Couldn't remove: ${outcome.reason}`)
  }

  const canRemove = (f: LaunchFile) => canDeleteAny || (canAdd && f.uploaded_by === staff?.id)
  const isImage = (f: LaunchFile) => (f.mime_type ?? '').startsWith('image/')

  return (
    <div>
      <ErrorNote>{error}</ErrorNote>
      {failed && <p className="text-xs text-red-600">Couldn't load the files.</p>}
      {files && files.length === 0 && !canAdd && <p className="text-sm text-brown-faint">{emptyText}</p>}
      {files && files.length > 0 && (
        <ul className="flex flex-wrap gap-2 mb-2">
          {files.map(f => (
            <li key={f.id} className="relative group">
              {isImage(f) && urls[f.storage_path] ? (
                <a href={urls[f.storage_path]} target="_blank" rel="noreferrer" title={f.file_name ?? 'Photo'}>
                  <img src={urls[f.storage_path]} alt={f.file_name ?? 'Photo'} className="w-20 h-20 rounded-lg object-cover border border-[#E8DDD0]" />
                </a>
              ) : (
                <a
                  href={urls[f.storage_path] ?? '#'} target="_blank" rel="noreferrer"
                  className="flex items-center gap-1.5 max-w-[14rem] h-20 px-3 rounded-lg border border-[#E8DDD0] bg-[#FAF6EF] text-xs text-brown-dark hover:bg-[#F5EDE0]"
                >
                  <Paperclip size={14} className="shrink-0 text-brown-faint" />
                  <span className="truncate">{f.file_name ?? 'File'}</span>
                </a>
              )}
              {canRemove(f) && (
                <button
                  type="button" onClick={() => remove(f)} disabled={busy} aria-label={`Remove ${f.file_name ?? 'file'}`}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white border border-[#D4C5B0] text-[11px] leading-none text-brown-muted hover:text-red-600 shadow-sm"
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <>
          <input
            ref={input} type="file" multiple className="hidden" aria-label={addLabel}
            accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,video/mp4,video/quicktime"
            onChange={e => add(e.target.files)}
          />
          <button type="button" className={files && files.length > 0 ? linkBtn : smallBtn} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? 'Working…' : addLabel}
          </button>
        </>
      )}
    </div>
  )
}
