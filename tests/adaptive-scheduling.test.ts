import { describe, expect, it } from 'vitest'
import {
  advanceAdaptiveProgress,
  canAdvanceAdaptive,
  defaultAdaptiveRequest,
  getAdaptiveRecommendation,
} from '../src/domain/scheduling/adaptive'
import { estimatedRoutineMinutes, exerciseSnapshot } from '../src/domain/training/helpers'
import {
  adaptiveContextSchema,
  adaptiveCursorSchema,
  adaptiveRequestSchema,
} from '../src/schemas/adaptiveScheduling'
import { routineSchema } from '../src/schemas/training'
import { workoutSessionSchema } from '../src/schemas/workout'
import type {
  AdaptiveCandidate,
  AdaptiveProgress,
  AdaptiveRecommendationInput,
  AdaptiveRequest,
} from '../src/types/adaptiveScheduling'
import { defaultPreferences } from '../src/types/profile'
import type {
  Exercise,
  ExerciseEquipment,
  MuscleGroup,
  Routine,
  RoutineExercise,
  SplitSlot,
  TrainingSplit,
} from '../src/types/training'
import type { WorkoutSession } from '../src/types/workout'

const NOW = Date.parse('2026-11-23T10:00:00Z')
const DAY = 86_400_000
const metadata = {
  ownerId: 'alex',
  createdAt: NOW - 100_000,
  updatedAt: NOW - 10_000,
  archived: false,
  schemaVersion: 1 as const,
  revision: 1,
  mutationId: 'mutation',
  previousMutationId: null,
}
function exercise(
  id = 'press',
  primary: MuscleGroup[] = ['Chest'],
  secondary: MuscleGroup[] = ['Triceps'],
  equipment: ExerciseEquipment = 'Barbell',
): Exercise {
  return {
    ...metadata,
    id,
    source: 'builtin',
    name: id,
    aliases: [],
    description: '',
    instructions: [],
    primaryMuscles: primary,
    secondaryMuscles: secondary,
    equipment,
    movementPattern: 'Horizontal push',
    category: 'compound',
    difficulty: 'beginner',
    trackingType: 'weight-reps',
    alternativeIds: [],
    notes: '',
  }
}
const library = [
  exercise(),
  exercise('row', ['Lats'], ['Biceps']),
  exercise('squat', ['Quadriceps'], ['Glutes']),
  exercise('curl', ['Biceps'], [], 'Dumbbell'),
]
function entry(
  source = library[0],
  id = `entry-${source.id}`,
  optional = false,
  setCount = 3,
): RoutineExercise {
  return {
    id,
    exerciseId: source.id,
    exerciseSnapshot: exerciseSnapshot(source),
    sets: Array.from({ length: setCount }, (_, index) => ({
      id: `${id}-set-${index}`,
      type: 'working',
      repsMin: 8,
      repsMax: 12,
      targetWeightKg: 25,
      durationSeconds: null,
      distanceMeters: null,
    })),
    restSeconds: 90,
    notes: '',
    optional,
    supersetGroup: null,
  }
}
function routine(id = 'push', entries = [entry()]): Routine {
  return { ...metadata, id, name: id, description: '', targetMuscles: [], exercises: entries }
}
const routines = [
  routine(),
  routine('pull', [entry(library[1])]),
  routine('legs', [entry(library[2])]),
]
const training = (id: string, routineId = id): SplitSlot => ({
  id,
  label: id,
  routineId,
  isRestDay: false,
})
const rest = (id = 'rest'): SplitSlot => ({ id, label: id, routineId: null, isRestDay: true })
function split(slots = [training('push'), training('pull'), training('legs')]): TrainingSplit {
  return {
    ...metadata,
    id: 'split',
    name: 'Adaptive split',
    description: '',
    mode: 'adaptive',
    slots,
  }
}
function input(overrides: Partial<AdaptiveRecommendationInput> = {}): AdaptiveRecommendationInput {
  return {
    split: split(),
    routines,
    exercises: library,
    sessions: [],
    progress: {},
    preferences: {
      ...defaultPreferences(),
      timeZone: 'Asia/Manila',
      equipment: ['Barbell', 'Dumbbell'],
      sessionMinutes: 60,
    },
    now: NOW,
    ...overrides,
  }
}
function request(overrides: Partial<AdaptiveRequest> = {}): AdaptiveRequest {
  return { ...defaultAdaptiveRequest(input().preferences), ...overrides }
}
function candidates(source: AdaptiveRecommendationInput): AdaptiveCandidate[] {
  const result = getAdaptiveRecommendation(source)
  expect(result.kind, result.reason).toBe('workout')
  return result.candidates
}
function candidate(source: AdaptiveRecommendationInput, id = 'push') {
  const found = candidates(source).find((item) => item.slotId === id)
  expect(found).toBeDefined()
  return found!
}
function points(item: AdaptiveCandidate, id: string): number {
  return item.factors.find((factor) => factor.id === id)?.points ?? 0
}
function progress(
  completedSlotIds = ['push'],
  sequence = 1,
  at = NOW,
  lastSlotId = completedSlotIds.at(-1) ?? 'push',
): AdaptiveProgress {
  return {
    split: {
      splitRevision: 1,
      sequence,
      lastSlotId,
      lastSessionId: 'previous-session',
      completedAt: at,
      completedSlotIds,
    },
  }
}
function workout(slotId = 'push', sequence = 0, at = NOW, id = 'session'): WorkoutSession {
  const source = routines.find((item) => item.id === slotId)!
  return {
    id,
    ownerId: 'alex',
    schemaVersion: 1,
    revision: 1,
    mutationId: 'workout-mutation',
    previousMutationId: null,
    createdAt: at - 10_000,
    updatedAt: at,
    status: 'completed',
    startedAt: at - 10_000,
    endedAt: at,
    elapsedSeconds: 10,
    timerEndAt: null,
    routineId: source.id,
    routineRevision: 1,
    routineName: source.name,
    notes: '',
    exercises: source.exercises.map((item) => ({
      id: item.id,
      exerciseId: item.exerciseId,
      snapshot: item.exerciseSnapshot,
      originalExerciseId: null,
      plannedSets: item.sets.map((set) => ({ ...set })),
      sets: item.sets.map((set, index) => ({
        id: `${id}-actual-${index}`,
        type: set.type,
        weightKg: 25,
        reps: 8,
        durationSeconds: null,
        distanceMeters: null,
        rpe: null,
        completedAt: at,
      })),
      restSeconds: item.restSeconds,
      optional: item.optional,
      supersetGroup: item.supersetGroup,
      notes: item.notes,
    })),
    splitContext: { splitId: 'split', splitRevision: 1, slotId, sequence },
    completionKey: id,
    countsForSplit: true,
    adaptiveContext: {
      version: 1,
      request: request(),
      adapted: false,
      estimatedMinutes: estimatedRoutineMinutes(source.exercises),
      removedExerciseIds: [],
      reasons: ['Next unfinished split slot.'],
    },
  }
}

