import { workoutSessionSchema } from '../../schemas/workout'
import type { TrackingType } from '../../types/training'
import type { LoggedSet, WorkoutSession } from '../../types/workout'

export interface ProgressAnalyticsInput {
  sessions: WorkoutSession[]
  ownerId: string
  now: number
  timeZone: string
  weekStartsOn: 0 | 1
}

export interface ProgressWeek {
  /** The local calendar date on which this week starts, also used as its identity. */
  key: string
  startDate: string
  label: string
  /** Completed workouts, attributed to their local end date. */
  workouts: number
  trainedDays: number
  workingSets: number
  volumeKg: number
}

export interface ProgressPoint {
  sessionId: string
  /** Local date of the representative set, not the routine's scheduled date. */
  date: string
  performedAt: number
  loadKg: number | null
  reps: number | null
  durationSeconds: number | null
  distanceMeters: number | null
}

export interface ProgressRecord {
  kind: 'load' | 'reps' | 'duration' | 'distance'
  value: number
  unit: 'kg' | 'reps' | 'seconds' | 'meters'
  sessionId: string
  performedAt: number
  reps?: number
}

export interface ProgressExercise {
  key: string
  exerciseId: string
  trackingType: TrackingType
  name: string
  /** One actual best working/drop/other set per session, oldest first. */
  points: ProgressPoint[]
  records: ProgressRecord[]
}

export interface ProgressAnalytics {
  /** Summary and records cover valid supplied history, which may be a bounded subset. */
  completedWorkouts: number
  endedEarlyWorkouts: number
  trainedDays: number
  totalWorkingSets: number
  /** External kg × repetitions; excludes warm-ups and assistance. */
  totalVolumeKg: number
  /** Eight local calendar weeks, including the current partial week and empty weeks. */
  weeks: ProgressWeek[]
  exercises: ProgressExercise[]
  latestSession: WorkoutSession | null
}

interface Performance {
  sessionId: string
  entryId: string
  set: LoggedSet & { completedAt: number }
}

interface ExerciseGroup {
  result: ProgressExercise
  nameAt: number
  best: Performance | null
  sessions: Map<string, Performance>
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)
const roundedVolume = (value: number) => Math.round(value * 10_000) / 10_000

/** Content is only a final tie-breaker for conflicting copies with identical revision metadata. */
function stableContent(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableContent).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([left], [right]) => compareText(left, right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableContent(entry)}`)
      .join(',')}}`
  return JSON.stringify(value) ?? ''
}

