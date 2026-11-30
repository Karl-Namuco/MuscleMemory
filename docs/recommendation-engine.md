# Recommendation engine design

Status: Rolling, Fixed and initial Adaptive scheduling are implemented on Today and Train. Plan includes standalone repeats and confirmed Rolling/Adaptive cycle resets. Fixed calendars retain their date-aware replacement flow.

The [Rolling module](../src/domain/scheduling/rolling.ts) and [Adaptive module](../src/domain/scheduling/adaptive.ts) use plain-data inputs and outputs, independent of React, Firebase and browser APIs. The supplied instant and timezone determine calendar behavior. Adaptive version 1 uses deterministic scoring with stable ID tie-breaking.

## Scheduling modes

| Mode     | Status      | Behavior                                                                                                              |
| -------- | ----------- | --------------------------------------------------------------------------------------------------------------------- |
| Fixed    | Implemented | A 28-day calendar with dated occurrences and explicit move, swap, and skip actions                                    |
| Rolling  | Implemented | Continue the ordered split after the last qualifying completion, regardless of missed days or week boundaries         |
| Adaptive | Implemented | Rank feasible unfinished workouts using continuity, performed training, availability, soreness, goals and preferences |

For example, completing Push and missing two days still leaves Pull next in Rolling mode. Adaptive may propose a shorter Pull session by omitting optional exercises, or rank an unfinished alternative higher based on recent work and today's inputs. Earlier unfinished slots remain in the current cycle.

## Current Rolling scheduling

The recommendation identifies one exact split revision, training slot, routine, and sequence. It resumes after the cursor's last counted slot, traverses intervening rest slots, and wraps at the end of the split. Repeated uses of the same routine remain distinct slots. Unavailable or archived routines produce an explanation instead of silently skipping the slot.

Rest slots reserve complete local dates after the counted workout's completion day, using the account timezone. If `N` consecutive rest slots follow that workout, the next training date is `completedLocalDate + N + 1`. For example, a Monday completion followed by one rest slot permits Wednesday training. With no intervening rests, the next workout is available immediately. Leading rest slots do not delay the first workout of a new split revision. Users can select **Train early** and explicitly confirm an early scheduled start.

Starting the recommendation freezes its split ID, revision, slot ID, and sequence in the workout. Starting from the routine library creates a standalone workout, even if that routine also appears in the active split. Standalone workouts do not advance the cursor. Starting, resuming, and ending early do not consume a sequence token.

A scheduled workout counts automatically when its frozen planned sets have all been performed. Coverage includes optional entries and warmups; removing logged sets does not reduce the original plan. A partial completion requires the user to select **Count this workout toward my split**, which is initially unchecked. **End early** never counts. A completed workout must contain performed work, and it only counts while its active split, split revision, next slot, and sequence still match.

`workoutState/current` stores a `rollingProgress` cursor for each split: split revision, next sequence, last counted slot and session IDs, and completion timestamp. Terminal session history, clearing the active-workout pointer, and advancing the matching cursor are one atomic write. The durable checkpoint also retains the attempted state, so offline completion, reload, retry, and conflict recovery preserve the same token. Rules reject forged, duplicate, stale, or out-of-order cursor changes and preserve unrelated splits' progress. Historical workouts started before sequence tokens were introduced remain standalone for advancement purposes.

Switching active splits preserves each split's cursor. Editing a split starts the new revision at its first training slot. A workout for a split that changed or is no longer active can still save completed history without advancing it. Plan now provides an explicit confirmed cycle reset as described below.

## Current Fixed scheduling

The [Fixed module](../src/domain/scheduling/fixed.ts) generates 28 inclusive calendar dates from the active Fixed split, a chosen start date, saved timezone, and selected training weekdays. Empty weekdays permit any day. Training slots advance only on selected weekdays; an intervening rest slot occupies the following calendar date. The calendar freezes its split revision and timezone, so travelling or changing account preferences does not silently shift its dates.

The calendar shows the current week and a separate list of missed training occurrences. The next-workout card prefers the oldest overdue training occurrence, then today's occurrence, then the next future occurrence. Passed dates never silently consume training. Users can move a planned occurrence to an unoccupied date within the window, swap two planned dates, or explicitly skip one. Completed occurrences remain immutable. Future workouts must be moved to an eligible date before starting them.

Each start freezes `fixedContext` with the schedule ID, generation ID, occurrence ID, and occurrence version, alongside the split/slot context. Full planned coverage counts automatically; partial coverage uses the same initially unchecked inclusion choice as Rolling. Ending early or completing standalone work leaves the occurrence planned. A qualifying finish atomically saves terminal history, clears the active-workout pointer, and marks exactly that occurrence completed. Its calendar payload is retained in the workout checkpoint's attempted write for offline acknowledgment and recovery.