describe('Adaptive request and snapshot validation', () => {
  it('creates a detached request from preferences with unknown soreness', () => {
    const preferences = input().preferences
    const next = defaultAdaptiveRequest(preferences)
    expect(next).toEqual({
      timeBudgetMinutes: 60,
      equipment: ['Barbell', 'Dumbbell'],
      soreness: {},
      avoidMuscles: [],
      allowRestDay: false,
    })
    next.equipment.pop()
    expect(preferences.equipment).toEqual(['Barbell', 'Dumbbell'])
  })
  it.each([4, 241, 5.5, NaN])('rejects invalid minute budgets (%s)', (minutes) => {
    expect(adaptiveRequestSchema.safeParse(request({ timeBudgetMinutes: minutes })).success).toBe(
      false,
    )
  })
  it('rejects duplicate options, unknown muscle keys, unknown properties and contradictory adaptation', () => {
    expect(
      adaptiveRequestSchema.safeParse(request({ equipment: ['Barbell', 'Barbell'] })).success,
    ).toBe(false)
    expect(
      adaptiveRequestSchema.safeParse({ ...request(), soreness: { Neck: 'high' } }).success,
    ).toBe(false)
    expect(adaptiveRequestSchema.safeParse({ ...request(), extra: true }).success).toBe(false)
    const context = workout().adaptiveContext!
    expect(adaptiveContextSchema.safeParse(context).success).toBe(true)
    expect(adaptiveContextSchema.safeParse({ ...context, adapted: true }).success).toBe(false)
    expect(
      adaptiveContextSchema.safeParse({ ...context, reasons: ['x'.repeat(301)] }).success,
    ).toBe(false)
    expect(
      adaptiveContextSchema.safeParse({ ...context, reasons: Array(11).fill('Reason') }).success,
    ).toBe(false)
    expect(adaptiveCursorSchema.safeParse(progress().split).success).toBe(true)
    expect(
      adaptiveCursorSchema.safeParse({ ...progress().split, completedSlotIds: ['push', 'push'] })
        .success,
    ).toBe(false)
  })
})

