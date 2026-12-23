# RunFlex Android 캘린더 브리지

Android 8.0 이상에서 기기가 Calendar Provider에 표시하는 캘린더를 읽어 RunFlex로 가져올 수 있는 `.ics` 파일을 만든다. 갤럭시에서 삼성 계정 캘린더가 기기의 공개 Calendar Provider에 표시되는 경우 목록에 나온다. 표시 여부는 계정의 동기화 상태와 기기 설정에 따라 달라질 수 있다. [Android Calendar Provider](https://developer.android.com/identity/providers/calendar-provider)

## Windows에서 빌드

JDK와 Android SDK 플랫폼 34, Build Tools 34.0.0을 설치한 환경에서 저장소 루트에서 실행한다. SDK는 `ANDROID_HOME`, `ANDROID_SDK_ROOT`, 기본 사용자 SDK 경로 순으로 찾는다.

```powershell
powershell -ExecutionPolicy Bypass -File .\android\build.ps1
```

스크립트는 시간대와 파일 형식 테스트를 실행하고 `android/build/runflex-calendar-bridge-debug.apk`를 만든다. APK와 로컬 테스트용 키는 Git에 포함되지 않는다. 테스트용 Android 기기에 APK를 설치해 아래 흐름을 검수한다.

## 사용과 실제 기기 검수

1. **캘린더 목록 불러오기**를 누르고 캘린더 읽기 권한을 허용한다. 원하는 캘린더와 기간을 선택한다.
2. **시간 블록을 파일로 저장**을 누르고 파일 위치를 고른다. 파일에는 바쁨·미정 상태, 시간과 종일 날짜가 담긴다. 반복 일정은 기기가 계산한 각 회차를 사용한다. 동일 시간은 한 번만 저장하고 부분 겹침은 각각 유지한다. [반복 일정의 회차 조회](https://developer.android.com/reference/android/provider/CalendarContract.Instances) · [Android 파일 선택기](https://developer.android.com/training/data-storage/shared/documents-files#create-file)
3. RunFlex 웹의 **캘린더 → 캘린더 파일 가져오기**에서 방금 저장한 파일을 열고 선택한 시간만 가져온다.
4. 테스트 일정으로 반복 회차 한 건의 이동과 취소, 종일 일정, 자정을 지나는 일정의 미리보기를 확인한다. 기존 삼성 계정이나 기기 일정은 Android 설정에서 동기화·표시가 켜져 있는지 확인한다.

파일에는 일정의 원래 제목, 메모, 위치, 참석자 정보와 계정 식별자가 들어가지 않는다. 가져오기는 파일을 선택할 때 실행되므로 일정이 바뀌면 새 파일을 만든다. 취소되거나 이동한 일정의 기존 시간까지 갱신하려면 RunFlex에서 이전 수동 가져오기 내역을 제거한 뒤 새 파일을 가져온다. 갤럭시 실기기의 삼성 계정 표시 여부와 제조사별 차이는 실기기 검수가 필요하다.