Changing an occurrence, regenerating the calendar, or editing/deactivating the split invalidates the old completion token. History can still be saved without completing the changed occurrence. Creating the next calendar is explicit: a replacement confirmation warns that unresolved dates will be replaced and the split starts from its first slot. Completed workout history stays available. The initial calendar does not automatically extend beyond its 28-day window.

## Current Adaptive pipeline

1. Validate preferences, history, date/timezone context, and the requested time budget.
2. Resolve unfinished slot identities in the current split revision and planned rest availability.
3. Calculate actual muscle exposure from performed sets.
4. Apply recent-work penalties and reported soreness without treating either as recovery clearance.
5. Generate candidate workouts and apply hard equipment/exercise constraints.
6. Adapt each candidate to a realistic duration, including warm-up, rest, and setup.
7. Score feasible candidates and apply stable tie-breaking.
8. Return ranked choices, contributing reasons and exact optional omissions.

Duration includes warm-up, setup, sets and rest. Adaptation removes blocked optional entries, then removes optional entries with the largest time savings until the plan fits. Essential sets and rest are preserved; singleton supersets become ordinary entries. If essentials cannot fit, the candidate is unavailable. No exercises or load progression are invented, and the saved routine is unchanged.

Only checked sets in completed or ended-early sessions contribute exposure. Warmups count at 0.25, primary muscles at 1 and secondary muscles at 0.5. Recent-work penalties use a 48-hour window (72 hours for conservative preferences), with seven-day muscle coverage, saved priorities, favorites and modest goal bonuses. A break of at least 21 days favors shorter existing plans without catch-up volume. Missing soreness remains unknown. High soreness and separately selected muscles to avoid exclude any exercise involving those muscles, including secondary involvement. Unavailable equipment and excluded exercises also remain hard constraints after a rest-day override.

Inputs are stored per account and local date in tab session storage and do not change profile preferences. Planned rest and fixed weekday availability require explicit confirmation before choices appear; starting remains a separate action. The provider recomputes choices from the current plan, preferences, history and progress before accepting the chosen slot. The workout freezes its request, version, estimate, omitted entry IDs and reasons in immutable `adaptiveContext`.

`adaptiveProgress` is separate from `rollingProgress` and keyed by split ID. It stores the split revision, sequence, last completion and exact slot IDs completed in the current cycle. An alternative consumes only its own slot, including repeated routines under distinct slot IDs. The completed-slot list resets only after every training slot is covered. Revision changes begin a new cycle. Completion, cursor update and active-pointer clearing use the existing atomic checkpoint pipeline. A shortened Adaptive plan requires the initially unchecked count choice, even when all retained sets are performed.

## Progression and overrides

Rolling advancement follows the qualification rules above. A long absence preserves unfinished slots and does not accumulate catch-up sessions. Adaptive's restart factor favors a shorter feasible saved plan.

Plan's **Split controls** applies to the active split. **Repeat a workout** selects a current, available routine by its split slot and starts a standalone session with blank actuals. It does not replay a historical snapshot, copy previous performed values, or consume any scheduled day. Rest slots and missing/archived routines cannot be selected. The confirmation freezes the account, plan, selected slot and routine so edits require review before starting.

**Reset cycle** requires current Rolling/Adaptive progress, an idle workout pointer, a writer tab, server-confirmed data and no pending/recovery changes. Its confirmation freezes the selected split revision and canonical cursor token. A server transaction rechecks the active split, current workout pointer and selected cursor before making a metadata-only split revision bump. Saved content, both progress maps and every history document remain unchanged; the new revision makes the old cursor ineligible. Rolling returns to the first training slot without inheriting its prior rest wait. Adaptive makes all training slots available again while continuing to score actual recent training. Only the next qualifying completion replaces that split's old cursor; other splits stay intact. Existing revision rules reject stale reset writes and pre-reset completion tokens, while an old workout can still save uncounted history.

Fixed calendars implement explicit move, swap, and skip actions with revision and occurrence-version checks. Their split control links to the existing calendar replacement flow, where the user chooses dates and confirms replacing unresolved occurrences. Rolling skip/swap controls and richer override history remain future work. Historical corrections will invalidate affected analytics and recommendations. Progressive-overload suggestions will require repeated eligible performance and remain user-editable.

## Required validation

Current Rolling checks cover missed days, local-calendar rest dates and boundaries, partial planned coverage, duplicate/stale completion, standalone sessions, split edits and switching, offline recovery, and deterministic selection. See [testing](./testing.md) for executed checks and limitations.

Fixed checks cover calendar generation and edits, frozen occurrence identity, timezone/week boundaries, partial inclusion and offline completion. Adaptive checks cover constraints, insufficient history, impossible time budgets, scoring factors, rest boundaries, slot holes and cycle reset, immutable inputs, partial inclusion and offline recovery. History is bounded to the latest 200 changed sessions. Future overrides and broader analytics require additional validation.
