const DAY = 86_400_000
const HOUR = 3600
const RAD = Math.PI / 180
const HEADERS = { 'X-Client-Id': 'RunFlex-calendar-coach', 'User-Agent': 'RunFlex/0.1 (https://github.com/jaehakie/RunFlex)' }
const SYDNEY = [
  { name: 'Observatory Hill', point: [-33.8595, 151.2047] },
  { name: 'Mrs Macquarie’s Chair', point: [-33.859467, 151.222203] },
  { name: 'Hyde Park', point: [-33.873333, 151.211389] },
  { name: 'Royal Botanic Garden', point: [-33.86389, 151.21694] },
  { name: 'Sydney Opera House', point: [-33.85681, 151.21531] },
  { name: 'Anzac Bridge', point: [-33.86952, 151.18650] },
  { name: 'Blues Point Reserve', point: [-33.84973, 151.20383] },
]

export class TravelError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

function urlWith(base, params) {
  const url = new URL(base)
  url.search = new URLSearchParams(params)
  return url
}

function distance(a, b) {
  const lat = (b[0] - a[0]) * RAD
  const lon = (b[1] - a[1]) * RAD
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(lon / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

function isPoint([lat, lon]) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
}

function timezone(value) {
  if (typeof value !== 'string' || !value) return false
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
}

function decodeShape(shape) {
  if (typeof shape !== 'string' || shape.length > 200_000) throw new Error('Invalid route shape')
  const points = []
  let index = 0
  let lat = 0
  let lon = 0
  function read() {
    let value = 0
    let shift = 0
    let byte
    do {
      byte = shape.charCodeAt(index++) - 63
      if (!Number.isFinite(byte) || byte < 0 || byte > 63 || shift > 25) throw new Error('Invalid route shape')
      value |= (byte & 31) << shift
      shift += 5
    } while (byte & 32)
    return value & 1 ? ~(value >>> 1) : value >>> 1
  }
  while (index < shape.length) {
    lat += read()
    lon += read()
    const point = [lat / 1e6, lon / 1e6]
    if (!isPoint(point)) throw new Error('Invalid route point')
    points.push(point)
  }
  return points
}

function courseFrom(data, origin, stops, duration, pace) {
  const legs = data?.trip?.legs
  if (!Array.isArray(legs) || legs.length !== stops.length + 1 || data.trip.summary?.has_ferry ||
      legs.some((leg) => leg.summary?.has_ferry)) return null
  const segments = legs.map((leg) => decodeShape(leg.shape))
  const coordinates = segments.flat()
  if (segments.some((leg) => leg.length < 2) || distance(origin, coordinates[0]) > 0.12 || distance(origin, coordinates.at(-1)) > 0.12 ||
      stops.some((stop, i) => distance(stop.point, segments[i].at(-1)) > 0.12)) return null

  // Measure the provider geometry as well as its summary. Shared paths are fine, but a loop
  // must contain a meaningful stretch that does not retrace its steps.
  const edges = new Map()
  let shapeKm = 0
  for (const leg of segments) {
    for (let i = 1; i < leg.length; i++) {
      const a = leg[i - 1]
      const b = leg[i]
      const km = distance(a, b)
      const key = [a, b].map((p) => p.map((n) => n.toFixed(5)).join(',')).sort().join(':')
      const edge = edges.get(key) ?? { count: 0, km }
      edge.count++
      edges.set(key, edge)
      shapeKm += km
    }
  }
  const uniqueKm = [...edges.values()].reduce((sum, e) => sum + (e.count === 1 ? e.km : 0), 0)
  const summaryKm = data.trip.summary?.length
  if (!Number.isFinite(summaryKm) || summaryKm <= 0 || uniqueKm < shapeKm * 0.35) return null
  const km = Math.max(summaryKm, shapeKm)
  const minutes = Math.ceil(km * pace)
  if (minutes > duration || km < Math.min(1, duration / pace * 0.4)) return null
  return { coordinates, distanceKm: Math.round(km * 100) / 100, minutes, origin, landmarks: stops }
}

function loopCandidates(landmarks, origin, budget) {
  const candidates = []
  const nearest = landmarks.map((stop) => ({ stop, km: distance(origin, stop.point) }))
    .filter(({ km }) => km > 0.12 && km < budget / 2)
    .sort((a, b) => a.km - b.km).slice(0, 50)
  for (let i = 0; i < nearest.length; i++) {
    for (let j = i + 1; j < nearest.length; j++) {
      const a = nearest[i]
      const b = nearest[j]
      const between = distance(a.stop.point, b.stop.point)
      const share = (a.km + b.km + between) / budget
      if (a.stop.name === b.stop.name || between < 0.24 || share < 0.32 || share > 0.83) continue
      // Favor non-collinear stops and a straight-line length with room for path detours.
      const minSide = Math.min(a.km, b.km, between)
      const score = Math.abs(0.61 - share) + 0.2 * (1 - minSide / Math.max(a.km, b.km, between))
      candidates.push({ stops: [a.stop, b.stop], score })
    }
  }
  return candidates.sort((a, b) => a.score - b.score)
}

function forecastAt(hourly, start, end) {
  if (!Array.isArray(hourly?.time)) return null
  const first = Math.floor(start / (HOUR * 1000)) * HOUR
  const last = Math.ceil(end / (HOUR * 1000)) * HOUR - HOUR
  const indices = []
  for (let hour = first; hour <= last; hour += HOUR) {
    const index = hourly.time.indexOf(hour)
    if (index < 0 || !['temperature_2m', 'precipitation_probability', 'wind_gusts_10m', 'weather_code']
      .every((field) => Number.isFinite(hourly[field]?.[index]))) return null
    indices.push(index)
  }
  return {
    temperature: Math.round(hourly.temperature_2m[indices[0]]),
    rain: Math.max(...indices.map((i) => hourly.precipitation_probability[i])),
    gusts: Math.round(Math.max(...indices.map((i) => hourly.wind_gusts_10m[i]))),
    thunderstorm: indices.some((i) => hourly.weather_code[i] >= 95),
  }
}

export function createTravel({ fetcher = fetch, now = Date.now, routeSpacing = 1100,
  overpassUrl = 'https://overpass-api.de/api/interpreter' } = {}) {
  const cache = new Map()
  let nextRoute = 0
  let inFlight = 0

  function cached(key, ttl, load) {
    const hit = cache.get(key)
    if (hit && hit.expires > now()) return hit.result
    if (inFlight >= 8) throw new TravelError(429, 'travel-busy')
    if (cache.size >= 96) cache.delete(cache.keys().next().value)
    inFlight++
    const result = Promise.resolve().then(load).then((value) => {
      const entry = cache.get(key)
      if (entry?.result === result && value?.reason === 'map-unavailable') entry.expires = now() + 10_000
      return value
    }).catch((error) => {
      if (cache.get(key)?.result === result) cache.delete(key)
      throw error
    }).finally(() => { inFlight-- })
    cache.set(key, { result, expires: now() + ttl })
    return result
  }

  async function get(url, options = {}) {
    const res = await fetcher(url, { ...options, signal: AbortSignal.timeout(6500) })
    if (!res.ok) throw new Error('Travel provider unavailable')
    return res.json()
  }

  function places(params) {
    const q = params.get('q')?.trim()
    const language = params.get('lang') === 'ko' ? 'ko' : 'en'
    if (!q || q.length < 2 || q.length > 80) throw new TravelError(400, 'invalid-place')
    return cached(`place:${language}:${q.toLowerCase()}`, DAY, async () => {
      const data = await get(urlWith('https://geocoding-api.open-meteo.com/v1/search', { name: q, count: 6, language }))
      return (data.results ?? []).filter((r) => typeof r.name === 'string' && timezone(r.timezone) && isPoint([r.latitude, r.longitude]))
        .map((r) => ({ id: String(r.id), name: r.name, region: [r.admin1, r.country].filter((s) => typeof s === 'string' && s !== r.name).join(', '),
          point: [r.latitude, r.longitude], zone: r.timezone }))
    })
  }

  function course(params) {
    const number = (key) => params.get(key)?.trim() ? Number(params.get(key)) : NaN
    const origin = [number('lat'), number('lon')]
    const start = number('start')
    const duration = number('duration')
    const pace = number('pace')
    if (!isPoint(origin) || !Number.isSafeInteger(start) || start < 0 || start > 4.1e12 ||
        !Number.isInteger(duration) || duration < 5 || duration > 360 || !Number.isFinite(pace) || pace < 3 || pace > 15) {
      throw new TravelError(400, 'invalid-course')
    }
    const point = origin.map((value) => Number(value.toFixed(4)))
    return cached(`course:${point}:${start}:${duration}:${pace}`, 5 * 60_000, async () => {
      const [lat, lon] = point
      const weather = start >= now() - DAY && start < now() + 7 * DAY
        ? await get(urlWith('https://api.open-meteo.com/v1/forecast', { latitude: lat, longitude: lon, timezone: 'UTC', timeformat: 'unixtime',
          past_days: 1, forecast_days: 8, hourly: 'temperature_2m,precipitation_probability,wind_gusts_10m,weather_code' }))
          .then((data) => forecastAt(data.hourly, start, start + duration * 60_000)).catch(() => null)
        : null
      if (weather?.thunderstorm) return { weather, course: null, reason: 'thunderstorm' }

      const budget = duration / pace
      const radius = Math.round(Math.min(4500, Math.max(450, budget * 480)))
      const nearby = `(around:${radius},${lat},${lon})`
      const query = `[out:json][timeout:5];(nwr${nearby}[tourism~"^(attraction|viewpoint|museum)$"][name];nwr${nearby}[leisure=park][name];nwr${nearby}[historic~"^(monument|memorial)$"][name];);out center 200;`
      let landmarks
      try {
        const data = await get(overpassUrl, {
          method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: query }),
        })
        if (!Array.isArray(data.elements) || data.remark) throw new Error('Landmark query incomplete')
        landmarks = data.elements.flatMap((element) => {
          const name = element.tags?.name?.trim()
          const node = element.center ?? element
          const location = [node.lat, node.lon]
          return name && isPoint(location) && !['private', 'no'].includes(element.tags?.access) ? [{ name, point: location }] : []
        })
      } catch {
        if (distance(point, [-33.8611, 151.2111]) > 2) return { weather, course: null, reason: 'map-unavailable' }
        landmarks = SYDNEY
      }

      let routeUnavailable = false
      for (const { stops } of loopCandidates(landmarks, point, budget).slice(0, 3)) {
        const at = Math.max(Date.now(), nextRoute)
        nextRoute = at + routeSpacing
        if (at > Date.now()) await new Promise((resolve) => setTimeout(resolve, at - Date.now()))
        const payload = {
          locations: [point, ...stops.map((s) => s.point), point].map(([latitude, longitude]) => ({ lat: latitude, lon: longitude, radius: 120 })),
          costing: 'pedestrian', costing_options: { pedestrian: { use_ferry: 0 } }, units: 'kilometers', shape_format: 'polyline6',
        }
        try {
          const response = await fetcher('https://valhalla1.openstreetmap.de/route', { method: 'POST',
            headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(6500) })
          if (response.status === 400 && (await response.json()).error_code === 442) continue
          if (!response.ok) throw new Error('Route provider unavailable')
          const result = courseFrom(await response.json(), point, stops, duration, pace)
          if (result) return { weather, course: result, reason: null }
        } catch {
          routeUnavailable = true
          break
        }
      }
      return { weather, course: null, reason: routeUnavailable ? 'map-unavailable' : 'no-loop' }
    })
  }

  return { places, course }
}
