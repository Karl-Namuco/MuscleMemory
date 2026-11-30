import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SplitControls from '../src/features/plan/SplitControls'
import { getSplitCycleResetRequest } from '../src/domain/scheduling/controls'
import type { WorkoutData } from '../src/services/workouts/WorkoutProvider'
import { defaultPreferences, type AccountData } from '../src/types/profile'
import type { Routine, TrainingData, TrainingSplit } from '../src/types/training'
import type { WorkoutSession } from '../src/types/workout'

const mock = vi.hoisted(() => ({
  training: null as unknown as TrainingData,
  workouts: null as unknown as WorkoutData,
  account: null as AccountData | null,
  uid: 'alex',
  status: 'ready',
  authError: null as string | null,
  start: vi.fn(),
  reset: vi.fn(),
}))
vi.mock('../src/services/training/TrainingProvider', () => ({ useTraining: () => mock.training }))
vi.mock('../src/services/workouts/WorkoutProvider', () => ({ useWorkouts: () => mock.workouts }))
vi.mock('../src/services/auth/AuthProvider', () => ({
  useAuth: () => ({
    user: { uid: mock.uid },
    status: mock.status,
    account: mock.account,
    error: mock.authError,
  }),
}))

const metadata = {
  ownerId: 'alex',
  createdAt: 1,
  updatedAt: 2,
  archived: false,
  schemaVersion: 1 as const,
  revision: 1,
  mutationId: 'mutation',
  previousMutationId: null,
}
function routine(id: string): Routine {
  return {
    ...metadata,
    id,
    name: `${id} routine`,
    description: '',
    targetMuscles: [],
    exercises: [],
  }
}
function split(): TrainingSplit {
  return {
    ...metadata,
    id: 'split',
    name: 'Strength',
    description: '',
    mode: 'rolling',
    slots: [
      { id: 'push', label: 'Push day', routineId: 'push', isRestDay: false },
      { id: 'rest', label: 'Recovery', routineId: null, isRestDay: true },
      { id: 'pull', label: 'Pull day', routineId: 'pull', isRestDay: false },
      { id: 'missing', label: 'Unavailable day', routineId: 'missing', isRestDay: false },
      { id: 'archived', label: 'Archived day', routineId: 'archived', isRestDay: false },
    ],
  }
}
function Location() {
  return <div aria-label="Current route">{useLocation().pathname}</div>
}
function app() {
  return (
    <MemoryRouter initialEntries={['/plan']}>
      <SplitControls />
      <Location />
    </MemoryRouter>
  )
}
const dialog = () => within(screen.getByRole('dialog'))
async function openRepeat(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Repeat a workout' }))
}
async function openReset(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Reset cycle' }))
}

beforeEach(() => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  mock.uid = 'alex'
  mock.status = 'ready'
  mock.authError = null
  mock.account = {
    profile: {
      uid: 'alex',
      displayName: 'Alex',
      onboardingCompleted: true,
      schemaVersion: 1,
      createdAt: 1,
      updatedAt: 2,
    },
    preferences: defaultPreferences(),
    hasPendingWrites: false,
    fromCache: false,
  }
  mock.training = {
    splits: [split()],
    activeSplitId: 'split',
    routines: [routine('push'), routine('pull'), { ...routine('archived'), archived: true }],
    loading: false,
    error: null,
    hasPendingWrites: false,
    fromCache: false,
    recoveryCount: 0,
  } as TrainingData
  mock.start.mockReset().mockResolvedValue('repeated-session')
  mock.reset.mockReset().mockResolvedValue(undefined)
  mock.workouts = {
    rollingProgress: {
      split: {
        splitRevision: 1,
        sequence: 1,
        lastSlotId: 'push',
        lastSessionId: 'old-session',
        completedAt: 2,
      },
    },
    adaptiveProgress: {},
    sessions: [],
    activeSession: null,
    loading: false,
    error: null,
    hasPendingWrites: false,
    fromCache: false,
    recoveryCount: 0,
    localSaving: false,
    writable: true,
    rejectedSessions: [],
    unreadableCount: 0,
    startWorkout: mock.start,
    resetSplitCycle: mock.reset,
  } as unknown as WorkoutData
})

