import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useCan } from '../../shared/lib/permissions'
import { Button } from '../../shared/components/ui'
import { discardDraft } from './accountsApi'
import { canDiscard } from './docs'
import type { AcDraft } from './types'

interface Props {
  draft: Pick<AcDraft, 'id' | 'status' | 'created_by'> | null
  backTo: string
  disabled?: boolean
}

export function DiscardButton({ draft, backTo, disabled }: Props) {
  const { staff } = useAuth()
  const { can } = useCan()
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!draft || !canDiscard(draft, staff?.id, can('accounts_approve'))) return null

  const discard = async () => {
    setBusy(true)
    setError(null)
    try {
      await discardDraft(draft.id)
      navigate(backTo)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Discarding failed')
      setBusy(false)
    }
  }

  if (!confirming) {
    return <Button variant="ghost" className="text-bad" disabled={disabled || busy} onClick={() => setConfirming(true)}>Discard</Button>
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm text-brown-dark">Discard this for good?</span>
      <Button variant="danger" size="sm" disabled={disabled || busy} onClick={discard}>Yes, discard</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setConfirming(false); setError(null) }}>Keep</Button>
      {error && <span role="alert" className="text-sm text-bad">{error}</span>}
    </span>
  )
}
