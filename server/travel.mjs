import { CITIES } from './landmarks.mjs'

const DAY = 86_400_000
const HOUR = 3600
const RAD = Math.PI / 180
const HEADERS = { 'X-Client-Id': 'RunFlex-calendar-coach', 'User-Agent': 'RunFlex/0.1 (https://github.com/jaehakie/RunFlex)' }
const ROUTE_URL = 'https://valhalla1.openstreetmap.de/route'
// Public landmark servers are often at capacity, so the lookup asks more than one and takes the first answer.
const LANDMARK_SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter']
const HEADINGS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
/** Route requests one lookup may spend: landmark courses first, then courses drawn around the start. */
const NAMED_TRIES = 4
const ROUTE_TRIES = 7
/** A landmark counts as visited when the path passes this close; large parks are measured from their middle. */
const STOP_SNAP_KM = 0.35
const START_SNAP_KM = 0.25
const BUILT_IN_ENOUGH = 6
/** The least share of the run a course should cover. */
const MIN_FILL = 0.5
const CITY_ENDINGS = ['시', ' 시', '특별시', '광역시']
const PLACE_URL = 'https://nominatim.openstreetmap.org/search'
// The search service asks every client to say what it is. No contact details are sent.
const PLACE_AGENT = 'RunFlex/1.0 (student running-coach project)'
const SNOW_CODES = [71, 73, 75, 77, 85, 86]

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

/** Compass bearing from `a` to `b` in degrees. */
function bearing(a, b) {
  const lon = (b[1] - a[1]) * RAD
  const y = Math.sin(lon) * Math.cos(b[0] * RAD)
  const x = Math.cos(a[0] * RAD) * Math.sin(b[0] * RAD) - Math.sin(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.cos(lon)
  return (Math.atan2(y, x) / RAD + 360) % 360
}

/** The point `km` away from `point` in the direction `degrees`. */
function offset(point, km, degrees) {
  const d = km / 6371
  const lat = point[0] * RAD
  const turn = degrees * RAD
  const lat2 = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(turn))
  const lon2 = point[1] * RAD + Math.atan2(Math.sin(turn) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(lat2))
  return [lat2 / RAD, ((lon2 / RAD + 540) % 360) - 180]
}

const headingOf = (degrees) => HEADINGS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8]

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

/** The path and length of a provider route, or null when it is not something to run. */
function measure(data, origin, stops, { kind, named }) {
  const legs = data?.trip?.legs
  if (!Array.isArray(legs) || legs.length !== stops.length + 1 || data.trip.summary?.has_ferry ||
      legs.some((leg) => leg.summary?.has_ferry)) return null
  const segments = legs.map((leg) => decodeShape(leg.shape))
  const coordinates = segments.flat()
  if (segments.some((leg) => leg.length < 2) || distance(origin, coordinates[0]) > START_SNAP_KM || distance(coordinates[0], coordinates.at(-1)) > 0.12 ||
      (named && stops.some((stop, i) => distance(stop.point, segments[i].at(-1)) > STOP_SNAP_KM))) return null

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
  if (!Number.isFinite(summaryKm) || summaryKm <= 0 || (kind === 'loop' && uniqueKm < shapeKm * 0.35)) return null
  return { coordinates, km: Math.max(summaryKm, shapeKm) }
}

/** Loops past two landmarks, best fit for the distance first, then spread over different landmarks. */
function loopPlans(landmarks, origin, budget) {
  const ideal = budget * 0.2
  const near = landmarks.map((stop) => ({ stop, km: distance(origin, stop.point) }))
    .filter(({ km }) => km > 0.12 && km < budget / 2)
    .sort((a, b) => Math.abs(a.km - ideal) - Math.abs(b.km - ideal)).slice(0, 60)
    .sort((a, b) => a.km - b.km)
  const candidates = []
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const a = near[i]
      const b = near[j]
      const between = distance(a.stop.point, b.stop.point)
      const share = (a.km + b.km + between) / budget
      if (a.stop.name === b.stop.name || between < 0.24 || share < 0.32 || share > 0.83) continue
      // Favor non-collinear stops and a straight-line length with room for path detours.
      const minSide = Math.min(a.km, b.km, between)
      const score = Math.abs(0.61 - share) + 0.2 * (1 - minSide / Math.max(a.km, b.km, between)) + 0.08 * ((a.stop.rank ?? 0.5) + (b.stop.rank ?? 0.5))
      candidates.push({ stops: [a.stop, b.stop], score })
    }
  }
  candidates.sort((a, b) => a.score - b.score)
  const used = new Set()
  const varied = candidates.filter(({ stops }) => {
    if (stops.some((stop) => used.has(stop.name))) return false
    for (const stop of stops) used.add(stop.name)
    return true
  })
  return [...varied, ...candidates.filter((candidate) => !varied.includes(candidate))]
    .map(({ stops }) => ({ kind: 'loop', named: true, stops, heading: headingOf(bearing(origin, midpoint(stops))) }))
}

