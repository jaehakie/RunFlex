export const WORKOUT_FILE_MAX_BYTES = 10_000_000

export interface ImportedActivity {
  start: number
  minutes: number
  kilometers: number | null
}

function child(node: Element, name: string): Element | undefined {
  return Array.from(node.children).find((part) => part.localName === name)
}

export function parseWorkoutFile(text: string): ImportedActivity[] {
  if (!text.trim() || text.length > WORKOUT_FILE_MAX_BYTES || /<!DOCTYPE/i.test(text)) throw new Error('invalid-file')
  const document = new DOMParser().parseFromString(text, 'text/xml')
  const root = document.documentElement
  if (root.localName !== 'TrainingCenterDatabase' || document.getElementsByTagName('parsererror').length) throw new Error('invalid-file')
  const activities = child(root, 'Activities')
  const rows = new Map<number, ImportedActivity>()
  for (const activity of Array.from(activities?.children ?? [])) {
    if (activity.localName !== 'Activity' || activity.getAttribute('Sport') !== 'Running') continue
    const id = child(activity, 'Id')?.textContent?.trim() ?? ''
    if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(id)) continue
    const start = Date.parse(id)
    if (!Number.isFinite(start) || start <= 0) continue
    const laps = Array.from(activity.children).filter((part) => part.localName === 'Lap')
    const seconds = laps.map((lap) => Number(child(lap, 'TotalTimeSeconds')?.textContent?.trim()))
    if (seconds.length === 0 || seconds.some((value) => !Number.isFinite(value) || value <= 0)) continue
    const minutes = Math.max(1, Math.round(seconds.reduce((sum, value) => sum + value, 0) / 60))
    if (minutes > 1440) continue
    const distances = laps.map((lap) => Number(child(lap, 'DistanceMeters')?.textContent?.trim()))
    const kilometers = distances.some((value) => !Number.isFinite(value) || value < 0)
      ? null : distances.reduce((sum, value) => sum + value, 0) / 1000
    rows.set(start, { start, minutes, kilometers })
    if (rows.size === 100) break
  }
  return [...rows.values()].sort((a, b) => b.start - a.start)
}
