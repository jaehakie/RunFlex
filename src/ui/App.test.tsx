// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'

beforeEach(() => {
  localStorage.setItem('runflex.lang', 'en')
  localStorage.setItem('runflex.workspace', JSON.stringify({ version: 1, scenarioId: 'earlier-meeting', bufferMin: 15, race: null, sessions: {} }))
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

const tab = (name: string) => within(screen.getByRole('navigation')).getByRole('button', { name })
type User = ReturnType<typeof userEvent.setup>

async function simulate(user: User) {
  await user.click(tab('More'))
  await user.click(screen.getByRole('button', { name: 'Simulate calendar changes' }))
  await screen.findByRole('group', { name: 'Scenario' })
}

describe('App', () => {
  it('explains missing race dates and accepts a runner’s short or zero recent mileage entries', async () => {
    localStorage.removeItem('runflex.workspace')
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Get started without an account' }))
    await user.click(screen.getByRole('button', { name: 'Finish a half marathon' }))
    const next = screen.getByRole('button', { name: 'Set my availability' })
    await user.click(next)
    expect(screen.getByRole('alert').textContent).toContain('Enter a race date')
    expect(document.activeElement).toBe(screen.getByLabelText('Race date'))
    const future = new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10)
    fireEvent.change(screen.getByLabelText('Race date'), { target: { value: future } })
    await user.type(screen.getByLabelText('Longest run in the last 30 days (minutes, optional)'), '0')
    await user.type(screen.getByLabelText('Usual easy run (minutes, optional)'), '15')
    await user.click(next)
    expect(screen.getByRole('heading', { name: 'When is it easiest to run?' })).toBeTruthy()
  })

  it('previews a guest’s own plan before saving it and restores it after reload', async () => {
    localStorage.removeItem('runflex.workspace')
    const user = userEvent.setup()
    const app = render(<App />)
    await user.click(screen.getByRole('button', { name: 'Sign in to get started' }))
    expect(screen.getByRole('button', { name: 'Open RunFlex account' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Continue as a guest' }))
    await user.click(screen.getByRole('button', { name: 'Running regularly' }))
    await user.click(screen.getByRole('button', { name: 'Set my availability' }))
    await user.click(screen.getByRole('button', { name: 'Evening' }))
    await user.click(screen.getByRole('button', { name: '2 per week' }))
    await user.selectOptions(screen.getByRole('combobox'), '20')
    await user.click(screen.getByRole('button', { name: 'Review calendar options' }))
    await user.click(screen.getByRole('button', { name: 'Preview without connecting' }))
    expect(screen.getByText(/· Evening$/)).toBeTruthy()
    expect(screen.getByText(/20 min$/)).toBeTruthy()
    expect(screen.getAllByText('Easy run')).toHaveLength(2)
    expect(JSON.parse(localStorage.getItem('runflex.workspace')!).personalId).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Confirm plan and go to Today' }))
    expect(screen.getByRole('navigation')).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('runflex.workspace')!).personalId).toMatch(/^personal-/)
    app.unmount()
    render(<App />)
    expect(screen.getByRole('navigation')).toBeTruthy()
    expect(screen.getByText('Run consistently')).toBeTruthy()
    await user.click(tab('Week'))
    expect(screen.getAllByText(/17:30 Easy run · 30 min/)).toHaveLength(2)
  })

  it('opens on the daily briefing for the long run', () => {
    render(<App />)
    expect(screen.getByText('Daegu Marathon in 71 days')).toBeTruthy()
    const today = screen.getByRole('region', { name: 'Today' })
    expect(within(today).getByText('Long run')).toBeTruthy()
    expect(within(today).getByText('Get ready at 15:25 · Finish by 17:20')).toBeTruthy()
    expect(within(today).getByText(/^About [\d.]+ km · [\d:]+–[\d:]+ \/km$/)).toBeTruthy()
  })

  it('reacts to a calendar change, asks about tentative time, and applies after approval', async () => {
    const user = userEvent.setup()
    render(<App />)

    await simulate(user)
    await user.click(screen.getByRole('button', { name: 'Play next change' }))
    expect(screen.getByRole('status').textContent).toContain('Your calendar changed')

    await user.click(tab('Coach'))
    const proposal = screen.getByRole('region', { name: 'Suggested update' })
    // The long run's new time shows on its change row and on both race prep tasks it carries.
    expect(within(proposal).getAllByText(/Sun 13 Dec 15:30 · 100 min/)).toHaveLength(3)
    expect(within(proposal).getByText(/Sat 12 Dec 14:25 · 25 min/)).toBeTruthy()

    const apply = within(proposal).getByRole('button', { name: 'Use this plan' }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)

    await user.click(within(proposal).getByRole('button', { name: 'Not happening, I’m free' }))
    await user.click(within(screen.getByRole('region', { name: 'Suggested update' })).getByRole('button', { name: 'Use this plan' }))

    expect(screen.queryByRole('region', { name: 'Suggested update' })).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Plan updated')
    const today = screen.getByRole('region', { name: 'Today' })
    expect(within(today).getByText('Easy run')).toBeTruthy()
  })

  it('keeps the plan when the suggestion is dismissed and offers to review it', async () => {
    const user = userEvent.setup()
    render(<App />)
    await simulate(user)
    await user.click(screen.getByRole('button', { name: 'Play next change' }))
    await user.click(tab('Coach'))
    await user.click(screen.getByRole('button', { name: 'Keep current plan' }))

    expect(screen.getByText(/now overlaps “Capstone team meeting”/)).toBeTruthy()
    await user.click(tab('Week'))
    expect(screen.getByText('Conflict with Capstone team meeting')).toBeTruthy()
    expect(screen.getByText('15:30 Long run · 100 min')).toBeTruthy()
    await user.click(tab('Today'))
    await user.click(screen.getByRole('button', { name: 'Review suggestion' }))
    expect(screen.getByRole('region', { name: 'Suggested update' })).toBeTruthy()
  })

  it('switches to Korean without losing an edited proposal or its answer', async () => {
    const user = userEvent.setup()
    render(<App />)
    await simulate(user)
    await user.click(screen.getByRole('button', { name: 'Play next change' }))
    await user.click(tab('Coach'))
    const longRun = screen.getByRole('region', { name: 'Suggested update' }).querySelector('.change-move')!
    await user.click(within(longRun as HTMLElement).getByRole('button', { name: 'Edit time or length' }))
    await user.selectOptions(screen.getByLabelText('Minutes'), '95')
    await user.click(screen.getByRole('button', { name: 'Not happening, I’m free' }))

    // The language setting lives on the More screen.
    await user.click(tab('More'))
    await user.selectOptions(screen.getByLabelText('Language'), 'ko')
    await user.click(tab('코치'))
    expect(within(screen.getByRole('region', { name: '변경 제안' })).getAllByText(/95분/).length).toBeGreaterThan(0)
    // The editor is still open after the visit to another tab, and closing it keeps it closed.
    await user.click(screen.getByRole('button', { name: '편집한 제안 보기' }))
    expect((screen.getByRole('button', { name: '이 계획 적용하기' }) as HTMLButtonElement).disabled).toBe(false)
    await user.click(tab('더보기'))
    await user.click(tab('코치'))
    expect(screen.queryByRole('button', { name: '편집한 제안 보기' })).toBeNull()
    expect(screen.queryByText('이때 달릴 수 있는지 확인해요')).toBeNull()
  })

  it('does not announce an unchanged proposal again', async () => {
    const user = userEvent.setup()
    render(<App />)
    await simulate(user)
    const play = screen.getByRole('button', { name: 'Play next change' })
    await user.click(screen.getByRole('radio', { name: /Exam week/ }))
    await user.click(play)
    expect(screen.getByRole('status')).toBeTruthy()
    await user.click(play)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('edits a translated local time on the same plan day and rejects a time on another plan day', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => new Response(JSON.stringify(
      String(path).startsWith('/api/travel/places')
        ? { places: [{ id: 'new-york', name: 'New York', region: '', point: [40.7, -74], zone: 'America/New_York' }] }
        : { calendarConnected: false, calendarConfigured: false, aiConfigured: false },
    )))
    const user = userEvent.setup()
    render(<App />)
    await simulate(user)
    await user.click(screen.getByRole('button', { name: 'Play next change' }))
    await user.click(tab('Travel'))
    await user.type(screen.getByRole('searchbox', { name: 'City, district, hotel or sight' }), 'New York')
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await user.click(await screen.findByRole('button', { name: 'New York' }))
    await user.click(screen.getByRole('button', { name: 'Training while traveling' }))
    const proposal = screen.getByRole('region', { name: 'Suggested update' })
    const longRun = proposal.querySelector<HTMLElement>('.change-move')!
    await user.click(within(longRun).getByRole('button', { name: 'Edit time or length' }))
    const editor = screen.getByLabelText(/^Start/) as HTMLInputElement
    expect(editor.value).toBe('01:30')

    fireEvent.change(editor, { target: { value: '22:00' } })
    expect(editor.getAttribute('aria-invalid')).toBe('true')
    const review = screen.getByRole('button', { name: 'Review edited proposal' }) as HTMLButtonElement
    expect(review.disabled).toBe(true)

    fireEvent.change(editor, { target: { value: '02:00' } })
    expect(editor.getAttribute('aria-invalid')).toBe('false')
    await user.click(review)
    expect(within(proposal).getAllByText(/Sun 13 Dec 02:00 · 100 min/)).toHaveLength(3)
    expect((within(proposal).getByRole('button', { name: 'Use this plan' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('restores a recorded workout, its draft, and the accepted change when the app reopens', async () => {
    const user = userEvent.setup()
    const first = render(<App />)
    await simulate(user)
    await user.click(screen.getByRole('radio', { name: /Workout check-in/ }))
    await user.click(tab('Today'))
    await user.click(screen.getByRole('button', { name: 'Log a workout' }))
    fireEvent.change(screen.getByRole('slider', { name: /Effort \(1–10\)/ }), { target: { value: '9' } })
    await user.type(screen.getByLabelText('Optional note'), 'Felt harder than usual')
    await user.click(screen.getByRole('button', { name: 'Save workout' }))
    expect(screen.getByRole('status').textContent).toContain('recovery suggestion')
    first.unmount()

    const reopened = render(<App />)
    await user.click(tab('Coach'))
    expect(screen.getByRole('region', { name: 'Suggested update' }).textContent).toContain('Recovery run')
    await user.click(tab('Week'))
    expect(screen.getByText('18:30 Intervals · 45 min')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'History and goals' }))
    const history = screen.getByRole('region', { name: 'Workout history' })
    expect(within(history).getByText('Felt harder than usual')).toBeTruthy()
    expect(within(history).getByText('40 min · Effort 9/10')).toBeTruthy()
    await user.click(tab('Coach'))
    await user.click(screen.getByRole('button', { name: 'Use this plan' }))
    reopened.unmount()

    render(<App />)
    expect(screen.queryByRole('region', { name: 'Suggested update' })).toBeNull()
    await user.click(tab('Week'))
    expect(screen.getByText('18:30 Recovery run · 30 min')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'History and goals' }))
    expect(within(screen.getByRole('region', { name: 'Workout history' })).getByText('Felt harder than usual')).toBeTruthy()
  })

  it('restores the race goal and task results across scenario switches and a reload', async () => {
    const user = userEvent.setup()
    const first = render(<App />)
    await user.click(tab('More'))
    await user.click(screen.getByRole('button', { name: 'History and goals' }))
    const race = screen.getByLabelText('Race name')
    await user.clear(race)
    await user.type(race, 'Campus Half Marathon')
    await user.click(screen.getByRole('button', { name: 'Save race goal' }))
    await user.click(tab('Today'))
    await user.click(screen.getByRole('button', { name: 'Log a workout' }))
    fireEvent.change(screen.getByRole('slider', { name: /Effort \(1–10\)/ }), { target: { value: '4' } })
    await user.selectOptions(screen.getByLabelText('Fueling rehearsal'), 'done')
    await user.click(screen.getByRole('button', { name: 'Save workout' }))
    await simulate(user)
    await user.click(screen.getByRole('radio', { name: /Workout check-in/ }))
    await user.click(tab('Today'))
    expect(screen.getByText('Campus Half Marathon in 74 days')).toBeTruthy()
    await simulate(user)
    await user.click(screen.getByRole('radio', { name: /Meeting moved earlier/ }))
    first.unmount()

    render(<App />)
    expect(screen.getByText('Campus Half Marathon in 71 days')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Race preparation' }))
    const tasks = screen.getByRole('region', { name: 'Race preparation' })
    expect(within(tasks).getByText('Completed')).toBeTruthy()
    expect(within(tasks).getByText('Run done. How did this go?')).toBeTruthy()
  })
})