describe('deterministic Adaptive selection and availability', () => {
  it('handles missing, unsupported, archived, malformed and empty splits without throwing', () => {
    expect(getAdaptiveRecommendation(input({ split: null }))).toMatchObject({
      kind: 'none',
      version: 1,
      candidates: [],
    })
    expect(getAdaptiveRecommendation(input({ split: { ...split(), mode: 'rolling' } })).kind).toBe(
      'unsupported',
    )
    for (const source of [
      input({ split: { ...split(), archived: true } }),
      input({ split: split([rest()]) }),
      input({ split: split([]) }),
      input({ now: NaN }),
      input({ preferences: { ...input().preferences, timeZone: 'Invalid/Zone' } }),
      input({ request: request({ timeBudgetMinutes: 3 }) }),
    ])
      expect(getAdaptiveRecommendation(source)).toMatchObject({
        kind: 'unavailable',
        candidates: [],
      })
    expect(getAdaptiveRecommendation(null as unknown as AdaptiveRecommendationInput).kind).toBe(
      'unavailable',
    )
  })
  it('returns identical, detached plans and keeps all unfinished alternatives across missed weeks', () => {
    const source = input()
    const frozen = structuredClone(source)
    const first = candidates(source)
    expect(first.map((item) => item.slotId)).toEqual(['push', 'pull', 'legs'])
    expect(candidates(source)).toEqual(first)
    for (const days of [1, 7, 28, 365])
      expect(candidates({ ...source, now: NOW + days * DAY }).map((item) => item.slotId)).toEqual([
        'push',
        'pull',
        'legs',
      ])
    first[0].routine.exercises[0].sets[0].targetWeightKg = 99
    expect(source).toEqual(frozen)
  })
  it('sums transparent factors into scores, labels unknown soreness and does not claim recovery', () => {
    for (const option of candidates(input())) {
      expect(option.score).toBeCloseTo(
        option.factors.reduce((sum, factor) => sum + factor.points, 0),
        8,
      )
      expect(option.reasons.join(' ')).toContain('Soreness not provided')
      expect(option.reasons.join(' ')).toContain('Insufficient logged history')
      expect(option.reasons.join(' ')).toContain('recovery is still unknown')
      expect(
        adaptiveContextSchema.safeParse({
          version: 1,
          request: request(),
          adapted: option.adapted,
          estimatedMinutes: option.estimatedMinutes,
          removedExerciseIds: option.removedExerciseIds,
          reasons: option.reasons,
        }).success,
      ).toBe(true)
    }
  })
  it('keeps earlier holes when a later alternative is completed and resets stale revisions', () => {
    expect(candidates(input({ progress: progress(['pull']) })).map((item) => item.slotId)).toEqual([
      'push',
      'legs',
    ])
    const result = getAdaptiveRecommendation(
      input({ progress: { split: { ...progress().split, splitRevision: 2 } } }),
    )
    expect(result).toMatchObject({
      kind: 'workout',
      sequence: 0,
      reason: expect.stringContaining('new cycle'),
    })
  })
  it('honors saved weekdays and rest days, with an explicit availability-only override', () => {
    const preferences = {
      ...input().preferences,
      flexibility: 'fixed' as const,
      preferredDays: [3],
      restDays: [1],
    }
    expect(getAdaptiveRecommendation(input({ preferences }))).toMatchObject({
      kind: 'rest',
      availableOn: '2026-11-25',
      candidates: [],
    })
    expect(
      getAdaptiveRecommendation(input({ preferences, request: request({ allowRestDay: true }) }))
        .kind,
    ).toBe('workout')
    expect(
      getAdaptiveRecommendation(input({ preferences: { ...preferences, preferredDays: [] } })),
    ).toMatchObject({ kind: 'rest', availableOn: null })
  })
  it.each([
    [
      '2026-03-07T23:30:00-05:00',
      '2026-03-08T23:59:59-04:00',
      '2026-03-09T00:00:00-04:00',
      '2026-03-09',
    ],
    [
      '2026-10-31T23:30:00-04:00',
      '2026-11-01T23:59:59-05:00',
      '2026-11-02T00:00:00-05:00',
      '2026-11-02',
    ],
  ])('uses whole local rest dates through DST after %s', (end, before, available, date) => {
    const source = input({
      split: split([training('push'), rest(), training('pull')]),
      preferences: { ...input().preferences, timeZone: 'America/New_York' },
      progress: progress(['push'], 1, Date.parse(end)),
      now: Date.parse(before),
    })
    expect(getAdaptiveRecommendation(source)).toMatchObject({ kind: 'rest', availableOn: date })
    expect(getAdaptiveRecommendation({ ...source, now: Date.parse(available) }).kind).toBe(
      'workout',
    )
  })
  it('counts consecutive trailing and leading rest slots and releases at local midnight', () => {
    const source = input({
      split: split([rest('leading'), training('push'), rest('trailing')]),
      progress: progress([], 1, NOW),
      now: Date.parse('2026-11-25T15:59:59Z'),
    })
    expect(getAdaptiveRecommendation(source)).toMatchObject({
      kind: 'rest',
      availableOn: '2026-11-26',
    })
    expect(
      getAdaptiveRecommendation({ ...source, now: Date.parse('2026-11-25T16:00:00Z') }).kind,
    ).toBe('workout')
  })
  it('rejects recommendations when the clock rolls behind the latest completion', () => {
    expect(
      getAdaptiveRecommendation(input({ progress: progress(['push'], 1, NOW + 1) })),
    ).toMatchObject({ kind: 'unavailable', reason: expect.stringContaining('clock') })
  })
})

