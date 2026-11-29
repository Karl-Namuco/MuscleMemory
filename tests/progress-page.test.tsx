import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXERCISES } from '../src/data/exercises'
import { createPlannedSet, exerciseSnapshot } from '../src/domain/training/helpers'
import ProgressPage from '../src/features/progress/ProgressPage'
import { workoutSessionSchema } from '../src/schemas/workout'
import { defaultPreferences } from '../src/types/profile'
import type { TrackingType } from '../src/types/training'
import type { LoggedSet, WorkoutSession } from '../src/types/workout'

const mock = vi.hoisted(() => ({
  sessions: [] as WorkoutSession[],
  unit: 'kg' as 'kg' | 'lb',
  loading: false,
  pending: false,
  cached: false,
  error: null as string | null,
  retry: vi.fn(),
  timeZone: 'UTC',
  weekStartsOn: 1 as 0 | 1,
}))

vi.mock('../src/services/auth/AuthProvider', () => ({
  useAuth: () => ({
    user: { uid: 'alex' },
    account: {
      preferences: {
        ...defaultPreferences(),
        weightUnit: mock.unit,
        timeZone: mock.timeZone,
        weekStartsOn: mock.weekStartsOn,
      },
    },
  }),
}))

vi.mock('../src/services/workouts/WorkoutProvider', () => ({
  useWorkouts: () => ({
    sessions: mock.sessions,
    loading: mock.loading,
    hasPendingWrites: mock.pending,
    fromCache: mock.cached,
    error: mock.error,
    retrySync: mock.retry,
  }),
}))

const now = Date.parse('2026-11-29T12:00:00Z')
const exerciseNames: Record<TrackingType, string> = {
  'weight-reps': 'Bench press',
  reps: 'Push-up',
  duration: 'Plank',
  'distance-duration': 'Run',
  'assisted-reps': 'Assisted pull-up',
}

function session(
  id: string,
  day: string,
  tracking: TrackingType = 'weight-reps',
  sets: Partial<LoggedSet>[] = [{}],
  patch: Partial<WorkoutSession> = {},
) {
  const startedAt = Date.parse(`${day}T10:00:00Z`)
  const snapshot = exerciseSnapshot(EXERCISES.find((item) => item.trackingType === tracking)!)
  snapshot.name = exerciseNames[tracking]
  return workoutSessionSchema.parse({
    id,
    ownerId: 'alex',
    schemaVersion: 1,
    revision: 1,
    mutationId: `mutation-${id}`,
    previousMutationId: null,
    createdAt: startedAt,
    updatedAt: startedAt + 120_000,
    status: 'completed',
    startedAt,
    endedAt: startedAt + 120_000,
    elapsedSeconds: 120,
    timerEndAt: null,
    routineId: 'routine',
    routineRevision: 1,
    routineName: `Workout ${id}`,
    notes: '',
    exercises: [
      {
        id: `entry-${tracking}`,
        exerciseId: `exercise-${tracking}`,
        snapshot,
        originalExerciseId: null,
        plannedSets: sets.map((_, index) => ({
          ...createPlannedSet(tracking),
          id: `planned-${index}`,
        })),
        sets: sets.map((values, index) => ({
          id: `set-${index}`,
          type: 'working',
          weightKg: ['weight-reps', 'assisted-reps'].includes(tracking) ? 50 : null,
          reps: ['weight-reps', 'assisted-reps', 'reps'].includes(tracking) ? 8 : null,
          durationSeconds: ['duration', 'distance-duration'].includes(tracking) ? 60 : null,
          distanceMeters: tracking === 'distance-duration' ? 500 : null,
          rpe: null,
          completedAt: startedAt + 60_000,
          ...values,
        })),
        restSeconds: 60,
        optional: false,
        supersetGroup: null,
        notes: '',
      },
    ],
    splitContext: null,
    completionKey: id,
    ...patch,
  })
}

function app() {
  return (
    <MemoryRouter>
      <ProgressPage />
    </MemoryRouter>
  )
}

function metric(label: string) {
  return within(screen.getByLabelText('Available history totals'))
    .getByText(label, { exact: true })
    .closest('section')!
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now)
  mock.sessions = []
  mock.unit = 'kg'
  mock.loading = false
  mock.pending = false
  mock.cached = false
  mock.error = null
  mock.timeZone = 'UTC'
  mock.weekStartsOn = 1
  mock.retry.mockReset()
})

afterEach(() => vi.restoreAllMocks())

