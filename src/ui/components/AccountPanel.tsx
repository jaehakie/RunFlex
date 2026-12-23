import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Lang } from '../../core/types'
import { deviceData, type AccountData } from '../state/accountData'
import type { useAccount } from '../state/useAccount'

type Account = ReturnType<typeof useAccount>

function exportData(data: AccountData, label = 'runflex-data') {
  const records = Object.fromEntries(Object.entries(data).map(([key, value]) => {
    try { return [key, JSON.parse(value)] } catch { return [key, value] }
  }))
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, records }, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.download = `${label}.json`
  link.href = url
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function AccountPanel({ account, lang, onClose }: { account: Account; lang: Lang; onClose: () => void }) {
  const ko = lang === 'ko'
  const say = (korean: string, english: string) => ko ? korean : english
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [confirm, setConfirm] = useState<'forget' | 'delete'>()
  const [exportError, setExportError] = useState(false)
  const todayStatus = {
    idle: say('동기화를 시작할 수 있어요.', 'Ready to sync.'),
    checking: say('동기화하는 중이에요.', 'Syncing…'),
    synced: say('계정에 최신 변경을 반영했어요.', 'Your account is up to date.'),
    offline: say('오프라인이에요. 이 기기의 변경은 다시 연결되면 동기화해요.', 'Offline. Changes on this device will sync when you reconnect.'),
    expired: say('세션이 만료됐어요. 같은 계정에 로그인하면 이 기기의 변경을 동기화할 수 있어요.', 'Sign in to the same account to sync changes from this device.'),
    conflict: say('다른 기기에서도 변경했어요. 저장할 버전을 선택해 주세요.', 'Changes were made on another device. Choose which version to keep.'),
    error: say('동기화를 완료하지 못했어요. 연결을 확인하고 다시 시도해 주세요.', 'Sync could not finish. Check your connection and try again.'),
  }
  const problems: Record<string, string> = {
    'invalid-credentials': say('아이디는 영문·숫자 등 3~32자, 비밀번호는 12~128자로 입력해 주세요.', 'Use a 3–32 character username and a 12–128 character password.'),
    'incorrect-login': say('아이디 또는 비밀번호를 확인해 주세요.', 'Check your username and password.'),
    'handle-in-use': say('이미 쓰는 아이디예요. 다른 아이디를 선택해 주세요.', 'That username is in use. Choose another.'),
    'too-many-attempts': say('시도가 많아요. 잠시 뒤 다시 시도해 주세요.', 'There were too many attempts. Try again shortly.'),
    'too-large': say('계정에 저장할 데이터가 너무 커요. 이 기기에서 파일로 내보낼 수 있어요.', 'This copy is too large to sync. Export it from this device.'),
    'import-conflict': say('같은 주나 여행에 서로 다른 기록이 있어요. 이 브라우저의 게스트 기록을 파일로 보관할 수 있어요.', 'The guest copy and the account have different records for the same week or trip. You can export the guest copy.'),
    storage: say('이 기기에 데이터를 저장하지 못했어요.', 'Could not save data to this device.'),
  }
  useEffect(() => {
    const element = dialog.current
    const trigger = document.activeElement
    element?.showModal?.()
    return () => {
      if (element?.open) element.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    if (await account.authenticate(mode, String(values.get('handle') ?? ''), String(values.get('password') ?? ''))) form.reset()
  }

  function download(guest = false, backup = false) {
    try {
      const data = backup ? account.backup() : deviceData(guest ? localStorage : account.storage)
      if (data) exportData(data, backup ? 'runflex-conflict-backup' : guest ? 'runflex-guest-data' : 'runflex-data')
      setExportError(false)
    } catch { setExportError(true) }
  }

  return <dialog className="card account-panel" ref={dialog} aria-labelledby="account-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
    <div className="card-head"><h2 id="account-title">{say('RunFlex 계정과 데이터', 'RunFlex account and data')}</h2>
      <button type="button" onClick={onClose}>{say('닫기', 'Close')}</button></div>
    {account.user && <p><strong>{account.user.handle}</strong></p>}
    {account.user && <p role="status" className="muted">{todayStatus[account.status]}
      {account.updated && <>{' '}{say('마지막 저장', 'Last saved')} {new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(account.updated)}</>}
    </p>}
    {!account.user || account.status === 'expired' ? <>
      {account.configured !== false ? <form className="checkin-form" onSubmit={(event) => { void submit(event) }}>
        <div className="segmented" role="group" aria-label={say('계정 시작 방법', 'Account options')}>
          <button type="button" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>{say('로그인', 'Sign in')}</button>
          <button type="button" aria-pressed={mode === 'register'} onClick={() => setMode('register')}>{say('계정 만들기', 'Create an account')}</button>
        </div>
        <label className="field"><span>{say('아이디', 'Username')}</span>
          <input name="handle" autoComplete="username" autoCapitalize="none" defaultValue={account.user?.handle} required minLength={3} maxLength={32} /></label>
        <label className="field"><span>{say('비밀번호', 'Password')}</span>
          <input name="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={12} maxLength={128} /></label>
        {mode === 'register' && <p className="muted small">{say('계정에 목표, 계획, 운동 기록과 준비 과제, 여행 설정, 저장된 일정 시간대를 동기화해요.', 'Sync goals, plans, workout history, preparation tasks, travel settings and saved calendar time blocks.')}</p>}
        <button type="submit" className="primary" disabled={account.busy}>{mode === 'login' ? say('계정에 로그인', 'Sign in to RunFlex') : say('RunFlex 계정 만들기', 'Create RunFlex account')}</button>
      </form> : <p className="muted">{say('이 서버의 계정 저장을 사용할 수 없어요. 이 기기에는 계획과 기록을 저장할 수 있어요.', 'Account storage is unavailable on this server. You can still keep plans and records on this device.')}</p>}
    </> : null}
    {account.importRequired && <section className="checkin-form" aria-label={say('게스트 기록 가져오기', 'Import guest data')}>
      <h3>{say('이 브라우저의 게스트 기록을 가져올까요?', 'Bring in your guest records from this browser?')}</h3>
      <div className="actions"><button className="primary" type="button" onClick={() => account.decideImport(true)}>{say('게스트 기록 가져오기', 'Import guest data')}</button>
        <button type="button" onClick={() => account.decideImport(false)}>{say('계정 데이터만 사용', 'Use account data')}</button>
        <button type="button" onClick={() => download(true)}>{say('게스트 데이터 내보내기', 'Export guest data')}</button></div>
    </section>}
    {account.conflict && <div className="actions">
      <button type="button" onClick={() => { void account.sync('cloud') }} disabled={account.status === 'checking'}>{say('계정 버전 사용', 'Use account version')}</button>
      <button type="button" onClick={() => { void account.sync('device') }} disabled={account.status === 'checking'}>{say('이 기기의 버전 저장', 'Save this device’s version')}</button>
    </div>}
    <section className="checkin-form" aria-label={say('데이터 관리', 'Manage data')}>
      <h3>{say('데이터 관리', 'Manage data')}</h3>
      <p className="muted small">{say('내보내기 파일에는 이 기기의 계획, 운동 기록, 저장된 일정 시간대와 여행 설정이 들어가요.', 'The export includes the plans, workout records, saved calendar time blocks and travel settings on this device.')}</p>
      <a href={lang === 'ko' ? '/privacy.html#ko' : '/privacy.html#en'} target="_blank" rel="noreferrer">{say('데이터 처리 안내', 'How RunFlex handles data')}</a>
      <div className="actions">
        <button type="button" onClick={() => download()}>{say('데이터 내보내기 (JSON)', 'Export data (JSON)')}</button>
        {account.backup() && <button type="button" onClick={() => download(false, true)}>{say('충돌 전 기기 백업 내보내기', 'Export the previous device copy')}</button>}
        {account.user && <><button type="button" disabled={account.busy || account.status === 'checking' || account.importRequired || Boolean(account.conflict)} onClick={() => { void account.sync() }}>{say('동기화 다시 시도', 'Retry sync')}</button>
          <button type="button" disabled={account.busy} onClick={() => { void account.leave('logout') }}>{say('로그아웃', 'Sign out')}</button></>}
        <button type="button" onClick={() => setConfirm('forget')}>{say('이 기기의 기록 삭제', 'Clear records on this device')}</button>
        {account.user && <button type="button" onClick={() => setConfirm('delete')}>{say('RunFlex 계정 삭제', 'Delete RunFlex account')}</button>}
      </div>
      {confirm && <form className="checkin-form" onSubmit={async (event) => {
        event.preventDefault()
        const values = new FormData(event.currentTarget)
        if (await account.leave(confirm, String(values.get('confirm-password') ?? ''))) setConfirm(undefined)
      }}>
        <p>{confirm === 'delete' ? say('서버의 계정과 동기화 기록, 모든 로그인 세션을 삭제해요. 필요하면 먼저 파일로 내보내세요.', 'Delete this account, its cloud records and all sessions. Export first if needed.')
          : account.user ? say('이 기기의 계정 사본을 지우고 로그아웃해요. 다시 로그인하면 서버에 저장된 기록을 불러올 수 있어요.', 'Sign out and erase this device’s copy. Sign in again to retrieve cloud records.')
            : say('이 브라우저에 저장된 게스트 계획과 운동 기록, 여행을 삭제해요.', 'Erase guest plans, workout records and trips from this browser.')}</p>
        {confirm === 'delete' && <label className="field"><span>{say('삭제 확인용 비밀번호', 'Password to confirm deletion')}</span>
          <input name="confirm-password" autoComplete="current-password" type="password" minLength={12} required /></label>}
        <div className="actions"><button type="submit" disabled={account.busy}>{say('삭제 확인', 'Confirm deletion')}</button>
          <button type="button" onClick={() => setConfirm(undefined)}>{say('취소', 'Cancel')}</button></div>
      </form>}
    </section>
    {exportError && <p className="alert" role="alert">{say('파일을 내보내지 못했어요.', 'Could not export the file.')}</p>}
    {account.problem && <p className="alert" role="alert">{problems[account.problem] ?? say('요청을 완료하지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'The request could not finish. Try again shortly.')}</p>}
  </dialog>
}
