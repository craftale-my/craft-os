import { Navigate } from 'react-router-dom'
import { useAuth } from './AuthContext'
import { useCan } from '../../shared/lib/permissions'
import { useLookups } from '../../shared/lib/lookups'
import type { Rank, Capability } from '../../shared/types'

interface Props {
  children: React.ReactNode
  requireRank?: Rank[]
  /** Capability required to view this route (redirects to /profile if missing). */
  requireCap?: Capability
}

function Spinner() {
  return (
    <div className="min-h-screen bg-cream flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-[#8B6344] border-t-transparent animate-spin" />
    </div>
  )
}

/** All protected routes — requires auth + completed onboarding (managers exempt). */
export function ProtectedRoute({ children, requireRank, requireCap }: Props) {
  const { user, staff, loading } = useAuth()
  const { can } = useCan()
  const { loading: capsLoading } = useLookups()

  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace />

  // Redirect to onboarding if not yet completed (managers bypass)
  if (staff && !staff.onboarding_completed && staff.rank !== 'manager') {
    return <Navigate to="/onboarding" replace />
  }

  // Role capabilities come from the database; until they arrive the built-in defaults would send a
  // freshly loaded page to /profile even though the role does have the capability.
  if (requireCap && capsLoading) return <Spinner />

  if (requireCap && !can(requireCap)) {
    return <Navigate to="/profile" replace />
  }

  if (requireRank && staff && !requireRank.includes(staff.rank)) {
    return <Navigate to="/profile" replace />
  }

  return <>{children}</>
}

/** Onboarding route — requires auth, redirects away if already onboarded. */
export function OnboardingRoute({ children }: { children: React.ReactNode }) {
  const { user, staff, loading } = useAuth()

  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace />

  if (staff?.onboarding_completed || staff?.rank === 'manager') {
    const dest = staff.rank === 'manager' || staff.rank === 'supervisor' ? '/team' : '/profile'
    return <Navigate to={dest} replace />
  }

  return <>{children}</>
}
