import type { ChangeKind, Notice } from '../core/engine'
import type { Reason } from '../core/planner'
import type { ViolationCode } from '../core/rules'
import { formatHM, minutesOfDay, type Instant } from '../core/time'
import type { CheckInInput, Lang, LocalizedText, PrepTaskKind, SkipReason, TaskResult, TaskStatus, WorkoutType } from '../core/types'
import type { Effort, Step } from '../core/workouts'

const en = {
  appName: 'RunFlex',
  tabs: { today: 'Today', week: 'Week', simulate: 'Simulate', settings: 'Settings' },
  navigation: 'Sections',
  close: 'Close notification',
  storageError: 'RunFlex can’t save in this browser. Changes are available until you close or reload this page.',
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
    page: 'Your run today',
    title: 'Today',
    recommendation: 'Today’s recommendation',
    compare: 'Review plan changes',
    openWorkout: 'See workout steps',
    details: 'Workout details',
    upcoming: 'Upcoming runs',
    rest: 'Rest day.',
    done: 'Today’s run is done.',
    next: (what: string) => `Next: ${what}`,
    noNext: 'No more runs planned this week.',
    prepWindow: (prep: string, end: string) => `Get ready at ${prep} · Finish by ${end}`,
    fits: (from: string, to: string, buffer: number) =>
      `You are free ${from}–${to}. The run and a ${buffer}-minute buffer fit inside.`,
    tentative: (event: string) => `This overlaps “${event}”, which is not confirmed yet.`,
    outside: 'This is outside your usual training times.',
    conflict: (workout: string, time: string, event: string) => `Your ${workout} at ${time} now overlaps “${event}”.`,
    dismissedHint: 'You dismissed the suggestion, so the plan still has this conflict.',
    review: 'Review suggestion',
    purpose: 'Purpose',
    contribution: 'Race goal',
    structure: 'Structure',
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
    notDone: 'Open. Try again on a later long run.',
    result: { done: 'Mark as done', 'not-done': 'Keep open' } satisfies Record<TaskResult, string>,
    status: {
      scheduled: (when: string) => `Scheduled: ${when}`,
      open: () => 'Open. No run this week is long enough yet. It comes back when time opens up.',
      ran: () => 'Run done. How did this go?',
      done: () => 'Completed',
    } satisfies Record<TaskStatus, (when: string) => string>,
  },

  checkIn: {
    title: 'Log a workout',
    ready: 'Your workout is ready to log',
    workout: 'Workout',
    outcomeLabel: 'What happened?',
    outcome: { completed: 'Completed', shortened: 'Shortened', skipped: 'Skipped' } satisfies Record<CheckInInput['outcome'], string>,
    actual: 'Actual minutes',
    effort: 'Effort (1–10)',
    effortHint: '1 is very easy. 10 is your hardest effort.',
    effortValue: (value: number) => `Effort ${value}/10`,
    skipReason: 'Why did you skip it?',
    reason: { assignment: 'Assignment', schedule: 'Schedule conflict', fatigue: 'Fatigue', other: 'Other' } satisfies Record<SkipReason, string>,
    note: 'Optional note',
    save: 'Save workout',
    taskResults: 'Race preparation results',
    taskLater: 'Answer later',
    taskDone: 'Done',
    taskOpen: 'Not done',
    history: 'Workout history',
    choose: 'Select',
    actualHint: (planned: string) => `Planned time: ${planned}.`,
  },

  proposal: {
    title: 'Suggested update',
    intro: 'Compare the two plans before you decide.',
    reason: {
      conflict: (event: string) => `“${event}” now overlaps it.`,
      swap: (workout: string) => `Moved to make room for the ${workout}.`,
      filler: (workout: string) => `Your ${workout} moved, so a short easy run uses the time left today.`,
      opportunity: () => 'Time opened up, so it is back on the plan.',
      'user-edit': () => 'You changed this.',
      'rest-chosen': () => 'You chose to rest today.',
      'high-effort': (effort: string) => `You logged effort ${effort}/10. Take the next hard session easier.`,
      fatigue: () => 'You skipped the last run because of fatigue. Take the next hard session easier.',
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
    apply: 'Use this plan',
    dismiss: 'Keep current plan',
    rest: 'Preview a rest day',
    edit: 'Edit time or length',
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
    'checkin-saved': 'Workout saved.',
    'checkin-recovery': 'Workout saved. There’s a recovery suggestion for your next hard session.',
    'checkin-keep': 'Workout saved. Your upcoming sessions can stay as planned.',
    'task-saved': 'Race preparation result saved.',
    'goal-saved': 'Race goal saved.',
  } satisfies Record<Notice, string>,

  simulate: {
    title: 'Simulate calendar changes',
    intro: 'Pick a scenario, then play its calendar changes one at a time. RunFlex reacts to each one.',
    scenario: 'Scenario',
    steps: 'Calendar changes',
    play: 'Play next change',
    allPlayed: 'All changes played.',
    reset: 'Restart scenario',
    resetConfirm: 'Restart this scenario and clear its saved plan and workout history?',
    nextDay: 'Advance to the next day',
  },

  settings: {
    title: 'Settings',
    race: 'Race goal',
    raceName: 'Race name',
    raceDate: 'Race date',
    finish: 'Goal: finish the race',
    saveGoal: 'Save race goal',
    language: 'Language',
    buffer: 'Preparation and cleanup buffer',
    bufferHint: 'Time around each run for getting ready and cleaning up. A third goes before the run.',
    about: 'About this prototype',
    aboutText:
      'The calendar is a sample. This browser saves your goal, plan and workout records for each scenario.',
  },
}

