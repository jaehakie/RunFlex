import type { ChangeKind, Notice } from '../core/engine'
import type { Reason } from '../core/planner'
import type { ViolationCode } from '../core/rules'
import { formatHM, minutesOfDay, type Instant } from '../core/time'
import type { Lang, LocalizedText, PrepTaskKind, TaskStatus, WorkoutType } from '../core/types'
import type { Effort, Step } from '../core/workouts'

const en = {
  appName: 'RunFlex',
  tagline: 'Running coach for changing schedules',
  tabs: { today: 'Today', week: 'Week', simulate: 'Simulate', settings: 'Settings' },
  navigation: 'Sections',
  close: 'Close notification',
  min: (n: number) => `${n} min`,
  raceIn: (race: string, days: number) => `${race} in ${days} days`,
  now: 'Now',
  localTime: (city: string) => `${city} time`,

  workout: {
    easy: 'Easy run',
    recovery: 'Recovery run',
    long: 'Long run',
    tempo: 'Tempo run',
    intervals: 'Intervals',
  } satisfies Record<WorkoutType, string>,
  purpose: {
    easy: 'Builds your aerobic base at a relaxed effort.',
    recovery: 'Helps you recover. Keep it very easy.',
    long: 'Builds the endurance to cover the marathon distance.',
    tempo: 'Raises the effort you can hold for a long time.',
    intervals: 'Improves running economy with short, hard repeats.',
  } satisfies Record<WorkoutType, string>,
  contribution: {
    easy: 'Most of a marathon week is easy running. It adds time on your feet without heavy fatigue.',
    recovery: 'Lets your body absorb the harder sessions so you arrive fresh at the next one.',
    long: 'The key session for finishing. It is also where you rehearse fueling and learn how late miles feel.',
    tempo: 'Makes a steady marathon effort feel easier on race day.',
    intervals: 'Keeps some speed in your legs. It stays a small part of the week.',
  } satisfies Record<WorkoutType, string>,
  effort: {
    'very-easy': 'Very easy: you can chat freely',
    easy: 'Easy: you can talk in full sentences',
    'comfortably-hard': 'Comfortably hard: a few words at a time',
    hard: 'Hard: talking is difficult',
  } satisfies Record<Effort, string>,
  step: (s: Step) => {
    if (s.kind === 'repeats' && s.reps) return `${s.reps.count} × ${s.reps.hardMin} min hard, ${s.reps.easyMin} min easy`
    return { warmup: 'Warm-up', main: 'Main', repeats: 'Repeats', cooldown: 'Cool-down' }[s.kind]
  },

  today: {
    title: 'Today',
    recommendation: 'Today’s recommendation',
    compare: 'Compare plan changes',
    rest: 'Rest day.',
    done: 'Today’s run is done.',
    next: (what: string) => `Next: ${what}`,
    noNext: 'No more runs planned this week.',
    timing: (start: string, end: string, leave: string, done: string) =>
      `Run ${start}–${end}. Start getting ready at ${leave}, done by ${done}.`,
    fits: (from: string, to: string, buffer: number) =>
      `You are free ${from}–${to}. The run and a ${buffer}-minute buffer fit inside.`,
    tentative: (event: string) => `This overlaps “${event}”, which is not confirmed yet.`,
    outside: 'This is outside your usual training times.',
    conflict: (workout: string, time: string, event: string) => `Your ${workout} at ${time} now overlaps “${event}”.`,
    seeProposal: 'Review the suggested update.',
    dismissedHint: 'You dismissed the suggestion, so the plan still has this conflict.',
    review: 'Review suggestion',
    purpose: 'Purpose',
    contribution: 'Race goal',
    structure: 'Structure',
    whyFits: 'Why it fits',
    carries: 'Race prep on this run',
  },

  week: {
    title: 'This week',
    progress: (done: number, total: number, doneMin: number, totalMin: number) =>
      `${done} of ${total} runs done · ${doneMin} of ${totalMin} min`,
    longShare: (pct: number) =>
      `The long run is ${pct}% of this week’s running. Coaching guidelines suggest about 25–30%. This is a note, not a rule.`,
    rest: 'Rest',
    completed: 'Done',
    tentative: 'tentative',
    proposed: 'Suggested',
    accepted: 'Accepted',
    conflict: (event: string) => `Conflict with ${event}`,
    changed: 'change proposed',
    leaves: 'moves away',
    dropped: 'skipped',
    showing: 'Accepted plan, with the pending suggestion marked',
  },

  tasks: {
    title: 'Race preparation',
    accepted: 'Accepted plan',
    proposed: 'Proposed plan',
    kind: {
      'fueling-rehearsal': 'Fueling rehearsal',
      'late-run-check': 'Late-run check-in',
    } satisfies Record<PrepTaskKind, string>,
    detail: {
      'fueling-rehearsal': 'Take carbs and fluids during the run the way you plan to on race day.',
      'late-run-check': 'Note how your legs and form feel in the last 20 minutes.',
    } satisfies Record<PrepTaskKind, string>,
    needs: (min: number) => `Needs a run of at least ${min} min.`,
    status: {
      scheduled: (when: string) => `Scheduled: ${when}`,
      open: () => 'Open. No run this week is long enough yet. It comes back when time opens up.',
      ran: () => 'Run done. Recording the outcome comes in the next milestone.',
    } satisfies Record<TaskStatus, (when: string) => string>,
  },

  proposal: {
    title: 'Suggested update',
    intro: 'Nothing changes until you apply it.',
    reason: {
      conflict: (event: string) => `“${event}” now overlaps it.`,
      swap: (workout: string) => `Moved to make room for the ${workout}.`,
      filler: (workout: string) => `Your ${workout} moved, so a short easy run uses the time left today.`,
      opportunity: () => 'Time opened up, so it is back on the plan.',
      'user-edit': () => 'You changed this.',
      'rest-chosen': () => 'You chose to rest today.',
    } satisfies Record<Reason['code'], (name: string) => string>,
    kind: {
      move: 'Move',
      resize: 'Shorten',
      'move-resize': 'Move and shorten',
      convert: 'Change',
      drop: 'Skip',
      restore: 'Back on the plan',
      add: 'Add',
    } satisfies Record<ChangeKind, string>,
    lengthen: 'Lengthen',
    moveLengthen: 'Move and lengthen',
    skipEasy: 'Rest day instead',
    skipHard: 'Skip this week',
    question: 'Needs your answer',
    askTentative: (event: string, range: string) => `Is “${event}” happening? This run needs ${range}, including the buffer.`,
    askOutside: (range: string) => `${range} is outside your usual training times. Can you run then?`,
    tentativeFree: 'Not happening, I’m free',
    tentativeBusy: 'It’s on',
    outsideYes: 'Yes, that works',
    outsideNo: 'No',
    apply: 'Apply',
    dismiss: 'Dismiss',
    rest: 'Rest today',
    edit: 'Edit',
    done: 'Done',
    start: 'Start',
    length: 'Minutes',
    answerFirst: 'Answer the question first.',
    fixFirst: 'Fix the problem above first.',
    taskEffect: 'Race prep',
    edited: 'Edited by you',
  },

  violation: {
    'in-past': () => 'That time has already passed.',
    'outside-day-window': () => 'Outside the hours you train (06:00–21:30).',
    'overlap-event': (event: string) => `Runs into “${event}”, including the buffer.`,
    'unavailable-range': () => 'Overlaps time you marked as unavailable.',
    'too-short': () => 'Shorter than 20 minutes.',
    spike: (limit: string) =>
      `More than 10% longer than your longest run in the past 30 days (limit ${limit}). Big jumps in a single run raise injury risk.`,
    'overlap-workout': () => 'Overlaps another run.',
    'two-on-day': () => 'Another run is already planned that day.',
    'hard-adjacent': () => 'Sits next to another hard session.',
    'multiple-long': () => 'Only one long run a week.',
    'completed-changed': () => 'Completed runs cannot change.',
  } satisfies Record<ViolationCode, (detail: string) => string>,

  notice: {
    'new-proposal': 'Your calendar changed. Here is a suggested update.',
    'proposal-replaced': 'A newer change made the last suggestion outdated, so it was replaced.',
    'proposal-unchanged': 'The calendar changed, but the suggestion still holds.',
    'proposal-updated': 'Suggestion updated.',
    'proposal-withdrawn': 'The conflict went away, so the suggestion was withdrawn. Your plan stays as it is.',
    'plan-still-valid': 'The calendar changed, and your plan still works.',
    'still-dismissed': 'You dismissed this suggestion earlier. Your plan still has a conflict.',
    applied: 'Plan updated.',
    dismissed: 'Suggestion dismissed. Your plan did not change.',
  } satisfies Record<Notice, string>,

  simulate: {
    title: 'Simulate calendar changes',
    intro: 'Pick a scenario, then play its calendar changes one at a time. RunFlex reacts to each one.',
    scenario: 'Scenario',
    steps: 'Calendar changes',
    play: 'Play next change',
    allPlayed: 'All changes played.',
    reset: 'Restart scenario',
  },

  settings: {
    title: 'Settings',
    language: 'Language',
    buffer: 'Preparation and cleanup buffer',
    bufferHint: 'Time around each run for getting ready and cleaning up. A third goes before the run.',
    about: 'About this prototype',
    aboutText:
      'This prototype uses a sample calendar and a fictional runner. Reloading resets the scenario and plan. The browser remembers your language preference.',
  },
}

