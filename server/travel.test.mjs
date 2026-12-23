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

const sampleCity = [{ id: 'sample', center: origin, reachKm: 5, landmarks: [
  [hill[0], hill[1], 'Lookout Hill', '전망 언덕'], [park[0], park[1], 'Harbour Park', '항구 공원'],
] }]

function mock({ thunder = false, weatherUnavailable = false, landmarksUnavailable = false, routeDown = false, snow = false,
  km = 2.2, retrace = false, ferry = false, cities = [] } = {}) {
  const fetcher = vi.fn(async (url, options) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/search')) return Response.json({ results: [
      { id: 1, name: 'Sydney', country: 'Australia', timezone: 'Australia/Sydney', latitude: origin[0], longitude: origin[1] },
      { id: 2, name: 'Broken result', timezone: 'Imaginary/Zone', latitude: 0, longitude: 0 },
    ] })
    if (pathname.endsWith('/forecast')) return weatherUnavailable ? new Response(null, { status: 503 }) : Response.json({ hourly: {
      time: [Math.floor(start / 3_600_000) * 3600, Math.ceil(start / 3_600_000) * 3600],
      temperature_2m: [21, 22], precipitation_probability: [10, 80], wind_gusts_10m: [16, 41], weather_code: [3, thunder ? 95 : snow ? 73 : 61],
      ...(snow && { apparent_temperature: [-9, -8], snow_depth: [0.12, 0.14] }),
    } })
    if (pathname.endsWith('/interpreter')) return landmarksUnavailable ? new Response(null, { status: 503 }) : Response.json({ elements: [
      { lat: hill[0], lon: hill[1], tags: { name: 'Viewpoint' } },
      { center: { lat: park[0], lon: park[1] }, tags: { name: 'City Park' } },
    ] })
    if (pathname.endsWith('/route')) {
      if (routeDown) return new Response(null, { status: 503 })
      const request = JSON.parse(options.body)
      expect(request.costing).toBe('pedestrian')
      expect(request.locations[0]).toEqual(request.locations.at(-1))
      const locations = request.locations.map(({ lat, lon }) => [lat, lon])
      const legs = locations.slice(1).map((point, i) => ({ shape: encode(retrace && i === 1 ? [locations[i], origin, point] : [locations[i], point]) }))
      return Response.json({ trip: { summary: { length: km, has_ferry: ferry }, legs } })
    }
    throw new Error(`Unexpected call to ${url}`)
  })
  return { api: createTravel({ fetcher, now: () => start - 1000, routeSpacing: 0, cities }), fetcher }
}

