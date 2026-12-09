import { useEffect, useState, type ChangeEvent } from 'react'
import { Card } from '../../shared/components/ui'
import { attachmentUrl, fetchAttachments, fileProblem, removeAttachment, uploadAttachment, type Attachment } from './attachmentsApi'

const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export interface AttachmentsProps {
  draftId: string
  /** The author may add and remove files while the draft can still be edited. */
  editable: boolean
  /** Runs before the first byte is sent (the form saves the draft so its row exists); false cancels the upload. */
  beforeUpload?: () => Promise<boolean>
  /** No card of its own, for a place that already sits inside one (the approver's summary). */
  plain?: boolean
  /** Tells the form while a file is going up or coming off, so it can hold Save and Submit. */
  onBusy?: (busy: boolean) => void
}

/** The photos and PDFs attached to a draft. */
export function Attachments({ draftId, editable, beforeUpload, plain = false, onBusy }: AttachmentsProps) {
  const [files, setFiles] = useState<Attachment[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Links for files whose pop-up was blocked: the person clicks one themselves.
  const [links, setLinks] = useState<Record<string, string>>({})

  useEffect(() => { onBusy?.(busy) }, [busy, onBusy])
  useEffect(() => () => onBusy?.(false), [onBusy])

  useEffect(() => {
    let alive = true
    fetchAttachments(draftId)
      .then(rows => { if (alive) setFiles(rows) })
      .catch(e => { if (alive) setError(message(e)) })
    return () => { alive = false }
  }, [draftId])

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target
    const picked = [...(input.files ?? [])]
    if (!picked.length) return
    setError(null)
    const problems = picked.map(fileProblem).filter((p): p is string => p !== null)
    if (problems.length) { setError(problems.join('. ')); input.value = ''; return }
    setBusy(true)
    try {
      if (beforeUpload && !(await beforeUpload())) return
      for (const file of picked) {
        const saved = await uploadAttachment(draftId, file)
        setFiles(list => [...list, saved])
      }
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
      // Cleared so picking the same file again fires a change.
      input.value = ''
    }
  }

  const remove = async (a: Attachment) => {
    setError(null); setBusy(true)
    try {
      await removeAttachment(a)
      setFiles(list => list.filter(x => x.id !== a.id))
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }

  const open = async (a: Attachment) => {
    setError(null)
    // Opened before the link is signed: a tab opened after an await is blocked as a pop-up.
    const tab = window.open('', '_blank')
    try {
      const url = await attachmentUrl(a)
      if (tab) { tab.opener = null; tab.location.href = url }
      // Never this window: it holds a form that may be half filled.
      else setLinks(l => ({ ...l, [a.id]: url }))
    } catch (err) {
      tab?.close()
      setError(message(err))
    }
  }

  if (!editable && files.length === 0 && !error) return null

  const Box = plain ? 'div' : Card
  return (
    <Box className={plain ? 'mt-3 border-t border-border-mid/60 pt-3' : 'mb-4'}>
      <h2 className="text-sm font-medium text-brown-dark">Files</h2>
      {editable && <p className="text-xs text-brown-muted">Photos or PDF, up to 10 MB each. They stay in Craft OS; AutoCount does not receive them.</p>}
      {files.length > 0 && (
        <ul className="mt-2 divide-y divide-border-mid/60">
          {files.map(a => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 py-1.5 text-sm">
              <button type="button" aria-label={`Open ${a.file_name}`} className="min-w-0 truncate text-left text-brown-dark underline" onClick={() => open(a)}>{a.file_name}</button>
              <span className="shrink-0 text-xs text-brown-muted">{size(a.size_bytes)}</span>
              {editable && (
                <button type="button" aria-label={`Remove ${a.file_name}`} disabled={busy} className="ml-auto shrink-0 text-xs text-brown-muted hover:text-bad disabled:opacity-50" onClick={() => remove(a)}>Remove</button>
              )}
              {links[a.id] && (
                <a href={links[a.id]} target="_blank" rel="noopener noreferrer" className="basis-full text-xs text-brown-dark underline">{`Open ${a.file_name} in a new tab`}</a>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="mt-3">
          <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor={`att-${draftId}`}>Add a photo or PDF</label>
          <input id={`att-${draftId}`} type="file" accept="image/*,application/pdf" multiple disabled={busy} className="block w-full text-sm text-brown-dark" onChange={add} />
          {busy && <p className="text-xs text-brown-muted mt-1">Working…</p>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-bad mt-2">{error}</p>}
    </Box>
  )
}
