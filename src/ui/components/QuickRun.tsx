import { ArrowRight, CalendarX, Clock3 } from 'lucide-react'
import { useState } from 'react'
import { contextOf, reduce } from '../../core/engine'
import { minimumRunMin } from '../../core/rules'
import { MAKE_UP_MIN, missedMinutes, quickOptions, type QuickAdvice, type QuickOption } from '../../core/quickOptions'
import { MAX_QUICK_MIN } from '../../core/runnerProposal'
import { todayIndex } from '../../core/slots'
import { formatHM, MIN } from '../../core/time'
import { isHard, structureOf } from '../../core/workouts'
import { estimateKm, mainEffort, paceRange } from '../../data/paceGuide'
import type { Ui } from '../App'
import { zoneOfDay } from '../text/describe'
import { fmtDay, fmtTime, objectParticle, pick, subjectParticle } from '../text/i18n'
import { DEFAULT_PACE_SEC, fmtPace } from '../state/runnerPrefs'
import { Note } from './ScreenLayout'

const optionKey = (option: QuickOption) => `${option.kind}:${option.workout.id}:${option.choice.workoutType}:${option.choice.durationMin}`

export function QuickRun({ ui }: { ui: Ui }) {
  const { state, lang, t, dispatch, navigate } = ui
  const ko = lang === 'ko'
  const [preset, setPreset] = useState<number | 'custom' | null>(null)
  const [custom, setCustom] = useState('')
  const [picked, setPicked] = useState('')
  const [retry, setRetry] = useState(false)
  const buffer = state.settings.bufferMin
  const profile = contextOf(state).profile
  const paceSec = ui.prefs.paceSec ?? DEFAULT_PACE_SEC
  const available = preset === 'custom' ? Number(custom) : preset ?? 0
  const valid = Number.isInteger(available) && available >= 1 && available <= MAX_QUICK_MIN
  const clock = () => state.scenario.source ? Math.max(state.now, Date.now()) : state.now
  const windowFrom = (start: number) => ({ start, end: start + available * MIN })
  const advice: QuickAdvice | null = valid ? quickOptions(state, windowFrom(clock())) : null
  const options = advice?.options ?? []
  const chosen = options.find((option) => optionKey(option) === picked) ?? options[0]
  const first = Math.ceil((minimumRunMin(profile, 'easy') + buffer) / 10) * 10
  const presets = [first, first + 20, first + 50]

  function choose(value: number | 'custom') {
    setPreset(value)
    setPicked('')
    setRetry(false)
  }

  function go(option: QuickOption) {
    const action = { type: 'quick-run' as const, window: windowFrom(clock()), moveId: option.moveId, choice: option.choice }
    if (reduce(state, action) === state) { setRetry(true); return }
    dispatch(action)
    navigate('coach')
  }

  const zone = (option: QuickOption) => ui.destination?.zone ?? zoneOfDay(state, option.workout.dayId!)
  const label = (option: QuickOption) => {
    const from = option.from
    switch (option.kind) {
      case 'planned': return ko ? '오늘 계획 그대로' : 'Today’s run as planned'
      case 'shorter': return ko ? '시간에 맞춰 줄이기' : 'Shortened to fit'
      case 'gentler': return ko ? '강도 낮추기' : 'An easier run instead'
      case 'pull': return ko ? `${fmtDay(from!.dayId!, lang)} 운동 당기기` : `Bring forward ${fmtDay(from!.dayId!, lang)}`
      case 'extra': return (advice?.missedMin ?? 0) >= MAKE_UP_MIN ? (ko ? '못 달린 만큼 보충' : 'Make up missed running') : (ko ? '가볍게 추가' : 'One more easy run')
      case 'extra-short': return ko ? '짧게 추가' : 'A shorter extra run'
    }
  }

  function why(option: QuickOption): string {
    const { kind, from, workout } = option
    const name = t.workout[workout.type]
    const length = t.min(workout.durationMin)
    if (kind === 'planned') return ko ? '오늘 계획한 운동을 지금 시간으로 옮겨요.' : 'Moves the run you planned for today into this time.'
    if (kind === 'pull') return ko ? `${fmtDay(from!.dayId!, lang)}에 계획한 ${name}${objectParticle(name)} 오늘 해요. 이번 주 훈련량은 그대로예요.`
      : `You do the ${name.toLowerCase()} planned for ${fmtDay(from!.dayId!, lang)} today. Your week stays the same size.`
    if (kind === 'shorter') return ko ? `계획한 ${t.min(from!.durationMin)} 중 ${length}만 달려요.${isHard(workout.type) ? ' 운동 종류는 그대로 지켜요.' : ''}`
      : `You run ${length} of the planned ${t.min(from!.durationMin)}.${isHard(workout.type) ? ' The kind of session stays the same.' : ''}`
    if (kind === 'gentler') {
      if (advice?.recovering) return ko ? '최근 운동이 힘들었던 만큼 강도를 낮춰요.' : 'Your last run was hard, so this one is gentler.'
      if (options.some((entry) => entry.kind === 'planned')) return ko ? '몸이 무거운 날이라면 강도를 낮춰 편하게 달려요.' : 'If you feel heavy today, run easy instead.'
      const planned = t.workout[from!.type]
      return ko ? `${planned} ${t.min(from!.durationMin)}${subjectParticle(t.min(from!.durationMin))} 이 시간에 들어가지 않아 편하게 달려요.`
        : `The ${t.min(from!.durationMin)} ${planned.toLowerCase()} does not fit, so you run easy instead.`
    }
    const missed = advice?.missedMin ?? 0
    const load = missed >= MAKE_UP_MIN ? (ko ? `이번 주에 못 달린 ${t.min(missed)} 가운데 ${length}을 채워요.` : `Makes up ${length} of the ${t.min(missed)} you missed this week.`)
      : (ko ? `이번 주 달리기가 ${length} 늘어요.` : `Adds ${length} to this week’s running.`)
    const near = advice?.hardNear
    const care = advice?.recovering ? (ko ? ' 최근 운동이 힘들었던 만큼 아주 편하게 달려요.' : ' Your last run was hard, so keep it very easy.')
      : near ? (ko ? ` ${near.dayId! > workout.dayId! ? '내일' : '어제'} ${t.workout[near.type]}${subjectParticle(t.workout[near.type])} 있어 편하게 달려요.`
        : ` Keep it easy: there is a ${t.workout[near.type].toLowerCase()} ${near.dayId! > workout.dayId! ? 'tomorrow' : 'yesterday'}.`) : ''
    return load + care
  }

  function guide(option: QuickOption): string {
    const { type, durationMin } = option.workout
    const steps = structureOf(type, durationMin)
    const [fast, slow] = paceRange(mainEffort(type, durationMin), paceSec)
    const pace = `${fmtPace(fast)}–${fmtPace(slow)} /km`
    const parts = steps.length > 1 ? steps.map((step) => step.reps ? t.step(step) : `${t.step(step)} ${t.min(step.minutes)}`).join(' → ') : t.effort[steps[0]!.effort]
    return `${parts} · ${steps.length > 1 ? (ko ? '본 운동 ' : 'main part ') : ''}${ko ? '약' : 'about'} ${pace}`
  }

  function blocked(found: QuickAdvice): { text: string; action?: [string, () => void] } {
    const week: [string, () => void] = [t.week.title, () => navigate('week')]
    switch (found.blocker) {
      case 'too-short': return { text: ko ? `준비·정리 ${t.min(buffer)}을 빼면 달릴 시간이 모자라요. ${t.min(found.shortestMin)}부터 추천할 수 있어요.`
        : `After ${t.min(buffer)} of preparation and cleanup there is too little time to run. Suggestions start at ${t.min(found.shortestMin)}.` }
      case 'ran-today': return { text: ko ? '오늘은 이미 달렸어요. 하루에 한 번만 달리도록 계획해요.' : 'You have already run today. The plan keeps to one run a day.', action: week }
      case 'under-way': return { text: ko ? '오늘 운동 시간이 이미 시작됐어요. 마쳤다면 기록을 남겨 주세요.' : 'Today’s run has already started. Log it once you are done.',
        action: [t.checkIn.title, () => navigate('checkin')] }
      case 'already-set': return { text: ko ? '오늘 운동이 이미 이 시간 안에 잡혀 있어요.' : 'Today’s run is already planned inside this time.',
        action: [t.today.openWorkout, () => navigate('workout-detail')] }
      case 'day-window': return { text: ko ? `운동은 ${formatHM(profile.dayWindow.startMin)}–${formatHM(profile.dayWindow.endMin)} 사이에만 잡아요.`
        : `Runs are only planned between ${formatHM(profile.dayWindow.startMin)} and ${formatHM(profile.dayWindow.endMin)}.`, action: week }
      case 'busy': return { text: found.event ? (ko ? `‘${pick(found.event.title, lang)}’ 일정과 겹쳐 달릴 틈이 없어요.` : `“${pick(found.event.title, lang)}” leaves no room to run.`)
        : (ko ? '다른 일정과 겹쳐 달릴 틈이 없어요.' : 'Your calendar leaves no room to run.'), action: week }
      case 'race': return { text: ko ? '대회 날부터는 운동을 새로 잡지 않아요.' : 'No new runs are planned from race day on.' }
      case 'week-over': return { text: ko ? '이번 주 계획이 끝났어요.' : 'This week’s plan has ended.', action: week }
      default: return { text: ko ? '지금은 훈련 규칙에 맞는 운동을 찾지 못했어요.' : 'No run fits your training rules right now.', action: week }
    }
  }

  const stop = advice?.blocker ? blocked(advice) : null
  const missed = missedMinutes(state)
  const today = state.scenario.days[todayIndex(contextOf({ ...state, now: clock() }))]?.id
  const catchUp = missed >= MAKE_UP_MIN && !state.plan.workouts.some((run) => run.dayId === today && run.status !== 'dropped')
  return <section className="card quick-card" aria-labelledby="quick-run-title">
    <div className="quick-head">
      <p className="eyebrow">{catchUp ? (ko ? `이번 주에 ${t.min(missed)}을 못 달렸어요` : `${t.min(missed)} missed this week`) : (ko ? '시간이 생겼나요?' : 'Got some time?')}</p>
      <h2 id="quick-run-title">{catchUp ? (ko ? '지금 채울 수 있어요' : 'Make it up now') : (ko ? '지금 달릴 수 있어요' : 'Run now')}</h2>
      <span className="section-icon sage" aria-hidden="true"><Clock3 size={19} strokeWidth={1.8} /></span>
    </div>
    <div className="checkin-form">
      <p className="muted small">{ko ? `준비·정리 ${t.min(buffer)}을 포함해 지금 얼마나 시간이 있나요?` : `How much time do you have now, including ${t.min(buffer)} for preparation and cleanup?`}</p>
      <div className="chips even" role="group" aria-label={ko ? '지금 가능한 시간' : 'Time available now'}>
        {([...presets, 'custom'] as const).map((value) => <button key={value} type="button" aria-pressed={preset === value}
          onClick={() => choose(value)}>{value === 'custom' ? (ko ? '직접 입력' : 'Custom') : t.min(value)}</button>)}
      </div>
      {preset === 'custom' && <label className="field">{ko ? '가능한 시간(분)' : 'Available minutes'}
        <input type="number" inputMode="numeric" min={1} max={MAX_QUICK_MIN} value={custom} onChange={(event) => { setCustom(event.target.value); setPicked(''); setRetry(false) }} />
      </label>}
      {chosen && <>
        <fieldset className="checkin-tasks">
          <legend>{options.length > 1 ? (ko ? '할 수 있는 운동' : 'Runs that fit') : (ko ? '추천 운동' : 'Suggested run')}</legend>
          {options.map((option, index) => {
            const { workout } = option
            return <label key={optionKey(option)} className="prep-choice">
              <input type="radio" name="quick-option" checked={option === chosen} onChange={() => { setPicked(optionKey(option)); setRetry(false) }} />
              <span><strong>{t.workout[workout.type]} {t.min(workout.durationMin)} · {ko ? '약' : 'about'} {estimateKm(workout.type, workout.durationMin, paceSec).toLocaleString(lang)} km</strong>{index === 0 && options.length > 1 && <em className="pill accent">{ko ? '추천' : 'Suggested'}</em>}
                <small>{label(option)} · {fmtTime(workout.start!, zone(option))}–{fmtTime(workout.start! + workout.durationMin * MIN, zone(option))}</small></span>
            </label>
          })}
        </fieldset>
        <div className="quick-reason" role="status">
          <p>{why(chosen)}</p>
          <p className="muted small">{guide(chosen)}</p>
        </div>
        <button type="button" className="primary" onClick={() => go(chosen)}>{ko ? '이 운동으로 계획 보기' : 'Review this run'}<ArrowRight size={16} aria-hidden="true" /></button>
        {retry && <p className="muted small" role="status">{ko ? '그사이 시간이 지나 다시 계산했어요. 한 번 더 골라 주세요.' : 'Time moved on, so the options were recalculated. Please choose again.'}</p>}
      </>}
      {stop && <div className="quick-reason" role="status">
        <Note icon={CalendarX} warm>{stop.text}</Note>
        {stop.action && <button type="button" className="link" onClick={stop.action[1]}>{stop.action[0]}</button>}
      </div>}
    </div>
  </section>
}
