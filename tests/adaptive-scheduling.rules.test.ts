import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc, writeBatch } from 'firebase/firestore'
import { EXERCISES } from '../src/data/exercises'
import { createRoutineExercise } from '../src/domain/training/helpers'
import { createWorkoutSession, finishWorkoutSession } from '../src/domain/workout/helpers'
import { workoutValidationPages } from '../src/domain/workout/validationPages'
import type { Routine, TrainingSplit } from '../src/types/training'
import type { WorkoutSession } from '../src/types/workout'

let environment: RulesTestEnvironment
const now = 1_800_000_000_000
const db = (uid = 'alex') => environment.authenticatedContext(uid).firestore()
type Database = ReturnType<typeof db>
const ref = (store: Database, collection: string, id: string, uid = 'alex') =>
  doc(store, 'users', uid, collection, id)
const metadata = (id: string) => ({
  id,
  ownerId: 'alex',
  schemaVersion: 1 as const,
  revision: 1,
  mutationId: `${id}-mutation-1`,
  previousMutationId: null as string | null,
  createdAt: now,
  updatedAt: now,
})
const next = <T extends ReturnType<typeof metadata>>(value: T) => ({
  ...value,
  revision: value.revision + 1,
  previousMutationId: value.mutationId,
  mutationId: `${value.id}-mutation-${value.revision + 1}`,
  updatedAt: value.updatedAt + 1,
})
const routine = (count = 1): Routine => ({
  ...metadata('routine-one'),
  archived: false,
  name: 'Upper A',
  description: '',
  targetMuscles: ['Chest'],
  exercises: Array.from({ length: count }, () =>
    createRoutineExercise(EXERCISES.find((entry) => entry.trackingType === 'weight-reps')!),
  ),
})
const split = (count = 3): TrainingSplit => ({
  ...metadata('split-one'),
  archived: false,
  name: 'Adaptive split',
  description: '',
  mode: 'adaptive',
  slots: Array.from({ length: count }, (_, index) => ({
    id: `slot-${index}`,
    label: `Training ${index + 1}`,
    routineId: 'routine-one',
    isRestDay: false,
  })),
})
const context = () => ({
  version: 1 as const,
  request: {
    timeBudgetMinutes: 45,
    equipment: ['Barbell' as const, 'Dumbbell' as const],
    soreness: { Chest: 'mild' as const },
    avoidMuscles: ['Calves' as const],
    allowRestDay: true,
  },
  adapted: false,
  estimatedMinutes: 30,
  removedExerciseIds: [] as string[],
  reasons: ['Fits the available time.'],
})
const session = (id = 'adaptive-one', slotId = 'slot-0', sequence = 0, count = 1) => ({
  ...createWorkoutSession(
    routine(count),
    'alex',
    { splitId: 'split-one', splitRevision: 1, slotId, sequence },
    now,
  ),
  id,
  adaptiveContext: context(),
  countsForSplit: false,
})
type Cursor = {
  splitRevision: number
  sequence: number
  lastSlotId: string
  lastSessionId: string
  completedAt: number
  completedSlotIds: string[]
}
const cursor = (value: WorkoutSession, completedSlotIds: string[]): Cursor => ({
  splitRevision: value.splitContext!.splitRevision,
  sequence: value.splitContext!.sequence! + 1,
  lastSlotId: value.splitContext!.slotId,
  lastSessionId: value.id,
  completedAt: value.endedAt!,
  completedSlotIds,
})
const state = (activeSessionId: string | null) => ({
  ...metadata('current'),
  activeSessionId,
  rollingProgress: {} as Record<string, Omit<Cursor, 'completedSlotIds'>>,
  adaptiveProgress: {} as Record<string, Cursor>,
})
type State = ReturnType<typeof state>
function write(value: WorkoutSession | null, current: State | null = null, store = db()) {
  const batch = writeBatch(store)
  if (value) {
    const parent = ref(store, 'workoutSessions', value.id)
    batch.set(parent, value)
    for (const page of workoutValidationPages(value))
      batch.set(doc(parent, 'validationPages', page.id), page.value)
  }
  if (current) batch.set(ref(store, 'workoutState', 'current'), current)
  return batch.commit()
}
async function seed(options: Partial<TrainingSplit> & { active?: string | null } = {}) {
  await environment.withSecurityRulesDisabled(async (admin) => {
    const store = admin.firestore()
    const batch = writeBatch(store)
    batch.set(doc(store, 'approvedUsers', 'alex'), { active: true })
    batch.set(doc(store, 'approvedUsers', 'blair'), { active: true })
    batch.set(ref(store, 'splits', 'split-one'), { ...split(), ...options })
    batch.set(ref(store, 'trainingSettings', 'current'), {
      ...metadata('current'),
      archived: false,
      activeSplitId: options.active === undefined ? 'split-one' : options.active,
    })
    await batch.commit()
  })
}
function finish(value: WorkoutSession, counted = true): WorkoutSession {
  return {
    ...next(
      finishWorkoutSession(
        {
          ...value,
          exercises: value.exercises.map((entry) => ({
            ...entry,
            sets: entry.sets.map((set) => ({ ...set, weightKg: 40, reps: 8, completedAt: now })),
          })),
        },
        'completed',
        now + 100,
      ),
    ),
    updatedAt: now + 100,
    countsForSplit: counted,
  }
}
function advanced(active: State, terminal: WorkoutSession, consumed: string[]) {
  return {
    ...next(active),
    activeSessionId: null,
    adaptiveProgress: {
      ...active.adaptiveProgress,
      'split-one': cursor(terminal, consumed),
    },
  }
}

