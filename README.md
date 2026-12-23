# RunFlex

> **일정이 바뀌면 훈련 계획도 함께 바뀌는 러닝 코치**

캘린더에서 달릴 수 있는 시간을 찾고, 일정이 바뀌면 오늘 운동과 이번 주 훈련을 다시 짜서 먼저 제안합니다.

## 프로젝트 개요

- **배경** · 하프마라톤을 완주한 뒤 대구마라톤 완주를 준비하는데, 시험과 일본·호주 일정 때문에 달릴 수 있는 시간과 장소가 계속 바뀜
- **대상** · 대회를 준비하지만 일정이 자주 바뀌는 학생과 러너
- **목표** · 훈련 시간을 놓쳤을 때 오늘 할 수 있는 운동과 남은 훈련을 언제 할지를 묻기 전에 알려주기
- **검증하려는 것** · 대회 목표·완료한 운동·남은 대회 준비 과제를 앱이 계속 추적하면, 러너가 반복해서 설명하거나 직접 고칠 일이 줄어드는지

## 프로젝트 결과

- **오늘의 운동** · 오늘 달릴 운동과 시간, 권장 페이스, 준비·정리 시간을 한 화면에서 확인
- **지금 달리기** · 빈 시간이 생기면 남은 시간(40·60·90분 또는 직접 입력)에 맞는 운동을 바로 추천
- **일정 변경 제안** · 일정이 운동과 겹치면 이번 주 전체를 조정한 변경안을 확정 계획과 나란히 보여주고, 승인한 뒤에만 적용
- **운동 체크인** · 완료·단축·건너뜀과 체감 강도를 기록하면 다음 추천에 반영
- **주간 계획과 전망** · 지난주 기록, 이번 주 확정 운동, 대회일까지 5분 단위로 늘어나는 주별 전망과 대회 준비 과제(보급 연습·후반 컨디션 점검)
- **여행 모드** · 일본·호주 9개 도시와 장소 검색, 현지 시간 기준 계획, 명소를 지나는 왕복 코스 지도와 운동 시간대 날씨
- **캘린더·계정** · Google 캘린더·캘린더 파일(`.ics`)·Android 브리지 앱으로 바쁜 시간 가져오기, 계정 동기화와 푸시 알림, 한국어·영어 화면

| 오늘의 운동 | 일정 변경 제안 | 여행지 코스 |
| :---: | :---: | :---: |
| <img src="docs/images/today.png" width="230" alt="오늘 20분 이지런의 시간과 페이스, 지금 달리기 선택지를 보여주는 오늘 화면"> | <img src="docs/images/coach.png" width="230" alt="팀 회의와 겹친 롱런을 다음 날로 옮기고 이지런을 줄이는 변경안을 확정 계획과 비교하는 코치 화면"> | <img src="docs/images/travel.png" width="230" alt="시드니 오페라 하우스와 왕립식물원을 지나는 2.83km 왕복 코스 지도"> |

### 사용 흐름

**목표 설정 → 주간 계획 확인 → 오늘의 운동 → 일정 변경 제안 확인·적용 → 운동 체크인 → 다음 주 계획**

- 처음 열면 목표, 대회 날짜, 선호 요일과 시간대, 최근 러닝 시간을 입력해 첫 주간 계획을 만듭니다.
- 예를 들어 팀 회의가 롱런 시간과 겹치면 롱런을 다음 날 빈 시간으로 옮기고, 그날의 이지런은 하루 앞당겨 줄이는 변경안을 이유와 함께 보여줍니다.
- **더보기 → 일정 변경 체험**에서 예시 일정 변경을 하나씩 재생하며 제안이 만들어지는 과정을 볼 수 있습니다.

## 주요 구현

| 구분 | 구현 내용 |
| --- | --- |
| 계획 엔진 | 일정 변경 → 충돌 탐지 → 빈 시간 탐색 → 변경안 생성 → 규칙 검증. 승인 전에는 확정 계획을 바꾸지 않음 |
| 훈련 규칙 | 최근 30일 최장 러닝보다 10%(짧은 러닝은 5분)까지만 늘리기, 고강도 운동 연일 배치 금지, 너무 짧아진 운동은 휴식 제안, 대회 주간 이지런 축소 |
| 주간 이어가기 | 한 주의 시작 상태와 사용자 행동 기록을 저장하고 다시 재생해 복원. 지난주 보관, 준비 과제 이월, 대회일까지의 전망 계산 |
| 캘린더 | Google OAuth 읽기 전용 권한으로 바쁨·미정 시간만 사용. `.ics` 파일과 Android 캘린더 브리지 앱 지원 |
| 여행 모드 | Open-Meteo 예보, OpenStreetMap·Wikidata 명소, Valhalla 보행 경로로 왕복 코스 생성. 뇌우 예보 시 야외 코스 보류 |
| AI 설명 | 검증을 마친 변경 내용·사유 코드·준비 과제 상태를 OpenAI Responses API에 전달해 한두 문장 설명 생성. 일정 제목과 메모 원문은 보내지 않음 |
| 평가 | 같은 일정 예시에서 코치와 요청할 때만 캘린더를 읽는 기준 방식을 비교하고, 3주 분량 기록을 재생해 검증 |