function compareCopies(left: WorkoutSession, right: WorkoutSession): number {
  return (
    left.revision - right.revision ||
    left.updatedAt - right.updatedAt ||
    compareText(left.mutationId, right.mutationId) ||
    compareText(stableContent(left), stableContent(right))
  )
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function weekStart(date: string, weekStartsOn: 0 | 1): string {
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay()
  return addDays(date, -((weekday - weekStartsOn + 7) % 7))
}

/** Higher actual primary metric wins; load ties use actual repetitions, never an estimated 1RM. */
function comparePerformance(left: Performance, right: Performance, tracking: TrackingType): number {
  const a = left.set
  const b = right.set
  const metric =
    tracking === 'weight-reps'
      ? a.weightKg! - b.weightKg! || a.reps! - b.reps!
      : tracking === 'reps'
        ? a.reps! - b.reps!
        : tracking === 'duration'
          ? a.durationSeconds! - b.durationSeconds!
          : a.distanceMeters! - b.distanceMeters! || b.durationSeconds! - a.durationSeconds!
  return (
    metric ||
    b.completedAt - a.completedAt ||
    compareText(right.sessionId, left.sessionId) ||
    compareText(right.entryId, left.entryId) ||
    compareText(b.id, a.id)
  )
}

function recordFor(performance: Performance, tracking: TrackingType): ProgressRecord {
  const { set, sessionId } = performance
  const shared = { sessionId, performedAt: set.completedAt }
  if (tracking === 'weight-reps')
    return { ...shared, kind: 'load', value: set.weightKg!, unit: 'kg', reps: set.reps! }
  if (tracking === 'reps') return { ...shared, kind: 'reps', value: set.reps!, unit: 'reps' }
  if (tracking === 'duration')
    return { ...shared, kind: 'duration', value: set.durationSeconds!, unit: 'seconds' }
  return { ...shared, kind: 'distance', value: set.distanceMeters!, unit: 'meters' }
}

/**
 * Pure analytics over available saved history. Terminal abandoned sessions retain performed work.
 * Deduplication precedes validation so an invalid/latest copy cannot revive a stale record.
 */
export function getProgressAnalytics(input: ProgressAnalyticsInput): ProgressAnalytics {
  const { sessions, ownerId, now, timeZone, weekStartsOn } = input
  if (!Number.isSafeInteger(now) || now <= 0 || !Number.isFinite(new Date(now).getTime()))
    throw new Error('Choose a valid analytics timestamp.')
  if (weekStartsOn !== 0 && weekStartsOn !== 1) throw new Error('Choose Sunday or Monday.')
  const dateFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const localDate = (timestamp: number) => {
    const parts = dateFormatter.formatToParts(timestamp)
    const part = (type: string) => parts.find((entry) => entry.type === type)!.value
    return `${part('year')}-${part('month')}-${part('day')}`
  }
  const labelFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  })
  const currentWeek = weekStart(localDate(now), weekStartsOn)
  const weeks: ProgressWeek[] = Array.from({ length: 8 }, (_, index) => {
    const startDate = addDays(currentWeek, (index - 7) * 7)
    return {
      key: startDate,
      startDate,
      label: labelFormatter.format(new Date(`${startDate}T00:00:00.000Z`)),
      workouts: 0,
      trainedDays: 0,
      workingSets: 0,
      volumeKg: 0,
    }
  })
  const weekByKey = new Map(weeks.map((week) => [week.key, week]))
  const daysByWeek = new Map(weeks.map((week) => [week.key, new Set<string>()]))
  const copies = new Map<string, WorkoutSession>()
  for (const session of sessions) {
    if (session.ownerId !== ownerId) continue
    const previous = copies.get(session.id)
    if (!previous || compareCopies(session, previous) > 0) copies.set(session.id, session)
  }
  const history = [...copies.values()]
    .flatMap((session) => {
      const parsed = workoutSessionSchema.safeParse(session)
      return parsed.success &&
        parsed.data.status !== 'active' &&
        parsed.data.endedAt !== null &&
        parsed.data.endedAt <= now
        ? [parsed.data]
        : []
    })
    .sort((left, right) => left.endedAt! - right.endedAt! || compareText(left.id, right.id))
  const result: ProgressAnalytics = {
    completedWorkouts: 0,
    endedEarlyWorkouts: 0,
    trainedDays: 0,
    totalWorkingSets: 0,
    totalVolumeKg: 0,
    weeks,
    exercises: [],
    latestSession: history.at(-1) ?? null,
  }
  const trainedDays = new Set<string>()
  const groups = new Map<string, ExerciseGroup>()
  for (const session of history) {
    if (session.status === 'completed') {
      result.completedWorkouts += 1
      const week = weekByKey.get(weekStart(localDate(session.endedAt!), weekStartsOn))
      if (week) week.workouts += 1
    } else result.endedEarlyWorkouts += 1
    for (const exercise of session.exercises) {
      const tracking = exercise.snapshot.trackingType
      for (const set of exercise.sets) {
        if (set.completedAt === null) continue
        const date = localDate(set.completedAt)
        trainedDays.add(date)
        const weekKey = weekStart(date, weekStartsOn)
        const week = weekByKey.get(weekKey)
        daysByWeek.get(weekKey)?.add(date)
        if (set.type === 'warmup') continue
        result.totalWorkingSets += 1
        if (week) week.workingSets += 1
        if (tracking === 'weight-reps') {
          const volume = set.weightKg! * set.reps!
          result.totalVolumeKg += volume
          if (week) week.volumeKg += volume
        }
        // Assistance is a different metric: more assistance is not a strength record.
        if (tracking === 'assisted-reps') continue
        const key = `${exercise.exerciseId}:${tracking}`
        let group = groups.get(key)
        if (!group) {
          group = {
            result: {
              key,
              exerciseId: exercise.exerciseId,
              trackingType: tracking,
              name: exercise.snapshot.name,
              points: [],
              records: [],
            },
            nameAt: set.completedAt,
            best: null,
            sessions: new Map(),
          }
          groups.set(key, group)
        }
        if (
          set.completedAt > group.nameAt ||
          (set.completedAt === group.nameAt &&
            compareText(exercise.snapshot.name, group.result.name) > 0)
        ) {
          group.result.name = exercise.snapshot.name
          group.nameAt = set.completedAt
        }
        const performance: Performance = {
          sessionId: session.id,
          entryId: exercise.id,
          set: { ...set, completedAt: set.completedAt },
        }
        const previous = group.sessions.get(session.id)
        if (!previous || comparePerformance(performance, previous, tracking) > 0)
          group.sessions.set(session.id, performance)
        if (!group.best || comparePerformance(performance, group.best, tracking) > 0)
          group.best = performance
      }
    }
  }
  result.trainedDays = trainedDays.size
  result.totalVolumeKg = roundedVolume(result.totalVolumeKg)
  for (const week of weeks) {
    week.trainedDays = daysByWeek.get(week.key)!.size
    week.volumeKg = roundedVolume(week.volumeKg)
  }
  result.exercises = [...groups.values()]
    .map((group) => {
      group.result.points = [...group.sessions.values()]
        .sort(
          (left, right) =>
            left.set.completedAt - right.set.completedAt ||
            compareText(left.sessionId, right.sessionId),
        )
        .map(({ sessionId, set }) => ({
          sessionId,
          date: localDate(set.completedAt),
          performedAt: set.completedAt,
          loadKg: set.weightKg,
          reps: set.reps,
          durationSeconds: set.durationSeconds,
          distanceMeters: set.distanceMeters,
        }))
      group.result.records = [recordFor(group.best!, group.result.trackingType)]
      return group.result
    })
    .sort((left, right) => compareText(left.name, right.name) || compareText(left.key, right.key))
  return result
}
