import { describe, expect, it } from 'vitest'
import { EXERCISES } from '../src/data/exercises'
import { getProgressAnalytics } from '../src/domain/progress/analytics'
import { createPlannedSet, exerciseSnapshot } from '../src/domain/training/helpers'
import { workoutSessionSchema } from '../src/schemas/workout'
import type { TrackingType } from '../src/types/training'
import type { LoggedSet, WorkoutExercise, WorkoutSession } from '../src/types/workout'

const at = (date: string) => Date.parse(date)
const now = at('2026-11-29T12:00:00Z')
const start = at('2026-11-25T12:00:00Z')

function loggedSet(tracking: TrackingType, completedAt: number, patch: Partial<LoggedSet> = {}) {
  return {
    id: 'set-1',
    type: 'working',
    weightKg: tracking === 'weight-reps' || tracking === 'assisted-reps' ? 50 : null,
    reps: ['weight-reps', 'assisted-reps', 'reps'].includes(tracking) ? 8 : null,
    durationSeconds: ['duration', 'distance-duration'].includes(tracking) ? 60 : null,
    distanceMeters: tracking === 'distance-duration' ? 200 : null,
    rpe: null,
    completedAt,
    ...patch,
  } satisfies LoggedSet
}

function exercise(
  tracking: TrackingType,
  completedAt = start + 60_000,
  sets: Partial<LoggedSet>[] = [{}],
  exerciseId = `exercise-${tracking}`,
): WorkoutExercise {
  return {
    id: `entry-${exerciseId}`,
    exerciseId,
    originalExerciseId: null,
    snapshot: exerciseSnapshot(EXERCISES.find((item) => item.trackingType === tracking)!),
    plannedSets: sets.map((_, index) => ({
      ...createPlannedSet(tracking),
      id: `planned-${exerciseId}-${index}`,
    })),
    sets: sets.map((patch, index) =>
      loggedSet(tracking, completedAt, { id: `logged-${exerciseId}-${index}`, ...patch }),
    ),
    restSeconds: 60,
    optional: false,
    supersetGroup: null,
    notes: '',
  }
}

function session(
  id = 'session-1',
  startedAt = start,
  exercises = [exercise('weight-reps', startedAt + 60_000)],
  patch: Partial<WorkoutSession> = {},
): WorkoutSession {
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
    routineId: 'routine-1',
    routineRevision: 1,
    routineName: 'Strength',
    notes: '',
    exercises,
    splitContext: null,
    completionKey: id,
    ...patch,
  })
}

function analytics(
  sessions: WorkoutSession[],
  options: Partial<Parameters<typeof getProgressAnalytics>[0]> = {},
) {
  return getProgressAnalytics({
    sessions,
    ownerId: 'alex',
    now,
    timeZone: 'UTC',
    weekStartsOn: 1,
    ...options,
  })
}