describe('travel data and route validation', () => {
  it('returns geocoded city and time zone, excluding invalid provider results', async () => {
    const { api } = mock()
    await expect(api.places(new URLSearchParams({ q: 'Sydney', lang: 'en' }))).resolves.toEqual([
      { id: '1', name: 'Sydney', region: 'Australia', point: origin, zone: 'Australia/Sydney' },
    ])
  })

  it('finds a Korean city by its short name and lists the largest place first', async () => {
    const asked = []
    const byName = {
      부산: [{ id: 10, name: '부산', admin1: '전라남도', country: '대한민국', timezone: 'Asia/Seoul', latitude: 34.5, longitude: 126.5 }],
      부산광역시: [{ id: 11, name: '부산광역시', country: '대한민국', timezone: 'Asia/Seoul', latitude: 35.1, longitude: 129.04, population: 3_285_147 }],
    }
    const api = createTravel({ now: () => start - 3_600_000, placeSpacing: 0, fetcher: async (url) => {
      if (new URL(url).hostname !== 'geocoding-api.open-meteo.com') return Response.json([])
      const name = new URL(url).searchParams.get('name')
      asked.push(name)
      if (name === '부산 시') return new Response(null, { status: 503 })
      return Response.json({ results: byName[name] })
    } })
    const found = await api.places(new URLSearchParams({ q: '부산', lang: 'ko' }))
    expect(asked).toEqual(['부산', '부산시', '부산 시', '부산특별시', '부산광역시'])
    expect(found.map((place) => place.name)).toEqual(['부산광역시', '부산'])
    asked.length = 0
    await api.places(new URLSearchParams({ q: '수원시', lang: 'ko' }))
    expect(asked).toEqual(['수원시'])
  })

  it('adds districts, hotels and sights after cities, each with its own time zone', async () => {
    const api = createTravel({ now: () => start - 3_600_000, placeSpacing: 0, fetcher: async (url, options) => {
      const { hostname, searchParams } = new URL(url)
      if (hostname === 'geocoding-api.open-meteo.com') return Response.json({ results: [
        { id: 1, name: 'Shinjuku', country: 'Japan', timezone: 'Asia/Tokyo', latitude: 35.69, longitude: 139.7, population: 340_000 },
        { id: 2, name: 'Shinjuku Airfield', country: 'Japan', timezone: 'Asia/Tokyo', latitude: 35.5, longitude: 139.5 },
      ] })
      if (hostname === 'nominatim.openstreetmap.org') {
        expect(options.headers['User-Agent']).toMatch(/^RunFlex/)
        expect(searchParams.get('q')).toBe('Shinjuku')
        return Response.json([
          { osm_type: 'node', osm_id: 7, name: 'Hotel Gracery Shinjuku', category: 'tourism', lat: '35.6957', lon: '139.7019', address: { city: 'Shinjuku', state: 'Tokyo', country: 'Japan' } },
          { osm_type: 'way', osm_id: 8, name: 'Shinjuku', category: 'place', lat: '35.6938', lon: '139.7034', address: { state: 'Tokyo', country: 'Japan' } },
          { osm_type: 'relation', osm_id: 6, name: 'Kabukicho', category: 'place', lat: '35.6950', lon: '139.7030', address: { city: 'Shinjuku', country: 'Japan' } },
          { osm_type: 'node', osm_id: 9, name: 'Nowhere', lat: 'x', lon: 'y' },
        ])
      }
      return Response.json({ timezone: 'Asia/Tokyo' })
    } })
    const found = await api.places(new URLSearchParams({ q: 'Shinjuku', lang: 'en' }))
    expect(found.map((place) => place.name)).toEqual(['Shinjuku', 'Kabukicho', 'Hotel Gracery Shinjuku', 'Shinjuku Airfield'])
    expect(found[2]).toEqual({ id: 'osm-node-7', name: 'Hotel Gracery Shinjuku', region: 'Shinjuku, Tokyo, Japan', point: [35.6957, 139.7019], zone: 'Asia/Tokyo' })
  })

  it('still answers from one place source when the other is down', async () => {
    const api = createTravel({ now: () => start - 3_600_000, placeSpacing: 0, fetcher: async (url) => {
      const { hostname } = new URL(url)
      if (hostname === 'geocoding-api.open-meteo.com') return new Response(null, { status: 503 })
      if (hostname === 'nominatim.openstreetmap.org') return Response.json([{ osm_type: 'relation', osm_id: 3, name: '골드코스트', lat: '-28.0', lon: '153.4', address: { state: 'Queensland', country: '오스트레일리아' } }])
      return Response.json({ timezone: 'Australia/Brisbane' })
    } })
    await expect(api.places(new URLSearchParams({ q: '골드코스트', lang: 'ko' }))).resolves.toEqual([
      { id: 'osm-relation-3', name: '골드코스트', region: 'Queensland, 오스트레일리아', point: [-28, 153.4], zone: 'Australia/Brisbane' },
    ])
    // That answer was made with one source missing, so a later search asks again instead of keeping it for a day.
    let clock = start
    let calls = 0
    const flaky = createTravel({ now: () => clock, placeSpacing: 0, fetcher: async (url) => {
      calls++
      return new URL(url).hostname === 'nominatim.openstreetmap.org' ? new Response(null, { status: 503 }) : Response.json({ results: [] })
    } })
    await expect(flaky.places(new URLSearchParams({ q: 'Shinjuku Station', lang: 'en' }))).resolves.toEqual([])
    const first = calls
    clock += 60_000
    await flaky.places(new URLSearchParams({ q: 'Shinjuku Station', lang: 'en' }))
    expect(calls).toBeGreaterThan(first)
    const down = createTravel({ placeSpacing: 0, fetcher: async () => new Response(null, { status: 503 }) })
    await expect(down.places(new URLSearchParams({ q: 'Sydney', lang: 'en' }))).rejects.toThrow()
  })

  it('returns a pedestrian loop through two landmarks and the forecast over the full run', async () => {
    const { api, fetcher } = mock()
    const result = await api.course(params)
    expect(result).toMatchObject({ reason: null, weather: { temperature: 21, rain: 80, gusts: 41, thunderstorm: false },
      course: { origin, distanceKm: 2.2, minutes: 16, landmarks: [{ name: 'City Park' }, { name: 'Viewpoint' }] } })
    expect(result.course.coordinates[0]).toEqual(origin)
    expect(result.course.coordinates.at(-1)).toEqual(origin)
    expect(result.course).toMatchObject({ kind: 'loop', heading: 'NE' })
    expect(result.landmarks).toBe('live')
    expect(await api.course(params)).toBe(result)
    // One forecast, both landmark servers asked at once, and one route.
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('returns distinct validated route options and a timestamp for the results', async () => {
    const { api } = mock()
    const request = new URLSearchParams(params)
    request.set('options', '3')
    const result = await api.course(request)
    expect(result.fetchedAt).toBe(start - 1000)
    expect(result.courses.length).toBeGreaterThan(0)
    expect(result.courses).toHaveLength(new Set(result.courses.map((entry) => JSON.stringify(entry.coordinates))).size)
    expect(result.courses.every((entry) => entry.minutes <= 25 && entry.origin.join() === origin.join())).toBe(true)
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
    await expect(mock({ routeDown: true }).api.course(params)).resolves.toMatchObject({ weather: { temperature: 21 }, course: null, reason: 'map-unavailable' })
  })

  it('draws a loop around the start when no landmark server answers and the city has no built-in list', async () => {
    const result = await mock({ landmarksUnavailable: true }).api.course(params)
    expect(result).toMatchObject({ reason: null, landmarks: 'none', course: { kind: 'loop', heading: 'N', landmarks: [], distanceKm: 2.2 } })
    expect(result.course.coordinates[0]).toEqual(origin)
  })

  it('uses the built-in landmarks, named in the runner’s language, when the live lookup fails', async () => {
    const korean = new URLSearchParams(params)
    korean.set('lang', 'ko')
    const { api, fetcher } = mock({ landmarksUnavailable: true, cities: sampleCity })
    await expect(api.course(korean)).resolves.toMatchObject({ landmarks: 'built-in',
      course: { landmarks: [{ name: '항구 공원', point: park }, { name: '전망 언덕', point: hill }] } })
    await expect(api.course(params)).resolves.toMatchObject({ course: { landmarks: [{ name: 'Harbour Park' }, { name: 'Lookout Hill' }] } })
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/interpreter'))).toHaveLength(4)
  })

  it('answers from the built-in list without a live lookup where it already offers a choice', async () => {
    const many = [{ ...sampleCity[0], landmarks: [...sampleCity[0].landmarks,
      ...[0.001, 0.002, 0.003, 0.004].map((step, i) => [origin[0] - 0.004 - step, origin[1] - 0.004, `Extra ${i}`])] }]
    const { api, fetcher } = mock({ cities: many })
    await expect(api.course(params)).resolves.toMatchObject({ landmarks: 'built-in', reason: null })
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/interpreter'))).toBe(false)
  })

  it('offers an out-and-back course to one landmark when asked', async () => {
    const request = new URLSearchParams(params)
    request.set('shape', 'out-back')
    const result = await mock().api.course(request)
    expect(result).toMatchObject({ reason: null, course: { kind: 'out-back', heading: 'N', landmarks: [{ name: 'Viewpoint' }], minutes: 16 } })
    expect(result.course.coordinates.at(-1)).toEqual(origin)
  })

  it('reports snow and the feels-like temperature when the forecast has them', async () => {
    const { api } = mock({ snow: true })
    await expect(api.weather(params)).resolves.toEqual({ fetchedAt: start - 1000,
      weather: { temperature: 21, rain: 80, gusts: 41, thunderstorm: false, snow: true, feelsLike: -9, snowDepthCm: 14 } })
    expect(() => api.weather(new URLSearchParams({ lat: '95', lon: '0', start: String(start), duration: '30' }))).toThrow('invalid-weather')
  })

  it('rejects missing input without sending provider requests', () => {
    const { api, fetcher } = mock()
    expect(() => api.course(new URLSearchParams())).toThrow('invalid-course')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