export type Messages = typeof en

const ko: Messages = {
  appName: 'RunFlex',
  tagline: '일정이 바뀌어도 이어가는 러닝 코치',
  tabs: { today: '오늘', week: '이번 주', simulate: '시뮬레이션', settings: '설정' },
  navigation: '주 메뉴',
  close: '알림 닫기',
  min: (n) => `${n}분`,
  raceIn: (race, days) => `${race}까지 ${days}일`,
  now: '현재',
  localTime: (city) => `${city} 시간`,

  workout: { easy: '이지런', recovery: '회복주', long: '롱런', tempo: '템포런', intervals: '인터벌' },
  purpose: {
    easy: '편한 강도로 유산소 기초를 쌓습니다.',
    recovery: '회복을 돕습니다. 아주 편하게 뛰세요.',
    long: '마라톤 거리를 버틸 지구력을 기릅니다.',
    tempo: '오래 유지할 수 있는 강도를 끌어올립니다.',
    intervals: '짧고 강한 반복으로 달리기 효율을 높입니다.',
  },
  contribution: {
    easy: '마라톤 훈련의 대부분은 편한 달리기입니다. 큰 피로 없이 달리는 시간을 늘려 줍니다.',
    recovery: '강한 훈련의 효과를 흡수하고 다음 훈련에 회복된 상태로 임하게 합니다.',
    long: '완주를 위한 핵심 훈련입니다. 보급을 연습하고 후반의 느낌을 익히는 기회이기도 합니다.',
    tempo: '대회 날 일정한 마라톤 강도를 더 편하게 느끼게 합니다.',
    intervals: '다리에 스피드를 유지해 줍니다. 한 주에서 작은 비중만 차지합니다.',
  },
  effort: {
    'very-easy': '아주 편하게: 자유롭게 대화할 수 있는 정도',
    easy: '편하게: 문장으로 대화할 수 있는 정도',
    'comfortably-hard': '약간 힘들게: 몇 단어씩 말할 수 있는 정도',
    hard: '힘들게: 말하기 어려운 정도',
  },
  step: (s) => {
    if (s.kind === 'repeats' && s.reps) return `${s.reps.count}회 반복: 강하게 ${s.reps.hardMin}분, 편하게 ${s.reps.easyMin}분`
    return { warmup: '워밍업', main: '본 운동', repeats: '반복', cooldown: '쿨다운' }[s.kind]
  },

  today: {
    title: '오늘',
    recommendation: '오늘의 추천 운동',
    compare: '계획 변경 비교',
    rest: '쉬는 날입니다.',
    done: '오늘 운동을 마쳤습니다.',
    next: (what) => `다음: ${what}`,
    noNext: '이번 주에 남은 운동이 없습니다.',
    timing: (start, end, leave, done) => `${start}–${end}에 달립니다. ${leave}부터 준비하고 ${done}까지 마무리하세요.`,
    fits: (from, to, buffer) => `${from}–${to}에 시간이 비어 있습니다. 운동과 버퍼 ${buffer}분이 이 안에 들어갑니다.`,
    tentative: (event) => `아직 확정되지 않은 “${event}” 일정과 겹칩니다.`,
    outside: '평소 훈련 시간대를 벗어납니다.',
    conflict: (workout, time, event) => `${time} ${workout}이 “${event}” 일정과 겹치게 됐습니다.`,
    seeProposal: '변경 제안을 확인하세요.',
    dismissedHint: '제안을 거절해서 계획에 이 충돌이 남아 있습니다.',
    review: '제안 다시 보기',
    purpose: '목적',
    contribution: '대회 목표',
    structure: '구성',
    whyFits: '이 시간인 이유',
    carries: '이 운동에서 할 대회 준비',
  },

  week: {
    title: '이번 주',
    progress: (done, total, doneMin, totalMin) => `${total}회 중 ${done}회 완료 · ${totalMin}분 중 ${doneMin}분`,
    longShare: (pct) => `롱런이 이번 주 달리기의 ${pct}%입니다. 코칭 가이드라인은 25–30% 정도를 권합니다. 규칙이 아닌 참고 사항입니다.`,
    rest: '휴식',
    completed: '완료',
    tentative: '미정',
    proposed: '제안',
    accepted: '확정',
    conflict: (event) => `${event} 일정과 충돌`,
    changed: '변경 제안 있음',
    leaves: '다른 날로 이동',
    dropped: '건너뜀',
    showing: '확정된 계획에 대기 중인 제안을 표시했습니다',
  },

  tasks: {
    title: '대회 준비',
    accepted: '확정 계획',
    proposed: '제안된 계획',
    kind: { 'fueling-rehearsal': '보급 연습', 'late-run-check': '후반 컨디션 점검' },
    detail: {
      'fueling-rehearsal': '대회 날 계획대로 달리는 중에 탄수화물과 수분을 섭취해 봅니다.',
      'late-run-check': '마지막 20분 동안 다리와 자세가 어떤지 기록합니다.',
    },
    needs: (min) => `${min}분 이상 달리는 운동이 필요합니다.`,
    status: {
      scheduled: (when) => `예정: ${when}`,
      open: () => '미해결. 이번 주에 충분히 긴 운동이 아직 없습니다. 시간이 생기면 다시 제안합니다.',
      ran: () => '운동 완료. 결과 기록은 다음 마일스톤에서 추가됩니다.',
    },
  },

  proposal: {
    title: '변경 제안',
    intro: '적용하기 전까지는 아무것도 바뀌지 않습니다.',
    reason: {
      conflict: (event) => `“${event}” 일정과 겹칩니다.`,
      swap: (workout) => `${workout}에 자리를 내주기 위해 옮겼습니다.`,
      filler: (workout) => `${workout}이 옮겨져 오늘 남은 시간에 짧은 이지런을 넣었습니다.`,
      opportunity: () => '시간이 생겨 다시 계획에 넣었습니다.',
      'user-edit': () => '직접 수정했습니다.',
      'rest-chosen': () => '오늘은 쉬기로 했습니다.',
    },
    kind: {
      move: '이동',
      resize: '단축',
      'move-resize': '이동 및 단축',
      convert: '변경',
      drop: '건너뜀',
      restore: '다시 추가',
      add: '추가',
    },
    lengthen: '연장',
    moveLengthen: '이동 및 연장',
    skipEasy: '대신 휴식',
    skipHard: '이번 주는 건너뜀',
    question: '답변이 필요합니다',
    askTentative: (event, range) => `“${event}” 일정이 진행되나요? 준비와 정리를 포함해 ${range} 시간이 필요합니다.`,
    askOutside: (range) => `${range} 시간대는 평소 훈련 시간이 아닙니다. 이때 달릴 수 있나요?`,
    tentativeFree: '안 해요, 시간 돼요',
    tentativeBusy: '진행해요',
    outsideYes: '가능해요',
    outsideNo: '안 돼요',
    apply: '적용',
    dismiss: '거절',
    rest: '오늘은 휴식',
    edit: '수정',
    done: '완료',
    start: '시작',
    length: '시간(분)',
    answerFirst: '먼저 질문에 답해 주세요.',
    fixFirst: '위의 문제를 먼저 해결해 주세요.',
    taskEffect: '대회 준비',
    edited: '직접 수정함',
  },

  violation: {
    'in-past': () => '이미 지난 시간입니다.',
    'outside-day-window': () => '훈련 가능한 시간(06:00–21:30)을 벗어납니다.',
    'overlap-event': (event) => `버퍼를 포함하면 “${event}” 일정과 겹칩니다.`,
    'unavailable-range': () => '시간이 없다고 답한 구간과 겹칩니다.',
    'too-short': () => '20분보다 짧습니다.',
    spike: (limit) => `최근 30일 최장 런보다 10% 넘게 깁니다(한도 ${limit}). 한 번에 크게 늘리면 부상 위험이 높아집니다.`,
    'overlap-workout': () => '다른 운동과 겹칩니다.',
    'two-on-day': () => '그날 이미 다른 운동이 있습니다.',
    'hard-adjacent': () => '다른 강한 훈련과 연달아 있습니다.',
    'multiple-long': () => '롱런은 주 1회만 가능합니다.',
    'completed-changed': () => '완료한 운동은 바꿀 수 없습니다.',
  },

  notice: {
    'new-proposal': '일정이 바뀌어 계획 변경을 제안합니다.',
    'proposal-replaced': '새 일정 변경으로 이전 제안이 맞지 않게 되어 새 제안으로 바꿨습니다.',
    'proposal-unchanged': '일정이 바뀌었지만 기존 제안은 그대로 유효합니다.',
    'proposal-updated': '제안을 업데이트했습니다.',
    'proposal-withdrawn': '충돌이 사라져 제안을 철회했습니다. 계획은 그대로입니다.',
    'plan-still-valid': '일정이 바뀌었지만 지금 계획 그대로 괜찮습니다.',
    'still-dismissed': '이전에 거절한 제안입니다. 계획에는 여전히 충돌이 있습니다.',
    applied: '계획을 업데이트했습니다.',
    dismissed: '제안을 거절했습니다. 계획은 바뀌지 않았습니다.',
  },

  simulate: {
    title: '일정 변경 시뮬레이션',
    intro: '시나리오를 고른 뒤 일정 변경을 하나씩 재생하세요. RunFlex가 변경마다 반응합니다.',
    scenario: '시나리오',
    steps: '일정 변경',
    play: '다음 변경 재생',
    allPlayed: '모든 변경을 재생했습니다.',
    reset: '시나리오 처음부터',
  },

  settings: {
    title: '설정',
    language: '언어',
    buffer: '준비 및 정리 버퍼',
    bufferHint: '운동 전후로 준비하고 정리하는 시간입니다. 3분의 1은 운동 전에 둡니다.',
    about: '이 프로토타입에 대해',
    aboutText:
      '샘플 캘린더와 가상의 러너로 만든 프로토타입입니다. 새로고침하면 시나리오와 계획이 초기화됩니다. 언어 설정은 브라우저에 저장됩니다.',
  },
}

export const messages: Record<Lang, Messages> = { en, ko }

export const pick = (text: LocalizedText, lang: Lang) => text[lang]

const CITY: Record<string, LocalizedText> = {
  'Asia/Seoul': { en: 'Seoul', ko: '서울' },
  'Australia/Sydney': { en: 'Sydney', ko: '시드니' },
}

export const cityOf = (zone: string, lang: Lang) => CITY[zone]?.[lang] ?? zone

export const fmtTime = (t: Instant, zone: string) => formatHM(minutesOfDay(t, zone))

const locale = (lang: Lang) => (lang === 'ko' ? 'ko-KR' : 'en-GB')

/** A plan day such as "Sat 12 Dec" or "12월 12일 (토)". */
export function fmtDay(dayId: string, lang: Lang): string {
  return new Intl.DateTimeFormat(locale(lang), { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(
    new Date(`${dayId}T00:00:00Z`),
  )
}