describe('available-history progress metrics', () => {
  it('counts checked actual working/drop/other sets, excluding warm-ups and assistance from volume', () => {
    const workout = session('mixed', start, [
      exercise('weight-reps', start + 60_000, [
        { type: 'warmup', weightKg: 1000, reps: 20 },
        { weightKg: 20, reps: 5 },
        { type: 'drop', weightKg: 10, reps: 4 },
        { type: 'other', weightKg: 0, reps: 8 },
        { completedAt: null, weightKg: 999, reps: 999 },
      ]),
      exercise('assisted-reps', start + 60_000, [{ weightKg: 90, reps: 10 }]),
      exercise('reps', start + 60_000, [{ reps: 12 }]),
      exercise('duration'),
      exercise('distance-duration'),
    ])
    const early = session('early', start + 86_400_000, undefined, {
      status: 'abandoned',
      completionKey: null,
    })
    const result = analytics([workout, early])
    expect(result).toMatchObject({
      completedWorkouts: 1,
      endedEarlyWorkouts: 1,
      trainedDays: 2,
      totalWorkingSets: 8,
      totalVolumeKg: 540,
    })
    expect(result.weeks.at(-1)).toMatchObject({
      workouts: 1,
      trainedDays: 2,
      workingSets: 8,
      volumeKg: 540,
    })
    expect(result.exercises.some((item) => item.trackingType === 'assisted-reps')).toBe(false)
    expect(
      result.exercises.find((item) => item.trackingType === 'weight-reps')?.records[0],
    ).toEqual({
      kind: 'load',
      value: 50,
      unit: 'kg',
      reps: 8,
      sessionId: 'early',
      performedAt: start + 86_400_000 + 60_000,
    })
  })

  it('excludes other owners, active/future sessions, invalid times, and incomplete checked metrics', () => {
    const valid = session()
    const future = session('future', now)
    const active = session('active', start, undefined, {
      status: 'active',
      endedAt: null,
      completionKey: null,
    })
    const incomplete = session('incomplete')
    incomplete.exercises[0].sets[0].reps = null
    const outside = session('outside')
    outside.exercises[0].sets[0].completedAt = outside.endedAt! + 1
    const before = session('before')
    before.exercises[0].sets[0].completedAt = before.startedAt - 1
    const foreign = session('foreign', start, undefined, { ownerId: 'someone-else' })
    expect(analytics([valid, future, active, incomplete, outside, before, foreign])).toEqual(
      analytics([valid]),
    )
    const boundary = session('boundary', now - 120_000, [
      exercise('weight-reps', now, [{ weightKg: 0, reps: 1 }]),
    ])
    expect(analytics([boundary]).completedWorkouts).toBe(1)
    expect(analytics([boundary]).exercises[0].records[0].value).toBe(0)
  })

  it('keeps an abandoned empty attempt without inventing trained days or records', () => {
    const empty = session(
      'empty',
      start,
      [exercise('weight-reps', start + 60_000, [{ completedAt: null }])],
      {
        status: 'abandoned',
        completionKey: null,
      },
    )
    expect(analytics([empty])).toMatchObject({
      completedWorkouts: 0,
      endedEarlyWorkouts: 1,
      trainedDays: 0,
      totalWorkingSets: 0,
      totalVolumeKg: 0,
      exercises: [],
      latestSession: empty,
    })
  })

  it('returns eight zero-filled weeks while summaries and records retain older supplied history', () => {
    const old = session('old', at('2025-01-01T12:00:00Z'))
    const result = analytics([old])
    expect(result.weeks.map((week) => week.key)).toEqual([
      '2026-10-05',
      '2026-10-12',
      '2026-10-19',
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
    ])
    expect(result.weeks.every((week) => week.workouts === 0 && week.volumeKg === 0)).toBe(true)
    expect(result).toMatchObject({ completedWorkouts: 1, totalVolumeKg: 400 })
    expect(result.exercises[0].records[0].sessionId).toBe('old')
    expect(analytics([])).toMatchObject({ latestSession: null, exercises: [], trainedDays: 0 })
  })

  it('rounds canonical kg volume without using display pounds or planned targets', () => {
    const workout = session('pounds', start, [
      exercise('weight-reps', start + 60_000, [
        { weightKg: 45.3592, inputWeightUnit: 'lb', reps: 8 },
        { weightKg: 0.1, reps: 3 },
      ]),
    ])
    workout.exercises[0].plannedSets[0].targetWeightKg = 999
    const result = analytics([workout])
    expect(result.totalVolumeKg).toBe(363.1736)
    expect(result.weeks.at(-1)?.volumeKg).toBe(363.1736)
    expect(result.exercises[0].records[0].value).toBe(45.3592)
  })
})

