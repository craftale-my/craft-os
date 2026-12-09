import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import Image from '@tiptap/extension-image'
import {
  Bold, Italic, Heading2, Heading3, List, ListOrdered, Table as TableIcon,
  Undo2, Redo2, Rows3, Columns3, Trash2, ImagePlus,
} from 'lucide-react'
import { uploadImage } from './images'

/**
 * One schema for writing and reading. Reading goes through the same schema in
 * read-only mode: TipTap parses the stored HTML and keeps only what the schema
 * knows, so a stored <script> or onclick never reaches the page.
 */
// A picture is a path in the Handbook's private bucket (data-path); `src` is a signed
// URL added when the article is read (images.ts). Only such pictures are accepted, so
// a pasted <img> pointing at another site never becomes part of an article.
const HandbookImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      path: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-path'),
        renderHTML: (attrs: { path?: string | null }) => (attrs.path ? { 'data-path': attrs.path } : {}),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'img[data-path]' }]
  },
}).configure({ inline: false, allowBase64: false })

const EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    code: false,
    codeBlock: false,
    blockquote: false,
    horizontalRule: false,
    strike: false,
    underline: false,
  }),
  TableKit.configure({ table: { resizable: false } }),
  HandbookImage,
]

export const PROSE = 'handbook-prose'

export function RichTextView({ html }: { html: string }) {
  const editor = useEditor({ extensions: EXTENSIONS, content: html, editable: false })
  return <EditorContent editor={editor} className={PROSE} />
}

function ToolButton({ label, active = false, disabled = false, onClick, children }: {
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the selection in the editor: a mousedown on the button would blur it first.
      onMouseDown={e => e.preventDefault()}
      onClick={onClick}
      className={`h-8 min-w-8 px-1.5 inline-flex items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors
        disabled:opacity-40 disabled:cursor-not-allowed
        ${active ? 'bg-brown-btn text-white' : 'text-brown-muted hover:bg-cream hover:text-brown-dark'}`}
    >
      {children}
    </button>
  )
}

function Toolbar({ editor }: { editor: Editor }) {
  const chain = () => editor.chain().focus()
  const inTable = editor.isActive('table')
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)

  async function addImage(file: File | undefined) {
    if (!file) return
    setUploading(true)
    setUploadError(null)
    const res = await uploadImage(file)
    setUploading(false)
    if (!res.ok) { setUploadError(res.reason); return }
    chain().insertContent({ type: 'image', attrs: { src: res.url, path: res.path, alt: '' } }).run()
  }

  return (
    <>
    <div className="flex flex-wrap items-center gap-0.5 border-b border-border-mid px-2 py-1.5">
      <ToolButton label="Heading" active={editor.isActive('heading', { level: 2 })} onClick={() => chain().toggleHeading({ level: 2 }).run()}><Heading2 size={16} /></ToolButton>
      <ToolButton label="Subheading" active={editor.isActive('heading', { level: 3 })} onClick={() => chain().toggleHeading({ level: 3 }).run()}><Heading3 size={16} /></ToolButton>
      <span className="w-px h-5 bg-border-mid mx-1" />
      <ToolButton label="Bold" active={editor.isActive('bold')} onClick={() => chain().toggleBold().run()}><Bold size={16} /></ToolButton>
      <ToolButton label="Italic" active={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()}><Italic size={16} /></ToolButton>
      <span className="w-px h-5 bg-border-mid mx-1" />
      <ToolButton label="Bullet list" active={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()}><List size={16} /></ToolButton>
      <ToolButton label="Numbered list" active={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()}><ListOrdered size={16} /></ToolButton>
      <span className="w-px h-5 bg-border-mid mx-1" />
      <ToolButton label="Insert table" disabled={inTable} onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><TableIcon size={16} /></ToolButton>
      {inTable && (
        <>
          <ToolButton label="Add row" onClick={() => chain().addRowAfter().run()}><Rows3 size={16} />+</ToolButton>
          <ToolButton label="Delete row" onClick={() => chain().deleteRow().run()}><Rows3 size={16} />−</ToolButton>
          <ToolButton label="Add column" onClick={() => chain().addColumnAfter().run()}><Columns3 size={16} />+</ToolButton>
          <ToolButton label="Delete column" onClick={() => chain().deleteColumn().run()}><Columns3 size={16} />−</ToolButton>
          <ToolButton label="Delete table" onClick={() => chain().deleteTable().run()}><Trash2 size={16} /></ToolButton>
        </>
      )}
      <ToolButton label={uploading ? 'Uploading image…' : 'Insert image'} disabled={uploading} onClick={() => fileInput.current?.click()}><ImagePlus size={16} /></ToolButton>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => { void addImage(e.target.files?.[0]); e.target.value = '' }}
      />
      <span className="w-px h-5 bg-border-mid mx-1" />
      <ToolButton label="Undo" disabled={!editor.can().undo()} onClick={() => chain().undo().run()}><Undo2 size={16} /></ToolButton>
      <ToolButton label="Redo" disabled={!editor.can().redo()} onClick={() => chain().redo().run()}><Redo2 size={16} /></ToolButton>
    </div>
    {uploading && <p className="px-4 pt-2 text-xs text-brown-muted">Uploading image…</p>}
    {uploadError && <p role="alert" className="px-4 pt-2 text-xs text-bad">{uploadError}</p>}
    </>
  )
}

/** `initialHtml` is read once, when the editor mounts; remount (key) to load another article. */
export function RichTextEditor({ initialHtml, onChange, label = 'Article body' }: {
  initialHtml: string
  onChange: (html: string) => void
  label?: string
}) {
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: initialHtml,
    // The toolbar's pressed states follow the selection.
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'min-h-[320px] px-4 py-3 focus:outline-none', 'aria-label': label } },
    // An empty document is "<p></p>"; store that as nothing.
    onUpdate: ({ editor }) => onChange(editor.isEmpty ? '' : editor.getHTML()),
  })
  if (!editor) return null
  return (
    <div className="rounded-xl border border-border-mid bg-white overflow-hidden focus-within:ring-2 focus-within:ring-accent/40">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className={PROSE} />
    </div>
  )
}
