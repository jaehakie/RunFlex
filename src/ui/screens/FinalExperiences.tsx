import { useState, type FormEvent } from 'react'
import { canRestore } from '../../core/engine'
import { raceKey } from '../../core/tasks'
import { localDate } from '../../core/time'
import type { Lang, RaceGoal, Workout } from '../../core/types'
import { packingItems, RACE_NOTE_MAX, validRaceDay, type RaceDayRecord } from '../../data/raceDay'
import { previewSchedule, type ScheduleInput } from '../../data/schedulePreview'
import type { Ui } from '../App'
import { reasonText } from '../text/describe'
import { fmtDay, fmtTime } from '../text/i18n'
import { MoreLink, PageIntro } from '../components/ScreenLayout'
import { destinationName, travelZone, tripKey } from '../state/travel'

const copy = (lang: Lang, ko: string, en: string) => lang === 'ko' ? ko : en

function workoutLabel(ui: Ui, workout: Workout | null, zone: string) {
  const { lang, t } = ui
  if (!workout || workout.status === 'dropped' || workout.start === null) return copy(lang, '운동 없음', 'No workout')
  return `${t.workout[workout.type]} · ${t.min(workout.durationMin)} · ${fmtDay(localDate(workout.start, zone), lang)} ${fmtTime(workout.start, zone)}`
}

function PlanPair({ ui, before, after, zone, travel, beforeLabel, afterLabel }: {
  ui: Ui; before: Workout | null; after: Workout; zone: string; travel?: ScheduleInput; beforeLabel: string; afterLabel: string
}) {
  const display = (workout: Workout | null) => {
    if (travel?.kind === 'travel' && workout?.start != null) {
      const local = localDate(workout.start, travel.zone)
      if (travel.from <= local && local <= travel.to) return workoutLabel(ui, workout, travel.zone)
    }
    return workoutLabel(ui, workout, travelZone(ui.trips, null, workout?.start ?? null) ?? zone)
  }
  return <div className="extra-plan-pair">
    <div><small>{beforeLabel}</small><strong>{display(before)}</strong></div>
    <div><small>{afterLabel}</small><strong>{display(after)}</strong></div>
  </div>
}

