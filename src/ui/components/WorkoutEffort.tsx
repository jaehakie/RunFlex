import { effortTargets } from '../../core/checkIn'
import type { Lang, WorkoutType } from '../../core/types'

export function WorkoutEffort({ type, lang }: { type: WorkoutType; lang: Lang }) {
  const [low, high] = effortTargets[type]
  const hard = type === 'tempo' || type === 'intervals'
  const recovery = type === 'recovery'
  const ko = lang === 'ko'
  const description = hard ? (ko ? '숨을 고르기 전에는 몇 마디만 할 수 있는 정도예요.' : 'You can say a few words before pausing for breath.')
    : recovery ? (ko ? '편하게 대화를 이어갈 수 있는 정도로 달려요.' : 'Run gently enough to carry on a relaxed conversation.')
      : (ko ? '문장으로 대화할 수 있는 정도의 페이스예요.' : 'Run at a pace where you can still speak in sentences.')
  return <span className="workout-effort"><strong>{ko ? `목표 체감 강도 ${low}–${high}/10` : `Target effort ${low}–${high}/10`}</strong> · {description}</span>
}
