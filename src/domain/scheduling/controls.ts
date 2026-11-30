import { trainingSplitSchema } from '../../schemas/training'
import type { AdaptiveProgress } from '../../types/adaptiveScheduling'
import type { RollingProgress, SplitCycleResetRequest } from '../../types/scheduling'
import type { TrainingSplit } from '../../types/training'

/** Canonical selected-cursor snapshot, independent of map/property order and other splits. */
export function getSplitCycleResetRequest(
  split: TrainingSplit,
  rolling: RollingProgress,
  adaptive: AdaptiveProgress,
): SplitCycleResetRequest {
  const cursor = split.mode === 'adaptive' ? adaptive[split.id] : rolling[split.id]
  return {
    splitId: split.id,
    splitRevision: split.revision,
    progressToken: JSON.stringify([
      split.mode,
      cursor
        ? [
            cursor.splitRevision,
            cursor.sequence,
            cursor.lastSlotId,
            cursor.lastSessionId,
            cursor.completedAt,
            split.mode === 'adaptive' ? [...adaptive[split.id].completedSlotIds].sort() : null,
          ]
        : null,
    ]),
  }
}

export function hasSplitCycleProgress(
  split: TrainingSplit,
  rolling: RollingProgress,
  adaptive: AdaptiveProgress,
): boolean {
  if (split.archived || split.mode === 'fixed') return false
  const cursor = split.mode === 'adaptive' ? adaptive[split.id] : rolling[split.id]
  return Boolean(
    cursor &&
    cursor.splitRevision === split.revision &&
    Number.isSafeInteger(cursor.sequence) &&
    cursor.sequence > 0 &&
    split.slots.some((slot) => !slot.isRestDay && slot.id === cursor.lastSlotId),
  )
}

/** Reuse revision invalidation so old completion tokens cannot consume the new cycle. */
export function createSplitCycleReset(
  source: TrainingSplit,
  ownerId: string,
  now: number,
  mutationId: string,
): TrainingSplit {
  const split = trainingSplitSchema.parse(source)
  if (!ownerId || split.ownerId !== ownerId)
    throw new Error('This split does not belong to the signed-in account.')
  if (split.archived) throw new Error('Restore this split before resetting its cycle.')
  if (split.mode === 'fixed')
    throw new Error('Use Calendar to replace a Fixed schedule and choose its dates.')
  if (!mutationId.trim() || mutationId === split.mutationId)
    throw new Error('The cycle reset needs a new change identity.')
  if (!Number.isFinite(now) || now < 0) throw new Error('The cycle reset time is invalid.')
  return trainingSplitSchema.parse({
    ...split,
    revision: split.revision + 1,
    updatedAt: Math.max(now, split.updatedAt + 1),
    previousMutationId: split.mutationId,
    mutationId,
  })
}
