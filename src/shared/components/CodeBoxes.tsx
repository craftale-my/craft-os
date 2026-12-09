// src/shared/components/CodeBoxes.tsx
/** A six-digit code: one input (so a keyboard's one-time-code suggestion and a paste work) drawn as six boxes.
 *  No maxLength: a pasted "123 456" or a whole message arrives whole and its first six digits count (NFKC:
 *  full-width digits too). Used by the QR member sheet and the till's Reward dialog. */
import type { Ref } from 'react'

export const CODE_LENGTH = 6

/** The first six digits of what was typed or pasted. */
export const codeDigits = (raw: string): string => raw.normalize('NFKC').replace(/\D/g, '').slice(0, CODE_LENGTH)

export default function CodeBoxes({ value, onChange, readOnly = false, autoFocus = true, inputRef, label = '6-digit code', className = '' }: {
  value: string
  /** the digits only, at most six */
  onChange: (digits: string) => void
  readOnly?: boolean
  autoFocus?: boolean
  inputRef?: Ref<HTMLInputElement>
  label?: string
  className?: string
}) {
  return (
    <label className={`relative block ${className}`}>
      <input ref={inputRef} value={value} onChange={(e) => onChange(codeDigits(e.target.value))} readOnly={readOnly}
        inputMode="numeric" autoComplete="one-time-code" autoFocus={autoFocus} pattern="[0-9]*"
        aria-label={label}
        className="absolute inset-0 h-full w-full bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent" />
      <span aria-hidden="true" className="pointer-events-none grid grid-cols-6 gap-2">
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <span key={i} data-testid="code-box"
            className={`flex h-12 items-center justify-center rounded-lg border-2 text-xl font-semibold text-brown-dark ${i === value.length ? 'border-brown-btn' : 'border-border'}`}>
            {value[i] ?? ''}
          </span>
        ))}
      </span>
    </label>
  )
}
