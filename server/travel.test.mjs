import { describe, expect, it, vi } from 'vitest'
import { createTravel } from './travel.mjs'

const origin = [-33.8611, 151.2111]
const hill = [-33.8551, 151.2111]
const park = [-33.8611, 151.2171]
const start = Date.parse('2026-12-12T04:45:00Z')
const params = new URLSearchParams({ lat: origin[0], lon: origin[1], start, duration: 25, pace: 7 })

function encode(points) {
  const last = [0, 0]
  return points.flatMap((point) => point.map((value, axis) => {
    const current = Math.round(value * 1e6)
    const diff = current - last[axis]
    last[axis] = current
    let bits = diff < 0 ? ~(diff << 1) : diff << 1
    let str = ''
    for (; bits >= 32; bits >>>= 5) str += String.fromCharCode((bits & 31 | 32) + 63)
    return str + String.fromCharCode(bits + 63)
  })).join('')
}

function mock({ thunder = false, weatherUnavailable = false, routeUnavailable = false, km = 2.2, retrace = false, ferry = false } = {}) {
  const fetcher = vi.fn(async (url, options) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/search')) return Response.json({ results: [
      { id: 1, name: 'Sydney', country: 'Australia', timezone: 'Australia/Sydney', latitude: origin[0], longitude: origin[1] },
      { id: 2, name: 'Broken result', timezone: 'Imaginary/Zone', latitude: 0, longitude: 0 },
    ] })
    if (pathname.endsWith('/forecast')) return weatherUnavailable ? new Response(null, { status: 503 }) : Response.json({ hourly: {
      time: [Math.floor(start / 3_600_000) * 3600, Math.ceil(start / 3_600_000) * 3600],
      temperature_2m: [21, 22], precipitation_probability: [10, 80], wind_gusts_10m: [16, 41], weather_code: [3, thunder ? 95 : 61],
    } })
    if (pathname.endsWith('/interpreter')) return routeUnavailable ? new Response(null, { status: 503 }) : Response.json({ elements: [
      { lat: hill[0], lon: hill[1], tags: { name: 'Viewpoint' } },
      { center: { lat: park[0], lon: park[1] }, tags: { name: 'City Park' } },
    ] })
    if (pathname.endsWith('/route')) {
      const request = JSON.parse(options.body)
      expect(request.costing).toBe('pedestrian')
      expect(request.locations[0]).toEqual(request.locations.at(-1))
      const locations = request.locations.map(({ lat, lon }) => [lat, lon])
      const legs = locations.slice(1).map((point, i) => ({ shape: encode(retrace && i === 1 ? [locations[i], origin, point] : [locations[i], point]) }))
      return Response.json({ trip: { summary: { length: km, has_ferry: ferry }, legs } })
    }
    throw new Error(`Unexpected call to ${url}`)
  })
  return { api: createTravel({ fetcher, now: () => start - 1000, routeSpacing: 0 }), fetcher }
}

describe('travel data and route validation', () => {
  it('returns geocoded city and time zone, excluding invalid provider results', async () => {
    const { api } = mock()
    await expect(api.places(new URLSearchParams({ q: 'Sydney', lang: 'en' }))).resolves.toEqual([
      { id: '1', name: 'Sydney', region: 'Australia', point: origin, zone: 'Australia/Sydney' },
    ])
  })

  it('returns a pedestrian loop through two landmarks and the forecast over the full run', async () => {
    const { api, fetcher } = mock()
    const result = await api.course(params)
    expect(result).toMatchObject({ reason: null, weather: { temperature: 21, rain: 80, gusts: 41, thunderstorm: false },
      course: { origin, distanceKm: 2.2, minutes: 16, landmarks: [{ name: 'City Park' }, { name: 'Viewpoint' }] } })
    expect(result.course.coordinates[0]).toEqual(origin)
    expect(result.course.coordinates.at(-1)).toEqual(origin)
    expect(await api.course(params)).toBe(result)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('withholds the outdoor route if the forecast later in the run includes a thunderstorm', async () => {
    const { api, fetcher } = mock({ thunder: true })
    await expect(api.course(params)).resolves.toMatchObject({ weather: { thunderstorm: true }, course: null, reason: 'thunderstorm' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([{ km: 4 }, { retrace: true }, { ferry: true }])('rejects a route unsuitable for a run (%o)', async (options) => {
    const { api } = mock(options)
    await expect(api.course(params)).resolves.toMatchObject({ course: null, reason: 'no-loop' })
  })

  it('returns independent weather and map results when one service fails', async () => {
    await expect(mock({ weatherUnavailable: true }).api.course(params)).resolves.toMatchObject({ weather: null, course: { distanceKm: 2.2 } })
    const outsideSydney = new URLSearchParams(params)
    outsideSydney.set('lat', '37.55')
    outsideSydney.set('lon', '126.98')
    await expect(mock({ routeUnavailable: true }).api.course(outsideSydney)).resolves.toMatchObject({ weather: { temperature: 21 }, course: null, reason: 'map-unavailable' })
  })

  it('rejects missing input without sending provider requests', () => {
    const { api, fetcher } = mock()
    expect(() => api.course(new URLSearchParams())).toThrow('invalid-course')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
