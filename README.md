# ☁️ Team Sync · 팀 문서함

**기획 문서의 버전 1, 버전 2를 파일로 쌓지 않고, Git 이력에서 이전 내용을 찾아 비교하고 복원합니다.**

Team Sync brings Git version history into Obsidian for teams managing planning documents. Keep the working document clean while Git records its revisions. The plugin also syncs a shared vault through GitHub.

A macOS plugin for small teams sharing an Obsidian vault through GitHub. The interface is in Korean.

[설치 ZIP 다운로드](https://github.com/lgu0521/obsidian-team-sync/releases/download/v0.1.1/team-sync-0.1.1.zip)  ·  [한국어 사용 가이드](GUIDE.ko.md)  ·  [MIT License](LICENSE)  ·  [문제 신고](https://github.com/lgu0521/obsidian-team-sync/issues)

> **v0.1.1 · macOS 시험판** — 자동 공유는 기본적으로 꺼져 있습니다. 켜면 기존 변경과 파일 삭제도 공유합니다. 먼저 별도 테스트 저장소에서 사용하세요.

## 출발점

기획 업무에서는 문서가 버전 1, 버전 2로 발전합니다. 예전 파일을 계속 쌓으면 보관함이 레거시 문서로 불어나고, 최신본만 남기면 이전 결정과 문안을 다시 찾아보기 어렵습니다.

이 프로젝트는 **기획 문서에도 Git의 버전 추적을 적용하면 어떨까**라는 질문에서 시작했습니다. Git은 파일 복사본을 계속 만드는 대신 변경 이력을 기록합니다. 필요할 때 특정 문서의 과거 내용을 비교하고 복원할 수 있습니다. 팀 문서함은 그 흐름을 Obsidian 안에서 쉽게 쓰도록 만든 macOS 플러그인입니다.

제가 직접 겪은 문서 관리 문제를 바탕으로, 비개발자도 Git 명령 없이 이전 버전을 찾아볼 수 있는 경험을 만들고 있습니다.

## 제품 원칙

- 최신 문서는 하나로 유지하고, 과거 버전은 Git 이력에서 확인합니다.
- 문서 변경 이력을 Obsidian 안에서 보고 복원합니다.
- 공유 보관함에서는 충돌한 문서만 사용자 확인을 받고 나머지 파일은 계속 동기화합니다.

## 두 사람이 같은 회의록을 수정한다면

| 문서 | 내 변경 | 팀 변경 | 처리 |
| --- | --- | --- | --- |
| 회의록.md | 마감일을 금요일로 수정 | 같은 줄을 월요일로 수정 | 내 파일과 팀 파일을 따로 보관하고 선택 대기 |
| 일정.md | 발표 순서 추가 | 변경 없음 | GitHub에 공유 |
| 참고자료.md | 변경 없음 | 링크 추가 | 내 Mac에 반영 |

**팀 문서함 → 확인이 필요한 문서 → 회의록.md**에서 이전 내용과 양쪽 파일을 비교합니다. 내 파일이나 팀 파일을 선택하거나, 직접 편집하고 적용할 수 있습니다. 선택은 파일 전체에 적용됩니다.

## 설치

1. 각자 Mac에서 신뢰하는 GitHub 저장소를 복제하고 그 폴더를 Obsidian 보관함으로 엽니다. 초기 커밋이 있는 `main`, `origin`, 직접 push 권한과 Git 인증이 필요합니다.
2. 위 **설치 ZIP**을 풀고 `team-sync` 폴더를 보관함의 `.obsidian/plugins/` 아래로 옮깁니다. Finder에서 ⌘⇧. 로 숨김 폴더를 표시합니다.
3. Obsidian을 다시 열고 설정 → 커뮤니티 플러그인에서 코드를 신뢰하는 경우에만 제한 모드를 종료하고 **팀 문서함**을 켭니다.
4. ⌘P → **팀 문서함 열기**에서 저장소와 공유할 파일을 확인하고 **자동 공유 시작**을 누릅니다.

**공개된 것은 플러그인입니다.** 팀 문서 저장소는 비공개로 운영할 수 있습니다. 보관함의 일반 파일과 첨부파일도 공유되므로 비밀번호와 개인 자료는 밖에 두세요. 다른 자동 동기화 도구와 동시에 사용하지 마세요.

## 구현과 검증

```mermaid
flowchart LR
  A[편집 후 15초 대기] --> C[원격 변경 확인]
  B[30초 주기 확인] --> C
  C --> D[임시 Git 인덱스에서 비교]
  D --> E[병합 가능한 파일 공유]
  D --> F[충돌 파일만 보류]
  F --> G[사용자가 내용 선택]
  G --> C
```

- **Git 작업 분리** — 별도 인덱스에서 커밋을 구성하고 사용자가 이미 스테이징한 변경이 있으면 멈춥니다.
- **충돌 복구** — Git의 3방향 병합을 사용하고, 해결 대기 상태를 디스크에 기록해 재시작 후에도 이어갑니다. 백업은 로컬 Git 참조로 남깁니다.
- **동시 공유** — 다른 사람이 먼저 push하면 원격 상태를 다시 확인합니다. 강제 push는 사용하지 않습니다.

macOS에서 Node.js 22와 Git을 설치하고 `node test.js`를 실행하세요. [통합 테스트](test.js)는 임시 폴더에 로컬 원격 저장소와 네 개의 복제본을 만들어 동시 공유, 충돌 격리, 재시작, 삭제, 이미지 충돌과 연결 실패를 검사합니다. 실제 GitHub 인증과 Obsidian 화면은 테스트 범위에 포함되지 않습니다.

실시간 공동 편집, 모바일, Git LFS 및 보호 브랜치 기반 승인 절차는 지원하지 않습니다. [제약과 복구 방법](GUIDE.ko.md)을 확인하세요.

## Quick start in English

Download the release ZIP and place the extracted `team-sync` folder under `.obsidian/plugins/` in a trusted test vault. Enable **팀 문서함** in Community plugins. Use the command palette to open **팀 문서함 열기**. Review the destination before clicking **자동 공유 시작**. This publishes existing changes and deletions to GitHub. Use a separate backup and only one sync tool per vault.

## 제작자

**가은 (Gaeun)** · 제품 아이디어, 문제 정의, 설계 및 구현

GitHub [@lgu0521](https://github.com/lgu0521) · [MIT License](LICENSE)
