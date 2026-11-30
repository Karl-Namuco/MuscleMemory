import { act, cleanup, render } from '@testing-library/react'
import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXERCISES } from '../src/data/exercises'
import { createRoutineExercise } from '../src/domain/training/helpers'
import { createWorkoutSession } from '../src/domain/workout/helpers'
import { createFixedSchedule } from '../src/domain/scheduling/fixed'
import type { FixedSchedule } from '../src/types/fixedScheduling'
import {
  WorkoutProvider,
  useWorkouts,
  type WorkoutData,
} from '../src/services/workouts/WorkoutProvider'
import type { WorkoutCheckpoint } from '../src/services/workouts/storage'
import type { Routine, TrainingSplit } from '../src/types/training'
import type { WorkoutSession } from '../src/types/workout'
import { defaultPreferences, EQUIPMENT, type UserPreferences } from '../src/types/profile'
import { defaultAdaptiveRequest } from '../src/domain/scheduling/adaptive'
import { getSplitCycleResetRequest } from '../src/domain/scheduling/controls'
import type { WorkoutState } from '../src/services/workouts/storage'

interface Reference {
  path: string
  kind: 'doc' | 'query' | 'collection'
}
interface Snapshot {
  metadata: { hasPendingWrites: boolean; fromCache: boolean }
  exists: () => boolean
  data: () => unknown
  docs: { id: string; data: () => unknown; metadata: Snapshot['metadata'] }[]
}
interface Write {
  path: string
  value: unknown
}
interface PendingCommit {
  writes: Write[]
  resolve: () => void
  reject: (failure: Error) => void
}

const mock = vi.hoisted(() => ({
  uid: 'owner-a',
  preferences: null as UserPreferences | null,
  accountPending: false,
  routines: [] as Routine[],
  splits: [] as TrainingSplit[],
  fixedSchedules: [] as FixedSchedule[],
  activeSplitId: null as string | null,
  trainingLoading: false,
  trainingPending: false,
  trainingCached: false,
  trainingRecovery: 0,
  trainingError: null as string | null,
  persisted: new Map<string, WorkoutCheckpoint>(),
  remote: new Map<string, unknown>(),
  listeners: new Map<Reference, (snapshot: Snapshot) => void>(),
  commits: [] as PendingCommit[],
  delayPut: null as null | ((checkpoint: WorkoutCheckpoint) => Promise<void>),
  delayClear: null as null | (() => Promise<void>),
  offline: false,
  deferSnapshots: false,
  snapshotPending: false,
  transactions: [] as { reads: string[]; writes: Write[] }[],
  beforeTransactionRead: null as null | ((path: string) => Promise<void>),
  transactionFailure: null as Error | null,
  beforeTransactionRetry: null as null | (() => Promise<void>),
}))

vi.mock('../src/services/auth/AuthProvider', () => ({
  useAuth: () => ({
    user: { uid: mock.uid },
    status: 'ready',
    account: {
      profile: { uid: mock.uid },
      preferences: mock.preferences,
      hasPendingWrites: mock.accountPending,
    },
  }),
}))
vi.mock('../src/services/training/TrainingProvider', () => ({
  useTraining: () => ({
    routines: mock.routines,
    exercises: EXERCISES,
    splits: mock.splits,
    fixedSchedules: mock.fixedSchedules,
    activeSplitId: mock.activeSplitId,
    loading: mock.trainingLoading,
    hasPendingWrites: mock.trainingPending,
    fromCache: mock.trainingCached,
    recoveryCount: mock.trainingRecovery,
    error: mock.trainingError,
  }),
}))
vi.mock('../src/services/firebase/client', () => ({
  getFirebaseServices: () => ({ db: {} }),
}))
vi.mock('../src/services/workouts/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/workouts/storage')>()
  return {
    ...actual,
    readWorkoutRecoveryRaw: vi.fn(async (uid: string) =>
      [...mock.persisted.values()]
        .filter((row) => row.uid === uid)
        .map((row) => structuredClone(row)),
    ),
    saveWorkoutCheckpoint: vi.fn(async (checkpoint: WorkoutCheckpoint) => {
      const snapshot = structuredClone(checkpoint)
      if (mock.delayPut) await mock.delayPut(snapshot)
      mock.persisted.set(snapshot.key, snapshot)
    }),
    deleteWorkoutCheckpoint: vi.fn(async (uid: string, id: string) => {
      mock.persisted.delete(`${uid}:${id}`)
    }),
    clearMalformedWorkoutCheckpoints: vi.fn(async () => {
      await mock.delayClear?.()
    }),
  }
})
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...parts: string[]): Reference => ({
    path: parts.join('/'),
    kind: 'collection',
  }),
  doc: (_db: unknown, ...parts: string[]): Reference => ({ path: parts.join('/'), kind: 'doc' }),
  query: (reference: Reference): Reference => ({ ...reference, kind: 'query' }),
  orderBy: () => ({}),
  limit: () => ({}),
  onSnapshot: (reference: Reference, _options: unknown, next: (snapshot: Snapshot) => void) => {
    mock.listeners.set(reference, next)
    queueMicrotask(() => {
      if (!mock.deferSnapshots && mock.listeners.has(reference)) next(snapshotFor(reference))
    })
    return () => {
      mock.listeners.delete(reference)
    }
  },
  writeBatch: () => {
    const writes: Write[] = []
    return {
      set: (reference: Reference, value: unknown) => {
        writes.push({ path: reference.path, value: structuredClone(value) })
      },
      commit: () =>
        new Promise<void>((resolve, reject) => {
          mock.commits.push({ writes, resolve, reject })
        }),
    }
  },
  runTransaction: async (
    _db: unknown,
    update: (transaction: {
      get: (reference: Reference) => Promise<Snapshot>
      set: (reference: Reference, value: unknown) => void
    }) => Promise<void>,
  ) => {
    const attemptUpdate = async () => {
      const attempt = { reads: [] as string[], writes: [] as Write[] }
      mock.transactions.push(attempt)
      await update({
        get: async (reference: Reference) => {
          attempt.reads.push(reference.path)
          await mock.beforeTransactionRead?.(reference.path)
          return snapshotFor(reference)
        },
        set: (reference: Reference, value: unknown) => {
          attempt.writes.push({ path: reference.path, value: structuredClone(value) })
        },
      })
      return attempt
    }
    let attempt = await attemptUpdate()
    if (mock.beforeTransactionRetry) {
      await mock.beforeTransactionRetry()
      attempt = await attemptUpdate()
    }
    if (mock.transactionFailure) throw mock.transactionFailure
    for (const write of attempt.writes) mock.remote.set(write.path, structuredClone(write.value))
    notifyRemote()
  },
}))

