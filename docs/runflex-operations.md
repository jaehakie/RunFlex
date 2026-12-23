# RunFlex 운영과 검증

## 로컬 실행

Node 24에서 `npm ci`, `npm run build`, `npm run serve`를 실행한다. 브라우저에서 `http://localhost:4174`를 연다. 계정 기능을 사용하려면 환경에 `RUNFLEX_ORIGIN=http://localhost:4174`와 `RUNFLEX_ACCOUNT_DB=.runflex/accounts.sqlite`를 설정한다. 개발 서버나 다른 포트에서 실행하면 오리진을 접속 주소와 맞춘다.

## HTTPS 배포

`docker build -t runflex .`로 이미지를 빌드한다. `docker run`에는 `--env-file`로 배포 설정을 주입하고, 데이터 볼륨을 `/data`에 연결한다. 서비스 포트 `4174`는 HTTPS 프록시를 통해 노출한다. `RUNFLEX_ORIGIN`은 사용자가 보는 HTTPS 오리진으로 설정한다. Google 콘솔의 OAuth 리디렉션에는 이 오리진에 `/api/calendar/callback`을 붙인 주소를 등록한다. `RUNFLEX_SESSION_FILE=/data/calendar-sessions.json`과 별도의 `RUNFLEX_SESSION_SECRET`을 설정하면 OAuth 연결 세션을 한 인스턴스에서 재시작 후 복구할 수 있다.

- `/api/account/health`로 스토리지 준비 상태를 확인한다. 서비스 오리진의 `/`도 별도로 확인해 정적 파일 배포 상태를 검증한다.
- SQLite 계정 저장소는 단일 서버의 내구성 있는 로컬 볼륨을 기준으로 운영한다. 여러 서버에 배포하려면 공유 DB와 계정에 연결된 OAuth 토큰 저장소를 별도로 구성한다.
- 프록시에서 HTTPS, 로그 보존 설정과 계정 생성·로그인 요청의 속도 제한을 설정한다. 로그에 비밀번호, 쿠키, OAuth 토큰이나 계정 데이터 본문을 남기지 않는다.
- 계정 저장소 사용에 Node 22.13부터 플래그 없이 사용할 수 있는 `node:sqlite`를 사용한다. [Node.js CLI 문서](https://nodejs.org/download/release/v22.13.0/docs/api/cli.html)

## 저장과 삭제

계정 데이터에는 목표와 선호 시간, 확정 계획, 운동 기록과 준비 과제, 여행 설정 및 계획에 활용하는 일정 시간대가 포함된다. 게스트 기록은 사용자가 계정으로 가져오기를 선택할 때 복사된다. 기기 간 저장 충돌이 있으면 앱이 두 버전 중 사용할 사본을 선택하도록 안내한다. 계정 버전을 사용하기 전에 이 기기의 기존 사본을 내려받을 수 있다.

코치 설명에서 Google 일정 문맥을 요청하면 선택한 캘린더의 최신 조회에 포함된 관련 일정에서 시험·업무·여행 태그를 추출한다. 체크인 메모 태그 사용 여부는 별도로 선택한다. OpenAI에 전달되는 문맥은 분류 태그이며 원문과 일정 식별자는 RunFlex의 설명 요청에 저장하지 않는다.

배포 주소의 `/privacy.html`에서 사용자에게 데이터 처리 방식을 안내한다. 공개 전에 운영 주체와 연락처, 실제 보존 기간을 안내에 추가하고 OAuth 설정에 해당 HTTPS 주소를 등록한다. [Google API 사용자 데이터 정책](https://developers.google.com/terms/api-services-user-data-policy)

Google 연결 해제는 캘린더 권한 관리 화면에서 한다. RunFlex 로그아웃은 해당 로그인 세션을 종료한다. 기기 기록 삭제는 선택한 브라우저 사본을 지운다. 계정 삭제는 서버가 저장한 계정 데이터, 로그인 세션, 같은 계정의 Google 캘린더 세션과 알림 구독을 제거한다. 배포 운영자는 백업 보존 기간을 정하고 다른 기기에 남은 로컬 사본을 안내해야 한다.

## 푸시 알림

Web Push는 `RUNFLEX_PUSH_SUBJECT`, `RUNFLEX_PUSH_PUBLIC_KEY`, `RUNFLEX_PUSH_PRIVATE_KEY`를 설정한 뒤 사용한다. VAPID 키는 `npx web-push generate-vapid-keys`로 생성하고 비공개 키는 서버에 보관한다. 로그인한 러너는 지원 브라우저에서 원하는 알림과 현지 시간대의 조용한 시간을 고른다. 푸시 본문에는 일정 제목, 메모나 러닝 위치를 포함하지 않는다. 배포 후 브라우저별 권한 허용·거절, 기기 끄기와 만료 구독 정리를 실제 발송으로 확인한다. [브라우저 Push 구독 문서](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe) · [Web Push 운영 도구](https://github.com/web-push-libs/web-push)

## 백업과 복구

서비스를 정상 종료한 뒤 SQLite 계정 파일과 설정한 OAuth 세션 파일을 암호화된 접근 제한 위치에 복사한다. 운영 중에는 SQLite 백업 도구로 일관된 스냅샷을 만들고 WAL이 있는 DB 파일을 단독 복사하는 방식을 피한다. 복원은 별도 볼륨에서 시작해 준비 상태 검사, 샘플 계정 로그인, 저장 버전과 운동 기록 조회를 확인한 뒤 전환한다. 운영 설정에 있는 OAuth 암호화 키는 데이터 볼륨과 별도의 비밀 저장소에 보관한다.

## 외부 환경 검수

로컬 테스트는 테스트 계정과 가짜 캘린더 응답으로 계정 분리, 동시 저장, 세션 만료, 백업과 복구, 오프라인 저장을 확인할 수 있다. 운영 주소를 확정한 뒤 Google 테스트 계정 두 개, 브라우저 알림 권한, 외부 서비스 연동과 실기기에서 필요한 항목을 기록한다.

[Android 캘린더 도구](../android/calendar-bridge.md)는 `READ_CALENDAR` 권한으로 사용자가 선택한 캘린더의 시간 블록을 `.ics`로 저장한다. 웹의 캘린더 설정에서 이 파일을 미리 보고 선택한 일정만 가져온다. 갤럭시에서 기존 삼성 계정 캘린더가 목록에 표시되는지는 실기기에서 확인한다. [Android Calendar Provider 문서](https://developer.android.com/identity/providers/calendar-provider)

운동 기록은 웹에서 Garmin TCX 파일을 열어 미리 본 뒤 미기록 운동에 연결한다. Garmin Connect 자동 연동은 프로젝트 용도에 맞는 개발자 프로그램 접근 권한과 OAuth 앱 자격이 확보되면 실제 활동 동기화까지 검증한다. [Garmin Connect 개발자 프로그램](https://developer.garmin.com/gc-developer-program/)