describe('Adaptive hard constraints and preserved plans', () => {
  it('rejects essential equipment, exclusions, unavailable exercises and foreign custom exercises', () => {
    const source = input({ split: split([training('push')]) })
    const variants = [
      { ...source, request: request({ equipment: ['Dumbbell'] }) },
      { ...source, preferences: { ...source.preferences, excludedExercises: ['PRESS'] } },
      { ...source, exercises: [] },
      { ...source, exercises: [{ ...library[0], archived: true }] },
      {
        ...source,
        exercises: [{ ...library[0], source: 'custom' as const, ownerId: 'someone-else' }],
      },
    ]
    for (const variant of variants)
      expect(getAdaptiveRecommendation(variant).kind).toBe('unavailable')
  })
  it('excludes high soreness and pain/avoidance in primary or secondary muscles even with a rest override', () => {
    for (const constraints of [
      { soreness: { Chest: 'high' as const } },
      { soreness: { Triceps: 'high' as const } },
      { avoidMuscles: ['Chest'] as MuscleGroup[] },
      { avoidMuscles: ['Triceps'] as MuscleGroup[] },
    ]) {
      expect(
        getAdaptiveRecommendation(
          input({
            split: split([training('push')]),
            request: request({ ...constraints, allowRestDay: true }),
          }),
        ).kind,
      ).toBe('unavailable')
    }
    const ranked = candidates(input({ request: request({ soreness: { Chest: 'moderate' } }) }))
    expect(ranked[0].slotId).toBe('pull')
    expect(
      points(
        ranked.find((item) => item.slotId === 'push')!,
        'soreness',
      ),
    ).toBeLessThan(0)
  })
  it('removes optional blocked entries and normalizes a singleton superset without changing targets or rest', () => {
    const essential = { ...entry(), supersetGroup: 'pair' }
    const optional = { ...entry(library[3], 'optional-curl', true), supersetGroup: 'pair' }
    const plan = routine('push', [essential, optional])
    const result = candidate(
      input({
        routines: [plan],
        split: split([training('push')]),
        request: request({ equipment: ['Barbell'] }),
      }),
    )
    expect(result.adapted).toBe(true)
    expect(result.removedExerciseIds).toEqual(['optional-curl'])
    expect(result.reasons.join(' ')).toContain('required equipment is unavailable')
    expect(result.routine.exercises).toEqual([{ ...essential, supersetGroup: null }])
    expect(routineSchema.safeParse(result.routine).success).toBe(true)
    expect(plan.exercises[0].supersetGroup).toBe('pair')
  })
  it('removes the largest optional time saving first and never shortens essential sets or rest', () => {
    const essential = entry()
    const short = entry(library[1], 'short-optional', true, 1)
    const long = entry(library[3], 'long-optional', true, 6)
    const plan = routine('push', [essential, short, long])
    const budget = estimatedRoutineMinutes([essential, short])
    const result = candidate(
      input({
        split: split([training('push')]),
        routines: [plan],
        request: request({ timeBudgetMinutes: budget }),
      }),
    )
    expect(result.removedExerciseIds).toEqual(['long-optional'])
    expect(result.routine.exercises).toEqual([essential, short])
    expect(result.estimatedMinutes).toBeLessThanOrEqual(budget)
    expect(result.routine.id).toBe(plan.id)
    expect(result.routine.revision).toBe(plan.revision)
  })
  it('breaks equal time-saving ties by the last original optional entry', () => {
    const essential = entry()
    const first = entry(library[1], 'first-optional', true)
    const last = entry(library[3], 'last-optional', true)
    const budget = estimatedRoutineMinutes([essential, first])
    const result = candidate(
      input({
        split: split([training('push')]),
        routines: [routine('push', [essential, first, last])],
        request: request({ timeBudgetMinutes: budget }),
      }),
    )
    expect(result.removedExerciseIds).toEqual(['last-optional'])
  })
  it('compares actual seconds before rounding minute estimates when choosing the largest saving', () => {
    const essential = entry()
    const first = { ...entry(library[1], 'larger-optional', true), restSeconds: 91 }
    const last = entry(library[3], 'smaller-optional', true)
    const budget = estimatedRoutineMinutes([essential, last])
    const result = candidate(
      input({
        split: split([training('push')]),
        routines: [routine('push', [essential, first, last])],
        request: request({ timeBudgetMinutes: budget }),
      }),
    )
    expect(result.removedExerciseIds).toEqual(['larger-optional'])
  })
  it('explains an impossible budget instead of inventing a workout or compressing rest', () => {
    const result = getAdaptiveRecommendation(
      input({
        split: split([training('push')]),
        request: request({ timeBudgetMinutes: 5, allowRestDay: true }),
      }),
    )
    expect(result).toMatchObject({
      kind: 'unavailable',
      candidates: [],
      reason: expect.stringContaining('Sets and rest periods stay unchanged'),
    })
  })
})

