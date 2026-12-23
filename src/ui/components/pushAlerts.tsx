import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { AppState } from '../../core/engine'
import { formatHM, parseHM } from '../../core/time'
import type { Lang } from '../../core/types'
import { bufferSplit } from '../../core/workouts'

interface Preferences {
  proposal: boolean
  workout: boolean
  quiet: boolean
  start: number
  end: number
  zone: string
}

interface SavedPush { device: string; enabled: boolean; preferences: Preferences }
const MIN = 60_000
const REMIND_BEFORE_PREP_MIN = 20
const keyOf = (id: string) => `runflex.push.${id}`

function savedFor(id?: string): SavedPush | null {
  if (!id) return null
  try { return JSON.parse(localStorage.getItem(keyOf(id)) ?? 'null') as SavedPush | null } catch { return null }
}

async function pushRequest<T>(method: string, payload?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/account/push', { method, cache: 'no-store', signal: signal ?? AbortSignal.timeout(7000),
    headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload) })
  if (!response.ok) throw new Error('Could not update notifications')
  return response.json()
}

async function worker() {
  const registered = await navigator.serviceWorker.getRegistration()
  if (!registered?.active) throw new Error('Install or reload the app before enabling push')
  return registered
}

async function idFor(key: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, '0')).join('')
}

function publicKey(value: string) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=')
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
}

export function usePushAlerts(accountId: string | undefined, state: AppState, lang: Lang) {
  const [saved, setSaved] = useState(() => savedFor(accountId))
  const [serverKey, setServerKey] = useState<string | null>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'permission' | 'unavailable'>()
  const task = useRef<AbortController | null>(null)
  const supported = !!(globalThis.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window)
  const zone = state.scenario.profile.homeZone
  const defaults: Preferences = { proposal: true, workout: true, quiet: false, start: 22 * 60, end: 7 * 60, zone }
  const now = Date.now()
  const proposal = state.scenario.source && state.pending ? `${state.scenario.id}|${state.pending.signature}` : undefined
  const workout = state.scenario.source ? state.plan.workouts.filter((w) => w.status === 'planned' && w.start !== null && w.start > now && w.start < now + 14 * 1440 * MIN)
    .toSorted((a, b) => a.start! - b.start!)[0] : undefined
  const workoutAt = workout?.start ?? null
  // The reminder leads the moment the runner starts getting ready, not the run itself.
  const leadMin = bufferSplit(state.settings.bufferMin).prepMin + REMIND_BEFORE_PREP_MIN
  const workoutId = workout && `${state.scenario.id}|${workout.id}|${workoutAt}|${leadMin}`

  useEffect(() => {
    if (!accountId || !supported) return
    const controller = new AbortController()
    pushRequest<{ publicKey: string | null }>('GET', undefined, controller.signal).then((options) => setServerKey(options.publicKey))
      .catch(() => { if (!controller.signal.aborted) setServerKey(null) })
    return () => controller.abort()
  }, [accountId, supported])

  async function publish(entry: SavedPush, subscription: PushSubscription, signal?: AbortSignal) {
    const timestamp = Date.now()
    const schedule = []
    if (entry.preferences.proposal && proposal) schedule.push({ kind: 'proposal', id: await idFor(proposal), due: timestamp, expires: timestamp + 1440 * MIN })
    if (entry.preferences.workout && workoutId && workoutAt !== null && workoutAt > timestamp) schedule.push({
      kind: 'workout', id: await idFor(workoutId), due: Math.max(timestamp, workoutAt - leadMin * MIN), expires: workoutAt,
    })
    await pushRequest('PUT', { accountId, device: entry.device, subscription: subscription.toJSON(),
      preferences: { ...entry.preferences, lang }, schedule }, signal)
  }

  useEffect(() => {
    if (!accountId || !serverKey || !supported || !saved?.enabled) return
    const entry = saved
    const update = async () => {
      task.current?.abort()
      const controller = new AbortController()
      task.current = controller
      try {
        const subscription = await (await worker()).pushManager.getSubscription()
        if (!subscription || Notification.permission !== 'granted') { setError('permission'); return }
        if (!controller.signal.aborted) await publish(entry, subscription, controller.signal)
      } catch { if (!controller.signal.aborted) setError('unavailable') }
    }
    void update()
    window.addEventListener('online', update)
    return () => { task.current?.abort(); window.removeEventListener('online', update) }
  }, [accountId, saved, serverKey, lang, proposal, workoutAt, workoutId, supported])

  async function enable(preferences: Preferences) {
    if (!accountId || !serverKey || busy) return false
    setBusy(true)
    setError(undefined)
    try {
      new Intl.DateTimeFormat('en', { timeZone: preferences.zone }).format()
      if (!preferences.proposal && !preferences.workout) throw new Error('No alert types selected')
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
      if (permission !== 'granted') { setError('permission'); return false }
      const registration = await worker()
      const subscription = (await registration.pushManager.getSubscription()) ?? await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: publicKey(serverKey),
      })
      const entry = { device: saved?.device ?? crypto.randomUUID().replaceAll('-', ''), enabled: true, preferences }
      await publish(entry, subscription)
      localStorage.setItem(keyOf(accountId), JSON.stringify(entry))
      setSaved(entry)
      return true
    } catch { setError('unavailable'); return false } finally { setBusy(false) }
  }

  async function disable() {
    if (!accountId || !saved || busy) return
    setBusy(true)
    setError(undefined)
    task.current?.abort()
    try {
      await pushRequest('DELETE', { accountId, device: saved.device })
      try { await (await (await worker()).pushManager.getSubscription())?.unsubscribe() } catch { /* The server removed the delivery target. */ }
      const entry = { ...saved, enabled: false }
      localStorage.setItem(keyOf(accountId), JSON.stringify(entry))
      setSaved(entry)
    } catch { setError('unavailable') } finally { setBusy(false) }
  }

  return { accountId, available: Boolean(serverKey && supported), enabled: Boolean(saved?.enabled), settings: saved?.preferences ?? defaults, busy, error, enable, disable }
}

