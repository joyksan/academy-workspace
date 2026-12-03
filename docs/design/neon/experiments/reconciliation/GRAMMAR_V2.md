# Academy Instrument Grammar v2 / v2.5 / v3.0 / v4.0 / v4.1 / v5.0 — 수납 대사(Reconciliation) 실험 헌법

2026-12-02 제정 · **v2.5 개정 (2026-12-03 — Selenelion 아날로그 리본 & 스위스 비대칭 여백)** · **v3.0 확장 (2026-12-03 — 계층형 컴포넌트 역할 분담 + `sky_hours` 수직 대기 척도)** · **v4.0 개정 (2026-12-03 — 실무 가독성·웜 차콜 다크·시그널 순화·압축 스플릿·KST 실시간 `sky_hours`)** · **v4.1 개정 (2026-12-03 — 뮤트 버밀리온 기본·3단 요약 탭 통합·학원 영업 시간표·확인 우선 컴팩트 전표)** · **v5.0 Moonshot 개정 (2026-12-03 — Light-Mode FUI 스펙 시트 · 28-셀 스텝 시퀀서 · `Selenelion × sky_hours` 와이드 뷰파인더)**. [Neon 시안](../../README.md)에서 출발한 **「에디토리얼 테크니컬 미니멀리즘(종이 위의 악보·계측기·장비 스펙 시트)」** 문법을 실제 학원 CRM+ERP+LMS의 가장 건조하고 빽빽한 고밀도 화면인 **입금·환불 대사**([BankReconciliationWork.tsx](../../../../../../apps/staff-web/src/BankReconciliationWork.tsx))에 맞게 고도화한 설계 규범이자, Astra 실험 스레드들의 공통 기준선이다.

> **선언적 원칙:** 관성적인 ERP·B2B 어드민 문법(둥근 카드, 그림자, 다색 파스텔 상태 배지, 좌측 고정 트리 + 상단 KPI 4카드 적층)에 물들지 않는다. 동시에 스위스 국제 타이포그래피 양식 본연의 목적(철도 시간표·항공 관제표·재무 원장 같은 고밀도 실무 도구의 극명한 판독성)을 훼손하지 않는다.

---

## 1. 이전 Neon 시안(`ARCHIVE.SYS` / `CARTO.SYS`)에서 폐기하는 6가지

[design-system-full.html](../../design-system-full.html)과 [transit-map-routing.html](../../transit-map-routing.html)은 시각 어휘 탐색에는 유효했으나, 실무 원장 기준에서 아래 6가지는 **금지·폐기**한다.

| 이전 시안의 결함 | v2 교정 기준 |
| --- | --- |
| **1. 가짜 텔레메트리** (`POS 0000`, `T+00:00:14`, 마우스 속도 파형, 고정 `162 BPM`) | 화면의 모든 SVG·마이크로 수치는 **100% 실제 장부 데이터(대사율, 미배분 잔액, 정산 편차 Δ, 법정 환불 한도)에 바인딩**한다. 데이터 없는 장식 움직임을 금지한다. |
| **2. WCAG 대비 미달 팔레트** (`#1E88E5` on `#F4F4F2` = **3.34:1**, `#9D9D98` = **2.47:1**) | 전 잉크·시그널 토큰을 **WCAG AA ≥ 4.5:1** 실측 통과 값으로 교정한다. |
| **3. 영문 전용 가짜 기울임 Display** (`Barlow Condensed Italic`의 한글 뭉개짐) | 한글 Display에 기울임을 쓰지 않는다. 저장소의 **로컬 오프라인 폰트**(`IBM Plex Sans KR` + `JetBrains Mono`)로 3축 조판을 재설계한다. Google Fonts/CDN 외부 요청 금지. |
| **4. 외곽 14px 액자 여백** (`body { padding: 14px; max-width: 1420px }`) | **Full-Bleed Edge-to-Edge 1px Instrument Grid**를 기본으로 한다. 뷰포트 전체 폭을 고밀도 원장과 구조적 여백에 사용한다. |
| **5. `mouseenter` 덮어쓰기 & 0건 프리뷰 잔존** | 수납 대사는 편집 중 배분 초안이 있으므로 **호버 ≠ 선택**이다. 명시적 클릭·`Enter`만 작업 대상을 바꾸며, 0건 검색 시 인스펙터를 즉시 비우고(`data-empty="true"`), 미저장 초안 이탈 시 확인창을 띄운다. |
| **6. `!important` 전역 리셋 & 키보드·터치·모션 축소 누락** | 토큰 기반 직각 규격, 고빈도 키보드(`1/2/3`, `/`, `J/K`, `↑/↓`, `Enter`, `Esc`) `0ms` 즉각 응답, `@media (pointer: coarse)` `44~45px`, `prefers-reduced-motion`, `@media print` 1쪽 정돈을 강제한다. |

---

## 2. 컬러 · 대비 · 표면 · 단일 시그널 어휘

### 2.1 검증된 토큰 (실측 WCAG AA 대비율 포함)

```css
:root, [data-theme="light"] {
  color-scheme: light;
  --bg-canvas: #F4F4F2;
  --bg-surface: #ECECE8;
  --bg-elevated: #FAFAF8;
  --line-hairline: #D2D2CC;
  --line-grid: #E2E2DC;

  --ink-1: #1C1C1A;     /* 15.50:1 on canvas */
  --ink-2: #575753;     /*  6.59:1 on canvas */
  --ink-3: #6B6B66;     /*  4.86:1 on canvas (AA Pass) */

  --signal: #0F5CC0;    /*  5.76:1 on canvas, 5.35:1 on surface */
  --signal-ink: #FFFFFF;/*  6.34:1 on signal */
}

[data-theme="light"][data-signal="vermilion"] {
  --signal: #B83D00;    /*  5.15:1 on canvas */
  --signal-ink: #FFFFFF;
}

[data-theme="dark"] {
  color-scheme: dark;
  --bg-canvas: #141413;
  --bg-surface: #1C1C1A;
  --bg-elevated: #191917;
  --line-hairline: #2B2B28;
  --line-grid: #20201D;

  --ink-1: #EAEAE6;     /* 15.28:1 on canvas */
  --ink-2: #A3A39D;     /*  7.27:1 on canvas */
  --ink-3: #82827C;     /*  4.77:1 on canvas (AA Pass) */

  --signal: #63B0FF;    /*  8.06:1 on canvas */
  --signal-ink: #141413;/*  8.06:1 on signal */
}

[data-theme="dark"][data-signal="vermilion"] {
  --signal: #FF8C3B;    /*  7.96:1 on canvas */
  --signal-ink: #141413;
}
```

### 2.2 기하학 & 표면 규율 (Anti-Inertia Hard Rules)
- **무조건 직각:** 모든 UI 요소의 `border-radius: 0px`, `box-shadow: none`.
- **무그라데이션:** 배경·버튼·카드에 `linear-gradient` / `radial-gradient`를 쓰지 않는다 (단, v2.5의 `[data-atmosphere="ribbon"|"wash"]` 규율(2.4절) 및 반려/정정 상태의 `1px` 45° 사선 해칭만 예외로 하되, 카드/버튼/상태 배지 채움은 전면 금지한다).
- **`gap: 1px` 무중첩 격자:** 구획 경계는 `background: var(--line-hairline); gap: 1px;` 부모 그리드와 셀 내부 `var(--bg-canvas)` 채움으로만 구성해 `2px` 겹침을 원천 차단한다.
- **시그널 예산 (1차 실험: 엄격한 단일 시그널):**
  - 캔버스 면적의 **0.3% ~ 8.0%** (Hard Fail 상한 `10.0%`, 하한 `0.15%`)에만 `--signal`을 사용한다.
  - **다색 파스텔 배지 전면 금지:** 초록(`#DCF2E7`), 노랑(`#FBEDD1`), 분홍(`#FCE5EC`) 등 제3의 유채색을 쓰지 않는다.

