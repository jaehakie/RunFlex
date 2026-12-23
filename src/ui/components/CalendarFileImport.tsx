import { CalendarPlus } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { addDays, localDate } from '../../core/time'
import { CALENDAR_FILE_DAYS, CALENDAR_FILE_MAX_BYTES, previewCalendarFile, type CalendarFileEntry } from '../../data/calendarFile'
import { MANUAL_EVENT_LIMIT } from '../../data/manualCalendar'
import type { Ui } from '../App'
import { fmtDay, fmtTime } from '../text/i18n'

type Preview = Awaited<ReturnType<typeof previewCalendarFile>>

/** The Android calendar bridge writes these two fixed names in place of event titles. */
const BRIDGE_SUMMARY = new Map([['Busy time block', '바쁜 시간'], ['Tentative time block', '미정 시간']])

export function CalendarFileImport({ ui }: { ui: Ui }) {
  const { state, lang, dispatch } = ui
  const ko = lang === 'ko'
  const [preview, setPreview] = useState<Preview>()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [feedback, setFeedback] = useState<'loading' | 'reading-failed' | 'imported' | 'cleared'>()
  const [clear, confirmClear] = useState(false)
  const request = useRef(0)
  const zone = state.scenario.source ? state.scenario.profile.homeZone : Intl.DateTimeFormat().resolvedOptions().timeZone
  const now = state.scenario.source ? state.now : Date.now()
  const saved = ui.manualEvents ?? []
  const existing = new Set(saved.filter((event) => event.end > now).map((event) => event.id))
  const total = new Set([...existing, ...selected]).size
  const tooMany = total > MANUAL_EVENT_LIMIT
  useEffect(() => () => { request.current++ }, [])

  async function read(event: ChangeEvent<HTMLInputElement>) {
    const current = ++request.current
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPreview(undefined)
    setSelected(new Set())
    setFeedback('loading')
    try {
      if (file.size > CALENDAR_FILE_MAX_BYTES) throw new Error('invalid-file')
      const parsed = await previewCalendarFile(await file.text(), now, zone)
      if (current !== request.current) return
      setPreview(parsed)
      setFeedback(undefined)
    } catch {
      if (current === request.current) setFeedback('reading-failed')
    }
  }

  function timeLabel({ event, allDay, previewZone }: CalendarFileEntry) {
    const start = localDate(event.start, previewZone)
    const end = localDate(event.end, previewZone)
    if (allDay) {
      const last = addDays(end, -1)
      return `${fmtDay(start, lang)}${start !== last ? ` – ${fmtDay(last, lang)}` : ''} · ${ko ? '종일' : 'All day'}`
    }
    return `${fmtDay(start, lang)} ${fmtTime(event.start, previewZone)} – ${end === start ? '' : `${fmtDay(end, lang)} `}${fmtTime(event.end, previewZone)} · ${previewZone}`
  }

  return <section className="card manual-calendar" aria-labelledby="file-import-title">
    <div className="section-heading"><div className="section-icon sage"><CalendarPlus size={20} aria-hidden="true" /></div>
      <h2 id="file-import-title">{ko ? '캘린더 파일 가져오기' : 'Import a calendar file'}</h2></div>
    <p className="muted small">{ko ? `.ics 파일에서 앞으로 ${CALENDAR_FILE_DAYS}일의 일정을 미리 보고 필요한 시간만 가져올 수 있어요.`
      : `Preview the next ${CALENDAR_FILE_DAYS} days in an .ics file and import the times you choose.`}</p>
    <label className="field manual-calendar-file">
      <span>{ko ? '캘린더 파일 선택' : 'Choose a calendar file'}</span>
      <input type="file" accept=".ics,text/calendar" onChange={(event) => { void read(event) }} />
    </label>
    {feedback === 'loading' && <p role="status">{ko ? '파일에서 일정을 읽고 있어요.' : 'Reading calendar events…'}</p>}
    {feedback === 'reading-failed' && <p className="alert" role="alert">{ko ? '파일을 읽지 못했어요. 1MB 이하의 .ics 파일을 다시 선택해 주세요.' : 'Could not read this file. Choose an .ics file up to 1 MB.'}</p>}
    {feedback === 'imported' && <p role="status">{ko ? '선택한 일정 시간을 가져왔어요. 운동에 영향이 있으면 변경안에서 확인할 수 있어요.' : 'Imported the selected time blocks. Review any workout changes in Coach.'}</p>}
    {feedback === 'cleared' && <p role="status">{ko ? '파일에서 가져온 일정을 삭제했어요.' : 'Removed the imported calendar events.'}</p>}
    {preview && <>
      {preview.entries.length ? <fieldset className="checkin-tasks">
        <legend>{ko ? '가져올 일정' : 'Events to import'}</legend>
        <p className="muted small">{ko ? '저장된 계획에는 선택한 시간과 상태만 반영해요.' : 'Your plan uses the selected times and availability status.'}</p>
        <ul className="plain manual-calendar-events">
          {preview.entries.map((row) => <li key={row.event.id}>
            <label className="prep-choice">
              <input type="checkbox" checked={selected.has(row.event.id)} onChange={(event) => {
                const next = new Set(selected)
                if (event.target.checked) next.add(row.event.id)
                else next.delete(row.event.id)
                setSelected(next)
              }} />
              <span><strong>{(ko && BRIDGE_SUMMARY.get(row.summary)) || row.summary || row.event.title[lang]}</strong><small>{timeLabel(row)}</small>
                {existing.has(row.event.id) && <small>{ko ? '가져온 일정' : 'Already imported'}</small>}</span>
            </label>
          </li>)}
        </ul>
      </fieldset> : <p>{ko ? '이 기간에 가져올 일정이 없어요.' : 'There are no events to import for this period.'}</p>}
      {preview.skipped > 0 && <p className="muted small">{ko ? `지원하지 않는 내용이나 읽을 수 없는 일정 ${preview.skipped}개를 건너뛰었어요.`
        : `Skipped ${preview.skipped} unsupported or unreadable entries.`}</p>}
      {preview.truncated && <p role="status">{ko ? '반복 일정이나 일정 수 한도에 도달했어요. 더 짧은 기간의 파일을 가져올 수 있어요.'
        : 'This file exceeds the event or recurrence limit. Try exporting a shorter period.'}</p>}
      {tooMany && <p className="alert" role="alert">{ko ? `일정을 ${MANUAL_EVENT_LIMIT}개까지 저장할 수 있어요.` : `You can store up to ${MANUAL_EVENT_LIMIT} events.`}</p>}
      <div className="actions">
        {preview.entries.length > 0 && <button type="button" className="primary" disabled={!selected.size || tooMany} onClick={() => {
          dispatch({ type: 'import-calendar-file', events: preview.entries.filter(({ event }) => selected.has(event.id)).map(({ event }) => event) })
          setPreview(undefined)
          setSelected(new Set())
          setFeedback('imported')
        }}>{ko ? `${selected.size}개 가져오기` : `Import ${selected.size} selected`}</button>}
        <button type="button" onClick={() => { setPreview(undefined); setSelected(new Set()) }}>{ko ? '미리보기 닫기' : 'Close preview'}</button>
      </div>
    </>}
    {saved.length > 0 && <div className="manual-calendar-saved">
      <p>{ko ? `수동 가져오기 · ${saved.length}개 일정` : `Manual import · ${saved.length} events`}</p>
      {clear ? <div role="group" aria-label={ko ? '가져온 일정 삭제 확인' : 'Confirm removing imported events'}>
        <p className="muted small">{ko ? '이 계획에 파일로 가져온 모든 일정 시간을 삭제할까요?' : 'Remove all time blocks imported from files into this plan?'}</p>
        <div className="actions"><button type="button" onClick={() => { dispatch({ type: 'clear-calendar-file' }); confirmClear(false); setFeedback('cleared') }}>
          {ko ? '모두 삭제' : 'Remove all'}</button><button type="button" onClick={() => confirmClear(false)}>{ko ? '취소' : 'Cancel'}</button></div>
      </div> : <button type="button" className="link" onClick={() => confirmClear(true)}>{ko ? '가져온 일정 삭제' : 'Remove imported events'}</button>}
    </div>}
  </section>
}