export function SchedulePreview({ ui }: { ui: Ui }) {
  const { state, lang, t, navigate } = ui
  const home = state.scenario.profile.homeZone
  const today = localDate(state.now, home)
  const [input, setInput] = useState<ScheduleInput>({ kind: 'exam', from: today, to: today, zone: home })
  const [tripId, setTripId] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const update = (patch: Partial<ScheduleInput>) => { setInput({ ...input, ...patch }); setSubmitted(false) }
  const result = submitted ? previewSchedule(state, input, state.scenario.source ? ui.upcomingSetup : undefined,
    ui.history().map(({ log }) => log), ui.manualEvents) : null
  const errors = {
    dates: copy(lang, '시작일과 종료일을 확인해 주세요. 종료일은 시작일 이후여야 해요.', 'Check the dates. The end date must be on or after the start date.'),
    zone: copy(lang, '시간대를 확인해 주세요. Asia/Seoul 같은 이름을 입력해요.', 'Check the time zone. Use a name such as Asia/Seoul.'),
    past: copy(lang, '이미 지난 기간이에요. 앞으로의 기간을 골라 주세요.', 'That period has passed. Choose a future date.'),
    window: copy(lang, '한 번에 1년 이내의 기간을 골라 주세요.', 'Choose a period of up to one year.'),
    settings: copy(lang, '이 기간의 전망을 계산할 수 있는 개인 훈련 설정이 없어요.', 'Personal training preferences are needed to estimate this period.'),
  }
  return <>
    <PageIntro title={copy(lang, '일정이 바뀌기 전에 살펴봐요', 'See how your plan could change')}>
      {copy(lang, '선택한 기간을 달리기 어려운 시간으로 가정해 현재 계획과 비교해요.', 'Compare your plan assuming you cannot train during the selected dates.')}
    </PageIntro>
    <form className="card checkin-form extra-card" noValidate onSubmit={(event) => { event.preventDefault(); setSubmitted(true) }}>
      <div className="segmented" role="group" aria-label={copy(lang, '일정 종류', 'Schedule type')}>
        <button type="button" aria-pressed={input.kind === 'exam'} onClick={() => update({ kind: 'exam' })}>{copy(lang, '시험 주간', 'Exams')}</button>
        <button type="button" aria-pressed={input.kind === 'travel'} onClick={() => update({ kind: 'travel' })}>{copy(lang, '여행 일정', 'Travel')}</button>
      </div>
      {input.kind === 'travel' && ui.trips.length > 0 && <label className="field">{copy(lang, '저장한 여행 구간', 'Saved travel segment')}
        <select value={tripId} onChange={(event) => {
          setTripId(event.target.value)
          const trip = ui.trips.find((item) => tripKey(item) === event.target.value)
          if (trip) update({ from: trip.from, to: trip.to, zone: trip.destination.zone })
        }}><option value="">{copy(lang, '직접 입력', 'Enter manually')}</option>
          {ui.trips.map((trip) => <option key={tripKey(trip)} value={tripKey(trip)}>{destinationName(trip.destination, lang)} · {fmtDay(trip.from, lang)}</option>)}
        </select>
      </label>}
      {input.kind === 'travel' && <label className="field">{copy(lang, '여행지 시간대', 'Destination time zone')}
        <input type="text" value={input.zone} maxLength={80} onChange={(event) => { setTripId(''); update({ zone: event.target.value.trim() }) }} />
      </label>}
      <div className="extra-dates-extra">
        <label className="field">{copy(lang, '시작일', 'Start date')}<input type="date" value={input.from} onChange={(event) => { setTripId(''); update({ from: event.target.value }) }} /></label>
        <label className="field">{copy(lang, '종료일', 'End date')}<input type="date" min={input.from} value={input.to} onChange={(event) => { setTripId(''); update({ to: event.target.value }) }} /></label>
      </div>
      <button type="submit" className="primary">{copy(lang, '계획 비교 보기', 'Compare plans')}</button>
    </form>
    {result && <div className="stack" aria-live="polite">
      {result.error && <p className="card alert" role="alert">{errors[result.error]}</p>}
      {result.weeks.map((week) => <section key={week.from} className="card extra-card">
        <h2>{fmtDay(week.from, lang)} – {fmtDay(week.to, lang)}</h2>
        <p className="muted small">{week.estimated ? copy(lang, '이후 주 예상 · 알고 있는 일정 기준', 'Future estimate based on known events') : copy(lang, '이번 주 확정 계획 기준', 'Based on this week’s confirmed plan')}</p>
        <p>{copy(lang, '주간 운동 시간', 'Weekly running time')} · {t.min(week.beforeMinutes)} → {t.min(week.afterMinutes)}</p>
        {week.changes.length === 0 && <p className="muted small">{copy(lang, '이 기간에 바뀌는 운동이 없어요.', 'No workouts change in this period.')}</p>}
        {week.changes.map(({ before, after }) => <PlanPair key={after.id} ui={ui} before={before} after={after} zone={home} travel={input}
          beforeLabel={week.estimated ? copy(lang, '기존 예상', 'Regular estimate') : t.week.accepted} afterLabel={copy(lang, '변경 예상', 'What-if result')} />)}
        {week.preparation.map((task) => <p className="small" key={task.kind}>{t.tasks.kind[task.kind]} · {statusLabel(lang, task.before)} → {statusLabel(lang, task.after)}</p>)}
        {week.questions > 0 && <p className="muted small">{copy(lang, `${week.questions}개 시간은 실제 적용 전에 확인이 필요해요.`, `${week.questions} time windows need confirmation before any change.`)}</p>}
      </section>)}
      {result.weeks.length > 0 && <MoreLink center onClick={() => navigate('settings')}>{copy(lang, '가능한 시간 설정 보기', 'Review availability settings')}</MoreLink>}
    </div>}
  </>
}

function statusLabel(lang: Lang, status: 'done' | 'scheduled' | 'open' | 'ran') {
  return status === 'done' ? copy(lang, '완료', 'Done') : status === 'scheduled' ? copy(lang, '예정', 'Scheduled') : copy(lang, '미해결', 'Open')
}