### 2.3 단일 시그널 + 기하학 기호 상태 체계

| 업무 상태 | 기하학 기호 | 잉크 · 선 · 표면 규율 | 수납 대사 적용 예 |
| --- | --- | --- | --- |
| **확정 완료** | `●` | `--ink-2` 또는 `--ink-1`, 실선, 배경 없음 (시각적으로 가라앉힘) | `배분 완료`, `대사 완료`, `환불 완료` |
| **미입력 · 실행 대기** | `○` | `--ink-3`, 점선(`dashed`), 빈 테두리 | `미확인`, `승인 · 실행 대기` |
| **개입 · 예외 · 현재 선택** | `◈` (또는 `■`) | **`--signal` + 좌측 `3px` 시그널 바** | `미배분 > 0`, `입금 차이 Δ ≠ 0`, `결재 대기`, 현재 선택 행 |
| **반려 · 거절 · 정정 취소** | `✕` | `--ink-1` 반전 태그(`bg: --ink-1; color: --bg-canvas`) 또는 취소선·사선 기호 | `반려`, `환불 거절`, `배분 정정` |

### 2.4 v2.5 Selenelion 아날로그 팔레트 및 대기 리본·안개 규율 (`[data-atmosphere]`)

新目鳥(Symmetori)의 **「selenelion」**(개기월식과 일출이 동시에 지평선에 걸리는 겨울 새벽의 굴절광)에서 가져온 아날로그 색감을 **카드나 상태 배지가 아닌 `1px~6px` 구조 리본·지평선·초저농도 안개 레이어에만** 제한적으로 도입한다. 모든 무채·슬레이트 잉크는 `vermilion` 전환 시에도 외래 유채색으로 오탐되지 않도록 RGB 채널 편차 `delta <= 14` 이내에서 WCAG AA(`>= 4.5:1`)를 충족한다.

```css
/* Selenelion v2.5 Light ("겨울 새벽 종이") */
:root, [data-theme="light"] {
  color-scheme: light;
  --bg-canvas: #F3F3F0;
  --bg-surface: #EAEAE6;
  --bg-elevated: #F9F9F6;
  --line-hairline: #CECFD3;
  --line-grid: #DFE0E3;

  --ink-1: #181C24;      /* 15.35:1 on canvas */
  --ink-2: #4D525B;      /*  7.07:1 on canvas */
  --ink-3: #5C616A;      /*  5.60:1 on canvas, 5.16:1 on surface */

  --signal: #145BB0;     /*  5.99:1 on canvas, 5.52:1 on surface */
  --signal-ink: #FFFFFF;
}

[data-theme="light"][data-signal="vermilion"] {
  --signal: #B5421D;     /*  5.02:1 on canvas, 4.63:1 on surface */
  --signal-ink: #FFFFFF;
}

/* Selenelion v2.5 Dark ("월식 새벽 밤하늘") */
[data-theme="dark"] {
  color-scheme: dark;
  --bg-canvas: #11141A;
  --bg-surface: #171B23;
  --bg-elevated: #141820;
  --line-hairline: #282C35;
  --line-grid: #1E222B;

  --ink-1: #E8EBF0;      /* 15.43:1 on canvas */
  --ink-2: #A1A6AE;      /*  7.54:1 on canvas */
  --ink-3: #848991;      /*  5.24:1 on canvas, 4.90:1 on surface */

  --signal: #6BB5FF;     /*  8.50:1 on canvas */
  --signal-ink: #11141A;
}

[data-theme="dark"][data-signal="vermilion"] {
  --signal: #F08C5B;     /*  7.56:1 on canvas */
  --signal-ink: #11141A;
}

/* 대기 리본·지평선 전용 토큰 (ONLY [data-atmosphere="ribbon"|"wash"] 또는 svg[data-atmosphere]) */
:root {
  --atmo-night: #1A2744;
  --atmo-sky: #2E629E;
  --atmo-mist: #A9BFD1;
  --atmo-dawn: #D79E82;
  --atmo-eclipse: #B85642;
  --atmo-horizon-gradient: linear-gradient(90deg, #1A2744 0%, #2E629E 34%, #A9BFD1 64%, #D79E82 86%, #B85642 100%);
  --atmo-horizon-vertical: linear-gradient(180deg, #1A2744 0%, #2E629E 38%, #A9BFD1 68%, #D79E82 88%, #B85642 100%);

  /* v3.0 sky_hours 수직 대기·지평선 그라데이션 (Light: 02/10 Blue Hour -> 04/10 Morning Haze -> 06/10 Afternoon Gold) */
  --sky-rail-wash: linear-gradient(180deg, #8FB8E0 0%, #BFD6EC 35%, #E8EEF3 70%, #F7EFE2 100%);
  --sky-horizon-h: linear-gradient(90deg, #1E2A5A 0%, #3E5A9A 24%, #8FB8E0 52%, #E8EEF3 74%, #EBD7B1 88%, #B85642 100%);
  --sky-horizon-v: linear-gradient(180deg, #1E2A5A 0%, #3E5A9A 28%, #8FB8E0 58%, #EBD7B1 86%, #B85642 100%);
}

[data-theme="dark"] {
  /* Dark sky_hours: 10/10 Midnight -> 02/10 Blue Hour -> Selenelion Eclipse */
  --sky-rail-wash: linear-gradient(180deg, #04060F 0%, #0A1024 33%, #14213F 67%, #22355E 100%);
  --sky-horizon-v: linear-gradient(180deg, #04060F 0%, #14213F 34%, #3E5A9A 70%, #D79E82 90%, #B85642 100%);
}
```

- **리본 규율 (`[data-atmosphere="ribbon"]`):** `min(width, height) <= 6px`, 직접 텍스트 노드 없음, 인터랙션 요소(`[data-status]`, 버튼, 카드, 입력, 원장 행)에 부착 전면 금지.
- **안개 레이어 규율 (`[data-atmosphere="wash"]`):** 직접 텍스트 노드 없음, `pointer-events: none`, `opacity <= 0.16` (권장 `0.12`), 배경 종이 질감의 보조로만 배치하며 내부에 UI 컨트롤을 포함하지 않는다.
- **대기 픽셀 예산:** Selenelion 지평선 구리/홍조(`horizonPixelPct`)는 전체 캔버스 면적의 **`<= 1.8%`**, `--signal` + 지평선 색 합계는 **`<= 10.0%`** 이내로 억제하며, ERP 파스텔 상태 배지(녹/황/분홍/보라)는 계속 Hard Fail 처리한다.

### 2.5 스위스 비대칭 여백(Asymmetric Void) 규율

고밀도 원장이 화면 4면을 가득 채워 숨 막히게 하지 않도록 `1440px` 데스크톱 기준 **좌측 비대칭 여백 레일(`176px–220px | 1fr`)**을 허용·장려한다.
- 이 레일은 **ERP 좌측 내비게이션 사이드바가 아니므로 링크 트리나 메뉴 버튼을 적층하지 않는다.**
- 상단 학원·회계기 좌표와 하단 담당자·단축키 각인 사이 **중단 면적의 `>= 55%`를 의도적인 빈 종이 여백(Void)**으로 남겨, 수직 Selenelion 리본과 완료율 원호 계측기가 공기 속에서 호흡하게 한다.
- `<= 1024px` 태블릿·모바일 뷰포트에서는 좌측 여백 레일을 상단 슬림 좌표 헤더로 접어 가로 오버플로 `0px`를 유지한다.

