import { afterEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const bucket = { upload: vi.fn(), remove: vi.fn(), createSignedUrl: vi.fn() }
  const table = { insert: vi.fn(), delete: vi.fn(), select: vi.fn() }
  return { bucket, table, storageFrom: vi.fn(() => bucket), from: vi.fn(() => table) }
})
vi.mock('../../shared/lib/supabase', () => ({ supabase: { storage: { from: db.storageFrom }, from: db.from } }))

import { ATTACH_MAX_BYTES, ATTACH_TYPES, attachmentUrl, fetchAttachments, fileProblem, removeAttachment, uploadAttachment, type Attachment } from './attachmentsApi'

const file = (name: string, type: string, size = 1000) => ({ name, type, size }) as File
const ROW: Attachment = { id: 'a1', draft_id: 'd1', path: 'd1/x.pdf', file_name: 'bill.pdf', mime_type: 'application/pdf', size_bytes: 1000, created_at: '2026-12-10T00:00:00Z' }
const insertAnswers = (answer: unknown) => db.table.insert.mockReturnValue({ select: () => ({ single: async () => answer }) })

afterEach(() => vi.clearAllMocks())

describe('fileProblem', () => {
  it('accepts photos and PDF up to 10 MB', () => {
    expect(ATTACH_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
    for (const type of ATTACH_TYPES) expect(fileProblem(file('a', type))).toBeNull()
    expect(fileProblem(file('bill.pdf', 'application/pdf', ATTACH_MAX_BYTES))).toBeNull()
  })

  it('refuses other files and files over 10 MB, by name', () => {
    expect(fileProblem(file('books.zip', 'application/zip'))).toBe('books.zip is not a photo or PDF')
    expect(fileProblem(file('notes.txt', ''))).toBe('notes.txt is not a photo or PDF')
    expect(fileProblem(file('scan.pdf', 'application/pdf', ATTACH_MAX_BYTES + 1))).toBe('scan.pdf is over 10 MB')
  })

  it('goes by the file name when the browser gives a photo no type', () => {
    expect(fileProblem(file('IMG_0001.HEIC', ''))).toBeNull()
  })

  it('goes by the extension too when the type is application/octet-stream, in any case', () => {
    for (const name of ['a.jpg', 'a.JPEG', 'a.png', 'a.WebP', 'a.heic', 'A.PDF']) expect(fileProblem(file(name, 'application/octet-stream'))).toBeNull()
    expect(fileProblem(file('a.zip', 'application/octet-stream'))).toBe('a.zip is not a photo or PDF')
    expect(fileProblem(file('a', ''))).toBe('a is not a photo or PDF')
  })

  it('treats image/heif as image/heic', async () => {
    expect(fileProblem(file('a.heif', 'image/heif'))).toBeNull()
    db.bucket.upload.mockResolvedValue({ error: null })
    insertAnswers({ data: ROW, error: null })
    await uploadAttachment('d1', file('a.heif', 'image/heif'))
    expect(db.bucket.upload.mock.calls[0][0]).toMatch(/\.heic$/)
    expect(db.bucket.upload.mock.calls[0][2]).toEqual({ contentType: 'image/heic' })
  })
})

describe('uploadAttachment', () => {
  it('uploads under the draft\'s folder, then records the file', async () => {
    db.bucket.upload.mockResolvedValue({ error: null })
    insertAnswers({ data: ROW, error: null })
    expect(await uploadAttachment('d1', file('Bill Dec.PDF', 'application/pdf', 1234))).toEqual(ROW)
    expect(db.storageFrom).toHaveBeenCalledWith('ac-attachments')
    const [path, , opts] = db.bucket.upload.mock.calls[0]
    expect(path).toMatch(/^d1\/[0-9a-f-]{36}\.pdf$/)
    expect(opts).toEqual({ contentType: 'application/pdf' })
    expect(db.from).toHaveBeenCalledWith('ac_attachments')
    expect(db.table.insert).toHaveBeenCalledWith({ draft_id: 'd1', path, file_name: 'Bill Dec.PDF', mime_type: 'application/pdf', size_bytes: 1234 })
  })

  it('lower-cases the draft id in the path, as the bucket policy compares it', async () => {
    db.bucket.upload.mockResolvedValue({ error: null })
    insertAnswers({ data: ROW, error: null })
    await uploadAttachment('ABCDEF12-0000-4000-8000-000000000001', file('bill.pdf', 'application/pdf'))
    expect(db.bucket.upload.mock.calls[0][0]).toMatch(/^abcdef12-0000-4000-8000-000000000001\/[0-9a-f-]{36}\.pdf$/)
  })

  it('removes the uploaded object when the record cannot be written', async () => {
    db.bucket.upload.mockResolvedValue({ error: null })
    db.bucket.remove.mockResolvedValue({ error: null })
    insertAnswers({ data: null, error: { message: 'row violates policy' } })
    await expect(uploadAttachment('d1', file('bill.pdf', 'application/pdf'))).rejects.toThrow('Saving bill.pdf failed: row violates policy')
    expect(db.bucket.remove).toHaveBeenCalledWith([db.bucket.upload.mock.calls[0][0]])
  })

  it('records nothing when the upload fails', async () => {
    db.bucket.upload.mockResolvedValue({ error: { message: 'too big' } })
    await expect(uploadAttachment('d1', file('bill.pdf', 'application/pdf'))).rejects.toThrow('Uploading bill.pdf failed: too big')
    expect(db.table.insert).not.toHaveBeenCalled()
  })
})

describe('removeAttachment', () => {
  it('deletes the record first and keeps the object when that fails', async () => {
    db.table.delete.mockReturnValue({ eq: async () => ({ error: { message: 'not allowed' } }) })
    await expect(removeAttachment(ROW)).rejects.toThrow('Removing bill.pdf failed: not allowed')
    expect(db.bucket.remove).not.toHaveBeenCalled()

    db.table.delete.mockReturnValue({ eq: async () => ({ error: null }) })
    db.bucket.remove.mockResolvedValue({ error: null })
    await removeAttachment(ROW)
    expect(db.bucket.remove).toHaveBeenCalledWith(['d1/x.pdf'])
  })
})

describe('fetchAttachments and attachmentUrl', () => {
  it('lists a draft\'s files, oldest first', async () => {
    const order = vi.fn(async () => ({ data: [ROW], error: null }))
    const eq = vi.fn(() => ({ order }))
    db.table.select.mockReturnValue({ eq })
    expect(await fetchAttachments('d1')).toEqual([ROW])
    expect(eq).toHaveBeenCalledWith('draft_id', 'd1')
    expect(order).toHaveBeenCalledWith('created_at')
  })

  it('signs a link that lasts a minute', async () => {
    db.bucket.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed' }, error: null })
    expect(await attachmentUrl(ROW)).toBe('https://signed')
    expect(db.bucket.createSignedUrl).toHaveBeenCalledWith('d1/x.pdf', 60)
  })
})