describe('actual exercise trends and personal records', () => {
  it('selects one real best set per session, using highest load then actual repetitions', () => {
    const workout = session('heaviest', start, [
      exercise('weight-reps', start + 60_000, [
        { weightKg: 70, reps: 2 },
        { weightKg: 60, reps: 20 },
        { weightKg: 70, reps: 4 },
        { weightKg: 100, reps: 1, type: 'warmup' },
        { weightKg: 999, reps: 99, completedAt: null },
      ]),
    ])
    const result = analytics([workout]).exercises[0]
    expect(result.points).toEqual([
      {
        sessionId: 'heaviest',
        date: '2026-11-25',
        performedAt: start + 60_000,
        loadKg: 70,
        reps: 4,
        durationSeconds: null,
        distanceMeters: null,
      },
    ])
    expect(result.records[0]).toMatchObject({ kind: 'load', value: 70, reps: 4, unit: 'kg' })
  })

  it('uses real reps, duration and distance without pairing independently maximized metrics', () => {
    const workout = session('metrics', start, [
      exercise('reps', start + 60_000, [{ reps: 12 }, { reps: 20 }]),
      exercise('duration', start + 60_000, [{ durationSeconds: 60 }, { durationSeconds: 120 }]),
      exercise('distance-duration', start + 60_000, [
        { distanceMeters: 1000, durationSeconds: 60 },
        { distanceMeters: 500, durationSeconds: 300 },
      ]),
    ])
    const result = analytics([workout])
    expect(result.totalVolumeKg).toBe(0)
    const reps = result.exercises.find((item) => item.trackingType === 'reps')!
    const duration = result.exercises.find((item) => item.trackingType === 'duration')!
    const distance = result.exercises.find((item) => item.trackingType === 'distance-duration')!
    expect(reps.records[0]).toMatchObject({ kind: 'reps', value: 20, unit: 'reps' })
    expect(duration.records[0]).toMatchObject({ kind: 'duration', value: 120, unit: 'seconds' })
    expect(distance.records[0]).toMatchObject({ kind: 'distance', value: 1000, unit: 'meters' })
    expect(distance.points[0]).toMatchObject({ distanceMeters: 1000, durationSeconds: 60 })
  })

  it('selects the shorter actual duration when completed distances tie', () => {
    const workout = session('distance-tie', start, [
      exercise('distance-duration', start + 60_000, [
        { distanceMeters: 1000, durationSeconds: 300 },
        { distanceMeters: 1000, durationSeconds: 240, completedAt: start + 70_000 },
      ]),
    ])
    const later = session('distance-later', start + 86_400_000, [
      exercise('distance-duration', start + 86_400_000 + 60_000, [
        { distanceMeters: 1000, durationSeconds: 200 },
      ]),
    ])
    const result = analytics([workout, later]).exercises[0]
    expect(result.points[0]).toMatchObject({ distanceMeters: 1000, durationSeconds: 240 })
    expect(result.points[1]).toMatchObject({ distanceMeters: 1000, durationSeconds: 200 })
    expect(result.records[0]).toMatchObject({
      kind: 'distance',
      value: 1000,
      sessionId: 'distance-later',
    })
  })

  it('groups actual substitute IDs and tracking types while combining repeated entries in one session', () => {
    const firstEntry = exercise('weight-reps', start + 60_000, [{ weightKg: 40 }], 'substitute')
    firstEntry.originalExerciseId = 'original'
    const repeatedEntry = exercise('weight-reps', start + 70_000, [{ weightKg: 60 }], 'substitute')
    repeatedEntry.id = 'second-entry'
    repeatedEntry.sets[0].id = 'second-actual-set'
    repeatedEntry.plannedSets[0].id = 'second-planned-set'
    const otherTracking = exercise('reps', start + 60_000, [{ reps: 20 }], 'substitute')
    otherTracking.id = 'reps-entry'
    otherTracking.sets[0].id = 'reps-actual-set'
    otherTracking.plannedSets[0].id = 'reps-planned-set'
    const workout = session('substitution', start, [firstEntry, repeatedEntry, otherTracking])
    const result = analytics([workout])
    expect(result.exercises.map((item) => item.key).sort()).toEqual([
      'substitute:reps',
      'substitute:weight-reps',
    ])
    expect(
      result.exercises.find((item) => item.trackingType === 'weight-reps')?.points,
    ).toHaveLength(1)
    expect(
      result.exercises.find((item) => item.trackingType === 'weight-reps')?.points[0].loadKg,
    ).toBe(60)
  })

  it('breaks record ties by repetitions, earliest actual timestamp, then stable session identity', () => {
    const early = session('a-early', start)
    const late = session('late', start + 86_400_000)
    const identityTie = session('z-early', start)
    const result = analytics([late, identityTie, early]).exercises[0]
    expect(result.records[0].sessionId).toBe('a-early')
    expect(result.points.map((point) => point.sessionId)).toEqual(['a-early', 'z-early', 'late'])
    late.exercises[0].sets[0].reps = 9
    expect(analytics([early, late]).exercises[0].records[0].sessionId).toBe('late')
  })
})

