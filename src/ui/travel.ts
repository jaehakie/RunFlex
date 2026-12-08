import type { Lang } from '../core/types'

export type Point = [number, number]
export interface Destination { id: string; name: string; region: string; point: Point; zone: string }
export interface Course {
  coordinates: Point[]
  origin: Point
  landmarks: { name: string; point: Point }[]
  distanceKm: number
  minutes: number
}
export interface CourseResult {
  weather: { temperature: number; rain: number; gusts: number; thunderstorm: boolean } | null
  course: Course | null
  reason: 'thunderstorm' | 'map-unavailable' | 'no-loop' | null
}

export function sydney(lang: Lang): Destination {
  return { id: 'sydney-sample', name: lang === 'ko' ? '시드니 · 서큘러 키' : 'Sydney · Circular Quay', region: '', point: [-33.8611, 151.2111], zone: 'Australia/Sydney' }
}

export function destinationName(destination: Destination, lang: Lang): string {
  return destination.name || (lang === 'ko' ? '현재 위치' : 'Current location')
}
