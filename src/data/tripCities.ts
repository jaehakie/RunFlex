import type { LocalizedText } from '../core/types'

/** A place a run can start from, such as a station or a beach. */
export interface TripStart { id: string; name: LocalizedText; point: [number, number] }
export interface TripCity { id: string; name: LocalizedText; zone: string; starts: TripStart[] }

/**
 * Cities with built-in landmarks on the server, so a course is available even when the live
 * map lookup is not. The first start of each city is its usual base.
 */
export const tripCities: TripCity[] = [
  { id: 'tokyo', name: { ko: '도쿄', en: 'Tokyo' }, zone: 'Asia/Tokyo', starts: [
    { id: 'shinjuku', name: { ko: '신주쿠역', en: 'Shinjuku Station' }, point: [35.6896, 139.7006] },
    { id: 'station', name: { ko: '도쿄역·황궁', en: 'Tokyo Station' }, point: [35.6826, 139.7648] },
    { id: 'shibuya', name: { ko: '시부야역', en: 'Shibuya Station' }, point: [35.6593, 139.7002] },
    { id: 'ueno', name: { ko: '우에노역', en: 'Ueno Station' }, point: [35.712, 139.777] },
    { id: 'asakusa', name: { ko: '아사쿠사', en: 'Asakusa' }, point: [35.7108, 139.7978] },
  ] },
  { id: 'sendai', name: { ko: '센다이', en: 'Sendai' }, zone: 'Asia/Tokyo', starts: [
    { id: 'station', name: { ko: '센다이역', en: 'Sendai Station' }, point: [38.2601, 140.8824] },
  ] },
  { id: 'sapporo', name: { ko: '삿포로', en: 'Sapporo' }, zone: 'Asia/Tokyo', starts: [
    { id: 'odori', name: { ko: '오도리 공원', en: 'Odori Park' }, point: [43.0611, 141.3565] },
    { id: 'station', name: { ko: '삿포로역', en: 'Sapporo Station' }, point: [43.0687, 141.3508] },
    { id: 'susukino', name: { ko: '스스키노', en: 'Susukino' }, point: [43.0554, 141.3534] },
  ] },
  { id: 'hakodate', name: { ko: '하코다테', en: 'Hakodate' }, zone: 'Asia/Tokyo', starts: [
    { id: 'station', name: { ko: '하코다테역', en: 'Hakodate Station' }, point: [41.7743, 140.7263] },
    { id: 'goryokaku', name: { ko: '고료카쿠', en: 'Goryokaku' }, point: [41.7946, 140.754] },
    { id: 'motomachi', name: { ko: '모토마치', en: 'Motomachi' }, point: [41.7653, 140.7094] },
  ] },
  { id: 'sydney', name: { ko: '시드니', en: 'Sydney' }, zone: 'Australia/Sydney', starts: [
    { id: 'quay', name: { ko: '서큘러 키', en: 'Circular Quay' }, point: [-33.8614, 151.2107] },
    { id: 'townhall', name: { ko: '타운홀', en: 'Town Hall' }, point: [-33.8732, 151.2062] },
    { id: 'bondi', name: { ko: '본다이 해변', en: 'Bondi Beach' }, point: [-33.8907, 151.2724] },
    { id: 'manly', name: { ko: '맨리', en: 'Manly' }, point: [-33.7998, 151.2844] },
  ] },
  { id: 'melbourne', name: { ko: '멜버른', en: 'Melbourne' }, zone: 'Australia/Melbourne', starts: [
    { id: 'flinders', name: { ko: '플린더스 스트리트역', en: 'Flinders Street Station' }, point: [-37.8184, 144.9665] },
    { id: 'stkilda', name: { ko: '세인트킬다', en: 'St Kilda' }, point: [-37.8681, 144.9742] },
  ] },
  { id: 'canberra', name: { ko: '캔버라', en: 'Canberra' }, zone: 'Australia/Sydney', starts: [
    { id: 'civic', name: { ko: '시빅', en: 'Civic' }, point: [-35.2783, 149.1323] },
    { id: 'parliament', name: { ko: '국회의사당', en: 'Parliament House' }, point: [-35.3076, 149.1246] },
  ] },
  { id: 'brisbane', name: { ko: '브리즈번', en: 'Brisbane' }, zone: 'Australia/Brisbane', starts: [
    { id: 'city', name: { ko: '킹 조지 광장', en: 'King George Square' }, point: [-27.4685, 153.024] },
    { id: 'southbank', name: { ko: '사우스뱅크', en: 'South Bank' }, point: [-27.4776, 153.0224] },
  ] },
  { id: 'goldcoast', name: { ko: '골드코스트', en: 'Gold Coast' }, zone: 'Australia/Brisbane', starts: [
    { id: 'surfers', name: { ko: '서퍼스 파라다이스', en: 'Surfers Paradise' }, point: [-28.0022, 153.4308] },
    { id: 'broadbeach', name: { ko: '브로드비치', en: 'Broadbeach' }, point: [-28.0284, 153.4345] },
    { id: 'burleigh', name: { ko: '벌리 헤즈', en: 'Burleigh Heads' }, point: [-28.0837, 153.4507] },
    { id: 'coolangatta', name: { ko: '쿨랑가타', en: 'Coolangatta' }, point: [-28.166, 153.5384] },
  ] },
]