function snapshotFor(reference: Reference): Snapshot {
  const metadata = { hasPendingWrites: mock.snapshotPending, fromCache: mock.offline }
  const value = mock.remote.get(reference.path)
  return {
    metadata,
    exists: () => value !== undefined,
    data: () => structuredClone(value),
    docs:
      reference.kind === 'query'
        ? [...mock.remote.entries()]
            .filter(
              ([path]) =>
                path.startsWith(`${reference.path}/`) &&
                !path.slice(reference.path.length + 1).includes('/'),
            )
            .map(([path, record]) => ({
              id: path.split('/').at(-1)!,
              data: () => structuredClone(record),
              metadata,
            }))
        : [],
  }
}

function notifyRemote() {
  for (const [reference, next] of [...mock.listeners]) next(snapshotFor(reference))
}

async function confirm(index: number, resolveCommit = true) {
  await act(async () => {
    for (const write of mock.commits[index].writes)
      mock.remote.set(write.path, structuredClone(write.value))
    mock.offline = false
    notifyRemote()
    if (resolveCommit) mock.commits[index].resolve()
    for (let count = 0; count < 20; count += 1) await Promise.resolve()
  })
}

let current: WorkoutData | null = null
function Probe() {
  current = useWorkouts()
  return null
}
const tree = () => (
  <WorkoutProvider>
    <Probe />
  </WorkoutProvider>
)
const api = () => {
  if (!current) throw new Error('Provider not mounted')
  return current
}

async function settle() {
  await act(async () => {
    for (let count = 0; count < 30; count += 1) await Promise.resolve()
  })
}
async function advance(milliseconds = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
  await settle()
}

function routine(): Routine {
  const timestamp = Date.now() - 1000
  return {
    id: 'routine',
    ownerId: mock.uid,
    createdAt: timestamp,
    updatedAt: timestamp,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'routine-mutation',
    previousMutationId: null,
    name: 'Strength',
    description: '',
    targetMuscles: [],
    exercises: [
      createRoutineExercise(EXERCISES.find((exercise) => exercise.trackingType === 'weight-reps')!),
    ],
  }
}

async function start() {
  let id = ''
  await act(async () => {
    id = await api().startWorkout(mock.routines[0])
  })
  return id
}

function sessionWrite(index: number): WorkoutSession {
  const write = mock.commits[index].writes.find((item) =>
    /\/workoutSessions\/[^/]+$/.test(item.path),
  )
  if (!write) throw new Error('No session in the committed batch')
  return write.value as WorkoutSession
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-25T10:00:00Z'))
  mock.uid = 'owner-a'
  mock.preferences = { ...defaultPreferences(), timeZone: 'UTC', equipment: [...EQUIPMENT] }
  mock.accountPending = false
  mock.routines = [routine()]
  mock.splits = []
  mock.fixedSchedules = []
  mock.activeSplitId = null
  mock.trainingLoading = false
  mock.trainingPending = false
  mock.trainingCached = false
  mock.trainingRecovery = 0
  mock.trainingError = null
  mock.persisted.clear()
  mock.remote.clear()
  mock.listeners.clear()
  mock.commits.length = 0
  mock.delayPut = null
  mock.delayClear = null
  mock.offline = false
  mock.deferSnapshots = false
  mock.snapshotPending = false
  mock.transactions.length = 0
  mock.beforeTransactionRead = null
  mock.transactionFailure = null
  mock.beforeTransactionRetry = null
  current = null
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: vi.fn(
        (
          _name: string,
          optionsOrCallback: unknown,
          possibleCallback?: (lock: { name: string }) => unknown,
        ) => {
          const callback =
            typeof optionsOrCallback === 'function'
              ? (optionsOrCallback as (lock: { name: string }) => unknown)
              : possibleCallback!
          return Promise.resolve(callback({ name: 'workout-owner' }))
        },
      ),
    },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function enableRolling() {
  mock.activeSplitId = 'rolling-split'
  mock.splits = [
    {
      ...routine(),
      id: mock.activeSplitId,
      name: 'Rolling strength',
      mode: 'rolling',
      slots: [
        { id: 'first-slot', label: 'Strength A', routineId: mock.routines[0].id, isRestDay: false },
        {
          id: 'second-slot',
          label: 'Strength B',
          routineId: mock.routines[0].id,
          isRestDay: false,
        },
      ],
    },
  ]
}

function performed(all = true) {
  const session = structuredClone(api().activeSession!)
  session.exercises = session.exercises.map((entry) => ({
    ...entry,
    sets: entry.sets.map((set, index) => ({
      ...set,
      weightKg: 30,
      reps: 8,
      completedAt: all || index === 0 ? Date.now() : null,
    })),
  }))
  return session
}

function enableFixed() {
  const timestamp = Date.now() - 1000
  const split: TrainingSplit = {
    id: 'fixed-split',
    ownerId: mock.uid,
    createdAt: timestamp,
    updatedAt: timestamp,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'fixed-split-mutation',
    previousMutationId: null,
    name: 'Fixed strength',
    description: '',
    mode: 'fixed',
    slots: [
      { id: 'fixed-slot', label: 'Strength', routineId: mock.routines[0].id, isRestDay: false },
    ],
  }
  mock.splits = [split]
  mock.activeSplitId = split.id
  const calendar = createFixedSchedule({
    split,
    routines: mock.routines,
    startDate: '2026-11-25',
    timeZone: 'UTC',
    preferredDays: [],
    generationId: 'fixed-calendar',
    now: Date.now(),
  })
  mock.fixedSchedules = [calendar]
  mock.remote.set(`users/${mock.uid}/fixedSchedules/${calendar.id}`, calendar)
  return calendar
}