export type Messages = typeof en

const ko: Messages = {
  appName: 'RunFlex',
  tabs: { today: '오늘', week: '이번 주', simulate: '시뮬레이션', settings: '설정' },
  navigation: '주 메뉴',
  close: '알림 닫기',
  storageError: '이 브라우저에 기록을 저장할 수 없어요. 이 화면을 닫거나 새로고침하면 변경 내용이 사라져요.',
  min: (n) => `${n}분`,
  raceIn: (race, days) => `${race}까지 ${days}일`,
  now: '현재',
  localTime: (city) => `${city} 시간`,

  workout: { easy: '이지런', recovery: '회복주', long: '롱런', tempo: '템포런', intervals: '인터벌' },
  purpose: {
    easy: '편하게 달리면서 유산소 기초를 쌓아요.',
    recovery: '아주 편하게 달리면서 몸을 회복해요.',
    long: '오래 달리면서 마라톤에 필요한 지구력을 길러요.',
    tempo: '조금 힘든 속도를 오래 유지하는 연습을 해요.',
    intervals: '짧게 빠르게 달리고 쉬는 동작을 반복해요.',
  },
  contribution: {
    easy: '피로를 덜 쌓으면서 마라톤을 위한 달리기 시간을 늘려요.',
    recovery: '몸이 회복할 시간을 주고 다음 훈련을 준비해요.',
    long: '완주에 필요한 체력을 기르고, 달리면서 먹고 마시는 연습을 해요.',
    tempo: '대회에서 일정한 속도를 더 편하게 유지할 수 있어요.',
    intervals: '짧은 시간에 빠르게 달리는 감각을 익혀요.',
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
    page: '오늘의 러닝',
    title: '오늘',
    recommendation: '오늘의 추천 운동',
    compare: '변경안 비교하기',
    openWorkout: '운동 구성 보기',
    details: '운동 자세히 보기',
    upcoming: '이번 주 남은 운동',
    rest: '오늘은 쉬어요',
    done: '오늘 운동을 마쳤어요',
    next: (what) => `다음 운동 · ${what}`,
    noNext: '이번 주 운동은 여기까지예요.',
    prepWindow: (prep, end) => `${prep}부터 준비 · ${end}까지 정리`,
    fits: (from, to, buffer) => `${from}–${to} 사이에 운동과 준비·정리 ${buffer}분을 모두 할 수 있어요.`,
    tentative: (event) => `아직 확정하지 않은 “${event}” 일정과 겹쳐요.`,
    outside: '평소와 다른 시간에 달려요.',
    conflict: (workout, time, event) => `${time} ${workout}이 “${event}” 일정과 겹쳐요.`,
    dismissedHint: '기존 계획을 유지했어요. 시간이 맞는지 다시 확인할 수 있어요.',
    review: '제안 다시 보기',
    purpose: '목적',
    contribution: '대회 목표',
    structure: '구성',
    carries: '이 운동에서 할 대회 준비',
  },

  week: {
    title: '이번 주 계획',
    progress: (done, total, doneMin, totalMin) => `${total}회 중 ${done}회 완료 · ${totalMin}분 중 ${doneMin}분`,
    longShare: (pct) => `이번 주 달리기에서 롱런이 ${pct}%를 차지해요. 가이드라인은 25–30% 정도를 권해요.`,
    rest: '휴식',
    completed: '완료',
    tentative: '미정',
    proposed: '제안',
    accepted: '확정',
    conflict: (event) => `${event} 일정과 충돌`,
    changed: '변경 제안 있음',
    leaves: '다른 날로 이동',
    dropped: '건너뜀',
    showing: '확정된 운동과 바꿀 수 있는 운동을 함께 보여줘요.',
  },

  tasks: {
    title: '대회 준비',
    accepted: '확정 계획',
    proposed: '제안된 계획',
    kind: { 'fueling-rehearsal': '보급 연습', 'late-run-check': '후반 컨디션 점검' },
    detail: {
      'fueling-rehearsal': '대회 때처럼 달리면서 먹고 마시는 연습을 해요.',
      'late-run-check': '마지막 20분 동안 다리와 자세가 어떤지 살펴봐요.',
    },
    needs: (min) => `${min}분 이상 달릴 때 할 수 있어요.`,
    notDone: '미해결 · 다음 롱런에서 다시 해봐요.',
    result: { done: '완료로 표시하기', 'not-done': '미해결로 남기기' },
    status: {
      scheduled: (when) => `예정 · ${when}`,
      open: () => '미해결 · 알맞은 시간이 생기면 다시 제안해요.',
      ran: () => '운동을 마쳤어요. 과제 결과를 기록해요.',
      done: () => '완료했어요.',
    },
  },

  checkIn: {
    title: '운동 기록하기',
    ready: '운동 결과를 남겨요',
    workout: '기록할 운동',
    outcomeLabel: '운동을 어떻게 했나요?',
    outcome: { completed: '완료', shortened: '단축', skipped: '건너뜀' },
    actual: '실제 운동 시간(분)',
    effort: '체감 강도(1~10)',
    effortHint: '1은 아주 편함, 10은 최대한 힘들게 달린 정도예요.',
    effortValue: (value) => `체감 강도 ${value}/10`,
    skipReason: '왜 건너뛰었나요?',
    reason: { assignment: '과제', schedule: '일정 충돌', fatigue: '피로', other: '기타' },
    note: '메모(선택)',
    save: '운동 기록 저장하기',
    taskResults: '대회 준비 과제 결과',
    taskLater: '나중에 기록하기',
    taskDone: '완료했어요',
    taskOpen: '하지 못했어요',
    history: '운동 기록',
    choose: '선택해 주세요',
    actualHint: (planned) => `계획한 운동 시간은 ${planned}이에요.`,
  },

  proposal: {
    title: '변경 제안',
    intro: '확정 계획과 변경안을 비교하고 어떤 계획으로 달릴지 정해요.',
    reason: {
      conflict: (event) => `“${event}” 일정과 겹쳐요.`,
      swap: (workout) => `${workout}에 시간을 내려고 운동을 옮겼어요.`,
      filler: (workout) => `${workout}을 옮기고, 오늘 남은 시간에 짧게 달려요.`,
      opportunity: () => '달릴 시간이 생겨 다시 계획에 넣었어요.',
      'user-edit': () => '직접 고른 시간과 길이예요.',
      'rest-chosen': () => '오늘 운동을 휴식으로 바꿨어요.',
      'high-effort': (effort) => `체감 강도를 ${effort}/10으로 기록했어요. 다음 고강도 운동은 편하게 달려요.`,
      fatigue: () => '피로 때문에 운동을 건너뛰었어요. 다음 고강도 운동은 편하게 달려요.',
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
    question: '이때 달릴 수 있는지 확인해요',
    askTentative: (event, range) => `“${event}” 일정이 있나요? 준비와 정리까지 ${range} 동안 시간이 필요해요.`,
    askOutside: (range) => `평소와 다른 시간이에요. ${range}에 달릴 수 있나요?`,
    tentativeFree: '일정이 없어요',
    tentativeBusy: '일정이 있어요',
    outsideYes: '가능해요',
    outsideNo: '그때는 어려워요',
    apply: '이 계획으로 바꾸기',
    dismiss: '기존 계획 유지하기',
    rest: '오늘 쉬는 계획 보기',
    edit: '시간과 길이 바꾸기',
    done: '편집 닫기',
    start: '시작 시각',
    length: '운동 길이(분)',
    answerFirst: '시간을 확인하면 이 계획으로 바꿀 수 있어요.',
    fixFirst: '겹치거나 맞지 않는 시간을 조정해 주세요.',
    taskEffect: '대회 준비',
    edited: '직접 수정함',
  },

  violation: {
    'in-past': () => '준비할 수 있도록 지금보다 늦은 시간을 골라 주세요.',
    'outside-day-window': () => '06:00–21:30 사이에 준비와 정리까지 할 수 있는 시간을 골라 주세요.',
    'overlap-event': (event) => `준비와 정리까지 포함하면 “${event}” 일정과 겹쳐요.`,
    'unavailable-range': () => '달리기 어렵다고 답한 시간과 겹쳐요.',
    'too-short': () => '20분 이상 달리는 시간을 골라 주세요.',
    spike: (limit) => `최근 30일 기록을 바탕으로 ${limit}까지 권해요. 한 번에 크게 늘리면 다칠 위험이 높아져요.`,
    'overlap-workout': () => '다른 운동과 시간이 겹쳐요.',
    'two-on-day': () => '이날은 이미 다른 운동을 계획했어요.',
    'hard-adjacent': () => '강도 높은 운동 사이에 하루를 비워 주세요.',
    'multiple-long': () => '롱런은 한 주에 한 번 계획할 수 있어요.',
    'completed-changed': () => '이미 마친 운동은 그대로 두어요.',
  },

  notice: {
    'new-proposal': '새 일정에 맞춰 운동 계획을 제안해요.',
    'proposal-replaced': '가장 최근 일정에 맞춰 변경안을 다시 만들었어요.',
    'proposal-unchanged': '기존 제안을 그대로 사용할 수 있어요.',
    'proposal-updated': '바꾼 내용을 변경안에 반영했어요.',
    'proposal-withdrawn': '겹치는 일정이 사라져 기존 계획대로 달릴 수 있어요.',
    'plan-still-valid': '일정이 바뀌어도 지금 계획대로 달릴 수 있어요.',
    'still-dismissed': '이전에 유지한 계획에서 일정이 여전히 겹쳐요.',
    applied: '새 계획으로 바꿨어요.',
    dismissed: '기존 계획을 그대로 유지했어요.',
    'checkin-saved': '운동 기록을 저장했어요.',
    'checkin-recovery': '운동 기록을 저장했어요. 다음 고강도 운동을 회복주로 바꿀 수 있어요.',
    'checkin-keep': '운동 기록을 저장했어요. 다음 운동은 계획대로 할 수 있어요.',
    'task-saved': '대회 준비 과제 결과를 저장했어요.',
    'goal-saved': '대회 목표를 저장했어요.',
  },

  simulate: {
    title: '일정 바꿔보기',
    intro: '샘플 일정이 바뀌면 운동 계획이 어떻게 달라지는지 확인해요.',
    scenario: '시나리오 고르기',
    steps: '일정 변경',
    play: '다음 일정 변경하기',
    allPlayed: '모든 일정 변경을 확인했어요.',
    reset: '처음부터 다시 보기',
    resetConfirm: '이 시나리오의 저장된 계획과 운동 기록을 지우고 처음부터 볼까요?',
    nextDay: '다음 날로 이동하기',
  },

  settings: {
    title: '설정',
    race: '대회 목표',
    raceName: '대회 이름',
    raceDate: '대회 날짜',
    finish: '목표 · 완주',
    saveGoal: '대회 목표 저장하기',
    language: '언어',
    buffer: '준비·정리 시간',
    bufferHint: '정한 시간의 3분의 1은 운동 전 준비에, 나머지는 운동 후 정리에 써요.',
    about: '샘플 캘린더',
    aboutText:
      '샘플 일정으로 연습해요. 이 브라우저에 대회 목표와 시나리오별 계획·운동 기록을 저장해요.',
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