describe('Adaptive scoring from performed work', () => {
  it('uses checked actual sets in completed and abandoned workouts; ignores plans, unchecked, future and active work', () => {
    const completed = workout('push', 0, NOW - 3_600_000)
    const abandoned: WorkoutSession = {
      ...completed,
      status: 'abandoned',
      completionKey: null,
      countsForSplit: false,
    }
    const active: WorkoutSession = {
      ...completed,
      status: 'active',
      endedAt: null,
      completionKey: null,
      countsForSplit: false,
    }
    const unchecked = structuredClone(abandoned)
    unchecked.exercises[0].sets.forEach((set) => {
      set.completedAt = null
    })
    const future = workout('push', 0, NOW + 3_600_000)
    const base = points(candidate(input()), 'recent-work')
    expect(base).toBe(0)
    for (const terminal of [completed, abandoned])
      expect(points(candidate(input({ sessions: [terminal] })), 'recent-work')).toBeLessThan(0)
    for (const ignored of [active, unchecked, future, { ...completed, ownerId: 'someone-else' }])
      expect(points(candidate(input({ sessions: [ignored] })), 'recent-work')).toBe(0)
    expect(candidates(input({ sessions: [completed] }))[0].slotId).toBe('pull')
  })
  it('weights warmups and secondary muscles less than working and primary-muscle work', () => {
    const performed = workout('push', 0, NOW)
    const warmups = structuredClone(performed)
    warmups.exercises[0].sets.forEach((set) => {
      set.type = 'warmup'
    })
    const regularPenalty = points(candidate(input({ sessions: [performed] })), 'recent-work')
    const warmupPenalty = points(candidate(input({ sessions: [warmups] })), 'recent-work')
    expect(warmupPenalty).toBeCloseTo(regularPenalty / 4, 1)
    const primary = structuredClone(performed)
    primary.exercises[0].snapshot.primaryMuscles = ['Triceps']
    primary.exercises[0].snapshot.secondaryMuscles = []
    const secondary = structuredClone(primary)
    secondary.exercises[0].snapshot.primaryMuscles = ['Chest']
    secondary.exercises[0].snapshot.secondaryMuscles = ['Triceps']
    const triceps = exercise('triceps', ['Triceps'], [])
    const plan = routine('push', [entry(triceps)])
    const base = {
      routines: [plan],
      exercises: [...library, triceps],
      split: split([training('push')]),
    }
    const primaryPenalty = points(candidate(input({ ...base, sessions: [primary] })), 'recent-work')
    const secondaryPenalty = points(
      candidate(input({ ...base, sessions: [secondary] })),
      'recent-work',
    )
    expect(secondaryPenalty).toBeCloseTo(primaryPenalty / 2, 1)
  })
  it('uses 48- and 72-hour windows as transparent parameters and seven-day muscle coverage', () => {
    const history = workout('push', 0, NOW - 60 * 3_600_000)
    expect(points(candidate(input({ sessions: [history] })), 'recent-work')).toBe(0)
    expect(
      points(
        candidate(
          input({
            sessions: [history],
            preferences: { ...input().preferences, recoveryPreference: 'conservative' },
          }),
        ),
        'recent-work',
      ),
    ).toBeLessThan(0)
    const ranked = candidates(input({ sessions: [history] }))
    expect(
      points(
        ranked.find((item) => item.slotId === 'pull')!,
        'weekly-coverage',
      ),
    ).toBeGreaterThan(
      points(
        ranked.find((item) => item.slotId === 'push')!,
        'weekly-coverage',
      ),
    )
  })
  it('maps coarse Back, Shoulders and Core priorities to detailed muscles', () => {
    for (const [priority, muscle] of [
      ['Back', 'Lats'],
      ['Shoulders', 'Side deltoids'],
      ['Core', 'Obliques'],
    ] as const) {
      const custom = exercise('focused', [muscle], [])
      const result = candidate(
        input({
          split: split([training('push')]),
          routines: [routine('push', [entry(custom)])],
          exercises: [custom],
          preferences: { ...input().preferences, priorityMuscles: [priority] },
        }),
      )
      expect(points(result, 'priority')).toBeGreaterThan(0)
    }
  })
  it('favors a shorter saved plan after 21 days without adding catch-up sets or overload', () => {
    const long = routine('push', [{ ...entry(), restSeconds: 600 }])
    const history = workout('push', 0, NOW - 22 * DAY)
    const options = candidates(
      input({ routines: [long, routines[1], routines[2]], sessions: [history] }),
    )
    expect(
      points(
        options.find((item) => item.slotId === 'pull')!,
        'restart',
      ),
    ).toBeGreaterThan(
      points(
        options.find((item) => item.slotId === 'push')!,
        'restart',
      ),
    )
    expect(options.find((item) => item.slotId === 'push')!.routine.exercises).toEqual(
      long.exercises,
    )
    expect(options[0].reasons.join(' ')).toContain('no extra catch-up or overload')
  })
})

