import { describe, expect, it } from 'vitest'
import { EXERCISES } from '../src/data/exercises'
import { getAdaptiveRecommendation } from '../src/domain/scheduling/adaptive'
import {
  createSplitCycleReset,
  getSplitCycleResetRequest,
  hasSplitCycleProgress,
} from '../src/domain/scheduling/controls'
import { advanceRollingProgress, getRollingRecommendation } from '../src/domain/scheduling/rolling'
import { createPlannedSet, exerciseSnapshot } from '../src/domain/training/helpers'
import { createWorkoutSession, finishWorkoutSession } from '../src/domain/workout/helpers'
import type { AdaptiveProgress } from '../src/types/adaptiveScheduling'
import { defaultPreferences } from '../src/types/profile'
import type { RollingProgress } from '../src/types/scheduling'
import type { Routine, TrainingSplit } from '../src/types/training'

const NOW = Date.parse('2026-11-23T10:00:00Z')
const metadata = {
  ownerId: 'alex',
  createdAt: NOW - 100_000,
  updatedAt: NOW - 10_000,
  archived: false,
  schemaVersion: 1 as const,
  revision: 1,
  mutationId: 'original-change',
  previousMutationId: null,
}
const exercise = EXERCISES.find((item) => item.trackingType === 'weight-reps')!
const routines: Routine[] = ['push', 'pull'].map((id) => ({
  ...metadata,
  id,
  name: id,
  description: '',
  targetMuscles: [],
  exercises: [
    {
      id: `entry-${id}`,
      exerciseId: exercise.id,
      exerciseSnapshot: exerciseSnapshot(exercise),
      sets: [{ ...createPlannedSet('weight-reps'), id: `plan-${id}` }],
      restSeconds: 30,
      notes: '',
      optional: false,
      supersetGroup: null,
    },
  ],
}))
function split(mode: TrainingSplit['mode'] = 'rolling'): TrainingSplit {
  return {
    ...metadata,
    id: 'split',
    name: 'My split',
    description: 'Keep my saved plan',
    mode,
    slots: [
      { id: 'push', label: 'Push', routineId: 'push', isRestDay: false },
      { id: 'rest', label: 'Rest', routineId: null, isRestDay: true },
      { id: 'pull', label: 'Pull', routineId: 'pull', isRestDay: false },
    ],
  }
}
const cursor = {
  splitRevision: 1,
  sequence: 1,
  lastSlotId: 'push',
  lastSessionId: 'saved-workout',
  completedAt: NOW,
}
const rolling: RollingProgress = { split: cursor, other: { ...cursor, sequence: 8 } }
const adaptive: AdaptiveProgress = {
  split: { ...cursor, completedSlotIds: ['push'] },
  other: { ...cursor, sequence: 4, completedSlotIds: [] },
}