describe('Adaptive scheduling security rules', () => {
  beforeAll(async () => {
    environment = await initializeTestEnvironment({
      projectId: 'demo-muscle-memory-adaptive-security',
      firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') },
    })
  }, 30000)
  beforeEach(async () => {
    await environment.clearFirestore()
  })
  afterAll(async () => {
    await environment?.cleanup()
  })

  it('counts alternative slots without consuming holes, resets a full cycle, and rejects duplicates', async () => {
    await seed()
    let current = state(null)
    const choices = [
      { slot: 'slot-2', consumed: ['slot-2'] },
      { slot: 'slot-0', consumed: ['slot-2', 'slot-0'] },
      { slot: 'slot-1', consumed: [] },
      { slot: 'slot-2', consumed: ['slot-2'] },
    ]
    for (const [index, choice] of choices.entries()) {
      const value = session(`adaptive-${index}`, choice.slot, index)
      const active = index ? { ...next(current), activeSessionId: value.id } : state(value.id)
      await assertSucceeds(write(value, active))
      const terminal = finish(value)
      const completed = advanced(active, terminal, choice.consumed)
      await assertFails(write(terminal, null))
      await assertFails(write(null, completed))
      await assertSucceeds(write(terminal, completed))
      expect((await getDoc(ref(db(), 'workoutState', 'current'))).data()?.adaptiveProgress).toEqual(
        completed.adaptiveProgress,
      )
      await assertFails(write(terminal, completed))
      current = completed
    }
  })

  it('requires approval and isolates Adaptive session and progress writes across owners', async () => {
    await seed()
    const value = session()
    const active = state(value.id)
    await assertSucceeds(write(value, active))
    const terminal = finish(value)
    for (const store of [
      db('blair'),
      db('waiting'),
      environment.unauthenticatedContext().firestore(),
    ]) {
      await assertFails(getDoc(ref(store, 'workoutState', 'current')))
      await assertFails(write(terminal, advanced(active, terminal, ['slot-0']), store))
    }
    await environment.withSecurityRulesDisabled(async (admin) => {
      await setDoc(doc(admin.firestore(), 'approvedUsers', 'alex'), { active: false })
    })
    await assertFails(write(terminal, advanced(active, terminal, ['slot-0'])))
  })

  it('requires the exact atomic cycle proof and seals it with terminal history', async () => {
    await seed()
    const value = session()
    const active = state(value.id)
    await assertSucceeds(write(value, active))
    const terminal = finish(value)
    const completed = advanced(active, terminal, ['slot-0'])
    for (const proof of ['missing', 'wrong-mutation', 'extra-exercise']) {
      const store = db()
      const batch = writeBatch(store)
      const parent = ref(store, 'workoutSessions', value.id)
      batch.set(parent, terminal)
      batch.set(ref(store, 'workoutState', 'current'), completed)
      for (const page of workoutValidationPages(terminal)) {
        if (page.id === 'adaptive' && proof === 'missing') continue
        batch.set(doc(parent, 'validationPages', page.id), {
          ...page.value,
          ...(page.id === 'adaptive' && proof === 'wrong-mutation' ? { mutationId: 'wrong' } : {}),
          ...(page.id === 'adaptive' && proof === 'extra-exercise'
            ? { exercises: terminal.exercises }
            : {}),
        })
      }
      await assertFails(batch.commit())
    }
    const proof = workoutValidationPages(terminal).find((page) => page.id === 'adaptive')!
    await assertFails(
      setDoc(
        doc(ref(db(), 'workoutSessions', value.id), 'validationPages', 'adaptive'),
        proof.value,
      ),
    )
    await assertSucceeds(write(terminal, completed))
    await assertFails(
      setDoc(doc(ref(db(), 'workoutSessions', value.id), 'validationPages', 'adaptive'), {
        ...proof.value,
        mutationId: 'rewrite',
      }),
    )
  })

  it('excludes explicit rest slots when resetting the consumed-slot cycle', async () => {
    const configured = split()
    configured.slots[1] = { id: 'rest', label: 'Rest', routineId: null, isRestDay: true }
    await seed({ slots: configured.slots })
    const first = session('before-rest')
    const active = state(first.id)
    await assertSucceeds(write(first, active))
    const terminal = finish(first)
    const completed = advanced(active, terminal, ['slot-0'])
    await assertSucceeds(write(terminal, completed))
    const second = session('after-rest', 'slot-2', 1)
    const starting = { ...next(completed), activeSessionId: second.id }
    await assertSucceeds(write(second, starting))
    const final = finish(second)
    await assertFails(write(final, advanced(starting, final, ['slot-0', 'slot-2'])))
    await assertSucceeds(write(final, advanced(starting, final, [])))
  })

  it('rejects standalone progress, forged start progress, abandoned counts, and uncounted progress', async () => {
    await seed()
    const value = session()
    const active = state(value.id)
    const terminal = finish(value)
    const forged = advanced(active, terminal, ['slot-0'])
    await assertFails(write(null, { ...forged, ...metadata('current') }))
    await assertFails(write(value, { ...active, adaptiveProgress: forged.adaptiveProgress }))
    await assertSucceeds(write(value, active))
    await assertFails(write(null, { ...next(active), adaptiveProgress: forged.adaptiveProgress }))
    await assertFails(write({ ...terminal, countsForSplit: false }, forged))
    await assertFails(write({ ...terminal, status: 'abandoned', completionKey: null }, forged))
    await assertSucceeds(
      write({ ...terminal, countsForSplit: false }, { ...next(active), activeSessionId: null }),
    )
  })

  it('preserves every other cursor and the entire Rolling map while counting Adaptive completion', async () => {
    await seed()
    const value = session()
    const terminal = finish(value)
    const unrelated = cursor(
      { ...terminal, id: 'old', splitContext: { ...terminal.splitContext!, slotId: 'old-slot' } },
      ['old-slot'],
    )
    const active: State = {
      ...state(value.id),
      adaptiveProgress: { 'unrelated-split': unrelated },
      rollingProgress: { 'rolling-split': unrelated },
    }
    await environment.withSecurityRulesDisabled(async (admin) => {
      await setDoc(ref(admin.firestore(), 'workoutState', 'current'), {
        ...active,
        activeSessionId: null,
      })
    })
    const starting = { ...next(active), activeSessionId: value.id }
    await assertSucceeds(write(value, starting))
    const completed = advanced(starting, terminal, ['slot-0'])
    await assertFails(write(terminal, { ...completed, rollingProgress: {} }))
    await assertFails(
      write(terminal, {
        ...completed,
        adaptiveProgress: { 'split-one': completed.adaptiveProgress['split-one'] },
      }),
    )
    await assertFails(
      write(terminal, {
        ...completed,
        adaptiveProgress: { ...completed.adaptiveProgress, injected: unrelated },
      }),
    )
    await assertSucceeds(write(terminal, completed))
  })

  it('rejects forged sequence, cursor metadata, skipped slots, injected IDs, and premature cycle resets', async () => {
    await seed()
    const value = session('adaptive-choice', 'slot-2')
    const active = state(value.id)
    await assertSucceeds(write(value, active))
    const terminal = finish(value)
    const completed = advanced(active, terminal, ['slot-2'])
    for (const change of [
      { sequence: 2 },
      { splitRevision: 2 },
      { lastSlotId: 'slot-1' },
      { lastSessionId: 'other' },
      { completedAt: terminal.endedAt! + 1 },
      { completedSlotIds: [] },
      { completedSlotIds: ['slot-0', 'slot-1', 'slot-2'] },
      { completedSlotIds: ['injected', 'slot-2'] },
      { completedSlotIds: ['slot-2', 'slot-2'] },
      { unexpected: true },
    ])
      await assertFails(
        write(terminal, {
          ...completed,
          adaptiveProgress: {
            'split-one': { ...completed.adaptiveProgress['split-one'], ...change },
          },
        }),
      )
    await assertSucceeds(write(terminal, completed))
  })

  it('refuses a consumed slot, stale sequence, timestamp regression, and reused session ID', async () => {
    await seed()
    for (const [index, choice] of [
      { slot: 'slot-2', sequence: 1, previousTime: now },
      { slot: 'slot-0', sequence: 0, previousTime: now },
      { slot: 'slot-0', sequence: 1, previousTime: now + 101 },
      { slot: 'slot-0', sequence: 1, previousTime: now, previousId: 'invalid-3' },
    ].entries()) {
      const value = session(`invalid-${index}`, choice.slot, choice.sequence)
      const terminal = finish(value)
      const active = {
        ...state(value.id),
        adaptiveProgress: {
          'split-one': {
            ...cursor(terminal, ['slot-2']),
            sequence: 1,
            lastSlotId: 'slot-2',
            lastSessionId: choice.previousId ?? 'previous',
            completedAt: choice.previousTime,
          },
        },
      }
      await environment.withSecurityRulesDisabled(async (admin) => {
        await setDoc(ref(admin.firestore(), 'workoutState', 'current'), {
          ...active,
          activeSessionId: null,
        })
      })
      const starting = { ...next(active), activeSessionId: value.id }
      await assertSucceeds(write(value, starting))
      await assertFails(write(terminal, advanced(starting, terminal, ['slot-2', choice.slot])))
      await assertSucceeds(
        write({ ...terminal, countsForSplit: false }, { ...next(starting), activeSessionId: null }),
      )
    }
  })

  it.each([
    { revision: 2 },
    { mode: 'rolling' as const },
    { mode: 'fixed' as const },
    { archived: true },
    { active: null },
  ])(
    'rejects a stale or inactive Adaptive split without losing terminal history: %j',
    async (options) => {
      await seed()
      const value = session()
      const active = state(value.id)
      await assertSucceeds(write(value, active))
      await seed(options)
      const terminal = finish(value)
      await assertFails(write(terminal, advanced(active, terminal, ['slot-0'])))
      await assertSucceeds(
        write({ ...terminal, countsForSplit: false }, { ...next(active), activeSessionId: null }),
      )
    },
  )

  it('restarts a revised split at sequence zero and clears previous-cycle consumed slots', async () => {
    await seed({ revision: 2 })
    const value = { ...session(), splitContext: { ...session().splitContext!, splitRevision: 2 } }
    const terminal = finish(value)
    const active = {
      ...state(value.id),
      adaptiveProgress: {
        'split-one': { ...cursor(terminal, ['slot-1', 'slot-2']), splitRevision: 1, sequence: 8 },
      },
    }
    await environment.withSecurityRulesDisabled(async (admin) => {
      await setDoc(ref(admin.firestore(), 'workoutState', 'current'), {
        ...active,
        activeSessionId: null,
      })
    })
    const starting = { ...next(active), activeSessionId: value.id }
    await assertSucceeds(write(value, starting))
    await assertFails(write(terminal, advanced(starting, terminal, [])))
    await assertSucceeds(write(terminal, advanced(starting, terminal, ['slot-0'])))
  })

  it('rejects rest, unknown, unrelated-routine, and missing Adaptive contexts for counted completion', async () => {
    const configured = split()
    configured.slots.push({ id: 'rest', label: 'Rest', routineId: null, isRestDay: true })
    await seed({ slots: configured.slots })
    for (const [index, candidate] of [
      { ...session(), splitContext: { ...session().splitContext!, slotId: 'rest' } },
      { ...session(), splitContext: { ...session().splitContext!, slotId: 'unknown' } },
      { ...session(), routineId: 'unrelated' },
      { ...session(), adaptiveContext: undefined },
    ].entries()) {
      const value = { ...candidate, id: `context-${index}` }
      if (!value.adaptiveContext) delete value.adaptiveContext
      const existing = (await getDoc(ref(db(), 'workoutState', 'current'))).data() as
        State | undefined
      const active = existing ? { ...next(existing), activeSessionId: value.id } : state(value.id)
      await assertSucceeds(write(value, active))
      const terminal = finish(value)
      await assertFails(write(terminal, advanced(active, terminal, [value.splitContext!.slotId])))
      await assertSucceeds(
        write({ ...terminal, countsForSplit: false }, { ...next(active), activeSessionId: null }),
      )
    }
  })

  it('validates the frozen Adaptive request shape and forbids mixing Fixed context', async () => {
    await seed()
    const value = session()
    const adaptive = context()
    const request = adaptive.request
    const invalid = [
      { ...adaptive, version: 2 },
      { ...adaptive, unknown: true },
      { ...adaptive, adapted: 'yes' },
      { ...adaptive, estimatedMinutes: 241 },
      { ...adaptive, removedExerciseIds: Array.from({ length: 21 }, (_, i) => `id-${i}`) },
      { ...adaptive, reasons: Array(11).fill('reason') },
      { ...adaptive, request: { ...request, timeBudgetMinutes: 4 } },
      { ...adaptive, request: { ...request, timeBudgetMinutes: 5.5 } },
      { ...adaptive, request: { ...request, equipment: ['unknown'] } },
      { ...adaptive, request: { ...request, equipment: ['Barbell', 'Barbell'] } },
      { ...adaptive, request: { ...request, soreness: { unknown: 'high' } } },
      { ...adaptive, request: { ...request, soreness: { Chest: 'severe' } } },
      { ...adaptive, request: { ...request, avoidMuscles: ['unknown'] } },
      { ...adaptive, request: { ...request, allowRestDay: 'yes' } },
      { ...adaptive, request: { ...request, unknown: true } },
    ]
    for (const adaptiveContext of invalid)
      await assertFails(
        write({ ...value, adaptiveContext } as unknown as WorkoutSession, state(value.id)),
      )
    await assertFails(
      write(
        {
          ...value,
          fixedContext: {
            scheduleId: 'split-one',
            generationId: 'gen',
            occurrenceId: 'occurrence',
            occurrenceVersion: 1,
          },
        },
        state(value.id),
      ),
    )
    await assertSucceeds(write(value, state(value.id)))
    await assertFails(write({ ...next(value), adaptiveContext: { ...adaptive, adapted: true } }))
    const missingContext: WorkoutSession = { ...next(value) }
    delete missingContext.adaptiveContext
    await assertFails(write(missingContext, null))
    await assertSucceeds(write({ ...next(value), notes: 'Frozen context stays the same.' }))
  })

  it('completes maximum 12-slot and 20-exercise sessions within expression and document-access budgets', async () => {
    const configured = split(12)
    await seed({ slots: configured.slots })
    const value = session('maximum', 'slot-11', 11, 20)
    value.adaptiveContext.reasons = Array.from({ length: 10 }, (_, i) => `Reason ${i + 1}`)
    value.adaptiveContext.removedExerciseIds = Array.from({ length: 20 }, (_, i) => `removed-${i}`)
    value.adaptiveContext.adapted = true
    const terminal = finish(value)
    const active = {
      ...state(value.id),
      adaptiveProgress: {
        'split-one': {
          ...cursor(
            terminal,
            configured.slots.slice(0, 11).map((entry) => entry.id),
          ),
          sequence: 11,
          lastSlotId: 'slot-10',
          lastSessionId: 'previous',
          completedAt: now,
        },
      },
    }
    await environment.withSecurityRulesDisabled(async (admin) => {
      await setDoc(ref(admin.firestore(), 'workoutState', 'current'), {
        ...active,
        activeSessionId: null,
      })
    })
    const starting = { ...next(active), activeSessionId: value.id }
    await assertSucceeds(write(value, starting))
    await assertFails(
      write(
        terminal,
        advanced(
          starting,
          terminal,
          configured.slots.map((entry) => entry.id),
        ),
      ),
    )
    await assertSucceeds(write(terminal, advanced(starting, terminal, [])))
  })
})