describe('Adaptive exact-slot progress and completion guards', () => {
  it('advances the selected alternative only, preserves other split progress and fills cycle holes', () => {
    const other = { ...progress().split }
    let state = { other } as AdaptiveProgress
    const pull = workout('pull')
    expect(workoutSessionSchema.safeParse(pull).success).toBe(true)
    state = advanceAdaptiveProgress(pull, split(), state)
    expect(state.other).toBe(other)
    expect(state.split).toMatchObject({
      sequence: 1,
      completedSlotIds: ['pull'],
      lastSlotId: 'pull',
    })
    expect(candidates(input({ progress: state })).map((item) => item.slotId)).toEqual([
      'push',
      'legs',
    ])
    state = advanceAdaptiveProgress(workout('legs', 1, NOW + 1, 'session-legs'), split(), state)
    expect(state.split.completedSlotIds).toEqual(['pull', 'legs'])
    state = advanceAdaptiveProgress(workout('push', 2, NOW + 2, 'session-push'), split(), state)
    expect(state.split).toMatchObject({ sequence: 3, completedSlotIds: [] })
  })
  it('requires a completed explicitly included session with Adaptive context and actual work', () => {
    const original = workout()
    expect(canAdvanceAdaptive(original, split(), {})).toBe(true)
    const variants: WorkoutSession[] = [
      { ...original, status: 'active' },
      { ...original, status: 'abandoned' },
      { ...original, countsForSplit: false },
      { ...original, countsForSplit: undefined },
      { ...original, adaptiveContext: undefined },
      { ...original, splitContext: null },
      { ...original, completionKey: 'other' },
      { ...original, endedAt: null },
      { ...original, ownerId: 'other' },
      { ...original, routineId: 'pull' },
      { ...original, splitContext: { ...original.splitContext!, splitRevision: 2 } },
      { ...original, splitContext: { ...original.splitContext!, slotId: 'rest' } },
      { ...original, splitContext: { ...original.splitContext!, sequence: undefined } },
    ]
    const noWork = structuredClone(original)
    noWork.exercises[0].sets.forEach((set) => {
      set.completedAt = null
    })
    variants.push(noWork)
    for (const variant of variants) {
      expect(canAdvanceAdaptive(variant, split(), {})).toBe(false)
      const map = {}
      expect(advanceAdaptiveProgress(variant, split(), map)).toBe(map)
    }
    expect(canAdvanceAdaptive(original, null, {})).toBe(false)
    expect(canAdvanceAdaptive(original, { ...split(), mode: 'rolling' }, {})).toBe(false)
    expect(canAdvanceAdaptive(original, { ...split(), archived: true }, {})).toBe(false)
  })
  it('allows partial completion only after explicit inclusion, including an adapted plan', () => {
    const session = workout()
    session.exercises[0].sets.pop()
    expect(canAdvanceAdaptive(session, split(), {})).toBe(true)
    session.adaptiveContext = {
      ...session.adaptiveContext!,
      adapted: true,
      removedExerciseIds: ['optional-entry'],
    }
    expect(canAdvanceAdaptive(session, split(), {})).toBe(true)
    session.countsForSplit = false
    expect(canAdvanceAdaptive(session, split(), {})).toBe(false)
  })
  it('rejects consumed slots, stale sequences, duplicate completion and timestamp rollback', () => {
    const first = workout()
    const state = advanceAdaptiveProgress(first, split(), {})
    expect(advanceAdaptiveProgress(first, split(), state)).toBe(state)
    expect(canAdvanceAdaptive(workout('push', 1, NOW + 1, 'duplicate-slot'), split(), state)).toBe(
      false,
    )
    expect(canAdvanceAdaptive(workout('pull', 0, NOW + 1, 'stale'), split(), state)).toBe(false)
    expect(canAdvanceAdaptive(workout('pull', 2, NOW + 1, 'future-sequence'), split(), state)).toBe(
      false,
    )
    expect(canAdvanceAdaptive(workout('pull', 1, NOW - 1, 'older'), split(), state)).toBe(false)
    expect(canAdvanceAdaptive(workout('pull', 1, NOW, 'same-time'), split(), state)).toBe(true)
  })
  it('restarts changed splits at sequence zero and handles repeated routine identities by slot', () => {
    const changed = {
      ...split(),
      revision: 2,
      mutationId: 'new-mutation',
      previousMutationId: 'mutation',
    }
    const finished = workout('pull', 0)
    finished.splitContext!.splitRevision = 2
    expect(canAdvanceAdaptive(finished, changed, progress())).toBe(true)
    expect(advanceAdaptiveProgress(finished, changed, progress()).split).toMatchObject({
      splitRevision: 2,
      sequence: 1,
      completedSlotIds: ['pull'],
    })
    const repeated = split([training('push-a', 'push'), training('push-b', 'push')])
    const session = workout()
    session.splitContext!.slotId = 'push-b'
    const state = advanceAdaptiveProgress(session, repeated, {})
    expect(state.split.completedSlotIds).toEqual(['push-b'])
    expect(
      candidates(input({ split: repeated, progress: state })).map((item) => item.slotId),
    ).toEqual(['push-a'])
  })
})