/** Runs to one landmark and back the same way, in different directions. */
function outBackPlans(landmarks, origin, budget) {
  const ideal = budget * 0.33
  const plans = []
  for (const { stop } of landmarks.map((item) => ({ stop: item, km: distance(origin, item.point) }))
    .filter(({ km }) => km > 0.15 && km >= budget * 0.18 && km <= budget * 0.42)
    .sort((a, b) => Math.abs(a.km - ideal) / budget + 0.1 * (a.stop.rank ?? 0.5) - Math.abs(b.km - ideal) / budget - 0.1 * (b.stop.rank ?? 0.5))) {
    const turn = bearing(origin, stop.point)
    if (plans.some((plan) => Math.abs(((plan.turn - turn + 540) % 360) - 180) < 40)) continue
    plans.push({ kind: 'out-back', named: true, stops: [stop], turn, heading: headingOf(turn) })
  }
  return plans
}

/** Courses drawn around the start when no landmark fits: a triangle, or a straight leg, in six directions. */
function areaPlans(origin, budget, kind) {
  return [0, 120, 240, 60, 180, 300].map((turn) => ({
    kind, named: false, heading: headingOf(turn),
    make: (scale) => (kind === 'loop' ? [turn - 30, turn + 30] : [turn]).map((degrees) =>
      ({ name: '', point: offset(origin, budget * (kind === 'loop' ? 0.2 : 0.33) * scale, degrees) })),
  }))
}

function midpoint(stops) {
  return [stops.reduce((sum, stop) => sum + stop.point[0], 0) / stops.length, stops.reduce((sum, stop) => sum + stop.point[1], 0) / stops.length]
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
  const extra = (field) => indices.map((i) => hourly[field]?.[i]).filter(Number.isFinite)
  const feels = extra('apparent_temperature')
  const depth = extra('snow_depth')
  return {
    temperature: Math.round(hourly.temperature_2m[indices[0]]),
    rain: Math.max(...indices.map((i) => hourly.precipitation_probability[i])),
    gusts: Math.round(Math.max(...indices.map((i) => hourly.wind_gusts_10m[i]))),
    thunderstorm: indices.some((i) => hourly.weather_code[i] >= 95),
    snow: indices.some((i) => SNOW_CODES.includes(hourly.weather_code[i])) || extra('snowfall').some((cm) => cm > 0),
    ...(feels.length && { feelsLike: Math.round(feels[0]) }),
    ...(depth.length && { snowDepthCm: Math.round(Math.max(...depth) * 100) }),
  }
}

/** Prefer a name the runner can read: their language, then English, then the local name. */
function placeName(tags, lang) {
  const local = tags?.name?.trim()
  if (lang === 'ko') return tags?.['name:ko']?.trim() || (/[가-힣]/.test(local ?? '') ? local : tags?.['name:en']?.trim() || local)
  return tags?.['name:en']?.trim() || local
}