### 2.6 계층형 컴포넌트 역할 분담 & `sky_hours` 수직 대기 척도 (v3.0)

한 화면 안에 관측과 편집을 동시에 우겨넣지 않고, 역할에 따라 4개 레이어로 분담해 기본 원장 여백과 편집 집중도를 동시에 극대화한다.

1. **기본 캔버스(Canvas, 드로어 닫힘 기본):** **관측·스캔 전용.** 첫 진입 시 상세 인스펙터를 닫아 두고 12행의 충분한 행간(`42~46px`)과 여백을 확보한다. 좌측 `212px` 레일은 `sky_hours` 수직 대기 척도(**10단계 사각 완료 미터**, **`1px` 수직 `0% / 33% / 67% / 100%` 눈금축**, `4px` 수직 대기 리본, 실제 대사율 고도에 위치하는 천체 디스크, 4칸 팔레트 스와치 SVG)로 구성한다.
2. **우측 슬라이드오버 드로어(`> 768px`) / 모바일 바텀시트(`<= 768px`):** **편집·대조·확정 전용.** 행 클릭·`Enter`로 호출하며(`280ms cubic-bezier(0.16, 1, 0.3, 1)`), 종이 톤 반투명 스크림(`220ms`)을 둔다. 데스크톱에서는 스크림을 시각적 베일(`pointer-events: none`)로 두어 좌측 원장 행을 직접 클릭해 연속 전환할 수 있고(미저장 초안은 `[role="alertdialog"]`로 보호), 상단 `44px` 헤더(`← 이전` / `다음 →` / `ESC [×]`)와 `1px` `spec-matrix`, `corner-mark` 뷰파인더 계측기, 고정 확정 푸터를 갖추며, 닫으면 호출 행으로 포커스를 복귀한다.
3. **커맨드 팔레트 (`⌘K` / `Ctrl+K`):** 전 트랙 28건 전표 빠른 점프(`RCV-*`, `STL-*`, `REF-*`)와 모드·예외 필터·테마·시그널 전환 명령을 중앙 직각 대화상자(`180ms`)로 통합해, 레일·상단 바에서 장황한 단축키 표와 제어 군더더기를 덜어낸다.
4. **네이티브 `<select>` 전면 배제:**
   - 2~3지선다(`단일 배분 | 분할 배분`, `승인 | 반려`)는 **`role="radiogroup"` 1px 세그먼트 스위치**를 사용한다.
   - 다수 후보(`청구`, `수납 전표`, `통장 입금`)는 **`role="combobox"` 트리거 + `role="listbox"` 1px 커스텀 팝오버**(`160ms`, 검색 필터·우측 정렬 금액·`●` 선택 기호·`↑/↓/Enter/Esc`)로 대체해 OS 둥근 드롭다운 이질감을 없앤다.

### 2.7 v4.0 에디토리얼 회계 원장 규범 (7대 교정 — `editorial` 기준)

v3.0(`layered`)에 대한 실무·미학 비판을 반영해, v4.0에서는 다음 7가지 구조를 의무화한다.

1. **좌측 세로 가짜 레일 폐기 & 상단 3트랙 횡단 요약(`SUMMARY`):**
   - `212px` 세로 레일과 Y축 `100%/67%/33%` 착시 눈금을 완전히 제거한다.
   - 대신 최상단 단일 횡단 밴드 `SUMMARY`에서 3트랙(`01 입금 배분`, `02 정산 대조`, `03 환불 결재`)이 각각 **독립 `0% → 100%` 수평 바**와 예외 수·금액 지표를 갖는다(예: `50.0% 6/12`, `50.0% 5/10`, `16.7% 1/6`).
   - 3개 스와치 박스로 방치되던 라벨 없는 점·사각형을 폐기하고, 모든 컨트롤은 명확한 텍스트/상태와 연결한다.
2. **한국 표준시(`Asia/Seoul`) 실시간 연동 `sky_hours` 마감 계기 (`[data-role="kst-sky"]`):**
   - `sky_hours` 10개 시간대 팔레트를 단순 장식이 아닌 **실시간 `Asia/Seoul` KST 시각 + 학원 정산 마감 상태 계기**로 기능시킨다.
   - 상단 `3px` 수평 리본(`[data-atmosphere="ribbon"]`)은 현재 KST 시각대에 맞춰 4단 아날로그 색 스펙트럼을 띠며, 헤더 `[data-role="kst-sky"]`에는 `KST HH:MM · 단계명 · 학원 마감 상태`(예: `14:30–16:59` `06/10 Afternoon Gold` → `은행 마감 임박`, `18:10–18:39` → `일일 정산 마감`)와 4색 미니 스와치가 표시된다.
   - 클릭 또는 `⌘K` 프리셋으로 10개 KST 시간대를 즉시 미리보기할 수 있으며, `AUTO (KST)`로 복귀한다.
   - 10개 KST 밴드 정의:
     - `04:00–05:44` `01/10 Astronomical Dawn` (새벽 마감 전): `#0B1026 -> #1B2350 -> #3A3F7A -> #6E5A93`
     - `05:45–06:29` `02/10 Blue Hour` (이른 개원 준비): `#1E2A5A -> #3E5A9A -> #8FA6CF -> #D7C3D3`
     - `06:30–07:44` `03/10 First Light` (개원 준비): `#4B5E9C -> #A58CB8 -> #F2A7A0 -> #FFD3A5`
     - `07:45–10:59` `04/10 Morning Haze` (등원·오전 수납): `#8FB8E0 -> #BFD6EC -> #E8EEF3 -> #F7EFE2`
     - `11:00–14:29` `05/10 High Noon` (정오 수납·점검): `#2D7FD3 -> #5FA4E8 -> #A9CFF3 -> #E9F4FD`
     - `14:30–16:59` `06/10 Afternoon Gold` (오후 수납 · `16:00` 은행 마감 임박): `#6FA3D8 -> #B9C9D9 -> #EBD7B1 -> #F6C58A`
     - `17:00–18:09` `07/10 Golden Hour` (정산 대조 마감): `#F2C14E -> #F29A4A -> #E8644C -> #A63D55`
     - `18:10–18:39` `08/10 Sunset Fire` (일일 정산 마감): `#2B1B4A -> #8A2F5E -> #E8554A -> #FFB45E`
     - `18:40–20:59` `09/10 Dusk Violet` (야간 환불·결재 마감): `#141B3D -> #3D2C6B -> #8C4F8E -> #E58A86`
     - `21:00–03:59` `10/10 Midnight` (심야 자동 마감): `#04060F -> #0A1024 -> #14213F -> #22355E`
3. **시그널 순화 + 웜 차콜 다크 팔레트:**
   - **역할 분리:** 활성 탭, 선택 행 강조(`2px` 좌측 보더 + 미세 음영), 세그먼트 스위치 선택, 주요 확정 CTA(`배분 확정`, `입금 대조 저장`, `결재 결과 저장`, `승인된 환불 실행`)는 **`--ink-1` 솔리드 반전(`canvas on ink-1`)** 이 담당한다. **`--signal`은 오직 예외·불일치·검증 경고(`미배분`, `Δ 차액`, `+초과`, `결재 대기`, 인라인 경고)** 에만 사용해 정상 탐색과 예외 경보를 시각적으로 분리한다.
   - **라이트 모드 검증 토큰 (WCAG AA + HSV `d <= 9` 무채색 잉크):**
     - `--bg-canvas: #F5F4F0`, `--bg-surface: #ECEBE5`, `--bg-elevated: #FAF9F6`
     - `--ink-1: #1A1A18`, `--ink-2: #52514C` (`>= 4.7:1`), `--ink-3: #61605A` (`>= 4.7:1`)
     - `--hairline: #DCDAD2`, `--hairline-strong: #B8B5AA`
     - `--signal`: Blue `#1559A8` / Vermilion `#B83E16`
   - **웜 차콜 다크 검증 토큰 (네이비·VS Code 톤 금지, WCAG AA `>= 5.09:1`):**
     - `--bg-canvas: #151513`, `--bg-surface: #1D1D1A`, `--bg-elevated: #1A1A17`
     - `--ink-1: #ECEBE6`, `--ink-2: #B3B1AA`, `--ink-3: #8F8D86`
     - `--hairline: #2E2D29`, `--hairline-strong: #45433D`
     - `--signal`: Blue `#6FA2D6` / Vermilion `#DF7F4E`
