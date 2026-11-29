import {
  adaptiveContextSchema,
  adaptiveCursorSchema,
  adaptiveRequestSchema,
} from '../../schemas/adaptiveScheduling'
import { exerciseSnapshotSchema, routineSchema, trainingSplitSchema } from '../../schemas/training'
import { workoutSessionSchema } from '../../schemas/workout'
import type {
  AdaptiveCandidate,
  AdaptiveCursor,
  AdaptiveProgress,
  AdaptiveRecommendation,
  AdaptiveRecommendationInput,
  AdaptiveRequest,
} from '../../types/adaptiveScheduling'
import type { UserPreferences } from '../../types/profile'
import {
  type MuscleGroup,
  type Routine,
  type RoutineExercise,
  type TrainingSplit,
} from '../../types/training'
import type { WorkoutSession } from '../../types/workout'
import { estimatedRoutineMinutes } from '../training/helpers'

export type {
  AdaptiveCandidate,
  AdaptiveContext,
  AdaptiveCursor,
  AdaptiveProgress,
  AdaptiveRecommendation,
  AdaptiveRequest,
} from '../../types/adaptiveScheduling'

const DAY = 86_400_000
const ASCII = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)
const unavailable = (reason: string): AdaptiveRecommendation => ({
  version: 1,
  kind: 'unavailable',
  reason,
  candidates: [],
})

export function defaultAdaptiveRequest(preferences: UserPreferences): AdaptiveRequest {
  return {
    timeBudgetMinutes: preferences.sessionMinutes,
    equipment: [...preferences.equipment],
    soreness: {},
    avoidMuscles: [],
    allowRestDay: false,
  }
}

function cursorFor(split: TrainingSplit, progress: AdaptiveProgress): AdaptiveCursor | null {
  const candidate = progress[split.id]
  if (
    !candidate ||
    !adaptiveCursorSchema.safeParse(candidate).success ||
    candidate.splitRevision !== split.revision
  )
    return null
  const ids = split.slots.filter((slot) => !slot.isRestDay).map((slot) => slot.id)
  if (
    !ids.includes(candidate.lastSlotId) ||
    candidate.completedSlotIds.some((id) => !ids.includes(id)) ||
    candidate.completedSlotIds.length >= ids.length
  )
    return null
  // The last completion is present unless it just finished (and reset) the cycle.
  if (
    candidate.completedSlotIds.length > 0 &&
    !candidate.completedSlotIds.includes(candidate.lastSlotId)
  )
    return null
  return candidate
}

