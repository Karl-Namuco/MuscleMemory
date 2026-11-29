import { useMemo, useState } from 'react'
import { defaultAdaptiveRequest } from '../../domain/scheduling/adaptive'
import { localDate } from '../../domain/scheduling/fixed'
import { adaptiveRequestSchema } from '../../schemas/adaptiveScheduling'
import type { AdaptiveRequest } from '../../types/adaptiveScheduling'
import type { UserPreferences } from '../../types/profile'

const PREFIX = 'muscle-memory:adaptive-inputs:'

function readRequest(key: string | null, defaults: AdaptiveRequest): AdaptiveRequest {
  if (!key) return defaults
  try {
    const saved = sessionStorage.getItem(key)
    if (!saved) return defaults
    const parsed = adaptiveRequestSchema.safeParse(JSON.parse(saved))
    return parsed.success ? parsed.data : defaults
  } catch {
    return defaults
  }
}

/** These are a single tab's daily inputs, separate from saved account preferences. */
export function useAdaptiveInputs(
  uid: string | undefined,
  preferences: UserPreferences,
  now: number,
) {
  const date = localDate(now, preferences.timeZone)
  const key = uid ? `${PREFIX}${uid}:${date}` : null
  const defaults = useMemo(() => defaultAdaptiveRequest(preferences), [preferences])
  const recovered = useMemo(() => readRequest(key, defaults), [key, defaults])
  const [saved, setSaved] = useState<{ key: string | null; request: AdaptiveRequest } | null>(null)
  const request = saved?.key === key ? saved.request : recovered

  function updateRequest(next: AdaptiveRequest) {
    const parsed = adaptiveRequestSchema.safeParse(next)
    if (!parsed.success) return
    setSaved({ key, request: parsed.data })
    if (!key) return
    try {
      sessionStorage.setItem(key, JSON.stringify(parsed.data))
    } catch {
      // Recommendations remain usable when this browser blocks session storage.
    }
  }

  function resetRequest() {
    setSaved({ key, request: defaults })
    if (!key) return
    try {
      sessionStorage.removeItem(key)
    } catch {
      // The in-memory reset still applies to the current visit.
    }
  }

  return { request, updateRequest, resetRequest, scope: key ?? `signed-out:${date}`, date }
}