4. **건조한 회계 아카이브 용어 & 장식 제거:**
   - `TELEMETRY`, `SPEC MATRIX`, `INSPECTOR`, `[SYS]` 및 코너 브래킷(`┌ ┐ └ ┘`)·점멸 도트 같은 SF 코스프레 요소를 전면 금지한다.
   - 대신 `SUMMARY`, `LEDGER`, `VOUCHER`, `DETAILS`, `AUDIT` 같은 건조한 회계/인쇄 아카이브 서브 라벨만 사용한다.
   - 최상단 헤더는 ① 브랜드 + KST 시계 ② 메인 탭(`01~03`)과 예외 카운트 ③ 검색/예외 토글/다크·시그널/인쇄/`⌘K` 로 3단 분절해 탭과 유틸리티가 같은 높이로 뒤섞이지 않게 한다.
5. **`01 RECEIPT` 이중 스케일(Dual-Scale) 막대:**
   - `개별 수강료 입금`(기본 8건, `0원–70만 원` 축)과 `PG·단말 일괄 정산 입금`(PG/단말 이체 건, 별도 `0원–250만 원` 축)을 그룹 구분선과 별도 축 눈금으로 분리해 29만~64만 원 행이 왼쪽 끝에 찌그러지지 않도록 한다.
6. **적응형 압축 스플릿 뷰(Adaptive Split View, `> 1024px`) + 고무게 CTA:**
   - 데스크톱(`> 1024px`)에서 우측 전표 드로어(`420px`)가 열릴 때 좌측 원장을 덮어 금액을 가리지 않고, 좌측 원장을 **`[전표번호 · 대상/가맹점 · 핵심 금액 · 상태]` 압축 스플릿 컬럼**으로 좁혀 좌·우를 나란히 대조할 수 있게 한다(수직 높이 변화 `0` 유지로 CLS `0` 보존). `<= 1024px`는 오버레이 드로어, `<= 768px`는 바텀 시트로 유지한다.
   - 전표 하단 주 CTA는 `min-width: 148px; min-height: 40px`의 명확한 `--ink-1` 솔리드 버튼으로 배치하고, 환불 `승인 | 반려`는 선택 반전이 뚜렷한 1px 세그먼트, `반려` 시 사유 입력/경고 가드레일을 부여한다. 모든 금액 입력란(`실입금액`, `배분 금액`)은 표시·편집 시 천 단위 콤마(`307,200`)를 일관 적용한다.
7. **실무 원장 완결 기능:**
   - 컬럼 헤더 정렬(`[data-sort]`), 다중 선택 일괄 확인(`[data-bulk-check]`), `01 ↔ 02` 가맹점/정산 상호 링크 및 수납 전표 링크, 전표 하단 처리 감사 이력(`처리 시각 · 처리자`), `예외 0건 / 100% 완료` Zero State 안내, `@media print` A4 결재 서명란(`담당 | 원장`)을 포함한다.

### 2.8 v4.1 뮤트 에디토리얼 원장 규범 (`editorial-v41` 기준)

v4.0 검수 답신과 `新目鳥`·`sky_hours` 파스텔-뮤트 적용 기준을 반영해, 기존 `editorial/`을 보존한 신규 실험 스레드(`editorial-v41/`)에 다음 규범을 적용한다.

1. **뮤트 버밀리온 기본값 + 3단 강조색(Ver / Blue / Rose) & 시간대 종이 색온도:**
   - 초기 강조색은 회계 인장 감성의 **뮤트 버밀리온**(`vermilion`)을 기본으로 하며, `C` 또는 토글/팔레트에서 **스틸 블루(`blue`) · 더스티 로즈(`rose`)**로 3단 순환 전환한다.
   - 모든 강조 텍스트는 WCAG AA(`>= 5.58:1` 라이트, `>= 6.43:1` 다크) 보정 잉크를 사용하고, 파스텔 기운은 면·트랙·리본·워시에만 제한한다:
     - Light: Vermilion `#A84426` / Steel Blue `#3B628A` / Dusty Rose `#9A4752`
     - Dark: Vermilion `#DF8262` / Steel Blue `#7DA4CC` / Dusty Rose `#D48F97`
   - 시간대(`data-tod`, 전 구간 RGB 편차 `delta <= 8`)에 따라 지면 색온도를 극미세하게 이동한다: Light `dawn #F5F5F9`, `morning #F5F7FA`, `noon #F7F9FC`, `golden #FAF7F2`, `dusk #F8F4F5`, `night #F4F5F7` / Dark `dawn·morning·noon #14161A`, `golden #171614`, `dusk·night #17161C`.
   - 선택 행 워시는 고정 헥스 대신 **`rgba(var(--signal-rgb), 0.085)`**(다크 `0.14`) 알파 믹스를 사용해 어떤 종이 색온도 위에서도 탁함 없이 어우러지게 한다.
2. **학원 영업 시간표 슬롯 + 4칸 마감 진행 바 (`[data-role="kst-sky"]`):**
   - 천문 영문 라벨(`HIGH NOON`, `Astronomical Dawn` 등)을 제거하고, 헤더에는 **`KST HH:MM:SS` + 현재 학원 영업 슬롯 1줄**(예: `01 오전 개원 · 수납`, `02 정오 수납 · 점검`, `03 16:00 은행 마감 임박`, `04 야간 결산 마감`) + **당일 마감 4단계 진행 바**만 간결하게 노출한다.
   - 별도 최상단 `3px` 띠 대신 헤더 우측 시간표 위젯 자체가 수평 하늘 레이아웃(`[data-atmosphere="sky-aperture"]`)을 담당하고, 클릭 시 10구간 미리보기 + `AUTO` 복귀 다이얼로그를 연다.
3. **상단 크롬 다이어트 — 3단 `SUMMARY` 카드·탭 통합:**
   - 중복되던 `SUMMARY` 카드 아래 `nav.tracks` 탭 바를 제거하고, 3개 요약 카드 자체를 활성 탭(`[data-mode]`)으로 통합한다.
   - 활성 카드는 **상단 `3px` `--ink-1` 보더 + 반전 번호 배지(`01`/`02`/`03`) + `--bg-elevated` 지면 승격**으로 탭 어포던스를 명확히 부여하고, 비활성 카드에도 동일 `3px transparent` 보더 공간을 예약해 `maxClsDelta === 0`을 지킨다.
4. **`02 정산 대조` 중앙 밀도 복원 & 1줄 정렬 통합:**
   - `02 SETTLEMENT` 중앙 넓은 열에 `거래일 → 예정일(T+N)` 1px SVG 타임라인과 카드사·수수료 메타를 노출하고 `Δ` 편차는 우측 `예외/차액` 열에 정돈한다.
   - Split View 전환 시에도 정렬 컨트롤이 2단으로 갈라지지 않게 1줄 단일 정렬 셀렉터로 통합하고, `금액 ↕` 헤더를 숫자 우측 축에 정확히 맞춘다.
