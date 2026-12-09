import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../shared/lib/supabase'
import { openPrivateFile } from '../../shared/lib/storage'

const BUCKET = 'staff-documents'
const MAX_BYTES = 10 * 1024 * 1024

export const STAFF_DOC_TYPES = {
  ic: 'IC or passport',
  bank: 'Bank account proof',
  work_permit: 'Work permit or visa',
  offer_letter: 'Signed offer letter',
  food_handler: 'Food handler or typhoid certificate',
  other: 'Other',
} as const
type DocType = keyof typeof STAFF_DOC_TYPES

interface StaffDocument {
  id: string
  staff_id: string
  doc_type: DocType
  file_path: string
  file_name: string
  note: string | null
  uploaded_by: string | null
  created_at: string
}

/** Onboarding paperwork for one staff member. Rendered only for the staff
 *  member themself and for people who may read staff_private; the database
 *  enforces the same rule on the rows and on the files. */
export function StaffDocumentsCard({ staffId, viewerId, canManage }: {
  staffId: string
  viewerId: string
  /** hr / manager / admin / owner: may remove any file. */
  canManage: boolean
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [docs, setDocs] = useState<StaffDocument[]>([])
  const [docType, setDocType] = useState<DocType>('ic')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    const { data, error: err } = await supabase
      .from('staff_documents').select('*').eq('staff_id', staffId).order('created_at', { ascending: false })
    if (err) { setError(err.message); return }
    setDocs((data as StaffDocument[]) ?? [])
  }
  useEffect(() => { load() }, [staffId])

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_BYTES) { setError('The file is larger than 10 MB.'); return }
    setBusy(true)
    setError('')
    const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${staffId}/${crypto.randomUUID()}.${ext || 'jpg'}`
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type })
    if (upErr) { setBusy(false); setError(`Could not upload: ${upErr.message}`); return }
    const { error: rowErr } = await supabase.from('staff_documents').insert({
      staff_id: staffId, doc_type: docType, file_path: path, file_name: file.name,
      note: note.trim() || null, uploaded_by: viewerId,
    })
    if (rowErr) {
      // Do not leave a file nobody can find.
      await supabase.storage.from(BUCKET).remove([path])
      setBusy(false)
      setError(`Could not save: ${rowErr.message}`)
      return
    }
    setNote('')
    setBusy(false)
    load()
  }

  async function remove(doc: StaffDocument) {
    if (!window.confirm(`Remove "${doc.file_name}"? This cannot be undone.`)) return
    setError('')
    const { data, error: err } = await supabase.from('staff_documents').delete().eq('id', doc.id).select('id')
    if (err || !data?.length) { setError(err?.message ?? 'You cannot remove this file.'); return }
    await supabase.storage.from(BUCKET).remove([doc.file_path])
    load()
  }

  const inputCls = 'px-3 py-2 rounded-lg border border-[#D4C5B0] bg-white text-sm text-brown-dark focus:outline-none focus:ring-2 focus:ring-[#C4813A40]'

  return (
    <div className="bg-white rounded-xl shadow-card p-5 space-y-4">
      <div>
        <p className="text-sm font-medium text-brown-dark">Documents</p>
        <p className="text-xs text-brown-muted mt-0.5">
          Photos or PDF, up to 10 MB each. Only you and HR / managers can open these.
        </p>
      </div>

      {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      {docs.length === 0 ? (
        <p className="text-xs text-brown-faint">No documents yet.</p>
      ) : (
        <ul className="divide-y divide-[#F0E8DC] border border-[#E8DDD0] rounded-lg">
          {docs.map(d => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 flex-wrap">
              <div className="flex-1 min-w-[160px]">
                <p className="text-sm text-brown-dark">{STAFF_DOC_TYPES[d.doc_type] ?? d.doc_type}</p>
                <p className="text-xs text-brown-faint break-all">
                  {d.file_name} · {new Date(d.created_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}
                  {d.note ? ` · ${d.note}` : ''}
                </p>
              </div>
              <button
                onClick={async () => setError((await openPrivateFile(BUCKET, d.file_path)) ?? '')}
                className="text-xs font-semibold text-[#2E6E9E] hover:underline"
              >
                Open
              </button>
              {(canManage || d.uploaded_by === viewerId) && (
                <button onClick={() => remove(d)} className="text-xs font-semibold text-[#9E4A30] hover:underline">Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="block text-xs font-semibold text-brown-medium mb-1" htmlFor="staff-doc-type">Document</label>
          <select id="staff-doc-type" className={inputCls} value={docType} onChange={e => setDocType(e.target.value as DocType)}>
            {Object.entries(STAFF_DOC_TYPES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        <div className="flex-1 min-w-[140px]">
          <label className="block text-xs font-semibold text-brown-medium mb-1" htmlFor="staff-doc-note">Note (optional)</label>
          <input id="staff-doc-note" className={`${inputCls} w-full`} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. expires 2027-06" />
        </div>
        <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="px-4 py-2 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] transition-colors disabled:opacity-60"
        >
          {busy ? 'Uploading…' : 'Upload file'}
        </button>
      </div>
    </div>
  )
}
