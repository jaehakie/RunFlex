// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from './App'

beforeEach(() => {
  localStorage.setItem('runflex.lang', 'en')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name })

describe('App', () => {
  it('opens on the daily briefing for the long run', () => {
    render(<App />)
    expect(screen.getByText('Daegu Marathon in 71 days')).toBeTruthy()
    const today = screen.getByRole('region', { name: 'Today' })
    expect(within(today).getByText('Long run')).toBeTruthy()
    expect(within(today).getByText(/You are free 14:20–17:30/)).toBeTruthy()
  })

  it('reacts to a calendar change, asks about tentative time, and applies after approval', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(tab('Simulate'))
    await user.click(screen.getByRole('button', { name: 'Play next change' }))
    expect(screen.getByRole('status').textContent).toContain('Your calendar changed')

    await user.click(tab('Today'))
    const proposal = screen.getByRole('region', { name: 'Suggested update' })
    // The long run's new time shows on its change row and on both race prep tasks it carries.
    expect(within(proposal).getAllByText(/Sun 13 Dec 15:30 · 100 min/)).toHaveLength(3)
    expect(within(proposal).getByText(/Sat 12 Dec 14:25 · 25 min/)).toBeTruthy()

    const apply = within(proposal).getByRole('button', { name: 'Apply' }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)

    await user.click(within(proposal).getByRole('button', { name: 'Not happening, I’m free' }))
    await user.click(within(screen.getByRole('region', { name: 'Suggested update' })).getByRole('button', { name: 'Apply' }))

    expect(screen.queryByRole('region', { name: 'Suggested update' })).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Plan updated')
    const today = screen.getByRole('region', { name: 'Today' })
    expect(within(today).getByText('Easy run')).toBeTruthy()
  })

  it('keeps the plan when the suggestion is dismissed and offers to review it', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(tab('Simulate'))
    await user.click(screen.getByRole('button', { name: 'Play next change' }))
    await user.click(tab('Today'))
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(screen.getByText(/now overlaps “Capstone team meeting”/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Review suggestion' }))
    expect(screen.getByRole('region', { name: 'Suggested update' })).toBeTruthy()
  })

  it('switches the interface to Korean', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '한국어' }))
    expect(screen.getByText('대구마라톤까지 71일')).toBeTruthy()
    expect(tab('시뮬레이션')).toBeTruthy()
  })
})