5. **확인 우선(Read-First) 컴팩트 전표 & `REF-2612-002` 데이터 정합성:**
   - `.voucher-nav` 고정 헤더에 `VOUCHER · <ID> · <대상>`을 항상 유지한다.
   - `REF-2612-002`에서 대상 과목은 `r.snapshot.target.title`(`겨울특강 수학`), 교습비/원청구 라벨은 `과목 실납부(교습비) / 기환불` vs `원청구 실납부(묶음) / 기환불`로 분리하고, `+15,000원` 초과액 `--signal` 강조 및 `refundChart` 1줄 범례(`기환불 · 기준 내 · 초과 | 기준선`)를 붙인다.
   - `details()`에서 한글 문장에 `data-numeric` 적용을 금지해 어간 벌어짐을 제거한다.
   - 확인 우선 순서(**상단 핵심 요약 → 2컬럼 컴팩트 `명세·기준·원청구` → `결재/배분 폼` → `AUDIT` 이력**)로 배치하되 1440×900에서 `REF-2612-002`의 `승인 | 반려`·`처리 근거`가 스크롤 없이 첫 화면 안에 보이도록 압축한다.
   - `AUDIT` 단순 `전표 조회` 로그 제거, 비활성 CTA 투명 아웃라인(`border-style: dashed` 또는 hairline 구분), 검색창 `1px` 포커스, 다중 선택 가능 건수/합계/해제 명시, A4 인쇄 합계 행·1.5배 서명란을 적용한다.
6. **유기적 36조합 강조색 미세 보정 & 확장 하늘 창 (`[data-atmosphere="sky-aperture"]`):**
   - 스틸 블루·뮤트 버밀리온·더스티 로즈 강조색은 시간대 종이 색온도(`data-tod`, 6구간) × 테마(라이트·다크) **36개 조합**마다 명도·채도·색온도를 유기적으로 미세 보정해(`bg >= 5.45:1`, 배지 `>= 5.02:1`, 선택 행 배지 `>= 6.07:1`, 선택 행 알파 워시 위 신호 텍스트 `>= 4.94:1`) 어떤 배경에서도 뚜렷이 구분되도록 유지한다.
   - 별도 최상단 `3px` 띠를 두지 않고, 헤더 우측 시간표 위젯 `[data-role="kst-sky"]`을 전체 뷰포트 `<= 4.5%` 한도의 **확장 수평 하늘 창(`data-atmosphere="sky-aperture"`)** 으로 설계해 시간대별 4단 `sky_hours`·`selenelion` 그라데이션·자동 글자 명도 반전(`>= 5.79:1`)·중앙 오픈 스카이 1px 궤도 마감 호 SVG를 함께 품는다(원장 영역 외 헤더/푸터 한정, 내부 텍스트 WCAG 검사 100% 유지).

### 2.9 v5.0 Moonshot Light-Mode FUI 스펙 시트 규범 (`fui-spec` 기준)

v4.1의 회계·데이터 정합성을 100% 계승하되, ERP·어드민 관습으로 회귀한 표 밀도와 절제 과잉을 깨고 **Light-Mode FUI · `selenelion × sky_hours` 텔레메트리 뷰파인더 · Teenage Engineering 하드웨어 스텝 시퀀서 · 일본식 클린 테크니컬 스펙 시트** 문법을 실무 처리 속도와 직접 결합한 문샷 실험 규범이다.

1. **`Selenelion × sky_hours` 와이드 뷰파인더 헤더 (`[data-atmosphere="sky-aperture"]`, `~124px`, `<= 16%` 뷰포트):**
   - `<header>` 최상단 풀블리드 `124px` 와이드 뷰파인더에 10구간 KST 실시간 4단 하늘 그라데이션 + 단일 `background-color: var(--sky-base)` 폴백과 전 구간 자동 반전 무채 텍스트(`--sky-fg` / `--sky-fg-sub`, 4개 스톱 전부 `>= 5.43:1`)를 적용한다.
   - `svg[data-atmosphere]` 풀블리드 `1px` 기하학 오버레이는 **궤도 마감 호(Orbital Arc), 자오선(Diagonal Meridian), 45° 앵글 지시선(`P1 09:00 개원`, `P2 12:00 정오`, `P3 16:00 마감`, `P4 21:00 결산`), 실시간 KST 천체 오브**를 그려 실제 학원 마감 타임라인을 서정적 하늘 위에 계측한다(SF 허구 라벨 대신 `SITE / DONE / OPEN / UNALLOC` 실데이터 좌표만 표기).
   - 좌측 `[data-role="kst-sky"]` 는 `HH:MM:SS KST`, 10칸 `sky_hours` 밴드 핍(`07/10` 등), 현재 영업 마감 슬롯을 표시하며 클릭 시 10구간 프리뷰 대화상자를 연다. 뷰파인더 하단 `24px` HUD 레일에 담당자·기준일·통화와 `[테마]` `[강조]` `[인쇄]` `[⌘K]` 제어를 통합한다.
2. **28-셀 하드웨어 스텝 시퀀서 덱 (`01: 12 | 02: 10 | 03: 6`, `data-seq-id`):**
   - 기존의 수직·분절된 3단 요약 카드를 **Teenage Engineering 식 28-셀 촉각 스텝 시퀀서** 로 대체한다. 3개 채널 헤더가 직접 `[data-mode="receipt"|"line"|"request"]` 탭 역할을 수행하며(고정 `3px` 상단 보더 슬롯으로 `maxClsDelta === 0`), 각 채널 내부에 전표 1건 = 1셀(`data-seq-id`, **`[data-record-id]` 중복 부여 금지**)을 배치한다.
   - 예외 셀은 고채도 `--signal-vivid` 점등, 완료 셀은 차분한 `--ink-2` 낮은 바, 대기는 `1px dashed` 빈 셀, 반려/거절은 `✕` 반전 셀로 3개 트랙 전체 28건(예외 10건 포함)의 지형을 `< 1초`에 훑고, 어느 트랙에서든 **셀 클릭 한 번으로 트랙 전환 + 스크롤 + 전표 드로어 즉시 오픈**이 가능하다.
3. **2계층 고가시성 FUI 시그널 시스템 (스틸 블루 대비 결함 영구 해결):**
   - 스틸 블루가 `#171715` 블랙 잉크 옆에서 묻히던 원인을 분리하기 위해 **그래픽·반전 칩용 `--signal-vivid`** 와 **본문·행 워시 위 인라인 텍스트용 `--signal-text`** 를 2계층으로 분리한다:
     - Light `vermilion` (기본): `--signal-vivid: #D13812` (`#FFF 4.90:1`), `--signal-text: #B82E0C` (`5.60:1` canvas / `5.00:1` wash), `--signal-ink: #FFFFFF`, `--signal-rgb: 209, 56, 18`
     - Light `blue`: `--signal-vivid: #2362AC` (`#FFF 6.15:1`, S=0.80 코발트-스틸 블루), `--signal-text: #1B4E8D` (`7.63:1` canvas / `6.87:1` wash), `--signal-ink: #FFFFFF`, `--signal-rgb: 35, 98, 172`
     - Light `rose`: `--signal-vivid: #BD244A` (`#FFF 5.97:1`), `--signal-text: #A11D3E` (`6.96:1` canvas / `6.15:1` wash), `--signal-ink: #FFFFFF`, `--signal-rgb: 189, 36, 74`
     - Dark (`#131416` / `#1B1C1F` / `#EFEFE9`): `vermilion` (`#FF7547` / `#FF865C`), `blue` (`#4FA3FF` / `#6CB4FF`), `rose` (`#FF6B93` / `#FF85A6`), `--signal-ink: #131416`
   - 예외 배지(`미배분 640,000`, `Δ −3,200`, `초과 +15,000`, `결재 대기`)는 **`--signal-vivid` 솔리드 반전 + `--signal-ink`** 로 즉시 시선을 잡고, 완료 건(`● 배분 완료`)은 시각적으로 가라앉힌다.