describe('Fixed workout coordination', () => {
  it('rechecks the latest plan after a queued start waits behind device storage', async () => {
    enableFixed()
    const view = render(tree())
    await settle()
    let release!: () => void
    mock.delayClear = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    let clearing!: Promise<void>
    let starting!: Promise<string | unknown>
    await act(async () => {
      clearing = api().clearUnreadableRecovery()
      for (let count = 0; count < 5; count++) await Promise.resolve()
      starting = api()
        .startWorkout(mock.routines[0], { scheduled: true })
        .catch((failure: unknown) => failure)
    })
    mock.trainingLoading = true
    view.rerender(tree())
    await settle()
    let failure: unknown
    await act(async () => {
      release()
      await clearing
      failure = await starting
    })
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toContain('finish synchronizing')
    expect(mock.persisted.size).toBe(0)
  })

  it('completes the frozen occurrence atomically with history and checkpoints its calendar attempt', async () => {
    const calendar = enableFixed()
    render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    expect(api().activeSession?.fixedContext).toMatchObject({
      generationId: calendar.generationId,
      occurrenceId: calendar.occurrences[0].id,
      occurrenceVersion: 1,
    })
    await advance()
    await confirm(0)
    const session = performed()
    await act(async () => {
      await api().finishWorkout(session, 'completed')
    })
    await advance()
    const changed = mock.commits[1].writes.find((write) =>
      write.path.endsWith(`/fixedSchedules/${calendar.id}`),
    )!.value as FixedSchedule
    expect(changed.occurrences[0]).toMatchObject({
      status: 'completed',
      completionSessionId: session.id,
      version: 2,
    })
    expect(changed.occurrences.slice(1)).toEqual(calendar.occurrences.slice(1))
    expect([...mock.persisted.values()][0].attempt?.fixedSchedule).toEqual(changed)
    expect(mock.commits[1].writes.some((write) => write.path.endsWith('/validationPages/p3'))).toBe(
      true,
    )
    await act(async () => {
      await api().finishWorkout(session, 'completed')
    })
    await advance()
    expect(mock.commits).toHaveLength(2)
    await confirm(1)
    expect(mock.persisted.size).toBe(0)
    await expect(
      api().startWorkout(mock.routines[0], {
        scheduled: true,
        fixedOccurrenceId: calendar.occurrences[0].id,
      }),
    ).rejects.toThrow('unavailable')
  })
  it('keeps one identity when a scheduled workout finishes offline before its first acknowledgment', async () => {
    const calendar = enableFixed()
    mock.offline = true
    render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    await advance()
    expect(sessionWrite(0).countsForSplit).toBe(false)
    expect(mock.commits[0].writes.some((write) => write.path.includes('/fixedSchedules/'))).toBe(
      false,
    )
    await confirm(0)
    await advance(1500)
    expect(sessionWrite(1).countsForSplit).toBe(true)
    await confirm(1)
    expect(
      (mock.remote.get(`users/${mock.uid}/fixedSchedules/${calendar.id}`) as FixedSchedule)
        .occurrences[0].status,
    ).toBe('completed')
    expect(api().sessions).toHaveLength(1)
  })
  it.each([false, true])('respects explicit partial inclusion: %s', async (countForSplit) => {
    enableFixed()
    render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    await advance()
    await confirm(0)
    await act(async () => {
      await api().finishWorkout(performed(false), 'completed', { countForSplit })
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(countForSplit)
    expect(
      mock.commits[1].writes.some((write) => /\/fixedSchedules\/[^/]+$/.test(write.path)),
    ).toBe(countForSplit)
  })
  it('keeps history without completing a regenerated occurrence and rejects future starts', async () => {
    const calendar = enableFixed()
    const view = render(tree())
    await settle()
    await expect(
      api().startWorkout(mock.routines[0], {
        scheduled: true,
        fixedOccurrenceId: calendar.occurrences[1].id,
      }),
    ).rejects.toThrow('future')
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    await advance()
    await confirm(0)
    mock.fixedSchedules = [
      createFixedSchedule({
        split: mock.splits[0],
        routines: mock.routines,
        startDate: '2026-11-25',
        timeZone: 'UTC',
        preferredDays: [],
        generationId: 'regenerated-calendar',
        now: Date.now() + 1,
        previous: calendar,
      }),
    ]
    view.rerender(tree())
    await settle()
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(false)
    expect(mock.commits[1].writes.some((write) => write.path.includes('/fixedSchedules/'))).toBe(
      false,
    )
  })
})

describe('Rolling workout coordination', () => {
  it.each(['loading', 'pending', 'error'] as const)(
    'retains inclusion intent while the training plan is %s',
    async (condition) => {
      enableRolling()
      const view = render(tree())
      await settle()
      await act(async () => {
        await api().startWorkout(mock.routines[0], { scheduled: true })
      })
      await advance()
      await confirm(0)
      mock.trainingLoading = condition === 'loading'
      mock.trainingPending = condition === 'pending'
      mock.trainingError = condition === 'error' ? 'Training data unavailable' : null
      view.rerender(tree())
      await settle()
      await act(async () => {
        await api().finishWorkout(performed(), 'completed')
      })
      await advance(2000)
      expect(api().sessions[0].countsForSplit).toBe(true)
      expect(mock.commits).toHaveLength(1)
      mock.trainingLoading = false
      mock.trainingPending = false
      mock.trainingError = null
      view.rerender(tree())
      await settle()
      await advance()
      expect(mock.commits).toHaveLength(2)
      expect(sessionWrite(1).countsForSplit).toBe(true)
      await confirm(1)
      expect(api().rollingProgress['rolling-split'].sequence).toBe(1)
    },
  )

  it('waits for the split when recovering a terminal checkpoint before training hydration', async () => {
    enableRolling()
    const view = render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    await advance()
    await confirm(0)
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    view.unmount()
    await settle()
    const savedSplits = mock.splits
    mock.trainingLoading = true
    mock.splits = []
    const recovered = render(tree())
    await settle()
    await advance(2000)
    expect(mock.commits).toHaveLength(1)
    expect(api().sessions[0].countsForSplit).toBe(true)
    expect(api().hasPendingWrites).toBe(true)
    mock.trainingLoading = false
    mock.splits = savedSplits
    recovered.rerender(tree())
    await settle()
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(true)
    await confirm(1)
    expect(api().rollingProgress['rolling-split'].sequence).toBe(1)
  })

  it('advances the exact repeated-routine slot atomically and ignores duplicate completion', async () => {
    enableRolling()
    render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    expect(api().activeSession?.splitContext).toMatchObject({ slotId: 'first-slot', sequence: 0 })
    await advance()
    await confirm(0)
    const session = performed()
    await act(async () => {
      await api().finishWorkout(session, 'completed')
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(true)
    const pointer = mock.commits[1].writes.find((item) =>
      item.path.endsWith('/workoutState/current'),
    )!
    expect(pointer.value).toMatchObject({
      activeSessionId: null,
      rollingProgress: {
        'rolling-split': { sequence: 1, lastSlotId: 'first-slot', lastSessionId: session.id },
      },
    })
    await act(async () => {
      await api().finishWorkout(session, 'completed')
    })
    await advance()
    expect(mock.commits).toHaveLength(2)
    await confirm(1)
    expect(api().rollingProgress['rolling-split'].sequence).toBe(1)
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    expect(api().activeSession?.splitContext).toMatchObject({ slotId: 'second-slot', sequence: 1 })
  })

  it('checkpoints an offline completion before its active write and advances only on the terminal batch', async () => {
    enableRolling()
    mock.offline = true
    render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    const session = performed()
    await act(async () => {
      await api().finishWorkout(session, 'completed')
    })
    expect(api().rollingProgress['rolling-split'].sequence).toBe(1)
    await advance()
    expect(sessionWrite(0).status).toBe('active')
    expect(sessionWrite(0).countsForSplit).toBe(false)
    await confirm(0)
    await advance(1500)
    expect(sessionWrite(1).countsForSplit).toBe(true)
    expect(sessionWrite(1).id).toBe(session.id)
    await confirm(1)
    expect(api().rollingProgress['rolling-split'].sequence).toBe(1)
    expect(mock.persisted.size).toBe(0)
  })

  it.each([undefined, false, true])(
    'counts a partial workout only with explicit consent: %s',
    async (choice) => {
      enableRolling()
      render(tree())
      await settle()
      await act(async () => {
        await api().startWorkout(mock.routines[0], { scheduled: true })
      })
      await advance()
      await confirm(0)
      await act(async () => {
        await api().finishWorkout(
          performed(false),
          'completed',
          choice === undefined ? undefined : { countForSplit: choice },
        )
      })
      await advance()
      expect(sessionWrite(1).countsForSplit).toBe(choice === true)
      await confirm(1)
      expect(api().rollingProgress['rolling-split']?.sequence ?? 0).toBe(choice === true ? 1 : 0)
    },
  )

  it('saves performed work without advancement after a split edit', async () => {
    enableRolling()
    const view = render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    await advance()
    await confirm(0)
    mock.splits = mock.splits.map((split) => ({ ...split, revision: 2 }))
    view.rerender(tree())
    await settle()
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(false)
    await confirm(1)
    expect(api().rollingProgress).toEqual({})
  })

  it('keeps library starts and ended-early workouts outside the split sequence', async () => {
    enableRolling()
    render(tree())
    await settle()
    await start()
    expect(api().activeSession?.splitContext).toBeNull()
    await advance()
    await confirm(0)
    await act(async () => {
      await api().finishWorkout(performed(), 'completed', { countForSplit: true })
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(false)
    await confirm(1)
    await act(async () => {
      await api().startWorkout(mock.routines[0], { scheduled: true })
    })
    await advance()
    await confirm(2)
    await act(async () => {
      await api().finishWorkout(performed(), 'abandoned', { countForSplit: true })
    })
    await advance()
    expect(sessionWrite(3).countsForSplit).toBe(false)
  })
})

function enableAdaptive() {
  const base = routine()
  const split: TrainingSplit = {
    id: 'adaptive-split',
    ownerId: mock.uid,
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'adaptive-mutation',
    previousMutationId: null,
    name: 'Adaptive strength',
    description: '',
    mode: 'adaptive',
    slots: [
      { id: 'first-slot', label: 'First', routineId: base.id, isRestDay: false },
      { id: 'second-slot', label: 'Second', routineId: base.id, isRestDay: false },
    ],
  }
  mock.splits = [split]
  mock.activeSplitId = split.id
  return split
}

function adaptiveOptions(slotId = 'first-slot', sequence = 0) {
  return {
    scheduled: true,
    adaptive: {
      splitId: 'adaptive-split',
      slotId,
      sequence,
      splitRevision: 1,
      request: defaultAdaptiveRequest(mock.preferences!),
    },
  }
}

describe('Adaptive workout coordination', () => {
  it('recomputes constraints and freezes the validated explanation instead of trusting the supplied plan', async () => {
    enableAdaptive()
    const optional = {
      ...createRoutineExercise(EXERCISES.find((exercise) => exercise.equipment === 'Dumbbell')!),
      optional: true,
    }
    mock.routines[0].exercises.push(optional)
    render(tree())
    await settle()
    const options = adaptiveOptions()
    options.adaptive.request.equipment = ['Barbell']
    const forged = { ...mock.routines[0], exercises: [] }
    await act(async () => {
      await api().startWorkout(forged, options)
    })
    const session = api().activeSession!
    expect(session.exercises).toHaveLength(1)
    expect(session.exercises[0].id).toBe(mock.routines[0].exercises[0].id)
    expect(session.adaptiveContext).toMatchObject({
      adapted: true,
      removedExerciseIds: [optional.id],
    })
    const frozen = structuredClone(session.adaptiveContext)
    options.adaptive.request.equipment.push('Machine')
    const edited = structuredClone(session)
    edited.adaptiveContext!.reasons = ['Forged explanation']
    edited.adaptiveContext!.adapted = false
    edited.adaptiveContext!.removedExerciseIds = []
    await act(async () => {
      await api().saveWorkout(edited)
    })
    expect(api().activeSession!.adaptiveContext).toEqual(frozen)
    expect(mock.routines[0].exercises).toHaveLength(2)
  })

  it('rejects stale tokens and hard constraints without creating a checkpoint', async () => {
    enableAdaptive()
    render(tree())
    await settle()
    const stale = adaptiveOptions('second-slot', 1)
    await expect(api().startWorkout(mock.routines[0], stale)).rejects.toThrow(
      'recommendation changed',
    )
    const blocked = adaptiveOptions()
    blocked.adaptive.request.avoidMuscles = [
      ...mock.routines[0].exercises[0].exerciseSnapshot.primaryMuscles,
    ]
    blocked.adaptive.request.allowRestDay = true
    await expect(
      api().startWorkout(mock.routines[0], { ...blocked, allowEarly: true }),
    ).rejects.toThrow('recommendation changed')
    const invalid = adaptiveOptions()
    invalid.adaptive.request.timeBudgetMinutes = 0
    await expect(api().startWorkout(mock.routines[0], invalid)).rejects.toThrow()
    expect(mock.persisted.size).toBe(0)
  })

  it('rechecks the latest preferences after a queued start waits for storage', async () => {
    enableAdaptive()
    const view = render(tree())
    await settle()
    let release!: () => void
    mock.delayClear = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    let clearing!: Promise<void>
    let starting!: Promise<unknown>
    await act(async () => {
      clearing = api().clearUnreadableRecovery()
      for (let i = 0; i < 5; i++) await Promise.resolve()
      starting = api()
        .startWorkout(mock.routines[0], adaptiveOptions())
        .catch((failure: unknown) => failure)
    })
    mock.preferences = {
      ...mock.preferences!,
      excludedExercises: [mock.routines[0].exercises[0].exerciseId],
    }
    view.rerender(tree())
    await act(async () => {
      release()
      await clearing
    })
    const failure = await starting
    expect(failure).toBeInstanceOf(Error)
    expect(mock.persisted.size).toBe(0)
  })

  it('requires explicit rest-day intent and current synchronized preferences', async () => {
    enableAdaptive()
    mock.preferences!.restDays = [new Date().getUTCDay()]
    const view = render(tree())
    await settle()
    await expect(api().startWorkout(mock.routines[0], adaptiveOptions())).rejects.toThrow(
      'recommendation changed',
    )
    const options = adaptiveOptions()
    options.adaptive.request.allowRestDay = true
    await expect(api().startWorkout(mock.routines[0], options)).rejects.toThrow('Confirm training')
    mock.accountPending = true
    view.rerender(tree())
    await expect(
      api().startWorkout(mock.routines[0], { ...options, allowEarly: true }),
    ).rejects.toThrow('preferences')
    mock.accountPending = false
    view.rerender(tree())
    await act(async () => {
      await api().startWorkout(mock.routines[0], { ...options, allowEarly: true })
    })
    expect(api().activeSession!.adaptiveContext!.request.allowRestDay).toBe(true)
  })

  it('rejects a selection from a different active split with identical slots, revision and routine', async () => {
    const split = enableAdaptive()
    const options = adaptiveOptions()
    mock.splits.push({ ...split, id: 'other-adaptive-split' })
    const view = render(tree())
    await settle()
    mock.activeSplitId = 'other-adaptive-split'
    view.rerender(tree())
    await expect(api().startWorkout(mock.routines[0], options)).rejects.toThrow(
      'recommendation changed',
    )
    expect(mock.persisted.size).toBe(0)
  })

  it('completes an alternative without skipping the first slot, then resets only when the cycle is covered', async () => {
    enableAdaptive()
    render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], adaptiveOptions('second-slot'))
    })
    await advance()
    await confirm(0)
    const second = performed()
    await act(async () => {
      await api().finishWorkout(second, 'completed')
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(true)
    expect(
      mock.commits[1].writes.find((write) => write.path.endsWith('/workoutState/current'))!.value,
    ).toMatchObject({
      activeSessionId: null,
      adaptiveProgress: { 'adaptive-split': { sequence: 1, completedSlotIds: ['second-slot'] } },
    })
    await confirm(1)
    expect(api().rollingProgress).toEqual({})
    await advance(10)
    await expect(
      api().startWorkout(mock.routines[0], adaptiveOptions('second-slot', 1)),
    ).rejects.toThrow('recommendation changed')
    await act(async () => {
      await api().startWorkout(mock.routines[0], adaptiveOptions('first-slot', 1))
    })
    await advance()
    await confirm(2)
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    await advance()
    await confirm(3)
    expect(api().adaptiveProgress['adaptive-split']).toMatchObject({
      sequence: 2,
      completedSlotIds: [],
    })
    await act(async () => {
      await api().finishWorkout(second, 'completed')
    })
    await advance()
    expect(mock.commits).toHaveLength(4)
  })

  it.each([undefined, false, true])(
    'counts a fully performed adapted plan only with explicit choice: %s',
    async (choice) => {
      enableAdaptive()
      const optional = {
        ...createRoutineExercise(EXERCISES.find((exercise) => exercise.equipment === 'Dumbbell')!),
        optional: true,
      }
      mock.routines[0].exercises.push(optional)
      render(tree())
      await settle()
      const options = adaptiveOptions()
      options.adaptive.request.equipment = ['Barbell']
      await act(async () => {
        await api().startWorkout(mock.routines[0], options)
      })
      await advance()
      await confirm(0)
      const session = performed()
      const context = structuredClone(session.adaptiveContext)
      delete session.adaptiveContext
      await act(async () => {
        await api().finishWorkout(
          session,
          'completed',
          choice === undefined ? undefined : { countForSplit: choice },
        )
      })
      await advance()
      expect(sessionWrite(1).adaptiveContext).toEqual(context)
      expect(sessionWrite(1).countsForSplit).toBe(choice === true)
      await confirm(1)
      expect(api().adaptiveProgress['adaptive-split']?.sequence ?? 0).toBe(choice === true ? 1 : 0)
    },
  )

  it('recovers an offline terminal checkpoint before its initial cloud write without double advancement', async () => {
    enableAdaptive()
    mock.offline = true
    const view = render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], adaptiveOptions('second-slot'))
    })
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    expect(api().adaptiveProgress['adaptive-split'].sequence).toBe(1)
    view.unmount()
    await settle()
    render(tree())
    await settle()
    await advance(1500)
    expect(sessionWrite(0).status).toBe('active')
    expect(sessionWrite(0).countsForSplit).toBe(false)
    await confirm(0)
    await advance(1500)
    expect(sessionWrite(1).countsForSplit).toBe(true)
    await confirm(1)
    expect(api().adaptiveProgress['adaptive-split']).toMatchObject({
      sequence: 1,
      completedSlotIds: ['second-slot'],
    })
    expect(mock.persisted.size).toBe(0)
  })

  it.each(['loading', 'pending', 'error'] as const)(
    'retains inclusion intent while training is %s',
    async (condition) => {
      enableAdaptive()
      const view = render(tree())
      await settle()
      await act(async () => {
        await api().startWorkout(mock.routines[0], adaptiveOptions())
      })
      await advance()
      await confirm(0)
      mock.trainingLoading = condition === 'loading'
      mock.trainingPending = condition === 'pending'
      mock.trainingError = condition === 'error' ? 'Unavailable' : null
      view.rerender(tree())
      await act(async () => {
        await api().finishWorkout(performed(), 'completed')
      })
      await advance(1500)
      expect(api().sessions[0].countsForSplit).toBe(true)
      expect(mock.commits).toHaveLength(1)
      mock.trainingLoading = false
      mock.trainingPending = false
      mock.trainingError = null
      view.rerender(tree())
      await settle()
      await advance()
      expect(sessionWrite(1).countsForSplit).toBe(true)
    },
  )

  it('keeps performed work but does not count it after a split revision changes', async () => {
    enableAdaptive()
    const view = render(tree())
    await settle()
    await act(async () => {
      await api().startWorkout(mock.routines[0], adaptiveOptions())
    })
    await advance()
    await confirm(0)
    mock.splits = [
      {
        ...mock.splits[0],
        revision: 2,
        previousMutationId: mock.splits[0].mutationId,
        mutationId: 'edited',
      },
    ]
    view.rerender(tree())
    await act(async () => {
      await api().finishWorkout(performed(), 'completed')
    })
    await advance()
    expect(sessionWrite(1).countsForSplit).toBe(false)
    expect(sessionWrite(1).exercises[0].sets[0].completedAt).not.toBeNull()
    await confirm(1)
    expect(api().adaptiveProgress).toEqual({})
  })
})

