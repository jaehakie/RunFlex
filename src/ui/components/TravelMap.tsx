import { circleMarker, map, polyline, tileLayer } from 'leaflet'
import { useEffect, useRef } from 'react'
import 'leaflet/dist/leaflet.css'
import type { Course } from '../state/travel'

export default function TravelMap({ course, label }: { course: Course; label: string }) {
  const element = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!element.current) return
    const view = map(element.current, { scrollWheelZoom: false })
    tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(view)
    polyline(course.coordinates, { color: '#fff', weight: 8, interactive: false }).addTo(view)
    const line = polyline(course.coordinates, { color: '#326747', weight: 5 }).addTo(view)
    circleMarker(course.origin, { radius: 7, color: '#fff', fillColor: '#326747', fillOpacity: 1 }).addTo(view)
    for (const stop of course.landmarks) {
      circleMarker(stop.point, { radius: 6, color: '#fff', fillColor: '#8a4510', fillOpacity: 1 }).addTo(view)
    }
    view.fitBounds(line.getBounds(), { padding: [22, 22], maxZoom: 16 })
    return () => { view.remove() }
  }, [course])

  return <div className="travel-map" ref={element} role="region" aria-label={label} />
}