export function PushSettings({ push, lang, openAccount }: { push: ReturnType<typeof usePushAlerts>; lang: Lang; openAccount: () => void }) {
  const say = (ko: string, en: string) => lang === 'ko' ? ko : en
  const [settings, setSettings] = useState(push.settings)
  const [updated, setUpdated] = useState(false)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void push.enable(settings).then(setUpdated)
  }
  return <section className="card" aria-labelledby="push-title">
    <h2 id="push-title">{say('이 기기의 푸시 알림', 'Push alerts on this device')}</h2>
    {!push.accountId ? <><p>{say('로그인하면 알림을 받을 시간과 종류를 선택할 수 있어요.', 'Sign in to choose when and which alerts to receive.')}</p>
      <button type="button" className="link" onClick={openAccount}>{say('RunFlex 계정 열기', 'Open RunFlex account')}</button></>
      : push.available && <form className="checkin-form" onSubmit={submit}>
        <label className="prep-choice"><input type="checkbox" checked={settings.proposal} onChange={(e) => setSettings({ ...settings, proposal: e.target.checked })}/>
          {say('새 변경안이 생기면 알림', 'New plan proposals')}</label>
        <label className="prep-choice"><input type="checkbox" checked={settings.workout} onChange={(e) => setSettings({ ...settings, workout: e.target.checked })}/>
          {say(`운동 준비를 시작하기 ${REMIND_BEFORE_PREP_MIN}분 전 알림`, `${REMIND_BEFORE_PREP_MIN} minutes before I start getting ready for a run`)}</label>
        <label className="prep-choice"><input type="checkbox" checked={settings.quiet} onChange={(e) => setSettings({ ...settings, quiet: e.target.checked })}/>
          {say('조용한 시간 사용', 'Use quiet hours')}</label>
        {settings.quiet && <div className="actions">
          <label className="field">{say('시작', 'From')}<input type="time" required value={formatHM(settings.start)} onChange={(e) => setSettings({ ...settings, start: parseHM(e.target.value) || 0 })} /></label>
          <label className="field">{say('종료', 'To')}<input type="time" required value={formatHM(settings.end)} onChange={(e) => setSettings({ ...settings, end: parseHM(e.target.value) || 0 })} /></label>
          <label className="field">{say('시간대', 'Time zone')}<input required value={settings.zone} onChange={(e) => setSettings({ ...settings, zone: e.target.value })} /></label>
        </div>}
        <button type="submit" className="primary" disabled={push.busy || (!settings.proposal && !settings.workout)}>{push.enabled ? say('수신 설정 저장', 'Save alert preferences') : say('푸시 알림 받기', 'Enable push alerts')}</button>
      </form>}
    {push.accountId && !push.available && <p className="muted">{say('이 브라우저 또는 서버에서 푸시를 사용할 수 없어요.', 'Push is unavailable in this browser or on this server.')}</p>}
    {push.enabled && <button type="button" disabled={push.busy} onClick={() => { setUpdated(false); void push.disable() }}>{say('이 기기의 푸시 끄기', 'Turn off push on this device')}</button>}
    {updated && <p role="status">{say('알림 설정을 저장했어요.', 'Alert preferences saved.')}</p>}
    {push.error && <p role="alert" className="alert">{push.error === 'permission' ? say('브라우저에서 알림 권한을 확인해 주세요.', 'Check notification permission in your browser.')
      : say('알림을 설정하지 못했어요. 연결과 앱 설치 상태를 확인한 뒤 다시 시도해 주세요.', 'Check your connection and app installation, then try again.')}</p>}
  </section>
}