function prepareCycleReset(mode: 'rolling' | 'adaptive' = 'rolling') {
  const timestamp = Date.now() - 1000
  const split: TrainingSplit = {
    id: 'reset-split',
    ownerId: mock.uid,
    createdAt: timestamp,
    updatedAt: timestamp,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'split-before-reset',
    previousMutationId: null,
    name: 'My split',
    description: 'Keep this plan',
    mode,
    slots: [
      { id: 'first-slot', label: 'First', routineId: mock.routines[0].id, isRestDay: false },
      { id: 'second-slot', label: 'Second', routineId: mock.routines[0].id, isRestDay: false },
    ],
  }
  const cursor = {
    splitRevision: split.revision,
    sequence: 1,
    lastSlotId: 'first-slot',
    lastSessionId: 'completed-session',
    completedAt: timestamp,
  }
  const workoutState: WorkoutState = {
    id: 'current',
    ownerId: mock.uid,
    createdAt: timestamp,
    updatedAt: timestamp,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'state-before-reset',
    previousMutationId: null,
    activeSessionId: null,
    rollingProgress: { [split.id]: cursor, 'other-split': { ...cursor, sequence: 4 } },
    adaptiveProgress: {
      [split.id]: { ...cursor, completedSlotIds: ['first-slot'] },
      'other-split': { ...cursor, sequence: 3, completedSlotIds: ['second-slot'] },
    },
  }
  const settings = {
    id: 'current',
    ownerId: mock.uid,
    createdAt: timestamp,
    updatedAt: timestamp,
    archived: false,
    schemaVersion: 1,
    revision: 1,
    mutationId: 'settings-before-reset',
    previousMutationId: null,
    activeSplitId: split.id,
  }
  mock.splits = [split]
  mock.activeSplitId = split.id
  mock.remote.set(`users/${mock.uid}/splits/${split.id}`, split)
  mock.remote.set(`users/${mock.uid}/trainingSettings/current`, settings)
  mock.remote.set(`users/${mock.uid}/workoutState/current`, workoutState)
  mock.remote.set(`users/${mock.uid}/splits/other-split`, { ...split, id: 'other-split' })
  return {
    split,
    workoutState,
    settings,
    request: getSplitCycleResetRequest(
      split,
      workoutState.rollingProgress!,
      workoutState.adaptiveProgress!,
    ),
  }
}