describe('progress dashboard', () => {
  it('shows actual available-history work and keeps ended-early sessions separate from completions', async () => {
    const user = userEvent.setup()
    mock.sessions = [
      session('complete', '2026-11-25', 'weight-reps', [
        { weightKg: 60, reps: 6 },
        { type: 'warmup', weightKg: 1000, reps: 20 },
        { completedAt: null, weightKg: 999, reps: 999 },
      ]),
      session('early', '2026-11-26', 'weight-reps', [{}], {
        status: 'abandoned',
        completionKey: null,
      }),
      session('foreign', '2026-11-27', 'weight-reps', [{}], { ownerId: 'other-account' }),
      session('open', '2026-11-28', 'weight-reps', [{}], {
        status: 'active',
        endedAt: null,
        completionKey: null,
      }),
    ]
    render(app())

    expect(metric('Completed workouts')).toHaveTextContent(
      '1 session ended early, counted separately',
    )
    expect(within(metric('Completed workouts')).getByText('1')).toBeInTheDocument()
    expect(within(metric('Days trained')).getByText('2')).toBeInTheDocument()
    expect(within(metric('Working sets')).getByText('2')).toBeInTheDocument()
    expect(metric('External load volume')).toHaveTextContent('760 kg')
    expect(screen.getByText('Current goal: 3 sessions / week')).toBeInTheDocument()
    expect(screen.getByText(/latest 200 saved sessions/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Latest saved session/ })).toHaveAttribute(
      'href',
      '/history/early',
    )

    await user.click(screen.getByText('View weekly data'))
    const table = screen.getByRole('table', { name: /Weekly training in UTC/ })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(9)
    expect(rows.at(-1)).toHaveTextContent('2026-11-23')
    expect(
      within(rows.at(-1)!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['1', '2', '2', '760'])
    expect(
      within(rows[1])
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['0', '0', '0', '0'])
  })

  it('converts canonical kilograms only for display and links the actual load record to its workout', () => {
    mock.sessions = [session('load', '2026-11-25')]
    const original = structuredClone(mock.sessions)
    mock.unit = 'lb'
    const view = render(app())

    expect(metric('External load volume')).toHaveTextContent('881.85 lb')
    expect(screen.getByText('110.23 lb × 8 reps', { selector: 'strong' })).toBeInTheDocument()
    const record = screen.getByRole('link', { name: /Heaviest load/ })
    expect(record).toHaveTextContent('110.23 lb')
    expect(record).toHaveTextContent('Performed for 8 reps')
    expect(record).toHaveAttribute('href', '/history/load')

    mock.unit = 'kg'
    view.rerender(app())
    expect(screen.getByText('50 kg × 8 reps', { selector: 'strong' })).toBeInTheDocument()
    expect(metric('External load volume')).toHaveTextContent('400 kg')
    expect(mock.sessions).toEqual(original)
  })

  it('filters trend readings by range and exercise while keeping saved records in their labeled scope', async () => {
    const user = userEvent.setup()
    mock.sessions = [
      session('old', '2026-09-01', 'weight-reps', [{ weightKg: 80, reps: 3 }]),
      session('recent', '2026-11-25', 'weight-reps', [{ weightKg: 60, reps: 8 }]),
      session('pushups', '2026-11-26', 'reps', [{ reps: 24 }]),
    ]
    render(app())

    expect(screen.getByLabelText('Exercise')).toHaveValue('exercise-weight-reps:weight-reps')
    expect(screen.getByText('60 kg × 8 reps', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Heaviest load/ })).toHaveAttribute(
      'href',
      '/history/old',
    )
    await user.click(screen.getByText('View trend data & workouts'))
    let table = screen.getByRole('table', { name: /Bench press · best actual set/ })
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).queryByText('80 kg × 3 reps')).not.toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Trend range'), 'all')
    table = screen.getByRole('table', { name: /Bench press · best actual set/ })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(within(table).getByText('80 kg × 3 reps')).toBeInTheDocument()
    expect(within(table).getByRole('link', { name: /View workout from Sep 1/ })).toHaveAttribute(
      'href',
      '/history/old',
    )

    await user.selectOptions(screen.getByLabelText('Exercise'), 'exercise-reps:reps')
    expect(screen.getByRole('link', { name: /Most reps in one set/ })).toHaveTextContent('24 reps')
    expect(screen.getByRole('link', { name: /Most reps in one set/ })).toHaveAttribute(
      'href',
      '/history/pushups',
    )
    expect(screen.queryByRole('link', { name: /Heaviest load/ })).not.toBeInTheDocument()
    expect(
      screen.getByText('Most reps in one checked non-warm-up set per workout.'),
    ).toBeInTheDocument()
  })

  it('renders duration and distance readings with their own units and excludes assistance from load records', async () => {
    const user = userEvent.setup()
    mock.unit = 'lb'
    mock.sessions = [
      session('assisted', '2026-11-25', 'assisted-reps', [{ weightKg: 100, reps: 20 }]),
      session('plank', '2026-11-26', 'duration', [{ durationSeconds: 90 }]),
      session('run', '2026-11-27', 'distance-duration', [
        { distanceMeters: 1500, durationSeconds: 480 },
      ]),
    ]
    render(app())
    expect(metric('External load volume')).toHaveTextContent('0 lb')
    expect(metric('Working sets')).toHaveTextContent('3')
    expect(screen.queryByRole('option', { name: /Assisted pull-up/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Longest duration/ })).toHaveTextContent('90 sec')
    await user.selectOptions(
      screen.getByLabelText('Exercise'),
      'exercise-distance-duration:distance-duration',
    )
    expect(screen.getByText('1,500 m · 480 sec', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Farthest distance/ })).toHaveTextContent('1,500 m')
    expect(screen.getByRole('link', { name: /Farthest distance/ })).toHaveAttribute(
      'href',
      '/history/run',
    )
  })

  it('makes zero recent weeks and a single older trend reading explicit', async () => {
    const user = userEvent.setup()
    mock.sessions = [session('older', '2026-09-01')]
    render(app())
    expect(
      screen.getByText(/No completed workouts or checked non-warm-up sets in these 8 weeks/),
    ).toBeInTheDocument()
    expect(screen.getByText('No readings in these 8 weeks.')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Trend range'), 'all')
    expect(screen.getByText('50 kg × 8 reps', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByText(/One workout reading so far/)).toBeInTheDocument()
  })

  it('shows loading, device-cache, pending-save, and retryable error states honestly', async () => {
    const user = userEvent.setup()
    mock.loading = true
    const view = render(app())
    expect(screen.getByRole('status')).toHaveTextContent('Loading your saved workout history')
    expect(screen.queryByText('Your first chapter is ahead.')).not.toBeInTheDocument()
    expect(screen.queryByText('Completed workouts', { exact: true })).not.toBeInTheDocument()

    mock.loading = false
    mock.sessions = [session('saved', '2026-11-25')]
    mock.cached = true
    view.rerender(app())
    expect(screen.getByRole('status')).toHaveTextContent(
      'Showing saved device history. Cloud confirmation is unavailable.',
    )
    mock.pending = true
    view.rerender(app())
    expect(screen.getByRole('status')).toHaveTextContent(
      'Includes device saves waiting for cloud confirmation.',
    )
    mock.error = 'Reconnect to load cloud history.'
    view.rerender(app())
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Showing the history available on this device.',
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Reconnect to load cloud history.')
    expect(metric('External load volume')).toHaveTextContent('400 kg')
    await user.click(screen.getByRole('button', { name: 'Retry sync' }))
    expect(mock.retry).toHaveBeenCalledOnce()
  })

  it('offers training for empty history and distinguishes an unavailable history error', () => {
    const view = render(app())
    expect(screen.getByText('Your first chapter is ahead.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose a workout' })).toHaveAttribute('href', '/train')
    expect(screen.getByRole('link', { name: 'Workout history' })).toHaveAttribute(
      'href',
      '/history',
    )
    mock.error = 'History listener unavailable.'
    view.rerender(app())
    expect(screen.getByText('Your history is unavailable.')).toBeInTheDocument()
    expect(screen.queryByText('Your first chapter is ahead.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry sync' })).toBeInTheDocument()
  })

  it('keeps a saved ended-early attempt without performed work at zero and uses account calendar preferences', async () => {
    const user = userEvent.setup()
    mock.timeZone = 'Asia/Manila'
    mock.weekStartsOn = 0
    mock.sessions = [
      session('attempt', '2026-11-25', 'weight-reps', [{ completedAt: null }], {
        status: 'abandoned',
        completionKey: null,
      }),
    ]
    render(app())
    expect(within(metric('Completed workouts')).getByText('0')).toBeInTheDocument()
    expect(within(metric('Days trained')).getByText('0')).toBeInTheDocument()
    expect(screen.getByText('Your exercise trends are still taking shape.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Exercise')).not.toBeInTheDocument()
    await user.click(screen.getByText('View weekly data'))
    const table = screen.getByRole('table', {
      name: /Weekly training in Asia\/Manila; weeks start on Sunday/,
    })
    expect(within(table).getAllByRole('row').at(-1)).toHaveTextContent('2026-11-29')
  })
})
