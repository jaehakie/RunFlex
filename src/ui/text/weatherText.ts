import type { WeatherCode } from '../../data/weatherAdvice'

export const adviceText: Record<WeatherCode, { ko: string; en: string }> = {
  thunderstorm: { ko: '뇌우가 예보됐어요. 실내에서 하거나 다른 시간으로 옮겨요.', en: 'Thunderstorms are forecast. Train indoors or move the run.' },
  ice: { ko: '눈이나 얼음으로 미끄러울 수 있어요. 보폭을 줄이고 빠르게 달리지 않아요.', en: 'Snow or ice may be slippery. Shorten your stride and skip fast running.' },
  'heat-high': { ko: '많이 더워요. 더 짧게, 평소보다 천천히 달리고 물을 챙겨요.', en: 'It is very hot. Run shorter and slower, and carry water.' },
  heat: { ko: '더운 편이에요. 평소보다 천천히 달리고 물을 챙겨요.', en: 'It is warm. Slow down a little and bring water.' },
  'cold-high': { ko: '매우 추워요. 피부를 가리고 짧게 달려요.', en: 'It is bitterly cold. Cover your skin and keep it short.' },
  cold: { ko: '추워요. 여러 겹 입고 준비 운동을 길게 해요.', en: 'It is cold. Layer up and warm up for longer.' },
  'wind-high': { ko: '바람이 매우 강해요. 편한 강도로 낮춰요.', en: 'The wind is very strong. Keep the effort easy.' },
  wind: { ko: '바람이 강해요. 맞바람으로 먼저 출발해요.', en: 'It is windy. Head out into the wind first.' },
  rain: { ko: '비가 올 가능성이 높아요. 젖어도 되는 옷과 모자를 챙겨요.', en: 'Rain is likely. Wear kit that can get wet and a cap.' },
}