describe('progress identity, calendar boundaries and determinism', () => {
  it('deduplicates by owner/session identity using revision, update time, and deterministic ties', () => {
    const original = session('duplicate')
    const revised = session('duplicate', start, undefined, {
      revision: 2,
      mutationId: 'new-mutation',
      previousMutationId: original.mutationId,
    })
    revised.exercises[0].sets[0].weightKg = 60
    const later = structuredClone(revised)
    later.updatedAt += 1000
    later.exercises[0].sets[0].weightKg = 70
    const tie = structuredClone(later)
    tie.mutationId = 'z-mutation'
    tie.exercises[0].sets[0].weightKg = 80
    const foreign = session('duplicate', start, undefined, {
      ownerId: 'other',
      revision: 3,
      previousMutationId: 'previous',
    })
    const inputs = [original, revised, later, tie, foreign]
    expect(analytics(inputs).totalVolumeKg).toBe(640)
    expect(analytics(inputs)).toEqual(analytics([...inputs].reverse()))
    const badLatest = structuredClone(tie)
    badLatest.revision = 3
    badLatest.exercises[0].sets[0].reps = null
    expect(analytics([original, badLatest]).completedWorkouts).toBe(0)
    const exactMetadataConflict = structuredClone(tie)
    exactMetadataConflict.exercises[0].sets[0].weightKg = 90
    expect(analytics([tie, exactMetadataConflict])).toEqual(analytics([exactMetadataConflict, tie]))
  })

  it('uses local set dates for trained days/volume and local end dates for completed workouts', () => {
    const startedAt = at('2026-11-22T15:59:00Z') // Sunday 23:59 in Manila
    const workout = session('midnight', startedAt, [
      exercise('weight-reps', startedAt, [
        { completedAt: startedAt, weightKg: 10, reps: 5 },
        { completedAt: startedAt + 60_000, weightKg: 20, reps: 5 },
      ]),
    ])
    const result = analytics([workout], { timeZone: 'Asia/Manila' })
    expect(result.trainedDays).toBe(2)
    expect(result.weeks.at(-2)).toMatchObject({
      key: '2026-11-16',
      workouts: 0,
      trainedDays: 1,
      workingSets: 1,
      volumeKg: 50,
    })
    expect(result.weeks.at(-1)).toMatchObject({
      key: '2026-11-23',
      workouts: 1,
      trainedDays: 1,
      workingSets: 1,
      volumeKg: 100,
    })
    expect(result.exercises[0].points[0].date).toBe('2026-11-23')
  })

  it('handles DST spring-forward and fall-back as calendar days rather than 24-hour buckets', () => {
    const springA = at('2026-03-08T06:30:00Z') // 01:30 EST
    const springB = at('2026-03-08T07:30:00Z') // 03:30 EDT, same local day
    const spring = analytics([session('spring-a', springA), session('spring-b', springB)], {
      now: at('2026-03-09T03:30:00Z'), // still Sunday in New York
      timeZone: 'America/New_York',
      weekStartsOn: 0,
    })
    expect(spring.trainedDays).toBe(1)
    expect(spring.weeks.at(-1)).toMatchObject({ key: '2026-03-08', workouts: 2, trainedDays: 1 })
    const fallA = at('2026-11-01T05:30:00Z')
    const fallB = at('2026-11-01T06:30:00Z') // repeated 01:30, same local day
    const fall = analytics([session('fall-a', fallA), session('fall-b', fallB)], {
      now: at('2026-11-02T04:30:00Z'),
      timeZone: 'America/New_York',
      weekStartsOn: 0,
    })
    expect(fall.trainedDays).toBe(1)
    expect(fall.weeks.at(-1)).toMatchObject({ key: '2026-11-01', workouts: 2, trainedDays: 1 })
    expect(fall.weeks.at(-2)?.key).toBe('2026-10-25')
  })

  it('respects Sunday/Monday starts and date keys across week-year boundaries', () => {
    const date = at('2027-01-03T12:00:00Z')
    const workout = session('year', date - 120_000)
    const monday = analytics([workout], { now: date, weekStartsOn: 1 })
    const sunday = analytics([workout], { now: date, weekStartsOn: 0 })
    expect(monday.weeks.at(-1)).toMatchObject({ key: '2026-12-28', workouts: 1 })
    expect(sunday.weeks.at(-1)).toMatchObject({ key: '2027-01-03', workouts: 1 })
    expect(sunday.weeks.at(-2)?.key).toBe('2026-12-27')
  })

  it('does not mutate inputs, returns deterministic output, and rejects invalid analytics settings', () => {
    const inputs = [session('new', start + 86_400_000), session('old')]
    const before = structuredClone(inputs)
    const result = analytics(inputs)
    expect(inputs).toEqual(before)
    expect(analytics(inputs)).toEqual(result)
    expect(analytics([...inputs].reverse())).toEqual(result)
    expect(result.latestSession).toEqual(inputs[0])
    result.latestSession!.routineName = 'Output mutation'
    expect(inputs).toEqual(before)
    expect(() => analytics([], { now: Number.NaN })).toThrow('timestamp')
    expect(() => analytics([], { timeZone: 'invalid/timezone' })).toThrow()
  })
})