describe('split cycle controls', () => {
  it('changes only revision metadata, preserving the entire saved plan and input', () => {
    const source = split()
    const original = structuredClone(source)
    const reset = createSplitCycleReset(source, 'alex', NOW, 'reset-change')
    expect(reset).toEqual({
      ...original,
      revision: 2,
      updatedAt: NOW,
      mutationId: 'reset-change',
      previousMutationId: 'original-change',
    })
    expect(source).toEqual(original)
  })

  it('keeps the reset revision monotonic when the local clock runs behind', () => {
    const source = split()
    expect(createSplitCycleReset(source, 'alex', 1000, 'reset').updatedAt).toBe(
      source.updatedAt + 1,
    )
  })

  it.each([
    ['foreign account', { ...split(), ownerId: 'someone-else' }, 'reset'],
    ['archived split', { ...split(), archived: true }, 'reset'],
    ['Fixed calendar', split('fixed'), 'reset'],
    ['reused identity', split(), 'original-change'],
    ['empty identity', split(), '  '],
  ] as const)('rejects a %s without changing the input', (_reason, source, mutationId) => {
    const before = structuredClone(source)
    expect(() => createSplitCycleReset(source, 'alex', NOW, mutationId)).toThrow()
    expect(source).toEqual(before)
  })

  it('only exposes a reset for existing progress in the current supported split revision', () => {
    expect(hasSplitCycleProgress(split(), rolling, adaptive)).toBe(true)
    expect(hasSplitCycleProgress(split('adaptive'), rolling, adaptive)).toBe(true)
    expect(hasSplitCycleProgress(split('fixed'), rolling, adaptive)).toBe(false)
    expect(hasSplitCycleProgress({ ...split(), archived: true }, rolling, adaptive)).toBe(false)
    expect(hasSplitCycleProgress({ ...split(), revision: 2 }, rolling, adaptive)).toBe(false)
    expect(hasSplitCycleProgress(split(), {}, {})).toBe(false)
  })

  it('freezes selected cycle changes without reacting to another split or object order', () => {
    const request = getSplitCycleResetRequest(split('adaptive'), rolling, adaptive)
    expect(
      getSplitCycleResetRequest(
        split('adaptive'),
        {},
        {
          other: { ...adaptive.other, sequence: 20 },
          split: {
            completedSlotIds: ['push'],
            completedAt: NOW,
            lastSessionId: cursor.lastSessionId,
            lastSlotId: 'push',
            sequence: 1,
            splitRevision: 1,
          },
        },
      ),
    ).toEqual(request)
    expect(
      getSplitCycleResetRequest(split('adaptive'), rolling, {
        ...adaptive,
        split: { ...adaptive.split, sequence: 2, completedSlotIds: [] },
      }),
    ).not.toEqual(request)
    expect(
      getSplitCycleResetRequest({ ...split('adaptive'), revision: 2 }, rolling, adaptive),
    ).not.toEqual(request)
  })

  it('restarts Rolling at the first training day without inheriting the old rest wait', () => {
    const source = split()
    expect(getRollingRecommendation(source, routines, rolling, NOW, 'UTC').kind).toBe('rest')
    const reset = createSplitCycleReset(source, 'alex', NOW, 'reset')
    expect(getRollingRecommendation(reset, routines, rolling, NOW, 'UTC')).toMatchObject({
      kind: 'workout',
      slotId: 'push',
      sequence: 0,
      restDays: 0,
      availableOn: null,
    })
    expect(rolling.split).toEqual(cursor)
    expect(rolling.other.sequence).toBe(8)
  })

  it('makes consumed Adaptive days available again while retaining performed history', () => {
    const source = split('adaptive')
    const preferences = {
      ...defaultPreferences(),
      timeZone: 'UTC',
      preferredDays: [],
      restDays: [],
      equipment: [exercise.equipment] as ReturnType<typeof defaultPreferences>['equipment'],
    }
    const before = getAdaptiveRecommendation({
      split: source,
      routines,
      progress: adaptive,
      sessions: [],
      exercises: EXERCISES,
      preferences,
      now: NOW,
      request: {
        timeBudgetMinutes: 60,
        equipment: [exercise.equipment],
        soreness: {},
        avoidMuscles: [],
        allowRestDay: true,
      },
    })
    expect(before.kind).toBe('workout')
    expect(before.candidates.map((item) => item.slotId)).toEqual(['pull'])
    const performed = createWorkoutSession(routines[0], 'alex', null, NOW - 1000)
    performed.exercises[0].sets[0] = {
      ...performed.exercises[0].sets[0],
      weightKg: 20,
      reps: 8,
      completedAt: NOW - 500,
    }
    const history = [finishWorkoutSession(performed, 'completed', NOW - 200)]
    const snapshot = structuredClone(history)
    const after = getAdaptiveRecommendation({
      split: createSplitCycleReset(source, 'alex', NOW, 'reset'),
      routines,
      progress: adaptive,
      sessions: history,
      exercises: EXERCISES,
      preferences,
      now: NOW,
      request: {
        timeBudgetMinutes: 60,
        equipment: [exercise.equipment],
        soreness: {},
        avoidMuscles: [],
        allowRestDay: true,
      },
    })
    expect(after.kind).toBe('workout')
    expect(after.candidates.map((item) => item.slotId).sort()).toEqual(['pull', 'push'])
    expect(
      after.candidates.every((candidate) =>
        candidate.factors.some((factor) => factor.id === 'recent-work' && factor.points < 0),
      ),
    ).toBe(true)
    expect(history).toEqual(snapshot)
    expect(adaptive.split.completedSlotIds).toEqual(['push'])
  })

  it('cannot advance the reset cycle with an old token or a standalone repeat', () => {
    const reset = createSplitCycleReset(split(), 'alex', NOW, 'reset')
    const old = createWorkoutSession(
      routines[0],
      'alex',
      {
        splitId: 'split',
        splitRevision: 1,
        slotId: 'push',
        sequence: 1,
      },
      NOW - 1000,
    )
    const completed = {
      ...old,
      status: 'completed' as const,
      endedAt: NOW,
      countsForSplit: true,
      completionKey: old.id,
      exercises: old.exercises.map((entry) => ({
        ...entry,
        sets: entry.sets.map((set) => ({ ...set, weightKg: 20, reps: 8, completedAt: NOW })),
      })),
    }
    expect(advanceRollingProgress(completed, reset, rolling)).toBe(rolling)
    expect(advanceRollingProgress({ ...completed, splitContext: null }, reset, rolling)).toBe(
      rolling,
    )
    const fresh = {
      ...completed,
      splitContext: { splitId: 'split', splitRevision: 2, slotId: 'push', sequence: 0 },
    }
    expect(advanceRollingProgress(fresh, reset, rolling)).toEqual({
      ...rolling,
      split: { ...cursor, splitRevision: 2, sequence: 1, lastSessionId: old.id },
    })
  })
})