4. **넓은 여백의 일본식 테크니컬 스펙 시트 원장 + FUI 고속 처리 가속기:**
   - 데스크톱 `36px` 스위스 좌우 여백, `+` 벡터하트 코너 조준 마크(SVG), `54px` 여유로운 스펙 행(`01.01` 인덱스 · Dual-Scale `01` 막대 · `02 T+N` 1px 궤적 벡터 · `03` 18조 불릿 차트)으로 숨 쉬는 지면을 확보한다.
   - 툴바 `[다음 예외 N]`(`N` 단축키) 원클릭 순차 예외 점프와, 전표 드로어 내 **원클릭 빠른 채우기 가속기**(`청구 잔액 채우기`, `입금 전액 채우기`, `예정액 자동 입력`, `후보 1-클릭 매칭`, `결재 사유 프리셋`)를 제공하되 **비낙관적 명시 저장 잠금(`submit-command`) · `REF-2612-002` 교습비/원청구 분리 · 깨끗한 `AUDIT` · 혼합 일괄 검증 · A4 인쇄 서명란** 등 v4.1 정합성 규칙을 100% 보존한다.
5. **대량 데이터 적응형 2단 시퀀서 (`28건 ↔ 320건` 스트레스 테스트 규범):**
   - `.seq-deck` 3개 베이는 트랙별 건수에 비례하지 않는 **고정 비율(`1.15fr : 1.15fr : 0.9fr`)** 을 사용해 입금·정산이 수백 건으로 불어나도 `03 환불 결재` 폭이 찌그러지지 않도록 방어한다.
   - 트랙 건수가 `<= 16건`이면 1:1 개별 키캡 시퀀서로 유지하고, **`> 16건` 또는 `[일별]` 보기 전환 시 2단 계측기**로 자동 전환한다:
     - **상층 (`svg.seq-minimap[data-telemetry]`):** 전체 전표(`N`건)를 `1px~2px` 세로 틱으로 압축해 예외 분포 스파이크만 `--signal-vivid`로 점등하고, 클릭 시 해당 구간(근접 예외 우선 스냅) 전표로 즉시 점프한다.
     - **하층 (`[예외 큐]` vs `[일별]`):** `[예외 큐]`는 조치 필요한 `action` 전표만 전면 키캡으로 띄워 `<= 10건`은 전부 노출·초과 시 `8셀 + [‹ / +N ›]` 윈도우로 페이징한다. `[일별]`은 한 달 영업일(`DD`) 버킷 히트맵을 그려 일별 거래 밀도 바와 남은 예외 건수 배지를 표시하며, 클릭 시 원장을 해당 일자로 필터링한다.
   - HUD 레일 `[규모: 28건 / 320건]` 토글(`mulberry32(20261203)` 결정론적 가명 `180 / 120 / 20` 세트)로 소규모·월초 대량 수납 환경 모두를 즉시 검증할 수 있다.
6. **v5.1 감산(減算) · 표본 창(Specimen Window) · 중간 폭 컨테이너 쿼리 규범:**
   - **Specimen Window 통합:** 상단 하늘 뷰파인더를 풀블리드 히어로에서 페이지 외곽 여백(`var(--edge)`)과 `+` 크로스헤어 축 안에 안착한 `114px` 종이 내 인쇄 관측 창(`border: 1px solid var(--ink-1)`)으로 정렬한다.
   - **단일 활성 시퀀서 & 헤어라인 절제:** 3개 베이 모두 동일 높이(`26px` 채널 + `8px` 1px 미니맵 + `22px` 하단 슬롯)를 유지하되, **활성 트랙 1개만** 키캡/일별 버킷을 펼치고 비활성 2개 트랙 하단은 조용한 1줄 핵심 수치(`.bay-quiet`)로 비운다. 예외 시퀀서 키와 원장 예외 배지는 **기본 `1px` 아웃라인 + `3px` 좌측 시그널 바 + `4.5%` 틴트 + `--signal-text`** 로 경량화하고, 솔리드 반전 면은 **현재 선택 건 · 호버 · 확정 CTA** 에만 한정한다.
   - **중간 폭 컨테이너 방어:** 1열 헤더를 `NO.`로 단축하고 섹션 코드(`02 / SETTLEMENT`)를 상단 `.ledger-tools`로 승격하며, `@container sheet` 3단계(`>=960` / `720–959` / `<=719` / `<=480`) · `Timeline` 2-span `keep-all` 분리 · 드로어 2컬럼 `22px` 거터 + `1px` 세로 헤어라인 및 `26.11.29 → 12.02` 단축 표기를 적용한다.
   - **v5.2 5대 마감 정밀화:**
     - `rejected` 상태(`× 반려`/`× 환불 거절`) 점선 아웃라인·취소선 위계 하향 및 솔리드 반전의 선택/확정 CTA 한정
     - `03` 행 범례 `0` 값 생략 및 `| 기준선` 표기를 컬럼 헤더(`반환 기준 대조 · | 기준선`)로 일원화
     - 드로어 2분할 주 세그먼트(`.segments`, full-width 2컬럼) vs 보조 칩(`.chip`) 위계 분리, `.field` 간격 보정, `line` 원청구 라벨(`실납부 / 기환불`) 압축, 빈 `AUDIT` 1줄(`기록된 변경 이력 없음`) 축약
     - 라이트 모드 야간·황혼(`01/02/08/09/10`) 매트 라벤더-슬레이트 톤(`#141518` 먹선) 분리(다크 모드는 기존 `selenelion` 심야 팔레트 보존) 및 코발트-스틸 블루(`#2362AC` / `#1B4E8D`) 채도 조율
     - 모바일(`<= 600px`) `1px` 수평 마감 레일(`.mobile-horizon`) 치환·중복 `#seq-readout` 숨김·1줄 말줄임 푸터 정리

---

## 3. 타이포그래피 · 한영 조판 · 문체

### 3.1 오프라인 3축 서체 (`apps/staff-web/theme/fonts` 직접 참조)
`docs/design/neon/experiments/reconciliation/<variant>/index.html` 기준으로 상대 경로를 사용한다.

```css
@font-face {
  font-family: "IBM Plex Sans KR";
  src: url("../../../../../../apps/staff-web/theme/fonts/IBMPlexSansKR-Regular.woff2") format("woff2");
  font-weight: 400;
  font-display: swap;
}
@font-face {
  font-family: "IBM Plex Sans KR";
  src: url("../../../../../../apps/staff-web/theme/fonts/IBMPlexSansKR-SemiBold.woff2") format("woff2");
  font-weight: 600;
  font-display: swap;
}
@font-face {
  font-family: "JetBrains Mono";
  src: url("../../../../../../apps/staff-web/theme/fonts/JetBrainsMono-Regular.woff2") format("woff2");
  font-weight: 400 600;
  font-display: swap;
}
```

