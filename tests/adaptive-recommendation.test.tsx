import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXERCISES } from '../src/data/exercises'
import { createRoutineExercise } from '../src/domain/training/helpers'
import { createWorkoutSession } from '../src/domain/workout/helpers'
import AdaptiveRecommendation from '../src/features/workouts/AdaptiveRecommendation'
import NextWorkoutRecommendation from '../src/features/workouts/NextWorkoutRecommendation'
import type { WorkoutData } from '../src/services/workouts/WorkoutProvider'
import type { AdaptiveProgress } from '../src/types/adaptiveScheduling'
import { defaultPreferences, type UserPreferences } from '../src/types/profile'
import type { Routine, TrainingSplit } from '../src/types/training'
import type { WorkoutSession } from '../src/types/workout'

const NOW = Date.parse('2026-11-29T10:00:00.000Z')
const mock = vi.hoisted(() => ({
  uid: 'test-user' as string | null,
  preferences: {} as UserPreferences,
  accountPresent: true,
  accountPending: false,
  routines: [] as Routine[],
  split: null as TrainingSplit | null,
  progress: {} as AdaptiveProgress,
  sessions: [] as WorkoutSession[],
  active: null as WorkoutSession | null,
  loading: false,
  trainingLoading: false,
  trainingPending: false,
  workoutPending: false,
  writable: true,
  trainingError: null as string | null,
  workoutError: null as string | null,
  start: vi.fn<WorkoutData['startWorkout']>(),
}))

vi.mock('../src/services/auth/AuthProvider', () => ({
  useAuth: () => ({
    user: mock.uid ? { uid: mock.uid } : null,
    account: mock.accountPresent
      ? { preferences: mock.preferences, hasPendingWrites: mock.accountPending }
      : null,
  }),
}))
vi.mock('../src/services/training/TrainingProvider', () => ({
  useTraining: () => ({
    routines: mock.routines,
    exercises: EXERCISES,
    splits: mock.split ? [mock.split] : [],
    activeSplitId: mock.split?.id ?? null,
    loading: mock.trainingLoading,
    hasPendingWrites: mock.trainingPending,
    error: mock.trainingError,
  }),
}))
vi.mock('../src/services/workouts/WorkoutProvider', () => ({
  useWorkouts: () => ({
    sessions: mock.sessions,
    activeSession: mock.active,
    adaptiveProgress: mock.progress,
    loading: mock.loading,
    hasPendingWrites: mock.workoutPending,
    writable: mock.writable,
    error: mock.workoutError,
    startWorkout: mock.start,
  }),
}))

function routine(id: string, name: string, exerciseId: string): Routine {
  return {
    id,
    ownerId: 'test-user',
    name,
    description: '',
    targetMuscles: [],
    exercises: [createRoutineExercise(EXERCISES.find((item) => item.id === exerciseId)!)],
    createdAt: 1,
    updatedAt: 1,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: `${id}-mutation`,
    previousMutationId: null,
  }
}