운동 추천과 일정 조정은 규칙으로 계산하며, AI 설명은 선택 기능으로 계획을 바꾸지 못합니다. 의료·부상 조언이 아닙니다. 학교 프로젝트로 만든 프로토타입이라 공개 서비스 주소는 없고, 지도·경로·날씨는 무료 공개 서버를 사용해 응답이 늦거나 실패할 수 있습니다. 운동 기록은 직접 체크인하거나 TCX 파일로 가져오며, 웨어러블 기기 연동은 포함하지 않습니다.

[계획 엔진](src/core/engine.ts) · [훈련 규칙](src/core/rules.ts) · [첫 계획과 증량](src/data/trainingSetup.ts) · [주간 저장](src/ui/state/workspace.ts) · [여행 코스](server/travel.mjs) · [AI 설명](server/explain.mjs) · [평가](src/evaluation/coaching.test.ts)

## 기술 스택

| 구분 | 기술 |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, PWA(vite-plugin-pwa), Leaflet |
| Backend | Node.js(`node:http`, `node:sqlite`), Web Push |
| 외부 서비스 | Google Calendar API, OpenAI Responses API, Open-Meteo, OpenStreetMap(Overpass·Nominatim), Valhalla |
| 테스트·배포 | Vitest, Testing Library, GitHub Actions, Docker |
| Android | Java(캘린더 브리지 앱) |

## 폴더 구조

```text
RunFlex/
├─ src/
│  ├─ core/            일정·훈련 계획 엔진 (리듀서, 훈련 규칙, 빈 시간 탐색, 준비 과제)
│  ├─ data/            첫 계획·훈련 전망·날씨와 여행 조언·파일 가져오기, 예시 시나리오
│  ├─ evaluation/      코칭 평가
│  ├─ ui/
│  │  ├─ screens/      탭과 전체 화면 (오늘, 주간 계획, 여행, 설정 등)
│  │  ├─ components/   화면에 쓰는 카드, 지도, 가져오기·계정 패널
│  │  ├─ state/        브라우저 저장, 계정 동기화, 캘린더·여행 상태
│  │  ├─ text/         한국어·영어 문구
│  │  ├─ App.tsx       탭과 화면 전환
│  │  └─ styles.css    공통 디자인
│  └─ main.tsx
├─ server/             API 서버 (캘린더, 계정, 여행 코스, AI 설명, 푸시 알림)
├─ android/            캘린더 브리지 앱
├─ public/             아이콘, 개인정보 안내, 푸시 스크립트
├─ docs/               운영, 로드맵, 훈련 참고 자료, README 이미지
├─ scripts/            아이콘 생성
├─ plan.md             개발 계획
├─ progress.md         진행 기록
├─ Dockerfile          서버 컨테이너 이미지
└─ .github/workflows/  타입·테스트·빌드 검사
```

## 로컬에서 실행하기

Node.js 22.12 이상에서 실행합니다. 계정 기능은 22.13 이상이 필요합니다.

```sh
git clone https://github.com/jaehakie/RunFlex.git
cd RunFlex
npm ci
npm run build
npm run serve
```

[로컬 앱 열기](http://localhost:4174)에서 시작합니다. API 키 없이도 게스트로 목표 설정부터 계획, 체크인, 여행 모드까지 사용할 수 있습니다.

- **연동 설정** · `.env.example`을 `.env`로 복사하고 필요한 항목만 채운 뒤 서버 재시작. `.env`는 Git에서 제외됨
- **Google 캘린더** · Google Cloud에서 Calendar API를 켜고 OAuth 리디렉션 URI에 `http://localhost:4174/api/calendar/callback`을 등록한 뒤 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` 설정
- **AI 설명** · `OPENAI_API_KEY`와 사용 가능한 `OPENAI_MODEL` 설정. API 비용은 해당 계정에 발생
- **계정·푸시 알림** · `RUNFLEX_ACCOUNT_DB`, `RUNFLEX_PUSH_*` 설정. 자세한 내용은 [운영과 검증](docs/runflex-operations.md)에서 확인
- **개발·검사** · `npm run dev -- --port 4174 --strictPort`로 개발 서버 실행, `npm test`·`npm run typecheck`·`npm run evaluate`로 검사

## Authors

### 김재학 | ENGINEER
- 서강대학교 수학 & 컴퓨터공학 & 빅데이터사이언스 학사과정
- GitHub : [@jaehakie](https://github.com/jaehakie)

## 참고

- **훈련 근거** · 증량·강도 배분·대회 전 조정에 참고한 연구를 정리한 [러닝 훈련 참고 자료](docs/running-training-references.md)
- **개발 기록** · [개발 계획](plan.md) · [진행 기록](progress.md) · [로드맵](docs/runflex-roadmap.md) · [Android 캘린더 브리지](android/calendar-bridge.md)
- **데이터** · 날씨·도시 검색 [Open-Meteo](https://open-meteo.com/), 지도·명소·장소 검색 © [OpenStreetMap](https://www.openstreetmap.org/copyright) 기여자, 명소 이름 [Wikidata](https://www.wikidata.org/), 보행 경로 [Valhalla](https://github.com/valhalla/valhalla)
- **디자인 참고** · [앱인토스 UX 가이드](https://developers-apps-in-toss.toss.im/design/consumer-ux-guide)
- **글꼴·아이콘** · Noto Sans KR, Manrope, [Lucide](https://lucide.dev/)
