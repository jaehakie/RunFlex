import { BookOpen, CalendarDays, Sparkles } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { briefingOf } from '../../core/briefing'
import { contextOf } from '../../core/engine'
import { todayIndex } from '../../core/slots'
import { taskStatus } from '../../core/tasks'
import { dayRange, localDate, overlaps } from '../../core/time'
import type { Workout } from '../../core/types'
import type { Ui } from '../App'
import { eventTitle } from '../text/describe'
import { cityOf, fmtDay, fmtTime, pick } from '../text/i18n'
import { destinationName, travelZone, tripAt } from '../state/travel'
import { FeatureLink, MoreLink, PageIntro } from '../components/ScreenLayout'
import { TrainingBasisSummary, TrainingOutlookView } from './TrainingOutlookView'
import { WeekArchiveView } from './WeekArchiveView'
import { WeeklyReview } from '../components/WeeklyReview'

export function WeekView({ ui }: { ui: Ui }) {
  const { lang } = ui
  const ko = lang === 'ko'
  const runs = briefingOf(ui.state, undefined, ui.destination?.zone).week.totalCount
  const [period, setPeriod] = useState<'past' | 'current' | 'next'>('current')
  const [compare, setCompare] = useState(true)
  const labels = lang === 'ko' ? { past: '지난주', current: '이번 주', next: '다음 주' }
    : { past: 'Last week', current: 'This week', next: 'Next week' }
  return <div className="stack">
    <PageIntro kicker={labels[period]} title={period === 'past' ? (ko ? '지난주를 돌아봐요' : 'Look back at last week')
      : period === 'next' ? (ko ? '다음 주를 미리 봐요' : 'A look at next week')
      : runs ? (ko ? `이번 주에는 ${runs}번 달려요` : `${runs} ${runs === 1 ? 'run' : 'runs'} this week`)
      : (ko ? '이번 주 계획을 확인해요' : 'Check this week’s plan')} />
    <div className="segmented week-period" role="group" aria-label={lang === 'ko' ? '주간 계획 기간' : 'Week to view'}>
      {(['past', 'current', 'next'] as const).map((value) => <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>
        {labels[value]}
      </button>)}
    </div>
    {period === 'current' ? <CurrentWeek ui={ui} compare={compare} setCompare={setCompare} />
      : period === 'past' ? <WeekArchiveView ui={ui} /> : <TrainingOutlookView ui={ui} />}
    <section className="card feature-menu" aria-label={ko ? '더 보기' : 'More'}>
      <FeatureLink icon={BookOpen} title={ko ? '운동 기록과 목표' : 'History and goals'} onClick={() => ui.navigate('history')} />
      <FeatureLink icon={CalendarDays} title={ko ? '내 일정으로 미리보기' : 'Preview my schedule'}
        description={ko ? '시험이나 여행 기간을 가정해 비교해요' : 'Compare against an exam or trip period'} onClick={() => ui.navigate('schedule-preview')} />
    </section>
  </div>
}

