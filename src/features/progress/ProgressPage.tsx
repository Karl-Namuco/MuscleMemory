import { useEffect, useId, useState } from 'react'
import { Activity, ArrowRight, CalendarDays, Dumbbell, History, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  getProgressAnalytics,
  type ProgressExercise,
  type ProgressPoint,
  type ProgressRecord,
  type ProgressWeek,
} from '../../domain/progress/analytics'
import { TRACKING_LABELS, weightFromKg } from '../../domain/training/helpers'
import { useAuth } from '../../services/auth/AuthProvider'
import { useWorkouts } from '../../services/workouts/WorkoutProvider'
import './progress.css'

type WeightUnit = 'kg' | 'lb'

function number(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function date(timestamp: number, timeZone: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone,
  }).format(timestamp)
}

function pointValue(point: ProgressPoint, exercise: ProgressExercise, unit: WeightUnit) {
  switch (exercise.trackingType) {
    case 'weight-reps':
      return weightFromKg(point.loadKg ?? 0, unit)
    case 'reps':
      return point.reps ?? 0
    case 'duration':
      return point.durationSeconds ?? 0
    default:
      return point.distanceMeters ?? 0
  }
}

function pointUnit(exercise: ProgressExercise, unit: WeightUnit) {
  switch (exercise.trackingType) {
    case 'weight-reps':
      return unit
    case 'reps':
      return 'reps'
    case 'duration':
      return 'sec'
    default:
      return 'm'
  }
}

function reading(point: ProgressPoint, exercise: ProgressExercise, unit: WeightUnit) {
  const primary = `${number(pointValue(point, exercise, unit))} ${pointUnit(exercise, unit)}`
  if (exercise.trackingType === 'weight-reps') return `${primary} × ${point.reps} reps`
  if (exercise.trackingType === 'distance-duration')
    return `${primary} · ${number(point.durationSeconds ?? 0)} sec`
  return primary
}

const TREND_DESCRIPTIONS: Record<string, string> = {
  'weight-reps':
    'Heaviest checked non-warm-up set per workout, with its actual reps. Compare reps alongside load.',
  reps: 'Most reps in one checked non-warm-up set per workout.',
  duration: 'Longest checked non-warm-up set per workout.',
  'distance-duration': 'Farthest checked non-warm-up set per workout, with its actual duration.',
}

