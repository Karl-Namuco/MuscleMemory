import { test, expect } from '@playwright/test'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { EXERCISES } from '../../src/data/exercises'
import { createRoutineExercise } from '../../src/domain/training/helpers'
import { defaultPreferences } from '../../src/types/profile'
import type { AdaptiveCursor } from '../../src/types/adaptiveScheduling'
import type { Routine, TrainingSplit } from '../../src/types/training'
import type { WorkoutSession } from '../../src/types/workout'

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
const admin = initializeApp({ projectId: 'demo-muscle-memory' }, 'adaptive-scheduling-e2e')

test('Adaptive inputs preserve restrictions, alternative identity and offline completion; shorter workouts require opt-in', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(300_000)
  const db = getFirestore(admin)
  const email = `adaptive-${testInfo.project.name}-${Date.now()}@example.com`
  const password = 'a memorable adaptive passphrase'
  const registered = await request.post(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key',
    { data: { email, password, returnSecureToken: true } },
  )
  expect(registered.ok()).toBeTruthy()
  const { localId: uid } = (await registered.json()) as { localId: string }
  const now = Date.now()
  const metadata = {
    ownerId: uid,
    schemaVersion: 1 as const,
    revision: 1,
    mutationId: 'adaptive-seed',
    previousMutationId: null,
    createdAt: now,
    updatedAt: now,
    archived: false,
  }
  const bench = EXERCISES.find((entry) => entry.id === 'bench-press')!
  const optional = EXERCISES.find((entry) => entry.id === 'dumbbell-bench-press')!
  const lunge = EXERCISES.find((entry) => entry.id === 'reverse-lunge')!
  const plan = (exerciseId: string, isOptional = false) => {
    const entry = createRoutineExercise(EXERCISES.find((exercise) => exercise.id === exerciseId)!)
    return { ...entry, restSeconds: 0, sets: entry.sets.slice(0, 1), optional: isOptional }
  }
  const upper: Routine = {
    ...metadata,
    id: 'adaptive-upper',
    name: 'Adaptive upper session',
    description: '',
    targetMuscles: [],
    exercises: [plan(bench.id), plan(optional.id, true)],
  }
  const lower: Routine = {
    ...metadata,
    id: 'adaptive-lower',
    name: 'Adaptive lower session',
    description: '',
    targetMuscles: [],
    exercises: [plan(lunge.id)],
  }
  const split: TrainingSplit = {
    ...metadata,
    id: 'adaptive-split',
    name: 'Adaptive acceptance cycle',
    description: '',
    mode: 'adaptive',
    slots: [
      { id: 'upper-slot', label: 'Upper', routineId: upper.id, isRestDay: false },
      { id: 'lower-slot', label: 'Lower', routineId: lower.id, isRestDay: false },
    ],
  }
  const batch = db.batch()
  batch.set(db.doc(`approvedUsers/${uid}`), { active: true })
  batch.set(db.doc(`users/${uid}`), {
    uid,
    displayName: 'Adaptive Tester',
    onboardingCompleted: true,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  })
  batch.set(db.doc(`users/${uid}/preferences/main`), {
    ...defaultPreferences(),
    weightUnit: 'kg',
    timeZone: 'UTC',
    equipment: ['Barbell', 'Dumbbell'],
    sessionMinutes: 60,
    flexibility: 'flexible',
    restDays: [new Date(now).getUTCDay()],
  })
  batch.set(db.doc(`users/${uid}/routines/${upper.id}`), upper)
  batch.set(db.doc(`users/${uid}/routines/${lower.id}`), lower)
  batch.set(db.doc(`users/${uid}/splits/${split.id}`), split)
  batch.set(db.doc(`users/${uid}/trainingSettings/current`), {
    ...metadata,
    id: 'current',
    activeSplitId: split.id,
  })
  await batch.commit()

  const errors: string[] = []
  const interruptionDiagnostics: string[] = []
  let networkTransition = false
  page.on('pageerror', (error) => {
    const interruptedEmulatorRequest =
      /^\/127\.0\.0\.1:((?:8080|5173)\/google\.firestore\.v1\.Firestore\/(Listen|Write)\/channel\?.*|9099\/identitytoolkit\.googleapis\.com\/v1\/accounts:lookup\?key=demo-api-key) due to access control checks\.$/.test(
        error.message,
      )
    if (
      testInfo.project.name === 'iphone-webkit' &&
      networkTransition &&
      interruptedEmulatorRequest
    )
      interruptionDiagnostics.push(error.message)
    else errors.push(error.message)
  })
  const next = page.getByRole('region', { name: 'Your next workout', exact: true })
  const sync = page.locator('.topbar .sync-status')
  const cursor = async () =>
    (await db.doc(`users/${uid}/workoutState/current`).get()).data()?.adaptiveProgress?.[
      split.id
    ] as AdaptiveCursor | undefined
  const cloudSession = async (id: string) =>
    (await db.doc(`users/${uid}/workoutSessions/${id}`).get()).data() as WorkoutSession | undefined
  async function visit(path: string) {
    networkTransition = true
    try {
      await page.goto(path)
    } finally {
      networkTransition = false
    }
  }
  async function synced() {
    await expect(sync).toHaveText('Changes synced', { timeout: 45_000 })
  }
  async function noOverflow() {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true)
  }
  async function startRecommended() {
    await next.getByRole('button', { name: 'Start recommended workout', exact: true }).click()
    await expect(page).toHaveURL(/\/train\/[A-Za-z0-9_-]+$/)
    return page.url().split('/').at(-1)!
  }
  async function logSet(exerciseName: string) {
    await page.getByLabel('Weight (kg)', { exact: true }).fill('25')
    await page.getByLabel('Reps', { exact: true }).fill('8')
    await page
      .getByRole('checkbox', { name: `Complete set 1 of ${exerciseName}`, exact: true })
      .check()
  }
  async function finish(count?: boolean) {
    await page.getByRole('button', { name: 'Finish workout', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Finish this workout?', exact: true })
    await expect(dialog).toContainText('1 of 1 sets completed')
    const include = dialog.getByRole('checkbox', {
      name: 'Count this workout toward my split',
      exact: true,
    })
    if (count === undefined) await expect(include).toHaveCount(0)
    else {
      await expect(dialog).toContainText('Optional exercises were omitted')
      await expect(include).not.toBeChecked()
      if (count) await include.check()
    }
    await dialog.getByRole('button', { name: 'Finish and save', exact: true }).click()
    await expect(page).toHaveURL(/\/history\/[A-Za-z0-9_-]+$/)
  }

  await visit('/login')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/today$/)
  await synced()
  await expect(next).toContainText('Adaptive mode')
  await expect(
    next.getByRole('heading', { name: 'A little room to recover.', exact: true }),
  ).toBeVisible()
  await next.getByRole('button', { name: 'Show workout options', exact: true }).click()
  const rest = page.getByRole('dialog', {
    name: 'Show workout options for a planned rest day?',
    exact: true,
  })
  await expect(rest).toContainText('Reviewing options does not start a workout.')
  await rest.getByRole('button', { name: 'Keep resting', exact: true }).click()
  await expect(page).toHaveURL(/\/today$/)
  expect((await db.collection(`users/${uid}/workoutSessions`).get()).size).toBe(0)
  await next.getByRole('button', { name: 'Show workout options', exact: true }).click()
  await rest.getByRole('button', { name: 'Show workout options', exact: true }).click()
  await expect(next.getByRole('heading', { name: upper.name, exact: true })).toBeVisible()
  expect((await db.collection(`users/${uid}/workoutSessions`).get()).size).toBe(0)

  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 740 })
  await next.getByText('Today’s inputs', { exact: true }).click()
  const time = next.getByRole('spinbutton', { name: 'Available time (minutes)', exact: true })
  await time.fill('5')
  await expect(
    next.getByRole('heading', { name: 'No workout fits these inputs.', exact: true }),
  ).toBeVisible()
  await expect(next.getByRole('button', { name: /Start/ })).toHaveCount(0)
  await time.fill('60')
  await next.getByRole('checkbox', { name: 'Barbell', exact: true }).uncheck()
  await expect(next.getByRole('heading', { name: lower.name, exact: true })).toBeVisible()
  await next.getByText('Recovery check-in (optional)', { exact: true }).click()
  await next.getByLabel('Soreness: Quadriceps', { exact: true }).selectOption('high')
  await expect(
    next.getByRole('heading', { name: 'No workout fits these inputs.', exact: true }),
  ).toBeVisible()
  await next.getByLabel('Soreness: Quadriceps', { exact: true }).selectOption('')
  await next.getByText('Muscles to avoid loading', { exact: true }).click()
  await next.getByRole('checkbox', { name: 'Avoid Glutes', exact: true }).check()
  await expect(
    next.getByRole('heading', { name: 'No workout fits these inputs.', exact: true }),
  ).toBeVisible()
  await expect(next.getByRole('button', { name: /Start/ })).toHaveCount(0)
  await noOverflow()
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-adaptive-inputs-320.png`,
    fullPage: true,
  })
  await next.getByRole('checkbox', { name: 'Avoid Glutes', exact: true }).uncheck()
  await next.getByRole('checkbox', { name: 'Barbell', exact: true }).check()
  await page.setViewportSize(viewport)

  await visit('/train')
  await synced()
  await expect(next).toContainText('Adaptive mode')
  await expect(next.getByRole('heading', { name: upper.name, exact: true })).toBeVisible()
  await next.getByText('Other workout options (1)', { exact: true }).click()
  await expect(next.getByRole('list', { name: `Why ${lower.name}`, exact: true })).toContainText(
    'Alternative unfinished slot',
  )
  await next.getByRole('button', { name: `Start ${lower.name}`, exact: true }).click()
  await expect(page).toHaveURL(/\/train\/[A-Za-z0-9_-]+$/)
  const lowerId = page.url().split('/').at(-1)!
  await logSet(lunge.name)
  await synced()
  await expect
    .poll(async () => (await cloudSession(lowerId))?.splitContext)
    .toMatchObject({
      splitId: split.id,
      slotId: 'lower-slot',
      sequence: 0,
      splitRevision: 1,
    })
  expect((await cloudSession(lowerId))?.adaptiveContext?.request.allowRestDay).toBe(true)
  expect(await cursor()).toBeUndefined()

  networkTransition = true
  await page.context().setOffline(true)
  try {
    await finish()
    await expect(
      page.getByText(/Saved on this device.*waiting for cloud confirmation/),
    ).toBeVisible()
    expect((await cloudSession(lowerId))?.status).toBe('active')
    expect(await cursor()).toBeUndefined()
  } finally {
    await page.context().setOffline(false)
  }
  await synced()
  networkTransition = false
  await expect.poll(cursor).toMatchObject({
    sequence: 1,
    lastSlotId: 'lower-slot',
    lastSessionId: lowerId,
    completedSlotIds: ['lower-slot'],
  })
  await expect.poll(async () => (await cloudSession(lowerId))?.countsForSplit).toBe(true)
  const afterAlternative = (await cursor())!

  await visit('/train')
  networkTransition = true
  try {
    await page.reload()
  } finally {
    networkTransition = false
  }
  await synced()
  await expect(next.getByRole('heading', { name: upper.name, exact: true })).toBeVisible()
  await expect(next.getByRole('button', { name: `Start ${lower.name}`, exact: true })).toHaveCount(
    0,
  )
  await next.getByText('Today’s inputs', { exact: true }).click()
  await time.fill('7')
  await expect(next).toContainText('1 optional exercise omitted')
  await expect(next).toContainText('counts toward your split only if you choose to count it')
  const declinedId = await startRecommended()
  await expect(page.locator('.workout-exercise')).toHaveCount(1)
  await logSet(bench.name)
  await finish(false)
  await synced()
  await expect.poll(async () => (await cloudSession(declinedId))?.status).toBe('completed')
  expect((await cloudSession(declinedId))?.countsForSplit).toBe(false)
  expect((await cloudSession(declinedId))?.adaptiveContext).toMatchObject({
    adapted: true,
    removedExerciseIds: [upper.exercises[1].id],
    request: { timeBudgetMinutes: 7 },
  })
  expect(await cursor()).toEqual(afterAlternative)

  await visit('/today')
  await synced()
  await expect(next.getByRole('heading', { name: upper.name, exact: true })).toBeVisible()
  await expect(next).toContainText('1 optional exercise omitted')
  await page.setViewportSize({ width: 320, height: 740 })
  await noOverflow()
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-adaptive-shorter-320.png`,
    fullPage: true,
  })
  await page.setViewportSize(viewport)
  const countedId = await startRecommended()
  await logSet(bench.name)
  await finish(true)
  await synced()
  await expect.poll(cursor).toMatchObject({
    sequence: 2,
    lastSlotId: 'upper-slot',
    lastSessionId: countedId,
    completedSlotIds: [],
  })
  await expect.poll(async () => (await cloudSession(countedId))?.countsForSplit).toBe(true)
  expect((await db.doc(`users/${uid}/routines/${upper.id}`).get()).data()).toEqual(upper)
  expect((await db.collection(`users/${uid}/workoutSessions`).get()).size).toBe(3)
  if (interruptionDiagnostics.length)
    await testInfo.attach('webkit-emulator-interruption-diagnostics', {
      body: JSON.stringify(interruptionDiagnostics, null, 2),
      contentType: 'application/json',
    })
  expect(errors).toEqual([])
})
