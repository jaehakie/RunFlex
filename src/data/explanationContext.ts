const notePatterns = {
  fatigue: /피로|지침|피곤|\b(?:fatigue|tired|exhausted)\b/i,
  sleep: /잠이|수면|불면|\b(?:sleep|slept|insomnia)\b/i,
}

type ContextLabel = keyof typeof notePatterns

export function checkInContext(note?: string): ContextLabel[] {
  return note ? (Object.keys(notePatterns) as ContextLabel[]).filter((label) => notePatterns[label].test(note)) : []
}