- **Display / 대장 제목:** `IBM Plex Sans KR` (또는 v3.0 조합 A의 `Pretendard JP`), weight `600`, `letter-spacing: -0.025em`, `line-height: 1.15`. **기울임(`italic`) 사용 금지.**
- **Body / 실무 한글:** `IBM Plex Sans KR` (또는 `Pretendard JP`), weight `400`/`500`, `word-break: keep-all`. 긴 입금자명(`윤서준보호자·겨울특강및정규반일괄입금건`)은 표에서 한 줄 말줄임(`text-overflow: ellipsis`) 처리하되 인스펙터와 `title`에서 전문을 노출한다.
- **Telemetry & Ledger Numbers:** `JetBrains Mono` (또는 v3.0 조합 A의 `IBM Plex Mono`), `font-variant-numeric: tabular-nums`. 모든 금액, 날짜, 거래번호, `Δ` 차액, 비율, 인덱스 번호에 필수 적용한다.

#### v3.0 조합 A 오프라인 서체 스택 (`../fonts/`, `Teenage Engineering / tha ltd.` 계측 조판)
`layered/` 등 한·영·일 기준선 정합성과 슬래시 제로(`0`) 계측 질감을 극대화하는 실험에서는 `reconciliation/fonts/`에 로컬 번들된 OFL 서체([OFL-NOTICE.txt](./fonts/OFL-NOTICE.txt))를 사용한다 (외부 CDN 요청 금지):

```css
@font-face {
  font-family: "Pretendard JP";
  src: url("../fonts/PretendardJPVariable.woff2") format("woff2");
  font-weight: 45 920;
  font-display: swap;
}
@font-face {
  font-family: "IBM Plex Mono";
  src: url("../fonts/ibm-plex-mono-latin-400.woff2") format("woff2");
  font-weight: 400;
  font-display: swap;
}
@font-face {
  font-family: "IBM Plex Mono";
  src: url("../fonts/ibm-plex-mono-latin-500.woff2") format("woff2");
  font-weight: 500;
  font-display: swap;
}
@font-face {
  font-family: "Barlow Condensed";
  src: url("../fonts/barlow-condensed-latin-500.woff2") format("woff2");
  font-weight: 500;
  font-display: swap;
}
@font-face {
  font-family: "Barlow Condensed";
  src: url("../fonts/barlow-condensed-latin-600.woff2") format("woff2");
  font-weight: 600;
  font-display: swap;
}
```
- **한·영·일 본문 & 정직한 제목:** `"Pretendard JP", sans-serif` (한글·가나·한자 기준선 통합 보정, 한글 기울임 금지).
- **숫자·원장 텔레메트리:** `"IBM Plex Mono", "Pretendard JP", monospace` + `font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1, "zero" 1;` (사선 제로 활성화).
- **영문 대문자 스펙 라벨:** `"Barlow Condensed", "Pretendard JP", sans-serif` (`01 RECEIPT`, `02 SETTLEMENT`, `03 REFUND`, `INSPECTOR`, `TELEMETRY`, `KRW`, `KST` 등 영문 인덱스 한정, `font-style: normal`, `letter-spacing: 0.1em`).
- **조형 지향 (`Teenage Engineering · tha ltd. · Semitransparent Design`):** 넓은 여백, 1px 기하학적 SVG 눈금, 정밀 마이크로 캡션, 감쇠 물리 모션을 결합한다.

### 3.2 한·영 조판 경계 및 문체 ([UI_LANGUAGE.md](../../../../requirements/UI_LANGUAGE.md) 준수)
- **섹션 축 헤더 영문 색인 (사용자 확정 규칙):**
  - 섹션 축 헤더에 한해 `9~10px` 대문자 `--ink-3` 뮤트 영문 색인을 **한글 업무명 앞에 병기**할 수 있다:
    - `01 RECEIPT · 입금 배분`
    - `02 SETTLEMENT · PG·단말 정산`
    - `03 REFUND · 환불 결재`
    - `INSPECTOR · 전표 대조`
    - `TELEMETRY · 당월 대사율`
  - 단, **실제 원장 코드**(`RCV-2612-001`, `STL-2612-001`, `REF-2612-001`, `PG-TOSS-8841`), **단위·계측 기호**(`KRW`, `Δ`, `KST`), **단축키 힌트**(`1/2/3`, `J/K`, `ENTER`, `ESC`, `/`, `I`)를 제외한 **모든 버튼·필드 라벨·상태·오류·확인창·빈 상태 문구는 100% 정확한 실무 한국어**를 사용한다.
- **금지 어휘 (SF 코스프레 차단):**
  - `PROTOCOL`, `BYPASS`, `NODE.`, `SYS REV`, `CLEARANCE`, `ENCRYPTION`, `SYNC TELEMETRY`, `OPERATOR ID`, `T+00:00:00` 및 `-해볼까요`, `-했어요`, `한눈에`, `쉽고 빠르게` 사용 금지.
- **재무 용어 정확성:**
  - `미수`(청구에서 아직 받을 금액), `미배분`(통장 입금에서 청구에 귀속되지 않은 금액), `입금 차이 Δ`(실입금액 − 예정 입금액), `기환불`, `순납부`, `원 청구 열기`, `저장 결과 확인`.
- **금액 및 부호 조판:**
  - 표 금액은 우측 정렬(`text-align: right`) + `tabular-nums`.
  - 음수 차액은 하이픈 `-` 대신 진정 마이너스 **`−` (`\u2212`)**를 쓴다 (예: `−3,200`, `+500`).
  - 금액 입력 필드 바로 아래 고정 높이 슬롯(`reserveSlot`, 밀림 `0px`)에 **실시간 한글 금액 보조**(`320,000` → `32만 원`) 및 **반영 후 예상 잔액**(`미배분 640,000원 → 320,000원`)을 즉시 출력한다.

---

## 4. 수납 대사 전용 1px SVG 텔레메트리 규격

모든 1px SVG는 `seed.json` 계산값에서 파생된다.

1. **상단 계측 스트립 (`header-arc`):**
   - 당월 전체 대사 진행률(`완료 건수 / 전체 대사 대상 건수`)을 **1px 원호 게이지(Arc)**로 표시한다.
   - 3개 큐 각각의 **미처리·예외 건수**(`입금 미배분 N건 · 정산 차이/미확인 N건 · 환불 결재/실행 N건`)를 1px 구분 칸으로 배치하고, 클릭 시 해당 모드 + 예외 필터(`예외만`)로 즉시 이동한다.
2. **Track 01 (`allocation-flow` — 입금 → 청구 분배 막대):**
   - 선택 입금 `amount`를 `100%` 폭으로 두고, `기배분(차콜)` + `이번 배분 1차 + 2차(시그널)` + `잔여 미배분(점선 빈칸)`의 비율을 **1px 수평 분할 계측 바**로 실시간 그린다.
   - 합계가 잔액을 초과하면 바 전체가 시그널 경고 패턴 + `배분 가능 잔액을 초과했습니다` (`role="alert"`)로 전환되고 `배분 확정` 버튼을 차단한다.
3. **Track 02 (`delta-spectrum` — 3자 대조 영점 편차 그래프):**
   - `매출(gross) − 수수료(fee) = 예정입금(net)` vs `실입금(actual)`의 차이 **`Δ = actual − net`**을 중앙 영점 기준선(`0`) 대비 좌(부족 `−`)/우(초과 `+`) **1px 스템·마커**로 시각화한다.
4. **Track 03 (`refund-gauge` — 법정 반환 기준 대조 눈금):**
   - `실납부(paid)` 눈금선 위에 `기환불`, `이번 신청액`, 그리고 **`학원법 시행령 제18조` 산정 기준액** 마커를 나란히 표시해 기준 초과 신청(예: `REF-2612-002` +15,000원)을 심사자가 즉시 판별할 수 있게 한다.

---

## 5. 인터랙션 · 모션 · 원장 안전성 규율