function app(onStartingChange?: (starting: boolean) => void, disabled = false) {
  return (
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={
            <AdaptiveRecommendation onStartingChange={onStartingChange} disabled={disabled} />
          }
        />
        <Route path="/train/:sessionId" element={<p>Workout editor</p>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  sessionStorage.clear()
  mock.uid = 'test-user'
  mock.preferences = {
    ...defaultPreferences(),
    sessionMinutes: 60,
    timeZone: 'UTC',
    equipment: ['Barbell', 'Dumbbell'],
    flexibility: 'flexible',
    restDays: [],
  }
  mock.accountPresent = true
  mock.accountPending = false
  mock.routines = [
    routine('upper', 'Upper session', 'bench-press'),
    routine('lower', 'Lower session', 'reverse-lunge'),
  ]
  mock.split = {
    id: 'adaptive-split',
    ownerId: 'test-user',
    name: 'Upper / lower',
    description: '',
    mode: 'adaptive',
    slots: [
      { id: 'upper-slot', label: 'Upper', routineId: 'upper', isRestDay: false },
      { id: 'lower-slot', label: 'Lower', routineId: 'lower', isRestDay: false },
    ],
    createdAt: 1,
    updatedAt: 1,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'split-mutation',
    previousMutationId: null,
  }
  mock.progress = {}
  mock.sessions = []
  mock.active = null
  mock.loading = false
  mock.trainingLoading = false
  mock.trainingPending = false
  mock.workoutPending = false
  mock.writable = true
  mock.trainingError = null
  mock.workoutError = null
  mock.start.mockReset().mockResolvedValue('new-session')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Adaptive recommendation', () => {
  it('dispatches Adaptive mode and shows the actual recommendation reasons without a score', () => {
    render(
      <MemoryRouter>
        <NextWorkoutRecommendation />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Upper session' })).toBeVisible()
    const reasons = screen.getByRole('list', { name: 'Why Upper session' })
    expect(reasons).toHaveTextContent('Next unfinished split slot')
    expect(reasons).toHaveTextContent('Soreness not provided')
    expect(screen.queryByText(/score|version:|100 points/i)).not.toBeInTheDocument()
  })

  it('starts the recommended workout with its current inputs and schedule identity', async () => {
    const user = userEvent.setup()
    render(app())
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(mock.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'upper' }), {
      scheduled: true,
      adaptive: {
        splitId: 'adaptive-split',
        slotId: 'upper-slot',
        sequence: 0,
        splitRevision: 1,
        request: {
          timeBudgetMinutes: 60,
          equipment: ['Barbell', 'Dumbbell'],
          soreness: {},
          avoidMuscles: [],
          allowRestDay: false,
        },
      },
    })
    expect(await screen.findByText('Workout editor')).toBeVisible()
  })

  it('lets an alternative be explicitly chosen and preserves that slot identity', async () => {
    const user = userEvent.setup()
    render(app())
    await user.click(screen.getByText('Other workout options (1)'))
    expect(screen.getByRole('list', { name: 'Why Lower session' })).toHaveTextContent(
      'Alternative unfinished slot',
    )
    await user.click(screen.getByRole('button', { name: 'Start Lower session' }))
    expect(mock.start).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'lower' }),
      expect.objectContaining({
        adaptive: expect.objectContaining({ slotId: 'lower-slot' }),
      }),
    )
  })

  it('recomputes choices when equipment, soreness and muscles to avoid change', async () => {
    const user = userEvent.setup()
    render(app())
    await user.click(screen.getByText('Today’s inputs'))
    await user.click(screen.getByRole('checkbox', { name: 'Barbell' }))
    expect(screen.getByRole('heading', { name: 'Lower session' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Upper session' })).not.toBeInTheDocument()
    await user.click(screen.getByText('Recovery check-in (optional)'))
    await user.selectOptions(screen.getByLabelText('Soreness: Quadriceps'), 'high')
    expect(screen.getByRole('heading', { name: 'No workout fits these inputs.' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Start/ })).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Soreness: Quadriceps'), '')
    await user.click(screen.getByText('Muscles to avoid loading'))
    await user.click(screen.getByRole('checkbox', { name: 'Avoid Glutes' }))
    expect(screen.getByRole('heading', { name: 'No workout fits these inputs.' })).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: 'Avoid Glutes' }))
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(mock.start.mock.calls[0][1]?.adaptive?.request).toMatchObject({
      equipment: ['Dumbbell'],
      soreness: {},
      avoidMuscles: [],
    })
  })

  it('explains optional omissions and starts an adapted clone without changing the routine', async () => {
    const user = userEvent.setup()
    const saved = mock.routines[0]
    saved.exercises.push({
      ...createRoutineExercise(EXERCISES.find((item) => item.id === 'dumbbell-bench-press')!),
      optional: true,
    })
    mock.preferences.sessionMinutes = 15
    render(app())
    expect(screen.getByText(/1 optional exercise omitted/)).toHaveTextContent(
      'counts toward your split only if you choose',
    )
    expect(screen.getByRole('list', { name: 'Why Upper session' })).toHaveTextContent(
      'Removed optional',
    )
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(mock.start.mock.calls[0][0].exercises).toHaveLength(1)
    expect(saved.exercises).toHaveLength(2)
  })

  it('hides stale starts while the time field is invalid and refreshes after correction', async () => {
    const user = userEvent.setup()
    render(app())
    await user.click(screen.getByText('Today’s inputs'))
    const time = screen.getByRole('spinbutton', { name: 'Available time (minutes)' })
    for (const value of ['', '4', '241', '10.5']) {
      fireEvent.change(time, { target: { value } })
      expect(time).toHaveAttribute('aria-invalid', 'true')
      expect(screen.queryByRole('button', { name: /Start/ })).not.toBeInTheDocument()
    }
    fireEvent.change(time, { target: { value: '30' } })
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(mock.start.mock.calls[0][1]?.adaptive?.request.timeBudgetMinutes).toBe(30)
  })

  it('requires rest confirmation, recomputes options, then requires a separate start', async () => {
    const user = userEvent.setup()
    mock.preferences.restDays = [0]
    render(app())
    expect(screen.queryByRole('button', { name: /Start/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show workout options' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Reviewing options does not start a workout.')
    await user.click(within(dialog).getByRole('button', { name: 'Keep resting' }))
    expect(mock.start).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Show workout options' }))
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Show workout options' }),
    )
    expect(mock.start).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(mock.start.mock.calls[0][1]).toMatchObject({
      allowEarly: true,
      adaptive: { request: { allowRestDay: true } },
    })
  })

  it('keeps muscle restrictions when reviewing options on a rest day', async () => {
    const user = userEvent.setup()
    mock.preferences.restDays = [0]
    render(app())
    await user.click(screen.getByText('Today’s inputs'))
    await user.click(screen.getByText('Muscles to avoid loading'))
    await user.click(screen.getByRole('checkbox', { name: 'Avoid Chest' }))
    await user.click(screen.getByRole('checkbox', { name: 'Dumbbell' }))
    await user.click(screen.getByRole('button', { name: 'Show workout options' }))
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Show workout options' }),
    )
    expect(screen.getByRole('heading', { name: 'No workout fits these inputs.' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Start/ })).not.toBeInTheDocument()
    expect(mock.start).not.toHaveBeenCalled()
  })

  it.each(['accountPending', 'trainingPending', 'workoutPending'] as const)(
    'blocks starts while %s writes are pending',
    async (flag) => {
      mock[flag] = true
      render(app())
      expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeDisabled()
      expect(screen.getByText(/Wait for your latest changes to sync/)).toBeVisible()
    },
  )

  it.each(['loading', 'trainingLoading'] as const)('hides recommendations during %s', (flag) => {
    mock[flag] = true
    const rendered = render(app())
    expect(rendered.container).toBeEmptyDOMElement()
    expect(mock.start).not.toHaveBeenCalled()
  })

  it('blocks starts in another writer tab and while a workout is active', () => {
    mock.writable = false
    const view = render(app())
    expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeDisabled()
    expect(screen.getByText(/Another tab is editing/)).toBeVisible()
    mock.writable = true
    mock.active = createWorkoutSession(mock.routines[0], 'test-user', null, NOW)
    view.rerender(app())
    expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeDisabled()
    expect(screen.getByRole('link', { name: 'Resume current workout' })).toHaveAttribute(
      'href',
      `/train/${mock.active.id}`,
    )
  })

  it('blocks starts for sync errors, missing account and caller disabled state', () => {
    mock.trainingError = 'Resolve this sync error.'
    const view = render(app())
    expect(screen.getByRole('alert')).toHaveTextContent('Resolve this sync error.')
    expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeDisabled()
    mock.trainingError = null
    mock.accountPresent = false
    view.rerender(app())
    expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeDisabled()
    mock.accountPresent = true
    view.rerender(app(undefined, true))
    expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeDisabled()
  })

  it('guards duplicate clicks and disables inputs until the start settles', async () => {
    let resolve!: (id: string) => void
    mock.start.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    const onStarting = vi.fn()
    render(app(onStarting))
    fireEvent.click(screen.getByText('Today’s inputs'))
    const button = screen.getByRole('button', { name: 'Start recommended workout' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(mock.start).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('spinbutton')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Starting…' })).toBeDisabled()
    await act(async () => resolve('new-session'))
    expect(onStarting.mock.calls).toEqual([[true], [false]])
    expect(await screen.findByText('Workout editor')).toBeVisible()
  })

  it('shows a stale-input rejection without navigating and allows a fresh retry', async () => {
    const user = userEvent.setup()
    mock.start.mockRejectedValueOnce(
      new Error('Your split changed. Review the latest recommendation.'),
    )
    render(app())
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Your split changed.')
    expect(screen.getByRole('button', { name: 'Start recommended workout' })).toBeEnabled()
    expect(screen.queryByText('Workout editor')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(await screen.findByText('Workout editor')).toBeVisible()
  })

  it('restores valid inputs for a reload and resets them to current profile defaults', async () => {
    const user = userEvent.setup()
    const first = render(app())
    await user.click(screen.getByText('Today’s inputs'))
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '35' } })
    await user.click(screen.getByRole('checkbox', { name: 'Barbell' }))
    first.unmount()
    render(app())
    await user.click(screen.getByText('Today’s inputs'))
    expect(screen.getByRole('spinbutton')).toHaveValue(35)
    expect(screen.getByRole('checkbox', { name: 'Barbell' })).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Reset today’s inputs' }))
    expect(screen.getByRole('spinbutton')).toHaveValue(60)
    expect(screen.getByRole('checkbox', { name: 'Barbell' })).toBeChecked()
    expect(sessionStorage.length).toBe(0)
  })

  it('isolates inputs by account and local day, including a local timezone boundary', async () => {
    const user = userEvent.setup()
    mock.preferences.timeZone = 'Asia/Manila'
    const view = render(app())
    await user.click(screen.getByText('Today’s inputs'))
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '35' } })
    await user.click(screen.getByText('Muscles to avoid loading'))
    await user.click(screen.getByRole('checkbox', { name: 'Avoid Chest' }))
    mock.uid = 'another-user'
    view.rerender(app())
    expect(screen.getByRole('spinbutton')).toHaveValue(60)
    expect(screen.getByRole('checkbox', { name: 'Avoid Chest' })).not.toBeChecked()
    mock.uid = 'test-user'
    view.rerender(app())
    expect(screen.getByRole('spinbutton')).toHaveValue(35)
    expect(screen.getByRole('checkbox', { name: 'Avoid Chest' })).toBeChecked()
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-11-29T16:01:00.000Z'))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(screen.getByRole('spinbutton')).toHaveValue(60)
    expect(screen.getByRole('checkbox', { name: 'Avoid Chest' })).not.toBeChecked()
    expect(screen.getByText(/For 2026-11-30 in Asia\/Manila/)).toBeVisible()
  })

  it('ignores malformed saved requests and works when tab storage is unavailable', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem(
      'muscle-memory:adaptive-inputs:test-user:2026-11-29',
      '{"timeBudgetMinutes":0}',
    )
    const view = render(app())
    await user.click(screen.getByText('Today’s inputs'))
    expect(screen.getByRole('spinbutton')).toHaveValue(60)
    view.unmount()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage blocked')
    })
    render(app())
    await user.click(screen.getByText('Today’s inputs'))
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '30' } })
    await user.click(screen.getByRole('button', { name: 'Start recommended workout' }))
    expect(mock.start.mock.calls[0][1]?.adaptive?.request.timeBudgetMinutes).toBe(30)
  })
})
