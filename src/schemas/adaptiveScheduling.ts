import { z } from 'zod'
import { EXERCISE_EQUIPMENT, MUSCLE_GROUPS } from '../types/training'

const identifier = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/)
const unique = <T>(items: T[]) => new Set(items).size === items.length
const muscleList = z.array(z.enum(MUSCLE_GROUPS)).max(MUSCLE_GROUPS.length).refine(unique)

export const adaptiveRequestSchema = z.strictObject({
  timeBudgetMinutes: z.number().int().min(5).max(240),
  equipment: z.array(z.enum(EXERCISE_EQUIPMENT)).max(EXERCISE_EQUIPMENT.length).refine(unique),
  soreness: z.partialRecord(z.enum(MUSCLE_GROUPS), z.enum(['none', 'mild', 'moderate', 'high'])),
  avoidMuscles: muscleList,
  allowRestDay: z.boolean(),
})

export const adaptiveContextSchema = z
  .strictObject({
    version: z.literal(1),
    request: adaptiveRequestSchema,
    adapted: z.boolean(),
    estimatedMinutes: z.number().int().min(1).max(240),
    removedExerciseIds: z.array(identifier).max(20).refine(unique),
    reasons: z.array(z.string().min(1).max(300)).max(10),
  })
  .refine(
    (value) => value.adapted === value.removedExerciseIds.length > 0,
    'Adaptation must match the removed entries.',
  )

export const adaptiveCursorSchema = z.strictObject({
  splitRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  lastSlotId: identifier,
  lastSessionId: identifier,
  completedAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  completedSlotIds: z.array(identifier).max(12).refine(unique),
})