- **고빈도 `0ms` 원칙:** `1/2/3` 모드 전환, `J/K`·`↑/↓` 행 이동, `/` 검색 진입, 예외 필터 토글에는 `transition-duration: 0ms` (즉시 응답).
- **저빈도 계층·텔레메트리 모션 (`cubic-bezier(0.16, 1, 0.3, 1)`):**
  - 우측 슬라이드오버 드로어·모바일 바텀시트·실데이터 천체 고도 및 SVG 완료율 원호 스윕: **`280ms`**.
  - 종이 톤 반투명 스크림: **`220ms`**.
  - 커맨드 팔레트(`⌘K`) 열기: **`180ms`**.
  - 커스텀 콤보박스(`role="listbox"`) 팝오버 & 행 진입 화살표 미세 이동(`.row-arrow`): **`160ms`**.
  - 인스펙터 내부 전환·확인 모달·배분 바 변화: **`140ms`** (`transform` / `opacity` / `clip-path` / `stroke-dashoffset` 한정). **`transition: all` 전면 금지.**
- **호버 & 터치 격리:**
  - 호버 효과는 `@media (hover: hover) and (pointer: fine)` 내부에서만 선언한다.
  - `@media (pointer: coarse)` 환경에서는 모든 버튼·셀렉트·행 높이를 `≥ 44px` (행 `45px`)로 자동 확장한다.
- **편집 안전성 5대 수칙:**
  1. `mouseenter`는 절대 인스펙터 내용이나 초안을 덮어쓰지 않는다.
  2. 검색 결과 `0`건이면 `[data-role="empty-state"]`를 노출하고 인스펙터를 `data-empty="true"`로 비운다.
  3. **미저장 이탈 가드:** 인스펙터 입력값(금액·근거 등)을 수정한 뒤 저장하지 않고 다른 행이나 모드를 누르면 `[role="alertdialog"]` (`저장하지 않은 변경사항` / `나가면 작성 중인 내용이 사라집니다.` / **`계속 작성`** / **`버리고 나가기`**)를 띄우고, `계속 작성` 시 초안과 포커스를 보존한다.
  4. **비낙관적 금전 확정:** 확정(`배분 확정`, `입금 대조 저장`, `결재 결과 저장`, `승인된 환불 실행`) 클릭 즉시 버튼을 `disabled` + `저장 중` 상태로 잠그고(예: 140ms 비동기 커밋 시뮬레이션), 완료 확인 뒤에만 목록 상태와 상단 계측기를 갱신한다.
  5. **한글 IME & 축소 모션 & 인쇄:** `compositionstart`/`compositionend` (`e.isComposing`) 중 `Enter`로 선택/제출하지 않는다. `@media (prefers-reduced-motion: reduce)`에서는 모든 전환/애니메이션을 `0.01ms`로 정지시킨다. `@media print`에서는 툴바·버튼을 숨기고 고대비 인쇄 팔레트로 A4 1쪽에 정돈한다.

---

## 6. 레이아웃 독립 시맨틱 검증 계약 (Eval Contract)

모든 시안은 `<script src="../seed.js"></script>`로 공통 가명 데이터(`window.RECONCILE_SEED`)를 불러와 독립 복사본으로 상태를 관리한다(`fetch('../seed.json')`는 선택적 보조 경로). `main`과 `moonshot`은 자유롭게 공간 구조(예: 비대칭 분할 vs 다중 벡터 흐름 관제)를 혁신할 수 있으나, `eval-reconcile.mjs`가 구조 편견 없이 객관적으로 채점할 수 있도록 아래 `data-*` 및 ARIA 계약을 반드시 준수한다.

| 역할 | 필수 선택자 / 속성 | 규약 |
| --- | --- | --- |
| 테마 & 시그널 | `html[data-theme][data-signal]` | `data-theme="light"\|"dark"`, `data-signal="blue"\|"vermilion"` (`I` 키로 테마 전환) |
| 업무 모드 전환 | `[data-mode="receipt"\|"line"\|"request"]` | `aria-pressed="true"\|"false"` 또는 `aria-selected`, 단축키 `1`/`2`/`3` 지원 |
| 예외만 보기 필터 | `[data-action="filter-exception"]` | `aria-pressed="true"\|"false"`, 클릭 시 예외/미처리 건만 필터 |
| 검색 입력 | `[data-role="search-input"]` | `/` 키로 포커스, 한글 IME 안전 |
| 빈 상태 | `[data-role="empty-state"]` | 결과 0건일 때만 가시화 |
| 원장 레코드 항목 | `[data-record-id="<id>"]` | `data-selected="true"\|"false"`, `data-exception="true"\|"false"`, `data-status="complete"\|"pending"\|"action"\|"rejected"`, 키보드 포커스/선택 가능 |
| 숫자 셀 | `[data-numeric]` | 금액·날짜·차액 `Δ`·건수·비율 요소에 부여 (`tabular-nums` 검증 대상) |
| 계측 SVG | `svg[data-telemetry]` | 상단 대사율 원호 + 모드별 실데이터 SVG에 부여 |
| 대기 리본·안개 (v2.5) | `[data-atmosphere="ribbon"\|"wash"]`, `svg[data-atmosphere]` | `ribbon`: `min(w, h) <= 6px`, 텍스트 없음. `wash`: `pointer-events: none`, `opacity <= 0.16`, 텍스트 없음. `[data-status]`·버튼·카드·입력·행 사용 금지 |
| 인스펙터 / 상세 작업면 | `[data-role="inspector"]` | `data-record-id`, `data-empty="true"\|"false"`. 0건이거나 미선택이면 `data-empty="true"`. 드로어 방식(v3.0)은 `data-presentation="drawer"`, `data-open="true"\|"false"`, `[data-action="close-drawer"\|"prev-record"\|"next-record"]` 병기 |
| 커맨드 팔레트 (v3.0) | `[data-role="command-palette"]` | `role="dialog"`, `⌘K`/`Ctrl+K` 및 `[data-action="open-palette"]`로 열고 `Esc`로 닫힘 |
| 커스텀 선택 위젯 (v3.0) | `[data-field] [role="combobox"]` / `[role="radiogroup"]` | 네이티브 `<select>` 대신 1px 세그먼트 라디오(`data-value`) 또는 `[role="combobox"]` + `[role="listbox"]` (`[role="option"][data-value]`) 사용 |
| 입금 배분 필드 | `[data-field="action"]`, `[data-field="invoice"]`, `[data-field="amount"]`, `[data-field="secondInvoice"]`, `[data-field="secondAmount"]`, `[data-field="reason"]` | `amount` 입력 시 `[data-role="amount-helper"]`에 한글 금액 보조(`32만 원` 등), `[data-role="live-remaining"]`에 예상 미배분 잔액 실시간 표시. 초과 시 `[role="alert"]` 노출 및 제출 차단 |
| 정산 매칭 필드 | `[data-field="posting"]`, `[data-field="bankReceipt"]`, `[data-field="actual"]`, `[data-field="reason"]` | 선택·입력 후 확정 시 `confirmed: true` 상태로 전이 |
| 환불 결재 필드 | `[data-field="decision"]` (`yes`\|`no`), `[data-field="reason"]` | 승인 확정 후 `승인 · 실행 대기` 상태로 전이되며, 같은 `[data-action="submit-command"]`로 `승인된 환불 실행` 2단계 완주 가능 |
| 공통 제출 & 결과 | `[data-action="submit-command"]`, `[role="status"]`, `[role="alert"]` | 제출 중 `disabled` + `저장 중` 표기, 완료 후 `role="status"` 갱신 |
| 이탈 확인 모달 | `[role="alertdialog"]` 또는 `[role="dialog"]` | `계속 작성` 버튼 · `버리고 나가기` 버튼 포함 |