function ChartBars({
  weeks,
  kind,
  unit,
}: {
  weeks: ProgressWeek[]
  kind: 'workouts' | 'volume'
  unit: WeightUnit
}) {
  const titleId = useId()
  const values = weeks.map((week) =>
    kind === 'workouts' ? week.workouts : weightFromKg(week.volumeKg, unit),
  )
  const maximum = Math.max(...values, 1)
  const ceiling = kind === 'workouts' ? Math.max(Math.ceil(maximum / 2) * 2, 2) : maximum * 1.15
  const width = 480
  const baseline = 180
  const step = 52
  return (
    <svg
      className="progress-bar-chart"
      viewBox={`0 0 ${width} 223`}
      role="img"
      aria-labelledby={titleId}
    >
      <title id={titleId}>
        {kind === 'workouts' ? 'Completed workouts' : `External load volume in ${unit} × reps`} by
        week. Exact values are in the weekly data table.
      </title>
      {[0, 0.5, 1].map((fraction) => (
        <g key={fraction}>
          <line
            className="progress-gridline"
            x1="44"
            x2="471"
            y1={baseline - fraction * 152}
            y2={baseline - fraction * 152}
          />
          <text className="progress-axis" x="36" y={baseline - fraction * 152 + 4} textAnchor="end">
            {number(ceiling * fraction)}
          </text>
        </g>
      ))}
      {weeks.map((week, index) => {
        const height = (values[index] / ceiling) * 152
        const x = 55 + index * step
        return (
          <g key={week.key}>
            <title>
              Week of {week.label}: {number(values[index])}{' '}
              {kind === 'workouts' ? 'completed workouts' : `${unit} × reps external load volume`}
            </title>
            <rect
              className={`${index === weeks.length - 1 ? 'progress-bar-current' : 'progress-bar'} ${values[index] === 0 ? 'progress-bar-zero' : ''}`}
              x={x}
              y={baseline - Math.max(height, 3)}
              width="27"
              height={Math.max(height, 3)}
              rx="3"
            />
            <text
              className="progress-bar-value"
              x={x + 13.5}
              y={baseline - height - 9}
              textAnchor="middle"
            >
              {number(values[index])}
            </text>
            <text className="progress-axis" x={x + 13.5} y="205" textAnchor="middle">
              {week.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function TrendChart({
  points,
  exercise,
  unit,
}: {
  points: ProgressPoint[]
  exercise: ProgressExercise
  unit: WeightUnit
}) {
  const titleId = useId()
  const values = points.map((point) => pointValue(point, exercise, unit))
  const maximum = Math.max(...values, 1) * 1.15
  const firstTime = points[0].performedAt
  const duration = points[points.length - 1].performedAt - firstTime
  const coords = points.map((point, index) => ({
    x: duration === 0 ? 260 : 55 + ((point.performedAt - firstTime) / duration) * 414,
    y: 177 - (values[index] / maximum) * 143,
  }))
  const measurementUnit = pointUnit(exercise, unit)
  return (
    <svg
      className="progress-trend-chart"
      viewBox="0 0 500 220"
      role="img"
      aria-labelledby={titleId}
    >
      <title id={titleId}>
        {exercise.name}: {points.length} saved workout{' '}
        {points.length === 1 ? 'reading' : 'readings'} in {measurementUnit}. Exact readings and
        workout links are in the trend data table.
      </title>
      {[0, 0.5, 1].map((fraction) => (
        <g key={fraction}>
          <line
            className="progress-gridline"
            x1="51"
            x2="478"
            y1={177 - fraction * 143}
            y2={177 - fraction * 143}
          />
          <text className="progress-axis" x="42" y={181 - fraction * 143} textAnchor="end">
            {number(maximum * fraction)}
          </text>
        </g>
      ))}
      <polyline
        className="progress-trend-line"
        points={coords.map((point) => `${point.x},${point.y}`).join(' ')}
      />
      {coords.map((coord, index) => (
        <circle
          className="progress-trend-point"
          key={`${points[index].sessionId}-${index}`}
          cx={coord.x}
          cy={coord.y}
          r="4"
        >
          <title>
            {points[index].date}: {reading(points[index], exercise, unit)}
          </title>
        </circle>
      ))}
      <text className="progress-axis" x="55" y="208">
        {points[0].date}
      </text>
      {points.length > 1 && (
        <text className="progress-axis" x="469" y="208" textAnchor="end">
          {points[points.length - 1].date}
        </text>
      )}
      <text className="progress-axis progress-axis-unit" x="15" y="15">
        {measurementUnit}
      </text>
    </svg>
  )
}

function RecordCard({
  record,
  unit,
  timeZone,
}: {
  record: ProgressRecord
  unit: WeightUnit
  timeZone: string
}) {
  const labels = {
    load: 'Heaviest load',
    reps: 'Most reps in one set',
    duration: 'Longest duration',
    distance: 'Farthest distance',
  }
  const value = record.kind === 'load' ? weightFromKg(record.value, unit) : record.value
  const recordUnit =
    record.kind === 'load'
      ? unit
      : record.unit === 'seconds'
        ? 'sec'
        : record.unit === 'meters'
          ? 'm'
          : record.unit
  return (
    <Link className="progress-record" to={`/history/${record.sessionId}`}>
      <div className="progress-record-label">
        <Trophy size={15} aria-hidden="true" /> {labels[record.kind]}
      </div>
      <strong>
        {number(value)} <span>{recordUnit}</span>
      </strong>
      {record.kind === 'load' && record.reps !== undefined && (
        <span className="progress-record-detail">Performed for {number(record.reps)} reps</span>
      )}
      <span className="progress-record-date">
        {date(record.performedAt, timeZone)} <ArrowRight size={15} aria-hidden="true" />
      </span>
      <span className="progress-sr-only">View saved workout</span>
    </Link>
  )
}

export default function ProgressPage() {
  const { user, account } = useAuth()
  const workouts = useWorkouts()
  const [exerciseKey, setExerciseKey] = useState('')
  const [range, setRange] = useState('8w')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const refreshTime = () => setNow(Date.now())
    const interval = window.setInterval(refreshTime, 60_000)
    window.addEventListener('focus', refreshTime)
    document.addEventListener('visibilitychange', refreshTime)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshTime)
      document.removeEventListener('visibilitychange', refreshTime)
    }
  }, [])
  const unit = account?.preferences.weightUnit ?? 'kg'
  const timeZone = account?.preferences.timeZone ?? 'UTC'
  const weekStartsOn = account?.preferences.weekStartsOn ?? 1
  const goal = account?.preferences.sessionsPerWeek ?? 0
  const analytics = getProgressAnalytics({
    sessions: workouts.sessions,
    ownerId: user?.uid ?? '',
    now,
    timeZone,
    weekStartsOn,
  })
  const exercise =
    analytics.exercises.find((item) => item.key === exerciseKey) ?? analytics.exercises[0]
  const points =
    exercise?.points.filter(
      (point) => range === 'all' || point.date >= analytics.weeks[0].startDate,
    ) ?? []
  const latestPoint = points.at(-1)
  const currentWeek = analytics.weeks.at(-1)!
  const hasHistory = analytics.completedWorkouts + analytics.endedEarlyWorkouts > 0
  const hasWeeklyWork = analytics.weeks.some((week) => week.workingSets > 0 || week.workouts > 0)

  return (
    <div className="progress-page page-enter">
      <div className="page-title-row progress-title">
        <div>
          <p className="eyebrow">The work you put in</p>
          <h1 className="page-heading">Your work, taking shape.</h1>
          <p className="page-description">A little perspective on the training you’ve saved.</p>
        </div>
        <Link className="btn btn-secondary" to="/history">
          <History size={17} aria-hidden="true" /> Workout history
        </Link>
      </div>

      <div className={`progress-source ${workouts.error ? 'progress-source-error' : ''}`}>
        <span className="progress-source-dot" aria-hidden="true" />
        <div role={workouts.error ? 'alert' : 'status'}>
          {workouts.error ? (
            <>
              <strong>History could not finish syncing.</strong> {workouts.error}{' '}
              {hasHistory && 'Showing the history available on this device.'}
            </>
          ) : workouts.loading ? (
            'Loading your saved workout history…'
          ) : workouts.hasPendingWrites ? (
            'Includes device saves waiting for cloud confirmation.'
          ) : workouts.fromCache ? (
            'Showing saved device history. Cloud confirmation is unavailable.'
          ) : (
            'Showing your available saved history.'
          )}
        </div>
        {workouts.error && (
          <button
            type="button"
            className="btn btn-ghost compact-button"
            onClick={workouts.retrySync}
          >
            Retry sync
          </button>
        )}
      </div>

      {workouts.loading && !hasHistory ? (
        <section className="card progress-loading" aria-label="Loading progress">
          <Activity size={26} aria-hidden="true" />
          <p>Your saved training will appear here once history loads.</p>
        </section>
      ) : !hasHistory ? (
        <section className="card empty-training progress-empty">
          <div className="empty-icon">
            <Activity size={36} strokeWidth={1.2} aria-hidden="true" />
          </div>
          <p className="eyebrow">Room to grow</p>
          <h2>
            {workouts.error ? 'Your history is unavailable.' : 'Your first chapter is ahead.'}
          </h2>
          <p>
            {workouts.error
              ? 'Retry syncing to load your saved sessions. Progress will appear when workout history is available.'
              : 'Finish a workout or save a session you ended early. The sets you check off will build your training story here.'}
          </p>
          <Link className="btn btn-primary" to="/train">
            <Dumbbell size={17} aria-hidden="true" /> Choose a workout
          </Link>
        </section>
      ) : (
        <>
          <div className="progress-overview" aria-label="Available history totals">
            <section className="card progress-metric">
              <span>Completed workouts</span>
              <strong>{number(analytics.completedWorkouts)}</strong>
              <p>
                {number(analytics.endedEarlyWorkouts)}{' '}
                {analytics.endedEarlyWorkouts === 1 ? 'session' : 'sessions'} ended early, counted
                separately
              </p>
            </section>
            <section className="card progress-metric">
              <span>Days trained</span>
              <strong>{number(analytics.trainedDays)}</strong>
              <p>Days with checked sets, including warm-ups and sessions ended early</p>
            </section>
            <section className="card progress-metric">
              <span>Working sets</span>
              <strong>{number(analytics.totalWorkingSets)}</strong>
              <p>Checked sets, with warm-ups excluded</p>
            </section>
            <section className="card progress-metric">
              <span>External load volume</span>
              <strong>
                {number(weightFromKg(analytics.totalVolumeKg, unit))} <small>{unit} × reps</small>
              </strong>
              <p>Load × reps in weight-and-reps exercises</p>
            </section>
          </div>

          <div className="progress-section-label">
            <h2>Show up. Build on it.</h2>
            <span>8 weeks · including this week</span>
          </div>
          <div className="progress-weekly-grid">
            <section className="card progress-chart-card" aria-labelledby="consistency-heading">
              <div className="progress-card-top">
                <div>
                  <p className="eyebrow">Consistency</p>
                  <h3 id="consistency-heading">One workout at a time.</h3>
                </div>
                <CalendarDays size={21} aria-hidden="true" />
              </div>
              <div className="progress-current-week">
                <strong>
                  {currentWeek.workouts}
                  <span> completed this week</span>
                </strong>
                {goal > 0 && <span>Current goal: {goal} sessions / week</span>}
              </div>
              <div
                className="progress-chart-frame"
                tabIndex={0}
                role="group"
                aria-label="Weekly completed workouts chart. Scroll horizontally on smaller screens."
              >
                <ChartBars weeks={analytics.weeks} kind="workouts" unit={unit} />
              </div>
              <p className="progress-chart-note">
                Completed workouts by finish date. Ended-early sessions contribute to training days
                and performed work.
              </p>
            </section>
            <section className="card progress-chart-card" aria-labelledby="volume-heading">
              <div className="progress-card-top">
                <div>
                  <p className="eyebrow">Weekly training volume</p>
                  <h3 id="volume-heading">The work behind the numbers.</h3>
                </div>
                <Dumbbell size={21} aria-hidden="true" />
              </div>
              <div className="progress-current-week">
                <strong>
                  {number(weightFromKg(currentWeek.volumeKg, unit))}{' '}
                  <span>{unit} × reps this week</span>
                </strong>
                <span>{currentWeek.workingSets} checked non-warm-up sets</span>
              </div>
              <div
                className="progress-chart-frame"
                tabIndex={0}
                role="group"
                aria-label="Weekly volume chart. Scroll horizontally on smaller screens."
              >
                <ChartBars weeks={analytics.weeks} kind="volume" unit={unit} />
              </div>
              <p className="progress-chart-note">
                External load × reps, grouped by when each set was checked. Assistance and
                bodyweight are excluded from load volume.
              </p>
            </section>
          </div>
          {!hasWeeklyWork && (
            <p className="progress-quiet-note">
              No completed workouts or checked non-warm-up sets in these 8 weeks. Older saved
              training still appears in your history totals.
            </p>
          )}
          <details className="progress-data">
            <summary>View weekly data</summary>
            <div className="progress-table-scroll">
              <table>
                <caption>
                  Weekly training in {timeZone}; weeks start on{' '}
                  {weekStartsOn === 0 ? 'Sunday' : 'Monday'}.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Week of</th>
                    <th scope="col">Completed workouts</th>
                    <th scope="col">Days trained</th>
                    <th scope="col">Working sets</th>
                    <th scope="col">Load volume ({unit} × reps)</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.weeks.map((week) => (
                    <tr key={week.key}>
                      <th scope="row">{week.startDate}</th>
                      <td>{week.workouts}</td>
                      <td>{week.trainedDays}</td>
                      <td>{week.workingSets}</td>
                      <td>{number(weightFromKg(week.volumeKg, unit))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <section className="card progress-performance" aria-labelledby="performance-heading">
            <div className="progress-performance-header">
              <div>
                <p className="eyebrow">Strength & performance</p>
                <h2 id="performance-heading">A closer look at your progress.</h2>
                <p className="progress-chart-note">
                  Actual recorded sets. A useful reference for your next session.
                </p>
              </div>
              <Activity size={22} aria-hidden="true" />
            </div>
            {exercise ? (
              <>
                <div className="progress-controls">
                  <div className="field">
                    <label htmlFor="progress-exercise">Exercise</label>
                    <select
                      id="progress-exercise"
                      className="select"
                      value={exercise.key}
                      onChange={(event) => setExerciseKey(event.target.value)}
                    >
                      {analytics.exercises.map((item) => (
                        <option key={item.key} value={item.key}>
                          {item.name} · {TRACKING_LABELS[item.trackingType]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="progress-range">Trend range</label>
                    <select
                      id="progress-range"
                      className="select"
                      value={range}
                      onChange={(event) => setRange(event.target.value)}
                    >
                      <option value="8w">Last 8 weeks</option>
                      <option value="all">Available history</option>
                    </select>
                  </div>
                </div>
                <div className="progress-performance-grid">
                  <div className="progress-trend-area">
                    <p className="progress-chart-note">
                      {TREND_DESCRIPTIONS[exercise.trackingType]}
                    </p>
                    {latestPoint ? (
                      <>
                        <div className="progress-trend-latest">
                          <span>Latest in this range</span>
                          <strong>{reading(latestPoint, exercise, unit)}</strong>
                          <span>{date(latestPoint.performedAt, timeZone)}</span>
                        </div>
                        <div
                          className="progress-chart-frame"
                          tabIndex={0}
                          role="group"
                          aria-label="Exercise performance chart. Scroll horizontally on smaller screens."
                        >
                          <TrendChart points={points} exercise={exercise} unit={unit} />
                        </div>
                        {points.length === 1 && (
                          <p className="progress-chart-note">
                            One workout reading so far. Another saved workout will give you a
                            comparison.
                          </p>
                        )}
                        <details className="progress-data">
                          <summary>View trend data & workouts</summary>
                          <div className="progress-table-scroll">
                            <table>
                              <caption>{exercise.name} · best actual set per saved workout</caption>
                              <thead>
                                <tr>
                                  <th scope="col">Date</th>
                                  <th scope="col">Recorded set</th>
                                  <th scope="col">Workout</th>
                                </tr>
                              </thead>
                              <tbody>
                                {points.map((point) => (
                                  <tr key={point.sessionId}>
                                    <th scope="row">{date(point.performedAt, timeZone)}</th>
                                    <td>{reading(point, exercise, unit)}</td>
                                    <td>
                                      <Link
                                        className="text-link"
                                        to={`/history/${point.sessionId}`}
                                      >
                                        View workout
                                        <span className="progress-sr-only">
                                          {' '}
                                          from {date(point.performedAt, timeZone)}
                                        </span>
                                      </Link>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      </>
                    ) : (
                      <div className="progress-no-trend">
                        <Activity size={26} aria-hidden="true" />
                        <h3>No readings in these 8 weeks.</h3>
                        <p>Choose Available history to see older saved sets for this exercise.</p>
                      </div>
                    )}
                  </div>
                  <aside className="progress-records" aria-labelledby="records-heading">
                    <p className="eyebrow">Personal records</p>
                    <h3 id="records-heading">Your saved bests.</h3>
                    <p className="progress-chart-note">{exercise.name} · available history</p>
                    <div className="progress-record-list">
                      {exercise.records.map((record) => (
                        <RecordCard
                          key={record.kind}
                          record={record}
                          unit={unit}
                          timeZone={timeZone}
                        />
                      ))}
                    </div>
                    <p className="progress-chart-note">
                      Best checked non-warm-up sets in the history available here. Open a record to
                      see its workout.
                    </p>
                  </aside>
                </div>
              </>
            ) : (
              <div className="progress-no-trend">
                <Activity size={26} aria-hidden="true" />
                <h3>Your exercise trends are still taking shape.</h3>
                <p>
                  Checked non-warm-up sets with reps, external load, duration, or distance will
                  appear here. Assisted exercises are excluded from trends and records.
                </p>
              </div>
            )}
          </section>

          {analytics.latestSession && (
            <Link
              className="card progress-latest-session"
              to={`/history/${analytics.latestSession.id}`}
            >
              <div>
                <p className="eyebrow">Latest saved session</p>
                <h2>{analytics.latestSession.routineName}</h2>
                <p>
                  {date(
                    analytics.latestSession.endedAt ?? analytics.latestSession.startedAt,
                    timeZone,
                  )}{' '}
                  · {analytics.latestSession.status === 'abandoned' ? 'Ended early' : 'Completed'}
                </p>
              </div>
              <span>
                View workout <ArrowRight size={18} aria-hidden="true" />
              </span>
            </Link>
          )}
        </>
      )}
      <p className="progress-scope-note">
        Based on available history from your latest 200 saved sessions. Active workouts, unchecked
        sets, and warm-ups are excluded from working-set metrics. Training days include checked
        warm-ups. Ended-early work is included. Assistance is excluded from load volume, trends, and
        records.
      </p>
    </div>
  )
}
