import { FileUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { AppState } from '../../core/engine'
import { localDate } from '../../core/time'
import type { Workout } from '../../core/types'
import { parseWorkoutFile, WORKOUT_FILE_MAX_BYTES, type ImportedActivity } from '../../data/workoutFile'
import type { Ui } from '../App'
import { fmtDay, fmtTime } from '../text/i18n'

function candidates(activity: ImportedActivity, states: AppState[], now: number): { id: string; state: AppState; workout: Workout }[] {
  return states.flatMap((state) => state.plan.workouts.flatMap((workout) => {
    const day = state.scenario.days.find(({ id }) => id === workout.dayId)
    return workout.status !== 'planned' || workout.start === null || workout.start > now || !day ||
      localDate(activity.start, day.zone) !== day.id ? [] : [{ id: `${state.scenario.id}:${workout.id}`, state, workout }]
  }))
}

export function WorkoutFileImport({ ui }: { ui: Ui }) {
  const { state, lang, t } = ui
  const ko = lang === 'ko'
  const zone = state.scenario.profile.homeZone
  const [rows, setRows] = useState<ImportedActivity[]>([])
  const [activityId, setActivityId] = useState<number>()
  const [workoutId, setWorkoutId] = useState('')
  const [effort, setEffort] = useState('')
  const [status, setStatus] = useState<'reading' | 'failed' | 'empty' | 'saved'>()
  const request = useRef(0)
  useEffect(() => () => { request.current++ }, [])

  const archive = rows.length ? ui.previousWeek() : undefined
  const states = state.scenario.source ? (archive ? [state, archive] : [state]) : []
  const activity = rows.find((row) => row.start === activityId)
  const used = activity !== undefined && ui.history().some(({ log }) => log.fileImport?.provider === 'garmin-tcx' && log.fileImport.start === activity.start)
  const matches = !used && activity && activity.start <= state.now ? candidates(activity, states, state.now) : []
  const target = matches.find((candidate) => candidate.id === workoutId)
  const short = activity && target && activity.minutes < target.workout.durationMin

  return <section className="card manual-calendar" aria-labelledby="workout-upload-title">
    <div className="section-heading"><div className="section-icon sage"><FileUp size={20} aria-hidden="true" /></div>
      <h2 id="workout-upload-title">{ko ? 'Garmin 러닝 기록 가져오기' : 'Import a Garmin running activity'}</h2></div>
    <p className="muted small">{ko ? 'Garmin Connect에서 내보낸 .tcx 파일을 열고 같은 날의 운동에 연결해요.'
      : 'Open a .tcx export from Garmin Connect and link the activity to a workout on the same day.'}</p>
    <label className="field manual-calendar-file"><span>{ko ? '운동 기록 파일 선택' : 'Choose an activity file'}</span>
      <input type="file" accept=".tcx,application/vnd.garmin.tcx+xml,application/xml,text/xml" onChange={async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        const current = ++request.current
        setStatus('reading')
        setRows([])
        setWorkoutId('')
        setEffort('')
        setActivityId(undefined)
        try {
          if (file.size > WORKOUT_FILE_MAX_BYTES) throw new Error('invalid-file')
          const imported = parseWorkoutFile(await file.text())
          if (current !== request.current) return
          setRows(imported)
          setActivityId(imported[0]?.start)
          setStatus(imported.length ? undefined : 'empty')
        } catch { if (current === request.current) setStatus('failed') }
      }} />
    </label>
    {status === 'reading' && <p role="status">{ko ? '러닝 파일을 읽고 있어요.' : 'Reading running activities…'}</p>}
    {status === 'empty' && <p role="status">{ko ? '파일에서 가져올 수 있는 러닝 활동이 없어요.' : 'There are no supported running activities in this file.'}</p>}
    {status === 'failed' && <p className="alert" role="alert">{ko ? '파일을 읽지 못했어요. 10MB 이하의 .tcx 파일을 선택해 주세요.' : 'Could not read the file. Choose a .tcx file up to 10 MB.'}</p>}
    {status === 'saved' && <p role="status">{ko ? '선택한 운동에 파일 기록을 연결했어요.' : 'Linked the activity to the selected workout.'}</p>}
    {activity && <form className="checkin-form" onSubmit={(event) => {
      event.preventDefault()
      if (!target || !effort) return
      ui.dispatch({ type: 'import-workout-file', scenarioId: target.state.scenario.id, workoutId: target.workout.id,
        start: activity.start, minutes: activity.minutes, effort: Number(effort) })
      setRows([])
      setActivityId(undefined)
      setStatus('saved')
    }}>
      <label className="field"><span>{ko ? '가져올 러닝' : 'Running activity'}</span>
        <select value={activity.start} onChange={(event) => { setActivityId(Number(event.target.value)); setWorkoutId(''); setEffort('') }}>
          {rows.map((row) => <option key={row.start} value={row.start}>{fmtDay(localDate(row.start, zone), lang)} {fmtTime(row.start, zone)} · {t.min(row.minutes)}</option>)}
        </select>
      </label>
      <p className="muted small">{t.min(activity.minutes)}{activity.kilometers !== null && ` · ${activity.kilometers.toFixed(2)} km`}</p>
      {used ? <p role="status">{ko ? '이미 가져온 활동이에요.' : 'This activity has already been imported.'}</p>
        : !matches.length ? <p role="status">{ko ? '이 날짜의 미기록 확정 운동이 없어요. 지난주 또는 이번 주의 운동을 확인해 주세요.'
          : 'There is no confirmed workout awaiting a check-in on this date. Check last week or this week.'}</p> : <>
          <label className="field"><span>{ko ? '연결할 운동' : 'Workout to link'}</span>
            <select value={workoutId} required onChange={(event) => setWorkoutId(event.target.value)}>
              <option value="">{t.checkIn.choose}</option>{matches.map(({ id, workout }) => <option key={id} value={id}>
                {t.workout[workout.type]} · {t.min(workout.durationMin)}</option>)}
            </select>
          </label>
          <label className="field"><span>{t.checkIn.effort}</span><input type="number" required inputMode="numeric" min={1} max={10} step={1}
            value={effort} onChange={(event) => setEffort(event.target.value)} /></label>
          {target && <p className="muted small">{ko ? '기록할 결과' : 'Result to save'} · {t.checkIn.outcome[short ? 'shortened' : 'completed']}</p>}
        </>}
      <div className="actions"><button type="submit" className="primary" disabled={!target || !effort}>{ko ? '확인하고 기록 저장' : 'Confirm and save activity'}</button>
        <button type="button" onClick={() => { setRows([]); setActivityId(undefined) }}>{ko ? '미리보기 닫기' : 'Close preview'}</button></div>
    </form>}
  </section>
}