function CurrentWeek({ ui, compare, setCompare }: { ui: Ui; compare: boolean; setCompare: (value: boolean) => void }) {
  const { state, dispatch, lang, t } = ui
  const today = todayIndex(contextOf(state))
  const proposed = compare ? state.pending?.workouts : undefined
  const homeZone = state.scenario.profile.homeZone
  const destination = ui.destination
  const trips = ui.trips
  // Each day keeps its own clock: home time at home, local time on the days of a saved trip.
  const zoneFor = (w: Workout) => travelZone(trips, null, w.start)
  const dayFor = (w: Workout) => { const zone = zoneFor(w); return zone && w.start !== null ? localDate(w.start, zone) : w.dayId }
  const tripDays = trips.length ? new Map(state.scenario.days.map((day) => {
    const range = dayRange(day.id, day.zone)
    // A day belongs to the place the runner is in for most of it, so a late arrival or the
    // night before a flight does not relabel the whole day.
    const trip = tripAt(trips, (range.start + range.end) / 2)
    return [day.id, trip ? { ...day, zone: trip.destination.zone } : day]
  })) : null
  if (tripDays) {
    for (const w of [...state.plan.workouts, ...(proposed ?? [])]) {
      const day = dayFor(w)
      const zone = zoneFor(w)
      if (day && zone && !tripDays.has(day)) tripDays.set(day, { id: day, zone })
    }
  }
  const days = tripDays ? [...tripDays.values()].sort((a, b) => a.id.localeCompare(b.id)) : state.scenario.days
  const zoneName = (zone: string) => {
    const place = trips.find((trip) => trip.destination.zone === zone)?.destination ?? (destination?.zone === zone ? destination : undefined)
    return place && zone !== homeZone ? destinationName(place, lang) : cityOf(zone, lang)
  }
  const { week } = briefingOf(state, undefined, destination?.zone)
  const emptyPlan = Boolean(state.scenario.source && week.totalCount === 0 && !state.pending)
  const last = ui.previousWeek()
  const running = (workouts: Workout[]) => workouts.filter((w) => w.status !== 'dropped')
  const longOf = (workouts: Workout[]) => Math.max(0, ...running(workouts).filter((w) => w.type === 'long').map((w) => w.durationMin))
  const lastMin = last ? running(last.plan.workouts).reduce((sum, w) => sum + w.durationMin, 0) : 0
  const signed = (n: number) => `${n > 0 ? '+' : '−'}${t.min(Math.abs(n))}`
  const longNow = longOf(state.plan.workouts)
  const longLast = last ? longOf(last.plan.workouts) : 0
  const trend = last && lastMin > 0 ? [
    week.totalMin === lastMin ? (lang === 'ko' ? '지난주와 같아요' : 'Same as last week') : (lang === 'ko' ? `지난주보다 ${signed(week.totalMin - lastMin)}` : `${signed(week.totalMin - lastMin)} on last week`),
    ...(longNow && longLast && longNow !== longLast ? [`${t.workout.long} ${signed(longNow - longLast)}`] : []),
  ].join(' · ') : ''

  return (
    <>
      <p className="muted small week-dates">{fmtDay(days[0]!.id, lang)} – {fmtDay(days.at(-1)!.id, lang)}</p>
      <div className="card week-summary">
        <div><span>{lang === 'ko' ? '이번 주 달리기' : 'Running this week'}</span><strong>{t.min(week.totalMin)}</strong>{trend && <span>{trend}</span>}</div>
        <div><span>{t.week.completed}</span><strong>{week.doneCount} / {week.totalCount}</strong></div>
      </div>
      {state.tasks.length > 0 && <section className="card week-prep" aria-labelledby="week-prep-title">
        <div className="section-heading"><h2 id="week-prep-title">{lang === 'ko' ? '준비 과제 현황' : 'Preparation status'}</h2>
          <MoreLink onClick={() => ui.navigate('tasks')}>{t.tasks.title}</MoreLink></div>
        <ul className="plain week-prep-list">
          {state.tasks.map((task) => {
            const status = taskStatus(task, state.plan.workouts, state.now)
            const label = status === 'done' ? t.week.completed : status === 'scheduled' ? (lang === 'ko' ? '예정' : 'Scheduled')
              : lang === 'ko' ? '미해결' : 'Open'
            return <li key={task.id}><span>{t.tasks.kind[task.kind]}</span><span className={`pill ${status === 'done' ? 'accent' : ''}`}>{label}</span></li>
          })}
        </ul>
      </section>}
      {emptyPlan && <section className="card">
        <h2>{lang === 'ko' ? '이번 주에 배치된 운동이 없어요' : 'No workouts scheduled this week'}</h2>
        <p className="muted">{lang === 'ko' ? '선호 요일·시간, 최근 운동 시간과 레이스 날짜를 확인해 주세요.'
          : 'Check your preferred days and times, recent running duration, and race date.'}</p>
        {ui.reviewEmptyPlan && <FeatureLink icon={Sparkles} title={lang === 'ko' ? '계획 다시 제안받기' : 'Review a new plan'} onClick={ui.reviewEmptyPlan} />}
      </section>}
      <section className="calendar-section" aria-label={t.week.title}>
        {state.pending && <div className="segmented" role="group" aria-label={t.week.title}>
          <button type="button" aria-pressed={!compare} onClick={() => setCompare(false)}>{t.week.accepted}</button>
          <button type="button" aria-pressed={compare} onClick={() => setCompare(true)}>{lang === 'ko' ? '변경안 비교' : 'Compare plans'}</button>
        </div>}
        {proposed && <p className="calendar-note">{t.week.showing}</p>}
        <ol className="days">
          {days.map((day, i) => {
            const zone = day.zone
            const span = dayRange(day.id, zone)
            // A run in another zone than its day card, such as one before departure, says whose clock its time is on.
            const label = (w: Workout) => {
              const runZone = zoneFor(w) ?? state.scenario.days.find((d) => d.id === w.dayId)?.zone ?? zone
              return `${fmtTime(w.start!, runZone)} ${t.workout[w.type]} · ${t.min(w.durationMin)}${runZone === zone ? '' : ` (${t.localTime(zoneName(runZone))})`}`
            }
            const items: { at: number; key: string; node: ReactNode }[] = []

            const accepted = state.plan.workouts.filter((w) => dayFor(w) === day.id && w.status !== 'dropped')
            for (const w of accepted) {
              const next = proposed?.find((x) => x.id === w.id)
              const leaving = next && !sameSlot(w, next)
              const conflict = state.conflicts.find((c) => c.workoutId === w.id)
              items.push({
                at: w.start!,
                key: w.id,
                node: (
                  <li key={w.id} className={`run type-${w.type}${leaving ? ' leaving' : ''}`}>
                    <span>{label(w)}</span>
                    {proposed && <span className="pill">{t.week.accepted}</span>}
                    {w.status === 'completed' && <span className="pill">{t.week.completed}</span>}
                    {leaving && <span className="pill warn">{next.status === 'dropped' ? t.week.dropped : dayFor(next) === day.id ? t.week.changed : t.week.leaves}</span>}
                    {conflict && <span className="pill warn">{t.week.conflict(eventTitle(state, lang, conflict.eventId))}</span>}
                  </li>
                ),
              })
            }

            const incoming = (proposed ?? []).filter(
              (w) => dayFor(w) === day.id && w.status !== 'dropped' && !sameSlot(w, state.plan.workouts.find((x) => x.id === w.id)),
            )
            for (const w of incoming) {
              items.push({
                at: w.start!,
                key: `p-${w.id}`,
                node: (
                  <li key={`p-${w.id}`} className={`run proposed type-${w.type}`}>
                    <span>{label(w)}</span>
                    <span className="pill accent">{t.week.proposed}</span>
                  </li>
                ),
              })
            }

            for (const e of state.events.filter((x) => overlaps(x, span))) {
              const shown = { start: Math.max(e.start, span.start), end: Math.min(e.end, span.end) }
              items.push({
                at: shown.start,
                key: e.id,
                node: (
                  <li key={e.id} className={`event${e.status === 'tentative' ? ' tentative' : ''}`}>
                    <span className="event-time">
                      {e.start < span.start ? '…' : ''}
                      {fmtTime(shown.start, zone)}–{shown.end === span.end ? '24:00' : fmtTime(shown.end, zone)}
                      {e.end > span.end ? '…' : ''}
                    </span>{' '}
                    <span>{pick(e.title, lang)}</span>
                    {e.status === 'tentative' && <span className="pill">{t.week.tentative}</span>}
                  </li>
                ),
              })
            }

            const restDay = accepted.length === 0 && incoming.length === 0
            const raceDay = state.scenario.source && state.race.goal === 'finish' && state.race.date === day.id
            return (
              <li key={day.id} className={`day card${(trips.length ? localDate(state.now, zone) === day.id : i === today) ? ' is-today' : ''}`}>
                <time className="day-name" dateTime={day.id}>
                  <span aria-hidden="true">{new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(day.id))}</span>
                  <strong aria-hidden="true">{Number(day.id.slice(-2))}</strong><span className="visually-hidden">{fmtDay(day.id, lang)}</span>
                </time>
                <div className="day-content">
                  <div className="day-head">
                    {zone !== homeZone && <span className="pill">{t.localTime(zoneName(zone))}</span>}
                    {raceDay && <span className="pill accent">{lang === 'ko' ? '레이스 날' : 'Race day'}</span>}
                    {restDay && !raceDay && <span className="pill">{emptyPlan ? (lang === 'ko' ? '운동 미배치' : 'No workout') : t.week.rest}</span>}
                  </div>
                  <ul className="day-items">{items.sort((a, b) => a.at - b.at).map((item) => item.node)}</ul>
                </div>
              </li>
            )
          })}
        </ol>
        {!state.pending && (state.conflicts.length > 0 || state.dismissed) && (
          <button className="secondary review-week" type="button" onClick={() => { dispatch({ type: 'review' }); ui.navigate(destination ? 'travel-plan' : 'coach') }}>{t.today.review}</button>
        )}
      </section>
      <WeeklyReview ui={ui} tasks={state.tasks.length === 0} onLog={() => ui.navigate('checkin')} />
      <TrainingBasisSummary ui={ui} />
    </>
  )
}

function sameSlot(a: Workout, b: Workout | undefined): boolean {
  return (
    !!b && a.dayId === b.dayId && a.start === b.start && a.durationMin === b.durationMin && a.type === b.type && a.status === b.status
  )
}