function calendarDate(timestamp: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(timestamp)
  const get = (type: string) => parts.find((part) => part.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

function availability(
  split: TrainingSplit,
  cursor: AdaptiveCursor | null,
  preferences: UserPreferences,
  now: number,
): { date: string | null; reason: string | null } {
  const today = calendarDate(now, preferences.timeZone)
  let earliest = today
  const explanations: string[] = []
  if (cursor) {
    const start = split.slots.findIndex((slot) => slot.id === cursor.lastSlotId) + 1
    let rests = 0
    for (let offset = 0; offset < split.slots.length; offset += 1) {
      if (!split.slots[(start + offset) % split.slots.length].isRestDay) break
      rests += 1
    }
    if (rests > 0) {
      const date = addDays(calendarDate(cursor.completedAt, preferences.timeZone), rests + 1)
      if (date > earliest) {
        earliest = date
        explanations.push(
          `${rests} planned rest ${rests === 1 ? 'day follows' : 'days follow'} your last qualifying completion.`,
        )
      }
    }
  }
  const permittedDay = (date: string) =>
    !preferences.restDays.includes(weekday(date)) &&
    (preferences.flexibility !== 'fixed' || preferences.preferredDays.includes(weekday(date)))
  for (let offset = 0; offset < 7; offset += 1) {
    const date = addDays(earliest, offset)
    if (permittedDay(date)) {
      if (date === today) return { date: null, reason: null }
      if (date !== earliest || explanations.length === 0)
        explanations.push('Your saved training and rest-day preferences apply.')
      return { date, reason: `${explanations.join(' ')} Next available date: ${date}.` }
    }
  }
  return {
    date: null,
    reason: 'No weekday is available under your saved training and rest-day preferences.',
  }
}

function expandedMuscles(values: string[]): Set<MuscleGroup> {
  const groups: Record<string, MuscleGroup[]> = {
    Shoulders: ['Front deltoids', 'Side deltoids', 'Rear deltoids'],
    Back: ['Upper back', 'Lats', 'Lower back', 'Trapezius'],
    Core: ['Abdominals', 'Obliques'],
  }
  return new Set(values.flatMap((value) => groups[value] ?? [value as MuscleGroup]))
}

function weightedMuscles(entry: RoutineExercise): Map<MuscleGroup, number> {
  const result = new Map<MuscleGroup, number>()
  entry.exerciseSnapshot.primaryMuscles.forEach((muscle) => result.set(muscle, 1))
  entry.exerciseSnapshot.secondaryMuscles.forEach((muscle) => result.set(muscle, 0.5))
  return result
}

/** Clone the retained plan; only removed optional entries and singleton group labels change. */
function retainedRoutine(routine: Routine, entries: RoutineExercise[]): Routine {
  const groups = new Map<string, number>()
  for (const entry of entries)
    if (entry.supersetGroup)
      groups.set(entry.supersetGroup, (groups.get(entry.supersetGroup) ?? 0) + 1)
  return {
    ...routine,
    targetMuscles: [...routine.targetMuscles],
    exercises: entries.map((entry) => ({
      ...entry,
      exerciseSnapshot: {
        ...entry.exerciseSnapshot,
        primaryMuscles: [...entry.exerciseSnapshot.primaryMuscles],
        secondaryMuscles: [...entry.exerciseSnapshot.secondaryMuscles],
      },
      sets: entry.sets.map((set) => ({ ...set })),
      supersetGroup:
        entry.supersetGroup && groups.get(entry.supersetGroup) === 1 ? null : entry.supersetGroup,
    })),
  }
}

function recommend(input: AdaptiveRecommendationInput): AdaptiveRecommendation {
  const { split, preferences, now } = input
  if (
    !Number.isSafeInteger(now) ||
    now <= 0 ||
    !Array.isArray(input.routines) ||
    !Array.isArray(input.exercises) ||
    !Array.isArray(input.sessions) ||
    !input.progress ||
    typeof input.progress !== 'object' ||
    !preferences
  )
    return unavailable('Scheduling data is invalid. Refresh your training data and preferences.')
  // Validate every preference consumed below without consulting the wall clock.
  if (
    typeof preferences.timeZone !== 'string' ||
    !preferences.timeZone ||
    !Array.isArray(preferences.restDays) ||
    !Array.isArray(preferences.preferredDays) ||
    ![...preferences.restDays, ...preferences.preferredDays].every(
      (day) => Number.isInteger(day) && day >= 0 && day <= 6,
    ) ||
    !['fixed', 'flexible'].includes(preferences.flexibility) ||
    !['balanced', 'conservative'].includes(preferences.recoveryPreference) ||
    !Array.isArray(preferences.goals) ||
    !Array.isArray(preferences.priorityMuscles) ||
    !Array.isArray(preferences.excludedExercises) ||
    !Array.isArray(preferences.favoriteExercises)
  )
    return unavailable('Your scheduling preferences need to be updated.')
  const today = calendarDate(now, preferences.timeZone)
  const requestResult = adaptiveRequestSchema.safeParse(
    input.request ?? defaultAdaptiveRequest(preferences),
  )
  if (!requestResult.success)
    return unavailable(
      'Choose a whole-number time budget from 5 to 240 minutes and valid equipment and soreness options.',
    )
  const request = requestResult.data
  if (!split)
    return {
      version: 1,
      kind: 'none',
      reason: 'Choose an active split to see Adaptive recommendations.',
      candidates: [],
    }
  if (!trainingSplitSchema.safeParse(split).success)
    return unavailable('This split has invalid scheduling data. Edit it before continuing.')
  if (split.mode !== 'adaptive')
    return {
      version: 1,
      kind: 'unsupported',
      reason: 'Choose Adaptive mode for this split to get Adaptive recommendations.',
      candidates: [],
    }
  if (split.archived) return unavailable('This split is archived. Choose an active split.')
  const slots = split.slots.filter((slot) => !slot.isRestDay)
  if (slots.length === 0) return unavailable('Add a training slot to this split to get started.')
  const cursor = cursorFor(split, input.progress)
  if (cursor && cursor.sequence >= Number.MAX_SAFE_INTEGER)
    return unavailable(
      'This split has reached its completion counter limit. Update the split to start a new cycle.',
    )
  if (cursor && cursor.completedAt > now)
    return unavailable(
      'The latest split completion is ahead of the supplied clock. Check your device time.',
    )
  const available = availability(split, cursor, preferences, now)
  if (available.reason && !request.allowRestDay)
    return {
      version: 1,
      kind: 'rest',
      reason: available.reason,
      availableOn: available.date,
      candidates: [],
    }
  const remaining = slots.filter((slot) => !cursor?.completedSlotIds.includes(slot.id))
  // The first remaining slot is continuity; a chosen alternative leaves every earlier hole open.
  const expected = remaining[0]?.id
  const validSessions = input.sessions.filter(
    (session) =>
      workoutSessionSchema.safeParse(session).success &&
      session.ownerId === split.ownerId &&
      session.status !== 'active' &&
      session.endedAt !== null &&
      session.endedAt <= now,
  )
  const recentWindow = preferences.recoveryPreference === 'conservative' ? 72 : 48
  const recent = new Map<MuscleGroup, number>()
  const weekly = new Map<MuscleGroup, number>()
  let latestWork: number | null = null
  for (const session of validSessions) {
    for (const entry of session.exercises)
      for (const set of entry.sets) {
        if (
          set.completedAt === null ||
          set.completedAt > now ||
          set.completedAt < session.startedAt ||
          set.completedAt > session.endedAt!
        )
          continue
        latestWork = Math.max(latestWork ?? 0, set.completedAt)
        const age = now - set.completedAt
        const intensity = set.type === 'warmup' ? 0.25 : 1
        const muscles = new Map<MuscleGroup, number>()
        entry.snapshot.primaryMuscles.forEach((muscle) => muscles.set(muscle, 1))
        entry.snapshot.secondaryMuscles.forEach((muscle) => muscles.set(muscle, 0.5))
        for (const [muscle, weight] of muscles) {
          if (age <= 7 * DAY) weekly.set(muscle, (weekly.get(muscle) ?? 0) + intensity * weight)
          if (age < recentWindow * 3_600_000)
            recent.set(
              muscle,
              (recent.get(muscle) ?? 0) +
                intensity * weight * (1 - age / (recentWindow * 3_600_000)),
            )
        }
      }
  }
  const priority = expandedMuscles(preferences.priorityMuscles)
  const excluded = new Set(preferences.excludedExercises.map((id) => id.toLowerCase()))
  const favorite = new Set(preferences.favoriteExercises.map((id) => id.toLowerCase()))
  const avoided = new Set(request.avoidMuscles)
  const equipment = new Set(request.equipment)
  const candidates: AdaptiveCandidate[] = []
  const rejected: string[] = []
  for (const [slotIndex, slot] of remaining.entries()) {
    const routine = input.routines.find((item) => item.id === slot.routineId)
    if (
      !routine ||
      routine.ownerId !== split.ownerId ||
      routine.archived ||
      !routineSchema.safeParse(routine).success
    ) {
      rejected.push(`${slot.label} needs an available routine with a valid plan.`)
      continue
    }
    let entries: RoutineExercise[] = []
    const removed: string[] = []
    const trimReasons: string[] = []
    let failure = ''
    for (const entry of routine.exercises) {
      const exercise = input.exercises.find((item) => item.id === entry.exerciseId)
      const muscles = [
        ...entry.exerciseSnapshot.primaryMuscles,
        ...entry.exerciseSnapshot.secondaryMuscles,
        ...(exercise?.primaryMuscles ?? []),
        ...(exercise?.secondaryMuscles ?? []),
      ]
      let blocked: string | null = null
      if (
        !exercise ||
        exercise.archived ||
        !exerciseSnapshotSchema.safeParse({
          name: exercise.name,
          trackingType: exercise.trackingType,
          primaryMuscles: exercise.primaryMuscles,
          secondaryMuscles: exercise.secondaryMuscles,
          equipment: exercise.equipment,
          movementPattern: exercise.movementPattern,
        }).success ||
        (exercise.source === 'custom' && exercise.ownerId !== split.ownerId)
      )
        blocked = 'the exercise is unavailable'
      else if (muscles.some((muscle) => avoided.has(muscle)))
        blocked = 'it targets a muscle you chose to avoid'
      else if (muscles.some((muscle) => request.soreness[muscle] === 'high'))
        blocked = 'it targets a muscle marked with high soreness'
      else if (
        excluded.has(entry.exerciseId.toLowerCase()) ||
        excluded.has(entry.exerciseSnapshot.name.toLowerCase()) ||
        excluded.has(exercise.name.toLowerCase())
      )
        blocked = 'it is in your excluded exercises'
      else if (
        !equipment.has(entry.exerciseSnapshot.equipment) ||
        !equipment.has(exercise.equipment)
      )
        blocked = 'its required equipment is unavailable'
      if (blocked) {
        if (!entry.optional) {
          failure = `${routine.name} cannot fit your constraints: ${entry.exerciseSnapshot.name} is essential and ${blocked}.`
          break
        }
        removed.push(entry.id)
        trimReasons.push(`Removed optional ${entry.exerciseSnapshot.name} because ${blocked}.`)
      } else entries.push(entry)
    }
    if (failure) {
      rejected.push(failure)
      continue
    }
    const optional = entries
      .filter((entry) => entry.optional)
      .sort((left, right) => {
        // Compare unrounded seconds from the same estimator model: rounding whole
        // routines to minutes must not turn unequal savings into arbitrary ties.
        const saving = (entry: RoutineExercise) =>
          60 +
          entry.sets.reduce(
            (sum, set) =>
              sum + (set.durationSeconds || (set.repsMax || 10) * 4) + entry.restSeconds,
            0,
          )
        return (
          saving(right) - saving(left) ||
          routine.exercises.indexOf(right) - routine.exercises.indexOf(left)
        )
      })
    while (
      entries.length &&
      estimatedRoutineMinutes(entries) > request.timeBudgetMinutes &&
      optional.length
    ) {
      const entry = optional.shift()!
      entries = entries.filter((item) => item.id !== entry.id)
      removed.push(entry.id)
      trimReasons.push(
        `Removed optional ${entry.exerciseSnapshot.name} to fit your ${request.timeBudgetMinutes}-minute budget.`,
      )
    }
    if (entries.length === 0 || estimatedRoutineMinutes(entries) > request.timeBudgetMinutes) {
      rejected.push(
        `${routine.name}'s remaining essential plan does not fit your ${request.timeBudgetMinutes}-minute budget. Sets and rest periods stay unchanged.`,
      )
      continue
    }
    const adaptedRoutine = retainedRoutine(routine, entries)
    const estimatedMinutes = estimatedRoutineMinutes(entries)
    const candidateMuscles = new Map<MuscleGroup, number>()
    for (const entry of entries)
      for (const [muscle, weight] of weightedMuscles(entry))
        candidateMuscles.set(muscle, Math.max(candidateMuscles.get(muscle) ?? 0, weight))
    const factors: AdaptiveCandidate['factors'] = []
    const add = (id: string, label: string, points: number) =>
      factors.push({ id, label, points: Math.round(points * 100) / 100 || 0 })
    add(
      'continuity',
      slot.id === expected
        ? 'Next unfinished split slot; missed days do not skip workouts.'
        : 'Alternative unfinished slot; earlier slots remain in this cycle.',
      Math.max(40, 100 - slotIndex * 15),
    )
    const totalWeight = [...candidateMuscles.values()].reduce((sum, weight) => sum + weight, 0) || 1
    let recentPenalty = 0
    let coverage = 0
    let sorenessPenalty = 0
    let priorityBonus = 0
    let unknown = 0
    for (const [muscle, weight] of candidateMuscles) {
      recentPenalty += ((recent.get(muscle) ?? 0) * weight * 10) / totalWeight
      coverage += (Math.max(0, 1 - (weekly.get(muscle) ?? 0) / 8) * weight * 20) / totalWeight
      sorenessPenalty +=
        request.soreness[muscle] === 'moderate'
          ? 50 * weight
          : request.soreness[muscle] === 'mild'
            ? 8 * weight
            : 0
      if (request.soreness[muscle] === undefined) unknown += 1
      if (priority.has(muscle)) priorityBonus += (12 * weight) / totalWeight
    }
    add(
      'recent-work',
      recentPenalty > 0
        ? `Recently trained: checked sets within a ${recentWindow}-hour algorithm window; this does not establish recovery.`
        : `No matching checked sets in the ${recentWindow}-hour algorithm window; recovery is still unknown.`,
      -Math.min(80, recentPenalty),
    )
    add(
      'weekly-coverage',
      latestWork === null
        ? 'Insufficient logged history; no missed-workout catch-up is added.'
        : 'Muscle coverage uses checked sets from the last 7 days.',
      latestWork === null ? 0 : coverage,
    )
    if (sorenessPenalty)
      add(
        'soreness',
        'Reported mild or moderate soreness lowers this option.',
        -Math.min(100, sorenessPenalty),
      )
    if (unknown)
      add(
        'unknown-soreness',
        'Soreness not provided for some muscles; their recovery is unknown.',
        0,
      )
    if (priorityBonus) add('priority', 'Includes muscles in your saved priorities.', priorityBonus)
    const favoriteCount = entries.filter(
      (entry) =>
        favorite.has(entry.exerciseId.toLowerCase()) ||
        favorite.has(entry.exerciseSnapshot.name.toLowerCase()),
    ).length
    if (favoriteCount)
      add('favorites', 'Includes your favorite exercises.', Math.min(6, favoriteCount * 2))
    const compound = entries.some(
      (entry) =>
        input.exercises.find((exercise) => exercise.id === entry.exerciseId)?.category ===
        'compound',
    )
    const cardio = entries.some(
      (entry) =>
        input.exercises.find((exercise) => exercise.id === entry.exerciseId)?.category === 'cardio',
    )
    if (
      (preferences.goals.includes('Get stronger') && compound) ||
      (preferences.goals.includes('Endurance') && cardio) ||
      (preferences.goals.includes('Build muscle') &&
        entries.some((entry) =>
          entry.sets.some((set) => set.type !== 'warmup' && set.repsMax !== null),
        ))
    )
      add('goal', 'Matches a saved training goal.', 4)
    if (latestWork !== null && now - latestWork >= 21 * DAY)
      add(
        'restart',
        'At least 21 days since logged work: favor a shorter saved plan; no extra catch-up or overload is added.',
        Math.max(0, 30 - estimatedMinutes / 4),
      )
    if (available.reason && request.allowRestDay)
      add(
        'rest-override',
        'You chose to train on a planned rest day; other constraints still apply.',
        0,
      )
    const reasons = [...factors.map((factor) => factor.label), ...trimReasons].map((reason) =>
      reason.slice(0, 300),
    )
    // Keep concrete adaptations in the persisted explanation even with many scoring factors.
    const boundedReasons =
      reasons.length <= 10
        ? reasons
        : [
            ...factors
              .slice(0, Math.max(0, 10 - Math.min(trimReasons.length, 5)))
              .map((factor) => factor.label),
            ...trimReasons.slice(0, 5),
          ]
            .slice(0, 10)
            .map((reason) => reason.slice(0, 300))
    candidates.push({
      slotId: slot.id,
      routine: adaptedRoutine,
      score: Math.round(factors.reduce((sum, factor) => sum + factor.points, 0) * 100) / 100,
      factors,
      reasons: boundedReasons,
      estimatedMinutes,
      removedExerciseIds: removed,
      adapted: removed.length > 0,
    })
  }
  candidates.sort(
    (left, right) =>
      right.score - left.score ||
      ASCII(left.routine.id, right.routine.id) ||
      ASCII(left.slotId, right.slotId) ||
      slots.findIndex((slot) => slot.id === left.slotId) -
        slots.findIndex((slot) => slot.id === right.slotId),
  )
  if (!candidates.length)
    return unavailable(
      `No unfinished workout fits today's constraints. ${rejected[0] ?? 'Update your split or constraints.'}`,
    )
  const primary = candidates[0]
  const restarted =
    input.progress[split.id] && !cursor
      ? 'The split changed or its progress is invalid, so a new cycle starts. '
      : ''
  return {
    version: 1,
    kind: 'workout',
    reason: `${restarted}${primary.routine.name} ranks highest among your unfinished split slots for ${today}. Estimates use your saved sets, rest and setup time.`,
    splitId: split.id,
    splitRevision: split.revision,
    sequence: cursor?.sequence ?? 0,
    candidates,
  }
}

/** Pure, deterministic and defensive: malformed offline data must never crash the renderer. */
export function getAdaptiveRecommendation(
  input: AdaptiveRecommendationInput,
): AdaptiveRecommendation {
  try {
    return recommend(input)
  } catch {
    return unavailable('Scheduling data is invalid. Refresh your training data and preferences.')
  }
}

export function canAdvanceAdaptive(
  session: WorkoutSession,
  split: TrainingSplit | null,
  progress: AdaptiveProgress,
): boolean {
  try {
    const context = session.splitContext
    if (
      !split ||
      !trainingSplitSchema.safeParse(split).success ||
      split.archived ||
      split.mode !== 'adaptive' ||
      session.countsForSplit !== true ||
      session.status !== 'completed' ||
      session.completionKey !== session.id ||
      session.endedAt === null ||
      !Number.isSafeInteger(session.endedAt) ||
      session.endedAt < session.startedAt ||
      !workoutSessionSchema.safeParse(session).success ||
      !adaptiveContextSchema.safeParse(session.adaptiveContext).success ||
      session.fixedContext ||
      session.ownerId !== split.ownerId ||
      context?.splitId !== split.id ||
      context.splitRevision !== split.revision
    )
      return false
    const cursor = cursorFor(split, progress)
    const sequence = cursor?.sequence ?? 0
    const slot = split.slots.find((item) => !item.isRestDay && item.id === context.slotId)
    return (
      Number.isSafeInteger(sequence) &&
      sequence < Number.MAX_SAFE_INTEGER &&
      context.sequence === sequence &&
      slot !== undefined &&
      slot.routineId === session.routineId &&
      !cursor?.completedSlotIds.includes(slot.id) &&
      cursor?.lastSessionId !== session.id &&
      (cursor === null || session.endedAt >= cursor.completedAt) &&
      session.exercises.some((entry) => entry.sets.some((set) => set.completedAt !== null))
    )
  } catch {
    return false
  }
}

export function advanceAdaptiveProgress(
  session: WorkoutSession,
  split: TrainingSplit | null,
  progress: AdaptiveProgress,
): AdaptiveProgress {
  if (!canAdvanceAdaptive(session, split, progress)) return progress
  const cursor = cursorFor(split!, progress)
  const completed = [...(cursor?.completedSlotIds ?? []), session.splitContext!.slotId]
  const all = split!.slots.filter((slot) => !slot.isRestDay).map((slot) => slot.id)
  return {
    ...progress,
    [split!.id]: {
      splitRevision: split!.revision,
      sequence: (cursor?.sequence ?? 0) + 1,
      lastSlotId: session.splitContext!.slotId,
      lastSessionId: session.id,
      completedAt: session.endedAt!,
      completedSlotIds: all.every((id) => completed.includes(id)) ? [] : completed,
    },
  }
}