export function createTravel({ fetcher = fetch, now = Date.now, routeSpacing = 1100, placeSpacing = 1100, overpassUrl, cities = CITIES } = {}) {
  const landmarkServers = overpassUrl ? [overpassUrl].flat() : LANDMARK_SERVERS
  const cache = new Map()
  const places = new Map()
  const zones = new Map()
  let nextPlace = 0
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
      // An answer made while a provider was down is kept only briefly, so the next try can do better.
      if (entry?.result === result && (value?.reason === 'map-unavailable' || value?.partial)) entry.expires = now() + 10_000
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

  /** The time zone at a point, asked once per small area. Null when it cannot be found. */
  function zoneAt(point) {
    const key = point.map((value) => value.toFixed(1)).join(',')
    if (!zones.has(key)) {
      if (zones.size >= 200) zones.delete(zones.keys().next().value)
      zones.set(key, get(urlWith('https://api.open-meteo.com/v1/forecast', { latitude: point[0], longitude: point[1], timezone: 'auto', forecast_days: 1, daily: 'weather_code' }))
        .then((data) => timezone(data.timezone) ? data.timezone : null).catch(() => { zones.delete(key); return null }))
    }
    return zones.get(key)
  }

  /** Cities by name. The geocoder matches short names exactly, so a Korean city name is also tried with the endings it is stored under. */
  async function cityPlaces(q, language) {
    const bare = /[가-힣]$/.test(q) && !/\s/.test(q) && !CITY_ENDINGS.some((ending) => q.endsWith(ending.trim()))
    const names = bare ? [q, ...CITY_ENDINGS.map((ending) => q + ending)] : [q]
    const lists = await Promise.all(names.map((name, index) => get(urlWith('https://geocoding-api.open-meteo.com/v1/search', { name, count: 6, language }))
      .then((data) => data.results ?? [], (error) => { if (index === 0) throw error; return [] })))
    const seen = new Set()
    return lists.flat().filter((r) => typeof r.name === 'string' && timezone(r.timezone) && isPoint([r.latitude, r.longitude]) && !seen.has(r.id) && seen.add(r.id))
      .sort((a, b) => (b.population ?? 0) - (a.population ?? 0))
      .map((r) => ({ id: String(r.id), name: r.name, region: [r.admin1, r.country].filter((text) => typeof text === 'string' && text !== r.name).join(', '),
        point: [r.latitude, r.longitude], zone: r.timezone, city: (r.population ?? 0) > 0 }))
  }

  /** Districts, stations, hotels and sights by name, from OpenStreetMap. One request a second at most, as its search service asks. */
  async function namedPlaces(q, language) {
    const at = Math.max(Date.now(), nextPlace)
    nextPlace = at + placeSpacing
    if (at > Date.now()) await new Promise((resolve) => setTimeout(resolve, at - Date.now()))
    const found = await get(urlWith(PLACE_URL, { q, format: 'jsonv2', limit: 5, addressdetails: 1, 'accept-language': language }), { headers: { 'User-Agent': PLACE_AGENT } })
    const rows = (Array.isArray(found) ? found : []).map((r) => {
      const address = r.address ?? {}
      const name = typeof r.name === 'string' && r.name ? r.name : String(r.display_name ?? '').split(',')[0].trim()
      const region = [address.city ?? address.town ?? address.village ?? address.county, address.state, address.country]
        .filter((text, index, all) => typeof text === 'string' && text !== name && all.indexOf(text) === index).join(', ')
      // A town or district of that name comes before a station, shop or office that merely carries it.
      const area = r.category === 'place' || r.category === 'boundary'
      return { id: `osm-${r.osm_type}-${r.osm_id}`, name, region, point: [Number(r.lat), Number(r.lon)], area }
    }).filter((place) => place.name && isPoint(place.point)).sort((a, b) => Number(b.area) - Number(a.area)).map(({ area: _area, ...place }) => place)
    const places = await Promise.all(rows.map(async (place) => ({ ...place, zone: await zoneAt(place.point) })))
    return places.filter((place) => place.zone)
  }

  function searchPlaces(params) {
    const q = params.get('q')?.trim()
    const language = params.get('lang') === 'ko' ? 'ko' : 'en'
    if (!q || q.length < 2 || q.length > 80) throw new TravelError(400, 'invalid-place')
    return cached(`place:${language}:${q.toLowerCase()}`, DAY, async () => {
      const [cities, named] = await Promise.allSettled([cityPlaces(q, language), namedPlaces(q, language)])
      if (cities.status === 'rejected' && named.status === 'rejected') throw cities.reason
      const partial = cities.status === 'rejected' || named.status === 'rejected'
      const fromCities = cities.status === 'fulfilled' ? cities.value : []
      const fromNames = named.status === 'fulfilled' ? named.value : []
      // Real cities lead, then what the runner may have named exactly, then airports and the like.
      const ordered = [...fromCities.filter((place) => place.city), ...fromNames, ...fromCities.filter((place) => !place.city)]
      const kept = []
      for (const { city: _city, ...place } of ordered) {
        if (!kept.some((other) => other.name === place.name && distance(other.point, place.point) < 2)) kept.push(place)
      }
      const list = kept.slice(0, 8)
      // Not part of the answer: it only tells the cache that one source was missing.
      if (partial) Object.defineProperty(list, 'partial', { value: true })
      return list
    })
  }

  function forecast([lat, lon], start, duration) {
    if (start < now() - DAY || start >= now() + 14 * DAY) return null
    return get(urlWith('https://api.open-meteo.com/v1/forecast', { latitude: lat, longitude: lon, timezone: 'UTC', timeformat: 'unixtime',
      past_days: 1, forecast_days: 15, hourly: 'temperature_2m,apparent_temperature,precipitation_probability,wind_gusts_10m,weather_code,snowfall,snow_depth' }))
      .then((data) => forecastAt(data.hourly, start, start + duration * 60_000)).catch(() => null)
  }

  function builtIn(point, radiusKm, lang) {
    // Each city's list is ordered from best known to least, which becomes a rank between 0 and 1.
    return cities.filter((city) => distance(point, city.center) <= city.reachKm + radiusKm).flatMap((city) =>
      city.landmarks.map(([lat, lon, en, ko], index) => ({ name: (lang === 'ko' && ko) || en, point: [lat, lon], rank: index / city.landmarks.length })))
      .filter((place) => distance(point, place.point) <= radiusKm)
  }

  /** Landmarks around a start: the live map when a server answers, with the built-in list for the cities it covers. */
  async function landmarksNear(point, radius, lang) {
    const key = `${point}:${radius}:${lang}`
    const hit = places.get(key)
    if (hit && hit.expires > now()) return hit.value
    const known = builtIn(point, radius / 1000, lang)
    // Where the built-in list already offers a choice, answer from it without waiting on a public server.
    if (known.length >= BUILT_IN_ENOUGH) return { list: known, source: 'built-in' }
    const nearby = `(around:${radius},${point[0]},${point[1]})`
    const query = `[out:json][timeout:5];(nwr${nearby}[tourism~"^(attraction|viewpoint|museum)$"][name];nwr${nearby}[leisure=park][name];nwr${nearby}[historic~"^(monument|memorial)$"][name];);out center 200;`
    const live = await Promise.any(landmarkServers.map(async (url) => {
      const data = await get(url, {
        method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
      })
      if (!Array.isArray(data.elements) || data.remark) throw new Error('Landmark query incomplete')
      return data.elements.flatMap((element) => {
        const name = placeName(element.tags, lang)
        const node = element.center ?? element
        const location = [node.lat, node.lon]
        return name && isPoint(location) && !['private', 'no'].includes(element.tags?.access) ? [{ name, point: location }] : []
      })
    })).catch(() => null)
    // A built-in landmark replaces the live entry for the same place, because its name is in the runner's language.
    const list = live ? [...live.filter((place) => !known.some((other) => distance(place.point, other.point) < 0.15)), ...known] : known
    const value = { list, source: live ? 'live' : known.length ? 'built-in' : 'none' }
    if (places.size >= 64) places.delete(places.keys().next().value)
    places.set(key, { value, expires: now() + (live ? DAY : 60_000) })
    return value
  }

  /** Null means the provider found no path between these points; an error means the provider failed. */
  async function route(points, radius) {
    const at = Math.max(Date.now(), nextRoute)
    nextRoute = at + routeSpacing
    if (at > Date.now()) await new Promise((resolve) => setTimeout(resolve, at - Date.now()))
    const payload = {
      locations: points.map(([lat, lon]) => ({ lat, lon, ...(radius && { radius }) })),
      costing: 'pedestrian', costing_options: { pedestrian: { use_ferry: 0 } }, units: 'kilometers', shape_format: 'polyline6',
    }
    const response = await fetcher(ROUTE_URL, { method: 'POST',
      headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(6500) })
    if (response.status === 400) return null
    if (!response.ok) throw new Error('Route provider unavailable')
    return response.json()
  }

  function request(params) {
    const number = (key) => params.get(key)?.trim() ? Number(params.get(key)) : NaN
    const origin = [number('lat'), number('lon')]
    const start = number('start')
    const duration = number('duration')
    if (!isPoint(origin) || !Number.isSafeInteger(start) || start < 0 || start > 4.1e12 ||
        !Number.isInteger(duration) || duration < 5 || duration > 360) return null
    return { origin, start, duration, pace: number('pace') }
  }

  function weather(params) {
    const input = request(params)
    if (!input) throw new TravelError(400, 'invalid-weather')
    const point = input.origin.map((value) => Number(value.toFixed(2)))
    return cached(`weather:${point}:${Math.floor(input.start / (HOUR * 1000))}:${input.duration}`, 30 * 60_000, async () =>
      ({ weather: await forecast(point, input.start, input.duration), fetchedAt: now() }))
  }

  function course(params) {
    const input = request(params)
    const count = params.get('options') === '3' ? 3 : 1
    const shape = params.get('shape') === 'out-back' ? 'out-back' : 'loop'
    const lang = params.get('lang') === 'ko' ? 'ko' : 'en'
    if (!input || !Number.isFinite(input.pace) || input.pace < 3 || input.pace > 15) throw new TravelError(400, 'invalid-course')
    const { start, duration, pace } = input
    const point = input.origin.map((value) => Number(value.toFixed(4)))
    return cached(`course:${point}:${start}:${duration}:${pace}:${count}:${shape}:${lang}`, 5 * 60_000, async () => {
      const forecasted = await forecast(point, start, duration)
      const result = (courses, reason = null, landmarks = undefined) =>
        ({ weather: forecasted, course: courses[0] ?? null, courses, reason, fetchedAt: now(), ...(landmarks && { landmarks }) })
      if (forecasted?.thunderstorm) return result([], 'thunderstorm')

      const budget = duration / pace
      const radius = Math.ceil(Math.min(4500, Math.max(450, budget * 480)) / 500) * 500
      const nearby = await landmarksNear(point, radius, lang)
      const plans = [...(shape === 'loop' ? loopPlans(nearby.list, point, budget) : outBackPlans(nearby.list, point, budget)), ...areaPlans(point, budget, shape)]

      let routeUnavailable = false
      let tries = 0
      let namedTries = 0
      const courses = []
      for (const plan of plans) {
        if (courses.length === count || tries >= ROUTE_TRIES || routeUnavailable) break
        if (plan.named && namedTries >= NAMED_TRIES) continue
        // A course drawn around the start gets one shorter second attempt when the paths ran long.
        for (let scale = 1, attempt = 0; attempt < 2 && tries < ROUTE_TRIES; attempt++) {
          tries++
          if (plan.named) namedTries++
          const stops = plan.named ? plan.stops : plan.make(scale)
          let measured
          try {
            const data = await route([point, ...stops.map((stop) => stop.point), point], plan.named ? 120 : 0)
            measured = data && measure(data, point, stops, plan)
          } catch {
            routeUnavailable = true
            break
          }
          if (!measured) break
          const minutes = Math.ceil(measured.km * pace)
          if (minutes > duration) {
            if (plan.named) break
            scale = duration / minutes * 0.9
            continue
          }
          // A course far shorter than the run is not worth offering; the next direction may do better.
          if (measured.km < budget * MIN_FILL) break
          if (!courses.some((other) => JSON.stringify(other.coordinates) === JSON.stringify(measured.coordinates))) {
            courses.push({ coordinates: measured.coordinates, distanceKm: Math.round(measured.km * 100) / 100, minutes, origin: point,
              landmarks: plan.named ? stops.map(({ name, point: at }) => ({ name, point: at })) : [], kind: plan.kind, heading: plan.heading })
          }
          break
        }
      }
      // Landmark courses first, then the ones that fill most of the run.
      courses.sort((a, b) => Number(!a.landmarks.length) - Number(!b.landmarks.length) || b.minutes - a.minutes)
      return courses.length ? result(courses, null, nearby.source) : result([], routeUnavailable ? 'map-unavailable' : 'no-loop', nearby.source)
    })
  }

  return { places: searchPlaces, course, weather }
}