describe('split controls', () => {
  it('starts the selected current saved routine as a standalone workout without scheduling options', async () => {
    const user = userEvent.setup()
    render(app())
    await openRepeat(user)
    expect(dialog().getByText(/fresh, blank performed sets/)).toBeInTheDocument()
    expect(dialog().getByText(/will not consume or advance any split days/)).toBeInTheDocument()
    expect(dialog().getAllByRole('option')).toHaveLength(2)
    await user.selectOptions(dialog().getByRole('combobox', { name: 'Workout to repeat' }), 'pull')
    await user.click(dialog().getByRole('button', { name: 'Start repeated workout' }))
    expect(mock.start.mock.calls).toEqual([[mock.training.routines[1]]])
    expect(mock.reset).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByLabelText('Current route')).toHaveTextContent('/train/repeated-session'),
    )
  })

  it('allows a standalone repeat from cached data while offline', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    mock.training.fromCache = mock.workouts.fromCache = true
    const user = userEvent.setup()
    render(app())
    expect(screen.getByRole('button', { name: 'Reset cycle' })).toBeDisabled()
    await openRepeat(user)
    await user.click(dialog().getByRole('button', { name: 'Start repeated workout' }))
    expect(mock.start).toHaveBeenCalledExactlyOnceWith(mock.training.routines[0])
  })

  it('accepts equivalent listener snapshots whose object fields arrive in a different order', async () => {
    const user = userEvent.setup()
    const view = render(app())
    await openRepeat(user)
    mock.training.routines[0] = Object.fromEntries(
      Object.entries(mock.training.routines[0]).reverse(),
    ) as unknown as Routine
    mock.training.splits[0] = Object.fromEntries(
      Object.entries(mock.training.splits[0]).reverse(),
    ) as unknown as TrainingSplit
    view.rerender(app())
    expect(dialog().getByRole('button', { name: 'Start repeated workout' })).toBeEnabled()
    await user.click(dialog().getByRole('button', { name: 'Start repeated workout' }))
    expect(mock.start).toHaveBeenCalledExactlyOnceWith(mock.training.routines[0])
  })

  it('uses one in-flight action for repeated double-clicks', async () => {
    let resolve!: (id: string) => void
    mock.start.mockReturnValue(
      new Promise<string>((done) => {
        resolve = done
      }),
    )
    const user = userEvent.setup()
    render(app())
    await openRepeat(user)
    await user.dblClick(dialog().getByRole('button', { name: 'Start repeated workout' }))
    expect(mock.start).toHaveBeenCalledTimes(1)
    expect(dialog().getByRole('button', { name: 'Starting…' })).toBeDisabled()
    expect(dialog().getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await act(async () => resolve('repeated-session'))
  })

  it.each([
    'account',
    'active split',
    'split revision',
    'slot',
    'routine revision',
    'routine contents',
    'archived routine',
  ])('requires a fresh review when the %s changes after opening repeat', async (change) => {
    const user = userEvent.setup()
    const view = render(app())
    await openRepeat(user)
    switch (change) {
      case 'account':
        mock.uid = 'other'
        break
      case 'active split':
        mock.training.activeSplitId = 'other'
        break
      case 'split revision':
        mock.training.splits[0] = { ...mock.training.splits[0], revision: 2 }
        break
      case 'slot':
        mock.training.splits[0] = { ...mock.training.splits[0], slots: [] }
        break
      case 'routine revision':
        mock.training.routines[0] = { ...mock.training.routines[0], revision: 2 }
        break
      case 'routine contents':
        mock.training.routines[0] = { ...mock.training.routines[0], name: 'Changed routine' }
        break
      case 'archived routine':
        mock.training.routines[0] = { ...mock.training.routines[0], archived: true }
        break
    }
    view.rerender(app())
    expect(dialog().getByRole('alert')).toHaveTextContent(/changed.*Close this dialog/)
    const confirm = dialog().getByRole('button', { name: 'Start repeated workout' })
    expect(confirm).toBeDisabled()
    await user.click(confirm)
    expect(mock.start).not.toHaveBeenCalled()
  })

  it('freezes the reset request and explains the Rolling result', async () => {
    const request = getSplitCycleResetRequest(
      mock.training.splits[0],
      mock.workouts.rollingProgress,
      {},
    )
    const user = userEvent.setup()
    const view = render(app())
    await openReset(user)
    expect(dialog().getByRole('heading', { name: 'Reset Strength cycle?' })).toBeInTheDocument()
    expect(
      dialog().getByText(/first training slot, with no remaining rest wait/),
    ).toBeInTheDocument()
    mock.workouts.rollingProgress = {
      ...mock.workouts.rollingProgress,
      unrelated: { ...mock.workouts.rollingProgress.split, sequence: 99 },
    }
    view.rerender(app())
    await user.click(dialog().getByRole('button', { name: 'Confirm cycle reset' }))
    expect(mock.reset).toHaveBeenCalledExactlyOnceWith(request)
    expect(mock.start).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(
      /Cycle reset.*history and other splits are unchanged/,
    )
  })

  it('submits a reset once while confirmation is in flight', async () => {
    let resolve!: () => void
    mock.reset.mockReturnValue(
      new Promise<void>((done) => {
        resolve = done
      }),
    )
    const user = userEvent.setup()
    render(app())
    await openReset(user)
    await user.dblClick(dialog().getByRole('button', { name: 'Confirm cycle reset' }))
    expect(mock.reset).toHaveBeenCalledTimes(1)
    expect(dialog().getByRole('button', { name: 'Resetting…' })).toBeDisabled()
    await act(async () => resolve())
  })

  it('does not refresh reset approval when target progress changes', async () => {
    const user = userEvent.setup()
    const view = render(app())
    await openReset(user)
    mock.workouts.rollingProgress = {
      split: { ...mock.workouts.rollingProgress.split, sequence: 2 },
    }
    view.rerender(app())
    expect(dialog().getByRole('alert')).toHaveTextContent(/cycle progress changed/)
    expect(dialog().getByRole('button', { name: 'Confirm cycle reset' })).toBeDisabled()
    await user.click(dialog().getByRole('button', { name: 'Cancel' }))
    await openReset(user)
    await user.click(dialog().getByRole('button', { name: 'Confirm cycle reset' }))
    expect(mock.reset).toHaveBeenCalledExactlyOnceWith(
      getSplitCycleResetRequest(mock.training.splits[0], mock.workouts.rollingProgress, {}),
    )
  })

  it('explains an Adaptive reset without clearing the actual-history ranking', async () => {
    mock.training.splits[0] = { ...mock.training.splits[0], mode: 'adaptive' }
    mock.workouts.adaptiveProgress = {
      split: { ...mock.workouts.rollingProgress.split, completedSlotIds: ['push'] },
    }
    const user = userEvent.setup()
    render(app())
    await openReset(user)
    expect(
      dialog().getByText(/every training day available.*actual training history will still inform/),
    ).toBeInTheDocument()
    await user.click(dialog().getByRole('button', { name: 'Confirm cycle reset' }))
    expect(mock.reset).toHaveBeenCalledTimes(1)
  })

  it.each([
    'training loading',
    'workouts loading',
    'training pending',
    'workouts pending',
    'account pending',
    'training error',
    'workouts error',
    'auth error',
    'active workout',
    'another writer',
    'local saving',
    'training recovery',
    'workout recovery',
    'unreadable recovery',
    'rejected work',
  ])('blocks both actions with %s', (guard) => {
    switch (guard) {
      case 'training loading':
        mock.training.loading = true
        break
      case 'workouts loading':
        mock.workouts.loading = true
        break
      case 'training pending':
        mock.training.hasPendingWrites = true
        break
      case 'workouts pending':
        mock.workouts.hasPendingWrites = true
        break
      case 'account pending':
        mock.account!.hasPendingWrites = true
        break
      case 'training error':
        mock.training.error = 'Rejected'
        break
      case 'workouts error':
        mock.workouts.error = 'Rejected'
        break
      case 'auth error':
        mock.authError = 'Rejected'
        break
      case 'active workout':
        mock.workouts.activeSession = { id: 'active' } as WorkoutSession
        break
      case 'another writer':
        mock.workouts.writable = false
        break
      case 'local saving':
        mock.workouts.localSaving = true
        break
      case 'training recovery':
        mock.training.recoveryCount = 1
        break
      case 'workout recovery':
        mock.workouts.recoveryCount = 1
        break
      case 'unreadable recovery':
        mock.workouts.unreadableCount = 1
        break
      case 'rejected work':
        mock.workouts.rejectedSessions = [{} as WorkoutSession]
        break
    }
    render(app())
    expect(screen.getByRole('button', { name: 'Repeat a workout' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Reset cycle' })).toBeDisabled()
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement()
  })

  it('blocks a reset when cached data or offline status arrives while its dialog is open', async () => {
    const user = userEvent.setup()
    const view = render(app())
    await openReset(user)
    mock.workouts.fromCache = true
    view.rerender(app())
    expect(dialog().getByRole('button', { name: 'Confirm cycle reset' })).toBeDisabled()
    expect(dialog().getByRole('status')).toHaveTextContent(/server confirmation/)
    mock.workouts.fromCache = false
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    fireEvent(window, new Event('offline'))
    expect(dialog().getByRole('status')).toHaveTextContent(/Reconnect/)
    expect(dialog().getByRole('button', { name: 'Confirm cycle reset' })).toBeDisabled()
    expect(mock.reset).not.toHaveBeenCalled()
  })

  it('leaves a failed reset available for review and retry', async () => {
    mock.reset.mockRejectedValueOnce(
      new Error('The cycle changed on another device. Review it again.'),
    )
    const user = userEvent.setup()
    render(app())
    await openReset(user)
    await user.click(dialog().getByRole('button', { name: 'Confirm cycle reset' }))
    expect(dialog().getByRole('alert')).toHaveTextContent(/changed on another device/)
    expect(dialog().getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('does not navigate into a prior account after an in-flight repeat resolves', async () => {
    let resolve!: (id: string) => void
    mock.start.mockReturnValue(
      new Promise<string>((done) => {
        resolve = done
      }),
    )
    const user = userEvent.setup()
    const view = render(app())
    await openRepeat(user)
    await user.click(dialog().getByRole('button', { name: 'Start repeated workout' }))
    mock.uid = 'other'
    view.rerender(app())
    await act(async () => resolve('old-account-workout'))
    expect(screen.getByLabelText('Current route')).toHaveTextContent('/plan')
  })

  it('uses calendar controls for Fixed without offering a reset mutation', async () => {
    mock.training.splits[0] = { ...mock.training.splits[0], mode: 'fixed' }
    render(app())
    expect(screen.queryByRole('button', { name: 'Reset cycle' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Manage calendar dates' })).toHaveAttribute(
      'href',
      '/plan/calendar',
    )
    expect(screen.getByText(/Replace the calendar from its date controls/)).toBeInTheDocument()
  })

  it('explains when there is no current cycle progress and restores focus after cancel', async () => {
    mock.workouts.rollingProgress = {}
    const user = userEvent.setup()
    render(app())
    expect(screen.getByRole('button', { name: 'Reset cycle' })).toBeDisabled()
    expect(screen.getByText(/already at the start of its cycle/)).toBeInTheDocument()
    await openRepeat(user)
    await user.click(dialog().getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Repeat a workout' })).toHaveFocus()
  })

  it('returns focus to the controls when the opening button becomes disabled', async () => {
    const user = userEvent.setup()
    const view = render(app())
    await openRepeat(user)
    mock.workouts.activeSession = { id: 'another-device-session' } as WorkoutSession
    view.rerender(app())
    expect(dialog().getByRole('button', { name: 'Start repeated workout' })).toBeDisabled()
    await user.click(dialog().getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Repeat a workout' })).toBeDisabled()
    expect(screen.getByRole('region', { name: 'Split controls' })).toHaveFocus()
    expect(mock.start).not.toHaveBeenCalled()
  })
})