export function ChangeHistory({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const entries = ui.changeHistory()
  const [take, setTake] = useState(8)
  return <>
    <PageIntro title={copy(lang, '계획이 바뀐 순간을 다시 봐요', 'See how your plan changed')}>
      {copy(lang, '적용하거나 유지한 결정을 최근 순서로 보여드려요.', 'Your applied and kept decisions, newest first.')}
    </PageIntro>
    {!entries.length && <p className="card muted">{copy(lang, '아직 저장된 변경 결정이 없어요.', 'There are no plan decisions yet.')}</p>}
    {entries.slice(0, take).map((entry) => {
      const possible = entry.scenarioId === state.scenario.id && canRestore(state, entry)
      return <section key={`${entry.scenarioId}:${entry.id}`} className="card extra-card">
        <div className="section-heading">
          <div><h2>{entry.restores ? copy(lang, '복구', 'Restoration') : copy(lang, '계획 변경', 'Plan change')}</h2>
            <p className="muted small">{fmtDay(localDate(entry.at, entry.zone), lang)} · {fmtTime(entry.at, entry.zone)}</p></div>
          <span className="pill">{entry.outcome === 'applied' ? copy(lang, '적용함', 'Applied') : copy(lang, '기존 계획 유지', 'Kept current plan')}</span>
        </div>
        {entry.changes.map(({ before, after, reason }) => <div key={after.id}>
          <p className="muted small">{reason.code === 'conflict' ? copy(lang, '일정과 시간이 겹쳤어요.', 'The workout overlapped a calendar event.')
            : reason.code === 'swap' ? copy(lang, '다른 운동 시간을 내려고 옮겼어요.', 'Moved to make room for another workout.') : reasonText(state, lang, reason)}</p>
          <PlanPair ui={ui} before={before} after={after} zone={entry.zone} beforeLabel={copy(lang, '변경 전', 'Before')}
            afterLabel={entry.outcome === 'applied' ? copy(lang, '변경 후', 'After') : t.week.proposed} />
        </div>)}
        {entry.preparation.map((task) => <p className="small" key={task.kind}>{t.tasks.kind[task.kind]} · {statusLabel(lang, task.before)} → {statusLabel(lang, task.after)}</p>)}
        {possible && <MoreLink onClick={() => { ui.dispatch({ type: 'restore-plan', decisionId: entry.id }); ui.navigate('coach') }}>
          {copy(lang, '복구안 보기', 'Review restoration')}</MoreLink>}
        {!possible && entry.outcome === 'applied' && <p className="muted small">{copy(lang, '복구는 아직 시작하지 않았고 이후에 바뀌지 않은 이번 주 운동에서 할 수 있어요.', 'Restoration is available for upcoming workouts in this week that have not changed since.')}</p>}
      </section>
    })}
    {entries.length > take && <button type="button" className="secondary" onClick={() => setTake(take + 8)}>{copy(lang, '이전 기록 더 보기', 'More decisions')}</button>}
  </>
}

export function RaceDay({ ui }: { ui: Ui }) {
  const { state, lang, raceDays } = ui
  const [selected, setSelected] = useState('')
  const key = raceKey(state.race)
  const races = Object.values(raceDays).filter((entry) => raceKey(entry.race) !== key).map((entry) => entry.race)
  if (state.race.goal === 'finish') races.unshift(state.race)
  const race = races.find((entry) => raceKey(entry) === selected) ?? races[0]
  return <>
    <PageIntro title={copy(lang, '대회 날을 미리 준비해요', 'Get ready for race day')}>
      {copy(lang, '출발 전 확인할 것과 대회 후 기록을 한곳에 모아요.', 'Keep your race-day checklist and reflection in one place.')}
    </PageIntro>
    {races.length > 1 && <label className="card field">{copy(lang, '볼 대회', 'Race to view')}<select value={race ? raceKey(race) : ''} onChange={(event) => setSelected(event.target.value)}>
      {races.map((entry) => <option key={raceKey(entry)} value={raceKey(entry)}>{entry.name[lang]} · {entry.date}</option>)}
    </select></label>}
    {race ? <RaceDetails ui={ui} race={race} saved={raceDays[raceKey(race)]} key={raceKey(race)} /> : <div className="card">
      <p>{copy(lang, '대회 목표를 등록하면 출발 시각과 준비물을 정리할 수 있어요.', 'Set a race goal to track your start time and packing list.')}</p>
      <MoreLink onClick={() => ui.navigate('history')}>{copy(lang, '목표 설정 보기', 'View goal settings')}</MoreLink>
    </div>}
  </>
}

function RaceDetails({ ui, race, saved }: { ui: Ui; race: RaceGoal; saved?: RaceDayRecord }) {
  const { state, lang, t } = ui
  const readOnly = !state.scenario.source
  const [tab, setTab] = useState<'race' | 'review'>('race')
  const [draft, setDraft] = useState<RaceDayRecord>(saved ? { ...saved, race } : {
    race, start: '', zone: state.scenario.profile.homeZone, transport: '', packed: [], fuel: '', finish: '', reflection: '',
  })
  const [notice, setNotice] = useState('')
  const edit = (changes: Partial<RaceDayRecord>) => { setDraft({ ...draft, ...changes }); setNotice('') }
  const rehearsals = ui.history().filter(({ log }) => log.outcome !== 'skipped' && log.preparation && raceKey(log.preparation.race) === raceKey(race) &&
    log.preparation.tasks.some((task) => task.kind === 'fueling-rehearsal' && log.taskResults?.[task.id] === 'done'))
  const evidenceKey = (entry: { scenarioId: string; workoutId: string }) => JSON.stringify([entry.scenarioId, entry.workoutId])
  const matched = rehearsals.find(({ log, scenarioId }) => draft.fuelEvidence?.scenarioId === scenarioId && draft.fuelEvidence.workoutId === log.workoutId)
  const labels = { bib: copy(lang, '번호표와 신분증', 'Bib and ID'), gear: copy(lang, '러닝화와 운동복', 'Shoes and running kit'), fuel: copy(lang, '연습해 본 보급 준비물', 'Fuel used in rehearsal') }
  const missing = copy(lang, '아직 정하지 않았어요.', 'Not set yet.')
  const daysLeft = Math.round((Date.parse(race.date) - Date.parse(localDate(state.now, state.scenario.profile.homeZone))) / 86_400_000)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = { ...draft, race, zone: draft.zone.trim(), fuel: draft.fuel.trim(), transport: draft.transport.trim(), finish: draft.finish.trim(), reflection: draft.reflection.trim() }
    if (!validRaceDay(data)) { setNotice(copy(lang, '출발 시각과 시간대 입력을 확인해 주세요.', 'Check the start time and time zone.')); return }
    if (data.fuel && !matched && (data.fuel !== saved?.fuel || JSON.stringify(data.fuelEvidence) !== JSON.stringify(saved?.fuelEvidence))) {
      setNotice(copy(lang, '보급 계획을 저장하려면 완료한 연습을 선택해 주세요.', 'Select a completed rehearsal to save the fueling plan.'))
      return
    }
    ui.dispatch({ type: 'save-race-day', data })
    setNotice(copy(lang, '이 대회의 기록을 저장했어요.', 'Saved to this race.'))
  }
  return <>
    <section className="card extra-race-hero">
      <p className="eyebrow">{daysLeft > 0 ? copy(lang, `대회까지 ${daysLeft}일`, `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} to go`) : daysLeft === 0 ? copy(lang, '오늘이 대회 날이에요', 'Race day is today') : copy(lang, '완주한 대회', 'Past race')}</p>
      <h2>{race.name[lang]}</h2>
      <div className="race-hero-meta"><span>{fmtDay(race.date, lang)}</span>{readOnly && <span className="pill">{copy(lang, '샘플 대회', 'Sample race')}</span>}</div>
    </section>
    <div className="segmented" role="group" aria-label={copy(lang, '대회 화면', 'Race view')}>
      <button type="button" aria-pressed={tab === 'race'} onClick={() => { setTab('race'); setNotice('') }}>{copy(lang, '대회 당일', 'Race day')}</button>
      <button type="button" aria-pressed={tab === 'review'} onClick={() => { setTab('review'); setNotice('') }}>{copy(lang, '대회 후 기록', 'Race reflection')}</button>
    </div>
    <form className="card checkin-form extra-card" onSubmit={save}>
      {tab === 'race' ? <>
        <h2>{copy(lang, '출발 전 확인해요', 'Before you leave')}</h2>
        <div className="extra-dates-extra"><label className="field">{copy(lang, '출발 시각', 'Race start time')}
          <input type="time" value={draft.start} disabled={readOnly} onChange={(event) => edit({ start: event.target.value })} />
          {!draft.start && <small className="muted">{missing}</small>}</label>
          <label className="field">{copy(lang, '대회 시간대', 'Race time zone')}<input type="text" value={draft.zone} maxLength={80} disabled={readOnly} onChange={(event) => edit({ zone: event.target.value })} /></label></div>
        <label className="field">{copy(lang, '이동 계획', 'Travel to the start')}
          <textarea value={draft.transport} rows={2} placeholder={missing} maxLength={RACE_NOTE_MAX} disabled={readOnly} onChange={(event) => edit({ transport: event.target.value })} />
        </label>
        <fieldset className="checkin-tasks"><legend>{copy(lang, '챙길 준비물', 'Packing list')} · {draft.packed.length}/{packingItems.length}</legend>
          {packingItems.map((item) => <label className="prep-choice" key={item}><input type="checkbox" checked={draft.packed.includes(item)} disabled={readOnly}
            onChange={(event) => edit({ packed: event.target.checked ? [...draft.packed, item] : draft.packed.filter((entry) => entry !== item) })} /><span>{labels[item]}</span></label>)}
        </fieldset>
        <div className="prep-note card"><h3>{copy(lang, '연습해 본 보급', 'Fuel rehearsals')}</h3>
          {rehearsals.length ? <ul className="plain">{rehearsals.slice(0, 4).map(({ log, scenarioId }) => <li key={`${scenarioId}:${log.workoutId}`}>
            {fmtDay(log.dayId, lang)} · {copy(lang, '보급 연습 완료', 'Fuel rehearsal completed')}{log.outcome !== 'skipped' && ` · ${t.min(log.actualMin)}`}
            {log.note && <p className="muted small history-note">{log.note}</p>}
          </li>)}</ul> : <p className="muted small">{copy(lang, '이 대회에서 완료로 표시한 보급 연습 기록이 없어요.', 'No completed fuel rehearsals are recorded for this race.')}</p>}
        </div>
        {rehearsals.length > 0 && <label className="field">{copy(lang, '계획의 근거가 된 연습', 'Rehearsal behind this plan')}
          <select disabled={readOnly} value={matched ? evidenceKey({ scenarioId: matched.scenarioId, workoutId: matched.log.workoutId }) : ''} onChange={(event) => {
            const found = rehearsals.find(({ log, scenarioId }) => evidenceKey({ scenarioId, workoutId: log.workoutId }) === event.target.value)
            edit({ fuelEvidence: found ? { scenarioId: found.scenarioId, workoutId: found.log.workoutId } : undefined })
          }}><option value="">{copy(lang, '완료한 연습 선택', 'Select a completed rehearsal')}</option>
            {rehearsals.map(({ log, scenarioId }) => <option key={evidenceKey({ scenarioId, workoutId: log.workoutId })}
              value={evidenceKey({ scenarioId, workoutId: log.workoutId })}>{fmtDay(log.dayId, lang)} · {t.workout[log.workoutType]}</option>)}
          </select></label>}
        {matched ? <label className="field">{copy(lang, '내가 정한 보급 계획', 'My fueling plan')}
          <textarea rows={2} value={draft.fuel} placeholder={missing} maxLength={RACE_NOTE_MAX} disabled={readOnly} onChange={(event) => edit({ fuel: event.target.value })} />
        </label> : <p className="muted small">{copy(lang, '완료한 연습을 확인한 뒤 보급 계획을 적을 수 있어요.', 'Select a verified rehearsal before writing a fueling plan.')}
          {draft.fuel && <span className="history-note"> {copy(lang, '이전 메모', 'Previous note')} · {draft.fuel}</span>}</p>}
      </> : <>
        <h2>{copy(lang, '대회 기록을 남겨요', 'Record your race')}</h2>
        <label className="field">{copy(lang, '대회 결과', 'Race result')}<input type="text" value={draft.finish} maxLength={80} disabled={readOnly} onChange={(event) => edit({ finish: event.target.value })} /></label>
        <label className="field">{copy(lang, '다음에는 이렇게 해볼래요', 'What I would change next time')}<textarea rows={4} value={draft.reflection} maxLength={RACE_NOTE_MAX} disabled={readOnly} onChange={(event) => edit({ reflection: event.target.value })} /></label>
      </>}
      {!readOnly && <button type="submit" className="primary">{copy(lang, '대회 기록 저장하기', 'Save race details')}</button>}
      {notice && <p role="status" className="note"><span>{notice}</span></p>}
    </form>
  </>
}