describe('split cycle reset coordination', () => {
  it.each(['rolling', 'adaptive'] as const)(
    'changes only the selected %s split metadata and preserves all workout state',
    async (mode) => {
      const { split, request } = prepareCycleReset(mode)
      const before = structuredClone(mock.remote)
      render(tree())
      await settle()
      await act(async () => {
        await api().resetSplitCycle(request)
      })
      expect(mock.transactions).toHaveLength(1)
      expect(mock.transactions[0].reads).toEqual([
        `users/${mock.uid}/splits/${split.id}`,
        `users/${mock.uid}/trainingSettings/current`,
        `users/${mock.uid}/workoutState/current`,
      ])
      expect(mock.transactions[0].writes).toHaveLength(1)
      const changed = mock.remote.get(`users/${mock.uid}/splits/${split.id}`) as TrainingSplit
      expect(changed).toEqual({
        ...split,
        revision: 2,
        updatedAt: Date.now(),
        mutationId: expect.any(String),
        previousMutationId: split.mutationId,
      })
      expect(changed.mutationId).not.toBe(split.mutationId)
      for (const [path, value] of before)
        if (path !== `users/${mock.uid}/splits/${split.id}`)
          expect(mock.remote.get(path)).toEqual(value)
      expect(mock.persisted.size).toBe(0)
      expect(mock.commits).toHaveLength(0)
    },
  )

  it.each(['loading', 'pending', 'cached', 'recovery', 'error'] as const)(
    'rejects a reset while training is %s',
    async (condition) => {
      const { request } = prepareCycleReset()
      mock.trainingLoading = condition === 'loading'
      mock.trainingPending = condition === 'pending'
      mock.trainingCached = condition === 'cached'
      mock.trainingRecovery = condition === 'recovery' ? 1 : 0
      mock.trainingError = condition === 'error' ? 'Cannot load training' : null
      render(tree())
      await settle()
      await expect(api().resetSplitCycle(request)).rejects.toThrow('finish synchronizing')
      expect(mock.transactions).toHaveLength(0)
    },
  )

  it.each(['cached', 'pending', 'loading'] as const)(
    'rejects unconfirmed %s workout sources',
    async (condition) => {
      const { request } = prepareCycleReset()
      mock.offline = condition === 'cached'
      mock.snapshotPending = condition === 'pending'
      mock.deferSnapshots = condition === 'loading'
      render(tree())
      await settle()
      await expect(api().resetSplitCycle(request)).rejects.toThrow(
        condition === 'loading' ? 'finish loading' : 'finish synchronizing',
      )
      expect(mock.transactions).toHaveLength(0)
    },
  )

  it('requires an online browser even with previously confirmed snapshots', async () => {
    const { request } = prepareCycleReset()
    render(tree())
    await settle()
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      await expect(api().resetSplitCycle(request)).rejects.toThrow('Reconnect')
      expect(mock.transactions).toHaveLength(0)
    } finally {
      online.mockRestore()
    }
  })

  it('requires the workout writer lock', async () => {
    const { request } = prepareCycleReset()
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (
          _name: string,
          _options: unknown,
          callback: (lock: null) => Promise<void>,
        ) => callback(null),
      },
    })
    render(tree())
    await settle()
    await expect(api().resetSplitCycle(request)).rejects.toThrow('Another tab')
    expect(mock.transactions).toHaveLength(0)
  })

  it.each(['dirty', 'attempt', 'error', 'conflict'] as const)(
    'preserves a %s recovery checkpoint and refuses reset',
    async (condition) => {
      const { request } = prepareCycleReset()
      const session = createWorkoutSession(mock.routines[0], mock.uid)
      const checkpoint: WorkoutCheckpoint = {
        key: `${mock.uid}:${session.id}`,
        uid: mock.uid,
        session,
        baseRevision: 0,
        baseMutationId: null,
        version: 1,
        dirty: condition === 'dirty',
        attempt: condition === 'attempt' ? { session, state: null, version: 1 } : null,
        stateBase: null,
        error: condition === 'error' ? 'Cloud save rejected' : null,
        conflict: condition === 'conflict',
      }
      mock.persisted.set(checkpoint.key, checkpoint)
      render(tree())
      await settle()
      await expect(api().resetSplitCycle(request)).rejects.toThrow('recovery')
      expect(mock.persisted.has(checkpoint.key)).toBe(true)
      expect(mock.transactions).toHaveLength(0)
    },
  )

  it('refuses reset while unreadable recovery is retained', async () => {
    const { request } = prepareCycleReset()
    mock.persisted.set('broken', {
      uid: mock.uid,
      session: { ownerId: mock.uid },
    } as WorkoutCheckpoint)
    render(tree())
    await settle()
    await expect(api().resetSplitCycle(request)).rejects.toThrow('finish synchronizing')
    expect(api().unreadableCount).toBe(1)
    expect(mock.transactions).toHaveLength(0)
  })

  it('refuses reset while a workout write is in flight', async () => {
    const { request } = prepareCycleReset()
    render(tree())
    await settle()
    await start()
    await advance()
    expect(mock.commits).toHaveLength(1)
    await expect(api().resetSplitCycle(request)).rejects.toThrow('recovery')
    expect(mock.transactions).toHaveLength(0)
  })

  it.each(['local-pointer', 'remote-pointer', 'cloud-session'] as const)(
    'rejects an active workout found in %s',
    async (location) => {
      const { request, workoutState } = prepareCycleReset()
      if (location === 'local-pointer')
        mock.remote.set(`users/${mock.uid}/workoutState/current`, {
          ...workoutState,
          activeSessionId: 'another-active-session',
        })
      if (location === 'cloud-session') {
        const session = createWorkoutSession(mock.routines[0], mock.uid)
        mock.remote.set(`users/${mock.uid}/workoutSessions/${session.id}`, session)
      }
      render(tree())
      await settle()
      if (location === 'remote-pointer')
        mock.remote.set(`users/${mock.uid}/workoutState/current`, {
          ...workoutState,
          activeSessionId: 'remote-active-session',
        })
      await expect(api().resetSplitCycle(request)).rejects.toThrow('active workout')
      expect(mock.transactions.flatMap((attempt) => attempt.writes)).toEqual([])
    },
  )

  it.each(['revision', 'activation', 'progress', 'missing-progress'] as const)(
    'rejects remote %s changes after confirmation was opened',
    async (condition) => {
      const { request, workoutState, split, settings } = prepareCycleReset()
      render(tree())
      await settle()
      if (condition === 'revision')
        mock.remote.set(`users/${mock.uid}/splits/${split.id}`, {
          ...split,
          revision: 2,
          previousMutationId: split.mutationId,
          mutationId: 'remote-split-edit',
        })
      if (condition === 'activation')
        mock.remote.set(`users/${mock.uid}/trainingSettings/current`, {
          ...settings,
          activeSplitId: 'other-split',
        })
      if (condition === 'progress' || condition === 'missing-progress')
        mock.remote.set(`users/${mock.uid}/workoutState/current`, {
          ...workoutState,
          rollingProgress:
            condition === 'missing-progress'
              ? {}
              : {
                  ...workoutState.rollingProgress,
                  [split.id]: { ...workoutState.rollingProgress![split.id], sequence: 2 },
                },
        })
      await expect(api().resetSplitCycle(request)).rejects.toThrow('progress changed')
      expect(mock.transactions.flatMap((attempt) => attempt.writes)).toEqual([])
    },
  )

  it('allows unrelated progress to change without rewriting any state map', async () => {
    const { request, workoutState } = prepareCycleReset()
    render(tree())
    await settle()
    const remoteState = {
      ...workoutState,
      rollingProgress: {
        ...workoutState.rollingProgress,
        'other-split': { ...workoutState.rollingProgress!['other-split'], sequence: 5 },
      },
    }
    mock.remote.set(`users/${mock.uid}/workoutState/current`, remoteState)
    await act(async () => {
      await api().resetSplitCycle(request)
    })
    expect(mock.remote.get(`users/${mock.uid}/workoutState/current`)).toEqual(remoteState)
    expect(mock.transactions[0].writes).toHaveLength(1)
  })

  it('rechecks queued reset guards after an earlier device operation finishes', async () => {
    const { request } = prepareCycleReset()
    const view = render(tree())
    await settle()
    let release!: () => void
    mock.delayClear = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    let clearing!: Promise<void>
    let reset!: Promise<unknown>
    await act(async () => {
      clearing = api().clearUnreadableRecovery()
      for (let count = 0; count < 5; count++) await Promise.resolve()
      reset = api()
        .resetSplitCycle(request)
        .catch((failure: unknown) => failure)
    })
    mock.trainingPending = true
    view.rerender(tree())
    await settle()
    await act(async () => {
      release()
      await clearing
      expect(await reset).toBeInstanceOf(Error)
    })
    expect(mock.transactions).toHaveLength(0)
  })

  it('rejects a reset if the account switches during a transaction read', async () => {
    const { request } = prepareCycleReset()
    const view = render(tree())
    await settle()
    let release!: () => void
    mock.beforeTransactionRead = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    let reset!: Promise<unknown>
    await act(async () => {
      reset = api()
        .resetSplitCycle(request)
        .catch((failure: unknown) => failure)
      for (let count = 0; count < 10; count++) await Promise.resolve()
    })
    mock.uid = 'owner-b'
    view.rerender(tree())
    await settle()
    await act(async () => {
      release()
      expect(await reset).toBeInstanceOf(Error)
    })
    expect(mock.transactions.flatMap((attempt) => attempt.writes)).toEqual([])
    expect(mock.persisted.size).toBe(0)
  })

  it('does not bump the revision twice when the same confirmation is submitted again', async () => {
    const { request, split } = prepareCycleReset()
    render(tree())
    await settle()
    await act(async () => {
      await api().resetSplitCycle(request)
    })
    await expect(api().resetSplitCycle(request)).rejects.toThrow('progress changed')
    expect(mock.transactions.flatMap((attempt) => attempt.writes)).toHaveLength(1)
    expect(mock.remote.get(`users/${mock.uid}/splits/${split.id}`)).toMatchObject({ revision: 2 })
  })

  it('rechecks the current account before a Firestore transaction retry reads or writes', async () => {
    const { request } = prepareCycleReset()
    const before = structuredClone(mock.remote)
    const view = render(tree())
    await settle()
    mock.beforeTransactionRetry = async () => {
      mock.uid = 'owner-b'
      view.rerender(tree())
      await settle()
    }
    await expect(api().resetSplitCycle(request)).rejects.toThrow('account changed')
    expect(mock.transactions).toHaveLength(2)
    expect(mock.transactions[1]).toEqual({ reads: [], writes: [] })
    expect(mock.remote).toEqual(before)
  })

  it('reports a server rejection without creating a local checkpoint or changing progress', async () => {
    const { request } = prepareCycleReset()
    const before = structuredClone(mock.remote)
    mock.transactionFailure = new Error('Cloud reset rejected')
    render(tree())
    await settle()
    await expect(api().resetSplitCycle(request)).rejects.toThrow('Cloud reset rejected')
    expect(mock.remote).toEqual(before)
    expect(mock.persisted.size).toBe(0)
    expect(api().hasPendingWrites).toBe(false)
  })
})

