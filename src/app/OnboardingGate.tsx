import type { ReactNode } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../services/auth/AuthProvider'

/** A late confirmed profile must recover an initial cached redirect into setup. */
export default function OnboardingGate({ children }: { children: ReactNode }) {
  const { account } = useAuth()
  const [params] = useSearchParams()
  if (
    account?.profile.onboardingCompleted &&
    !account.hasPendingWrites &&
    !account.fromCache &&
    params.get('edit') !== '1'
  )
    return <Navigate to="/today" replace />
  return children
}
