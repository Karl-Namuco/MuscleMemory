import type { UserPreferences } from './profile'
import type { ExerciseEquipment, MuscleGroup, Routine, TrainingSplit, Exercise } from './training'
import type { WorkoutSession } from './workout'

export interface AdaptiveCursor {
  splitRevision: number
  sequence: number
  lastSlotId: string
  lastSessionId: string
  completedAt: number
  /** Exact slot identities completed in this cycle; alternatives never consume other slots. */
  completedSlotIds: string[]
}
export type AdaptiveProgress = Record<string, AdaptiveCursor>

export interface AdaptiveRequest {
  timeBudgetMinutes: number
  equipment: ExerciseEquipment[]
  soreness: Partial<Record<MuscleGroup, 'none' | 'mild' | 'moderate' | 'high'>>
  avoidMuscles: MuscleGroup[]
  /** Bypass calendar availability only, never equipment, soreness, exclusions, or time limits. */
  allowRestDay: boolean
}

/** Frozen with the workout so later preference changes cannot rewrite its explanation. */
export interface AdaptiveContext {
  version: 1
  request: AdaptiveRequest
  adapted: boolean
  estimatedMinutes: number
  /** Removed routine entry IDs, so repeated catalog exercises retain distinct identities. */
  removedExerciseIds: string[]
  reasons: string[]
}

export interface AdaptiveCandidate {
  slotId: string
  routine: Routine
  score: number
  factors: { id: string; label: string; points: number }[]
  reasons: string[]
  estimatedMinutes: number
  /** Removed routine entry IDs, rather than catalog exercise IDs. */
  removedExerciseIds: string[]
  adapted: boolean
}

export type AdaptiveRecommendation =
  | { version: 1; kind: 'none' | 'unsupported' | 'unavailable'; reason: string; candidates: [] }
  | { version: 1; kind: 'rest'; reason: string; availableOn: string | null; candidates: [] }
  | {
      version: 1
      kind: 'workout'
      reason: string
      splitId: string
      splitRevision: number
      sequence: number
      candidates: AdaptiveCandidate[]
    }

export interface AdaptiveRecommendationInput {
  split: TrainingSplit | null
  routines: Routine[]
  exercises: Exercise[]
  sessions: WorkoutSession[]
  progress: AdaptiveProgress
  preferences: UserPreferences
  request?: AdaptiveRequest
  now: number
}
