import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Repeat2, RotateCcw } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { getSplitCycleResetRequest, hasSplitCycleProgress } from '../../domain/scheduling/controls'
import { useAuth } from '../../services/auth/AuthProvider'
import { useTraining } from '../../services/training/TrainingProvider'
import { useWorkouts } from '../../services/workouts/WorkoutProvider'
import type { SplitCycleResetRequest } from '../../types/scheduling'
import './split-controls.css'

type RepeatChoice = { slotId: string; label: string; routineId: string; routineToken: string }
type Approval = {
  ownerId: string
  splitToken: string
  splitName: string
} & (
  | { kind: 'repeat'; choices: RepeatChoice[] }
  | { kind: 'reset'; request: SplitCycleResetRequest; mode: 'rolling' | 'adaptive' }
)

// Listener snapshots can reorder fields without changing the saved record.
function snapshotToken(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(snapshotToken).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${snapshotToken(entry)}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

export default function SplitControls() {
  const training = useTraining()
  const workouts = useWorkouts()
  const { user, account, status, error: authError } = useAuth()
  const navigate = useNavigate()
  const [approval, setApproval] = useState<Approval | null>(null)
  const [selectedSlotId, setSelectedSlotId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(() => navigator.onLine)
  const inFlight = useRef(false)
  const returnFocus = useRef<HTMLButtonElement | null>(null)
  const panel = useRef<HTMLElement | null>(null)
  const latestUid = useRef(user?.uid)
  latestUid.current = user?.uid

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine)
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  const split = training.splits.find(
    (item) => item.id === training.activeSplitId && !item.archived && item.ownerId === user?.uid,
  )
  const choices: RepeatChoice[] =
    split?.slots.flatMap((slot) => {
      const routine = training.routines.find(
        (item) => item.id === slot.routineId && !item.archived && item.ownerId === user?.uid,
      )
      return slot.isRestDay || !routine
        ? []
        : [
            {
              slotId: slot.id,
              label: `${slot.label} · ${routine.name}`,
              routineId: routine.id,
              routineToken: snapshotToken(routine),
            },
          ]
    }) ?? []
  const generalBlock =
    status !== 'ready' || !user || !account || account.profile.uid !== user.uid
      ? 'Wait for your account to finish loading.'
      : training.loading || workouts.loading
        ? 'Wait for your training and workouts to finish loading.'
        : authError || training.error || workouts.error
          ? 'Resolve the sync error before using split controls.'
          : workouts.activeSession
            ? 'Finish or end your active workout before using split controls.'
            : workouts.writable !== true
              ? 'Another tab is editing your workouts. Close it before using split controls.'
              : training.recoveryCount ||
                  workouts.recoveryCount ||
                  workouts.unreadableCount ||
                  workouts.rejectedSessions.length
                ? 'Resolve your saved recovery work before using split controls.'
                : workouts.localSaving ||
                    account.hasPendingWrites ||
                    training.hasPendingWrites ||
                    workouts.hasPendingWrites
                  ? 'Wait for your latest changes to sync before using split controls.'
                  : ''
  const resetBlock =
    generalBlock ||
    (!online
      ? 'Reconnect to reset your cycle.'
      : training.fromCache || workouts.fromCache
        ? 'Wait for server confirmation of your training and workout data before resetting.'
        : '')
  const progressed = Boolean(
    split && hasSplitCycleProgress(split, workouts.rollingProgress, workouts.adaptiveProgress),
  )
  const currentResetRequest =
    split && split.mode !== 'fixed'
      ? getSplitCycleResetRequest(split, workouts.rollingProgress, workouts.adaptiveProgress)
      : null
  const selectedChoice =
    approval?.kind === 'repeat'
      ? approval.choices.find((item) => item.slotId === selectedSlotId)
      : undefined
  const currentRoutine = training.routines.find((item) => item.id === selectedChoice?.routineId)
  const changed = approval
    ? approval.ownerId !== user?.uid ||
      account?.profile.uid !== approval.ownerId ||
      !split ||
      snapshotToken(split) !== approval.splitToken ||
      (approval.kind === 'repeat'
        ? !selectedChoice ||
          !currentRoutine ||
          snapshotToken(currentRoutine) !== selectedChoice.routineToken ||
          !choices.some(
            (item) => item.slotId === selectedSlotId && item.routineId === currentRoutine.id,
          )
        : !currentResetRequest ||
          currentResetRequest.splitId !== approval.request.splitId ||
          currentResetRequest.splitRevision !== approval.request.splitRevision ||
          currentResetRequest.progressToken !== approval.request.progressToken)
    : false
  const dialogProblem = changed
    ? 'Your account, split, routine, or cycle progress changed. Close this dialog and review the latest setup before continuing.'
    : error
  const dialogBlock = approval?.kind === 'reset' ? resetBlock : generalBlock

  function open(kind: 'repeat' | 'reset', trigger: HTMLButtonElement) {
    if (!split || !user || busy || generalBlock) return
    if (kind === 'repeat' && !choices.length) return
    if (
      kind === 'reset' &&
      (resetBlock || !progressed || !currentResetRequest || split.mode === 'fixed')
    )
      return
    returnFocus.current = trigger
    setError('')
    setNotice('')
    const base = { ownerId: user.uid, splitToken: snapshotToken(split), splitName: split.name }
    if (kind === 'repeat') {
      setApproval({ ...base, kind, choices })
      setSelectedSlotId(choices[0].slotId)
    } else if (currentResetRequest && split.mode !== 'fixed') {
      setApproval({ ...base, kind, request: { ...currentResetRequest }, mode: split.mode })
    }
  }

  async function confirm() {
    if (!approval || inFlight.current || busy || changed || dialogBlock) return
    inFlight.current = true
    setBusy(true)
    setError('')
    const ownerId = approval.ownerId
    try {
      if (approval.kind === 'repeat') {
        if (!currentRoutine) return
        const id = await workouts.startWorkout(currentRoutine)
        if (latestUid.current === ownerId) {
          setApproval(null)
          navigate(`/train/${id}`)
        }
      } else {
        await workouts.resetSplitCycle(approval.request)
        if (latestUid.current === ownerId) {
          setApproval(null)
          setNotice('Cycle reset. Saved workout history and other splits are unchanged.')
        }
      }
    } catch (failure) {
      if (latestUid.current === ownerId)
        setError(
          failure instanceof Error ? failure.message : 'This change could not be saved. Try again.',
        )
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  if (!split && !approval) return null

  return (
    <section className="split-controls" aria-label="Split controls" ref={panel} tabIndex={-1}>
      <h3>Make room for a change.</h3>
      <p>
        Repeat a routine from this split or start a fresh cycle while keeping your workout history.
      </p>
      <div className="split-controls-actions">
        <button
          className="btn btn-secondary"
          disabled={busy || Boolean(generalBlock) || !choices.length}
          onClick={(event) => open('repeat', event.currentTarget)}
        >
          <Repeat2 size={17} aria-hidden="true" /> Repeat a workout
        </button>
        {split?.mode === 'fixed' ? (
          <Link className="btn btn-secondary" to="/plan/calendar">
            Manage calendar dates
          </Link>
        ) : (
          <button
            className="btn btn-secondary"
            disabled={busy || Boolean(resetBlock) || !progressed}
            onClick={(event) => open('reset', event.currentTarget)}
          >
            <RotateCcw size={17} aria-hidden="true" /> Reset cycle
          </button>
        )}
      </div>
      {!choices.length && (
        <p>No available training routines in this split. Edit your split to add one.</p>
      )}
      {split?.mode === 'fixed' ? (
        <p>
          Fixed splits use calendar dates. Replace the calendar from its date controls to start
          again.
        </p>
      ) : (
        <>
          {!progressed && <p>This split is already at the start of its cycle.</p>}
          {resetBlock && resetBlock !== generalBlock && <p role="status">{resetBlock}</p>}
        </>
      )}
      {generalBlock && <p role="status">{generalBlock}</p>}
      {notice && <p role="status">{notice}</p>}
      <Dialog.Root
        open={Boolean(approval)}
        onOpenChange={(openState) => {
          if (!openState && !busy) setApproval(null)
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content
            className="dialog-content split-controls-dialog"
            onCloseAutoFocus={(event) => {
              const trigger = returnFocus.current
              const target = trigger?.isConnected && !trigger.disabled ? trigger : panel.current
              if (target) {
                event.preventDefault()
                target.focus()
              }
            }}
            onEscapeKeyDown={(event) => {
              if (busy) event.preventDefault()
            }}
            onPointerDownOutside={(event) => {
              if (busy) event.preventDefault()
            }}
          >
            <Dialog.Title>
              {approval?.kind === 'repeat'
                ? 'Repeat a workout?'
                : `Reset ${approval?.splitName} cycle?`}
            </Dialog.Title>
            <Dialog.Description>
              {approval?.kind === 'repeat'
                ? 'Start a separate workout using the current saved routine, with fresh, blank performed sets. It will not consume or advance any split days. Saved history stays available.'
                : approval?.mode === 'rolling'
                  ? 'Rolling will start at the first training slot, with no remaining rest wait. Saved workout history and progress in your other splits stay available.'
                  : 'Adaptive will make every training day available in a fresh cycle. Your actual training history will still inform its recommendations. Saved history and progress in your other splits stay available.'}
            </Dialog.Description>
            {approval?.kind === 'repeat' && (
              <div className="field">
                <label htmlFor="repeat-split-slot">Workout to repeat</label>
                <select
                  id="repeat-split-slot"
                  className="input"
                  value={selectedSlotId}
                  disabled={busy}
                  onChange={(event) => {
                    setSelectedSlotId(event.target.value)
                    setError('')
                  }}
                >
                  {approval.choices.map((choice) => (
                    <option key={choice.slotId} value={choice.slotId}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {dialogBlock && <p role="status">{dialogBlock}</p>}
            {dialogProblem && (
              <p role="alert" className="workout-error">
                {dialogProblem}
              </p>
            )}
            <div className="split-controls-dialog-actions">
              <Dialog.Close asChild>
                <button className="btn btn-secondary" disabled={busy}>
                  Cancel
                </button>
              </Dialog.Close>
              <button
                className="btn btn-primary"
                disabled={busy || Boolean(dialogBlock) || changed}
                onClick={() => void confirm()}
              >
                {busy
                  ? approval?.kind === 'repeat'
                    ? 'Starting…'
                    : 'Resetting…'
                  : approval?.kind === 'repeat'
                    ? 'Start repeated workout'
                    : 'Confirm cycle reset'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}
