import { beforeEach, describe, expect, it, vi } from 'vitest'

// The bucket, the items table and the canvas are stand-ins: what is tested is the order of
// the steps and what is kept or deleted when one of them fails.
const bucket = {
  upload: vi.fn(), remove: vi.fn(),
  getPublicUrl: vi.fn((p: string) => ({ data: { publicUrl: `https://x.test/${p}` } })),
}
const update = { result: { data: [{ id: 'i' }] as { id: string }[] | null, error: null as { message: string } | null }, patch: vi.fn() }
vi.mock('../../shared/lib/supabase', () => ({
  supabase: {
    storage: { from: () => bucket },
    from: () => ({
      update: (patch: unknown) => {
        update.patch(patch)
        return { eq: () => ({ select: async () => update.result }) }
      },
    }),
  },
}))
vi.mock('../pos/menu/photoResize', () => ({
  resizePhoto: vi.fn(async () => ({ blob: new Blob(['w'], { type: 'image/webp' }), mime: 'image/webp' })),
}))

import { itemPhotoPath, itemPhotoUrl, removeItemPhoto, uploadItemPhoto } from './itemPhoto'

const ID = '3f2c1e9a-1111-4222-8333-944455566677'
const OLD = `items/${ID}/oldfile1.webp`
const file = new Blob(['jpeg bytes'], { type: 'image/jpeg' })
const newPath = () => bucket.upload.mock.calls[0][0] as string

beforeEach(() => {
  vi.clearAllMocks()
  bucket.upload.mockResolvedValue({ error: null })
  bucket.remove.mockResolvedValue({ error: null })
  update.result = { data: [{ id: ID }], error: null }
})

describe('itemPhotoPath', () => {
  it('matches the shape the items table accepts', () => {
    const shape = /^items\/[0-9a-f-]{36}\/[A-Za-z0-9]{8,64}\.(webp|jpg)$/
    expect(itemPhotoPath(ID, 'image/webp', crypto.randomUUID())).toMatch(shape)
    expect(itemPhotoPath(ID, 'image/jpeg', crypto.randomUUID())).toMatch(shape)
  })
  it('refuses a name that is too short', () => {
    expect(() => itemPhotoPath(ID, 'image/webp', 'abc')).toThrow()
  })
})

describe('itemPhotoUrl', () => {
  it('is null without a photo and versioned with one', () => {
    expect(itemPhotoUrl({ image_path: null, image_updated_at: null })).toBeNull()
    expect(itemPhotoUrl({ image_path: OLD, image_updated_at: '2026-12-11T00:00:00Z' }))
      .toBe(`https://x.test/${OLD}?v=${Date.parse('2026-12-11T00:00:00Z')}`)
  })
})

describe('uploadItemPhoto', () => {
  it('uploads, points the item at the new file, then deletes the old one', async () => {
    const next = await uploadItemPhoto(ID, OLD, file)
    expect(newPath()).toMatch(new RegExp(`^items/${ID}/[0-9a-f]{32}\\.webp$`))
    expect(next.image_path).toBe(newPath())
    expect(update.patch).toHaveBeenCalledWith(expect.objectContaining({ image_path: newPath() }))
    expect(bucket.remove).toHaveBeenCalledWith([OLD])
  })

  it('refuses a file that is not an image before uploading anything', async () => {
    await expect(uploadItemPhoto(ID, null, new Blob(['%PDF'], { type: 'application/pdf' }))).rejects.toThrow('Choose an image file')
    expect(bucket.upload).not.toHaveBeenCalled()
  })

  it('removes the new file and keeps the old one when the item cannot be updated', async () => {
    update.result = { data: [], error: null }
    await expect(uploadItemPhoto(ID, OLD, file)).rejects.toThrow('not allowed')
    expect(bucket.remove).toHaveBeenCalledTimes(1)
    expect(bucket.remove).toHaveBeenCalledWith([newPath()])
  })

  it('stops when the upload fails', async () => {
    bucket.upload.mockResolvedValue({ error: { message: 'too big' } })
    await expect(uploadItemPhoto(ID, OLD, file)).rejects.toThrow('Upload failed: too big')
    expect(update.patch).not.toHaveBeenCalled()
  })
})

describe('removeItemPhoto', () => {
  it('clears the item, then deletes the file', async () => {
    expect(await removeItemPhoto(ID, OLD)).toEqual({ image_path: null, image_updated_at: null })
    expect(bucket.remove).toHaveBeenCalledWith([OLD])
  })
})