describe('durable workout coordinator', () => {
  it('exports only the hydrated account recovery while initial cloud snapshots are still loading', async () => {
    mock.deferSnapshots = true
    const session = createWorkoutSession(mock.routines[0], mock.uid)
    session.notes = 'Device recovery awaiting cloud access'
    const checkpoint: WorkoutCheckpoint = {
      key: `${mock.uid}:${session.id}`,
      uid: mock.uid,
      session,
      baseRevision: 0,
      baseMutationId: null,
      version: 1,
      dirty: true,
      attempt: null,
      stateBase: null,
      error: 'The prior cloud save was not confirmed.',
      conflict: false,
    }
    mock.persisted.set(checkpoint.key, checkpoint)
    const otherSession = createWorkoutSession(mock.routines[0], 'owner-b')
    const otherCheckpoint = {
      ...structuredClone(checkpoint),
      key: `owner-b:${otherSession.id}`,
      uid: 'owner-b',
      session: otherSession,
    }
    mock.persisted.set(otherCheckpoint.key, otherCheckpoint)
    const createObjectURL = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:recovery')
    const revokeObjectURL = vi.fn()
    const OriginalURL = URL
    vi.stubGlobal(
      'URL',
      class extends OriginalURL {
        static createObjectURL = createObjectURL
        static revokeObjectURL = revokeObjectURL
      },
    )
    vi.stubGlobal('Blob', NodeBlob)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(tree())
    await settle()

    expect(mock.listeners.size).toBeGreaterThan(0)
    expect(api().loading).toBe(true)
    expect(api().sessions.map((item) => item.id)).toEqual([session.id])
    expect(() => api().downloadRecovery()).not.toThrow()
    expect(click).toHaveBeenCalledOnce()
    expect(createObjectURL).toHaveBeenCalledOnce()
    const exported = JSON.parse(await createObjectURL.mock.calls[0][0].text()) as {
      ownerId: string
      checkpoints: WorkoutCheckpoint[]
    }
    expect(exported.ownerId).toBe(mock.uid)
    expect(exported.checkpoints).toEqual([checkpoint])
    await expect(api().saveWorkout(session)).rejects.toThrow('finish loading')
    expect(mock.commits).toHaveLength(0)
  })

  it('does not publish a previous account checkpoint when its delayed disk write resolves after an auth switch', async () => {
    const view = render(tree())
    await settle()
    expect(api().loading).toBe(false)
    let release!: () => void
    let started = false
    mock.delayPut = async () => {
      if (started) return
      started = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
    let pending!: Promise<unknown>
    await act(async () => {
      pending = api()
        .startWorkout(mock.routines[0])
        .catch((failure: unknown) => failure)
      await Promise.resolve()
    })
    expect(started).toBe(true)
    mock.uid = 'owner-b'
    mock.routines = [routine()]
    view.rerender(tree())
    await settle()
    await act(async () => {
      release()
      await pending
    })
    await settle()
    await act(async () => {
      notifyRemote()
    })
    await settle()
    expect(api().sessions).toEqual([])
    expect(api().activeSession).toBeNull()
    expect([...mock.persisted.values()].every((row) => row.uid === 'owner-a')).toBe(true)
    expect(mock.commits).toHaveLength(0)
  })

  it('synchronizes a newer edit after the server snapshot confirms the prior batch before its commit promise resolves', async () => {
    render(tree())
    await settle()
    await start()
    await advance()
    expect(mock.commits).toHaveLength(1)
    await confirm(0)
    const firstEdit = structuredClone(api().activeSession!)
    firstEdit.notes = 'First edit'
    await act(async () => {
      await api().saveWorkout(firstEdit)
    })
    await advance(1500)
    expect(mock.commits).toHaveLength(2)
    const latestEdit = structuredClone(api().activeSession!)
    latestEdit.notes = 'Typed while the earlier write was in flight'
    await act(async () => {
      await api().saveWorkout(latestEdit)
    })
    await confirm(1, false)
    await advance()
    await act(async () => {
      mock.commits[1].resolve()
    })
    await settle()
    await advance(1500)
    expect(mock.commits).toHaveLength(3)
    expect(sessionWrite(2).notes).toBe('Typed while the earlier write was in flight')
    expect(sessionWrite(2).revision).toBe(sessionWrite(1).revision + 1)
    expect(sessionWrite(2).previousMutationId).toBe(sessionWrite(1).mutationId)
    await confirm(2)
    expect(api().hasPendingWrites).toBe(false)
  })

  it('keeps one session identity when an offline workout is completed before its first cloud acknowledgment', async () => {
    mock.offline = true
    render(tree())
    await settle()
    const id = await start()
    const completed = structuredClone(api().activeSession!)
    completed.exercises[0].sets[0] = {
      ...completed.exercises[0].sets[0],
      weightKg: 30,
      reps: 8,
      completedAt: Date.now(),
    }
    completed.notes = 'Finished offline'
    await act(async () => {
      await api().finishWorkout(completed, 'completed')
    })
    expect(api().sessions).toHaveLength(1)
    expect(api().sessions[0]).toMatchObject({ id, status: 'completed', notes: 'Finished offline' })
    expect(api().hasPendingWrites).toBe(true)
    await advance()
    expect(mock.commits).toHaveLength(1)
    expect(sessionWrite(0)).toMatchObject({ id, status: 'active', revision: 1 })
    await confirm(0)
    await advance(1500)
    expect(mock.commits).toHaveLength(2)
    expect(sessionWrite(1)).toMatchObject({
      id,
      status: 'completed',
      revision: 2,
      completionKey: id,
      notes: 'Finished offline',
    })
    const pointer = mock.commits[1].writes.find((write) =>
      write.path.endsWith('/workoutState/current'),
    )!.value
    expect(pointer).toMatchObject({ activeSessionId: null })
    await confirm(1)
    expect(api().sessions).toHaveLength(1)
    expect(api().activeSession).toBeNull()
    expect(api().hasPendingWrites).toBe(false)
    expect(mock.persisted.size).toBe(0)
  })

  it('keeps a newer cloud version when an older acknowledgment waits behind a device checkpoint', async () => {
    render(tree())
    await settle()
    const id = await start()
    await advance()
    await confirm(0)
    const firstEdit = structuredClone(api().activeSession!)
    firstEdit.notes = 'Earlier submitted edit'
    await act(async () => {
      await api().saveWorkout(firstEdit)
    })
    await advance(1500)
    const submitted = sessionWrite(1)
    let release!: () => void
    let writing = false
    mock.delayPut = async (checkpoint) => {
      if (writing || checkpoint.session.notes !== 'Latest local draft') return
      writing = true
      await new Promise<void>((resolve) => {
        release = resolve
      })
    }
    let pending!: Promise<void>
    await act(async () => {
      pending = api().saveWorkout({
        ...structuredClone(api().activeSession!),
        notes: 'Latest local draft',
      })
      await Promise.resolve()
    })
    expect(writing).toBe(true)
    await confirm(1, false)
    const newer = {
      ...submitted,
      revision: submitted.revision + 1,
      previousMutationId: submitted.mutationId,
      mutationId: 'another-device-edit',
      updatedAt: submitted.updatedAt + 1,
      notes: 'Newest cloud edit',
    }
    await act(async () => {
      mock.remote.set(`users/${mock.uid}/workoutSessions/${id}`, newer)
      notifyRemote()
      release()
      await pending
    })
    await settle()
    await act(async () => {
      mock.commits[1].resolve()
    })
    await settle()
    expect(api().activeSession?.notes).toBe('Latest local draft')
    expect(api().rejectedSessions.map((session) => session.id)).toContain(id)
    await act(async () => {
      await api().discardLocalChanges(id)
    })
    expect(api().activeSession).toMatchObject({
      revision: newer.revision,
      mutationId: newer.mutationId,
      notes: 'Newest cloud edit',
    })
  })
})
