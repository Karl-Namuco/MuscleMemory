import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { CalendarDays, Clock3, Play, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { getAdaptiveRecommendation } from '../../domain/scheduling/adaptive'
import { useAuth } from '../../services/auth/AuthProvider'
import { useTraining } from '../../services/training/TrainingProvider'
import { useWorkouts } from '../../services/workouts/WorkoutProvider'
import type { AdaptiveCandidate, AdaptiveRequest } from '../../types/adaptiveScheduling'
import { defaultPreferences } from '../../types/profile'
import { EXERCISE_EQUIPMENT, MUSCLE_GROUPS, type MuscleGroup } from '../../types/training'
import { useAdaptiveInputs } from './useAdaptiveInputs'
import './workouts.css'
import './adaptive.css'

type Props = { disabled?: boolean; onStartingChange?: (starting: boolean) => void }
type Soreness = NonNullable<AdaptiveRequest['soreness'][MuscleGroup]>
const SORENESS_LEVELS: Soreness[] = ['none', 'mild', 'moderate', 'high']

export default function AdaptiveRecommendation({ disabled = false, onStartingChange }: Props) {
  const training = useTraining()
  const workouts = useWorkouts()
  const { user, account } = useAuth()
  const navigate = useNavigate()
  const [now, setNow] = useState(Date.now)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [confirmRest, setConfirmRest] = useState(false)
  const inFlight = useRef(false)
  const latestUid = useRef(user?.uid)
  latestUid.current = user?.uid
  const [fallbackPreferences] = useState(defaultPreferences)
  const preferences = account?.preferences ?? fallbackPreferences
  const { request, updateRequest, resetRequest, scope, date } = useAdaptiveInputs(
    user?.uid,
    preferences,
    now,
  )
  const [timeDraft, setTimeDraft] = useState<{ scope: string; value: string } | null>(null)
  const timeValue = timeDraft?.scope === scope ? timeDraft.value : String(request.timeBudgetMinutes)
  const validTime = /^\d+$/.test(timeValue) && Number(timeValue) >= 5 && Number(timeValue) <= 240
  const split = training.splits.find((item) => item.id === training.activeSplitId) ?? null
  const recommendation = getAdaptiveRecommendation({
    split,
    routines: training.routines,
    exercises: training.exercises,
    sessions: workouts.sessions,
    progress: workouts.adaptiveProgress,
    preferences,
    request,
    now,
  })
  const primary = recommendation.kind === 'workout' ? recommendation.candidates[0] : undefined
  const alternatives = recommendation.kind === 'workout' ? recommendation.candidates.slice(1) : []
  const blocked =
    disabled ||
    starting ||
    !validTime ||
    !user ||
    !account ||
    training.loading ||
    workouts.loading ||
    workouts.writable === false ||
    Boolean(workouts.activeSession) ||
    Boolean(training.error || workouts.error) ||
    training.hasPendingWrites ||
    workouts.hasPendingWrites ||
    account.hasPendingWrites

  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = window.setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  async function start(candidate: AdaptiveCandidate) {
    if (inFlight.current || blocked || recommendation.kind !== 'workout') return
    inFlight.current = true
    setStarting(true)
    onStartingChange?.(true)
    setError('')
    const uid = user.uid
    try {
      const id = await workouts.startWorkout(candidate.routine, {
        scheduled: true,
        adaptive: {
          splitId: recommendation.splitId,
          slotId: candidate.slotId,
          sequence: recommendation.sequence,
          splitRevision: recommendation.splitRevision,
          request,
        },
        ...(request.allowRestDay ? { allowEarly: true } : {}),
      })
      if (latestUid.current === uid) navigate(`/train/${id}`)
    } catch (failure) {
      if (latestUid.current === uid)
        setError(failure instanceof Error ? failure.message : 'This workout could not be started.')
    } finally {
      inFlight.current = false
      setStarting(false)
      onStartingChange?.(false)
    }
  }

  function sorenessChanged(muscle: MuscleGroup, value: string) {
    const soreness = { ...request.soreness }
    if (SORENESS_LEVELS.includes(value as Soreness)) soreness[muscle] = value as Soreness
    else delete soreness[muscle]
    updateRequest({ ...request, soreness })
  }

  if (training.loading || workouts.loading) return null

  return (
    <section
      className="card rolling-recommendation adaptive-recommendation"
      aria-label="Your next workout"
    >
      <div className="rolling-recommendation-heading">
        <CalendarDays size={23} aria-hidden="true" />
        <p className="eyebrow">{split?.name} · Adaptive mode</p>
      </div>
      <div className="rolling-recommendation-copy" aria-live="polite">
        <h2>
          {!validTime
            ? 'Set your available time.'
            : primary
              ? primary.routine.name
              : recommendation.kind === 'rest'
                ? 'A little room to recover.'
                : recommendation.kind === 'unavailable'
                  ? 'No workout fits these inputs.'
                  : 'Put your split in motion.'}
        </h2>
        {validTime && <p>{recommendation.reason}</p>}
      </div>

      <details className="adaptive-inputs">
        <summary>
          <SlidersHorizontal size={17} aria-hidden="true" /> Today’s inputs
        </summary>
        <p className="subtle-caption">
          For {date} in {preferences.timeZone}. Saved in this tab for this account today; your
          profile preferences stay unchanged.
        </p>
        <fieldset disabled={starting} className="adaptive-input-fields">
          <label className="adaptive-time-field">
            Available time (minutes)
            <input
              className="input"
              type="number"
              min="5"
              max="240"
              step="1"
              inputMode="numeric"
              value={timeValue}
              aria-invalid={!validTime}
              aria-describedby={!validTime ? 'adaptive-time-error' : undefined}
              onChange={(event) => {
                const value = event.target.value
                setTimeDraft({ scope, value })
                if (/^\d+$/.test(value) && Number(value) >= 5 && Number(value) <= 240)
                  updateRequest({ ...request, timeBudgetMinutes: Number(value) })
              }}
            />
          </label>
          {!validTime && (
            <p className="adaptive-input-error" id="adaptive-time-error">
              Choose a whole number from 5 to 240 minutes.
            </p>
          )}
          <fieldset className="adaptive-option-group">
            <legend>Available equipment</legend>
            <div className="adaptive-check-grid">
              {EXERCISE_EQUIPMENT.map((equipment) => (
                <label key={equipment}>
                  <input
                    type="checkbox"
                    checked={request.equipment.includes(equipment)}
                    onChange={(event) =>
                      updateRequest({
                        ...request,
                        equipment: event.target.checked
                          ? [...request.equipment, equipment]
                          : request.equipment.filter((item) => item !== equipment),
                      })
                    }
                  />
                  {equipment}
                </label>
              ))}
            </div>
          </fieldset>
          <details className="adaptive-check-in">
            <summary>Recovery check-in (optional)</summary>
            <p className="subtle-caption">
              Unreported means unknown. Soreness and recent training help rank your options.
            </p>
            <div className="adaptive-soreness-grid">
              {MUSCLE_GROUPS.map((muscle) => (
                <label key={muscle}>
                  {muscle}
                  <select
                    className="input"
                    aria-label={`Soreness: ${muscle}`}
                    value={request.soreness[muscle] ?? ''}
                    onChange={(event) => sorenessChanged(muscle, event.target.value)}
                  >
                    <option value="">Unreported</option>
                    <option value="none">None</option>
                    <option value="mild">Mild</option>
                    <option value="moderate">Moderate</option>
                    <option value="high">High</option>
                  </select>
                </label>
              ))}
            </div>
          </details>
          <details className="adaptive-check-in">
            <summary>Muscles to avoid loading</summary>
            <p className="subtle-caption">
              For pain, injury or another restriction. Exercises involving these muscles are
              excluded from every option.
            </p>
            <div className="adaptive-check-grid">
              {MUSCLE_GROUPS.map((muscle) => (
                <label key={muscle}>
                  <input
                    type="checkbox"
                    aria-label={`Avoid ${muscle}`}
                    checked={request.avoidMuscles.includes(muscle)}
                    onChange={(event) =>
                      updateRequest({
                        ...request,
                        avoidMuscles: event.target.checked
                          ? [...request.avoidMuscles, muscle]
                          : request.avoidMuscles.filter((item) => item !== muscle),
                      })
                    }
                  />
                  {muscle}
                </label>
              ))}
            </div>
          </details>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => {
              resetRequest()
              setTimeDraft(null)
              setError('')
            }}
          >
            <RotateCcw size={16} aria-hidden="true" /> Reset today’s inputs
          </button>
        </fieldset>
      </details>

      {validTime && primary && (
        <div className="adaptive-primary">
          <CandidateDetails candidate={primary} />
          <button
            className="btn btn-primary"
            disabled={blocked}
            onClick={() => void start(primary)}
          >
            <Play size={17} aria-hidden="true" />
            {starting ? 'Starting…' : 'Start recommended workout'}
          </button>
        </div>
      )}
      {validTime && alternatives.length > 0 && (
        <details className="adaptive-alternatives">
          <summary>Other workout options ({alternatives.length})</summary>
          <div className="adaptive-alternative-list">
            {alternatives.map((candidate) => (
              <article className="adaptive-alternative" key={candidate.slotId}>
                <h3>{candidate.routine.name}</h3>
                <CandidateDetails candidate={candidate} />
                <button
                  className="btn btn-secondary"
                  disabled={blocked}
                  onClick={() => void start(candidate)}
                >
                  <Play size={16} aria-hidden="true" /> Start {candidate.routine.name}
                </button>
              </article>
            ))}
          </div>
        </details>
      )}
      {validTime && recommendation.kind === 'rest' && !request.allowRestDay && (
        <button
          className="btn btn-secondary"
          disabled={blocked}
          onClick={() => setConfirmRest(true)}
        >
          Show workout options
        </button>
      )}
      {request.allowRestDay && (
        <p className="subtle-caption">
          Workout options can include planned rest days today. Equipment and muscle restrictions
          still apply.
        </p>
      )}
      {workouts.activeSession && (
        <Link className="text-link" to={`/train/${workouts.activeSession.id}`}>
          Resume current workout
        </Link>
      )}
      {(training.hasPendingWrites || workouts.hasPendingWrites || account?.hasPendingWrites) && (
        <p className="subtle-caption">
          Wait for your latest changes to sync before starting an adaptive workout.
        </p>
      )}
      {workouts.writable === false && (
        <p className="subtle-caption">
          Another tab is editing your workouts. Close it to start a workout here.
        </p>
      )}
      {(training.error || workouts.error || error) && (
        <p className="workout-error" role="alert">
          {error || training.error || workouts.error}
        </p>
      )}
      {(recommendation.kind === 'none' || recommendation.kind === 'unsupported') && (
        <Link className="btn btn-secondary" to="/plan/splits">
          Manage splits
        </Link>
      )}
      <Dialog.Root
        open={confirmRest && recommendation.kind === 'rest'}
        onOpenChange={setConfirmRest}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content className="dialog-content">
            <Dialog.Title>Show workout options for a planned rest day?</Dialog.Title>
            <Dialog.Description>
              Your schedule has rest planned today. You can review workout options while keeping
              your time, equipment and muscle restrictions. Reviewing options does not start a
              workout.
            </Dialog.Description>
            <div className="workout-dialog-actions">
              <Dialog.Close asChild>
                <button className="btn btn-secondary">Keep resting</button>
              </Dialog.Close>
              <button
                className="btn btn-primary"
                disabled={blocked}
                onClick={() => {
                  updateRequest({ ...request, allowRestDay: true })
                  setConfirmRest(false)
                }}
              >
                Show workout options
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}

function CandidateDetails({ candidate }: { candidate: AdaptiveCandidate }) {
  return (
    <>
      <div className="workout-routine-meta">
        <span>
          <Clock3 size={15} aria-hidden="true" /> About {candidate.estimatedMinutes} min
        </span>
        <span>
          {candidate.routine.exercises.length}{' '}
          {candidate.routine.exercises.length === 1 ? 'exercise' : 'exercises'}
        </span>
      </div>
      <ul className="adaptive-reasons" aria-label={`Why ${candidate.routine.name}`}>
        {candidate.reasons.map((reason, index) => (
          <li key={`${index}-${reason}`}>{reason}</li>
        ))}
      </ul>
      {candidate.adapted && (
        <p className="adaptive-adaptation">
          {candidate.removedExerciseIds.length} optional{' '}
          {candidate.removedExerciseIds.length === 1 ? 'exercise omitted' : 'exercises omitted'} to
          fit today’s inputs. Your saved routine stays unchanged. This shorter workout counts toward
          your split only if you choose to count it when finishing.
        </p>
      )}
    </>
  )
}
