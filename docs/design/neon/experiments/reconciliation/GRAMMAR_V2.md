# Academy Instrument Grammar v2 — 수납 대사(Reconciliation) 실험 헌법

2026-12-02 제정. [Neon 시안](../../README.md)에서 출발한 **「에디토리얼 테크니컬 미니멀리즘(종이 위의 악보·계측기·장비 스펙 시트)」** 문법을 실제 학원 CRM+ERP+LMS의 가장 건조하고 빽빽한 고밀도 화면인 **입금·환불 대사**([BankReconciliationWork.tsx](../../../../../../apps/staff-web/src/BankReconciliationWork.tsx))에 맞게 고도화한 설계 규범이자, Main / Moonshot 두 Astra 스레드의 공통 기준선이다.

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
- **무그라데이션:** 배경·버튼·카드에 `linear-gradient` / `radial-gradient`를 쓰지 않는다 (단, 반려/정정 상태의 `1px` 45° 사선 해칭 `repeating-linear-gradient(45deg, ...)`이 단색 선 텍스처로 쓰이는 경우만 예외로 하되, 배경 채움은 금지한다 — 가능하면 SVG 패턴이나 기호·반전으로 표현).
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

- **Display / 대장 제목:** `IBM Plex Sans KR`, weight `600`, `letter-spacing: -0.025em`, `line-height: 1.15`. 기울임(`italic`) 사용 금지.
- **Body / 실무 한글:** `IBM Plex Sans KR`, weight `400`/`500`, `word-break: keep-all`. 긴 입금자명(`윤서준보호자·겨울특강및정규반일괄입금건`)은 표에서 한 줄 말줄임(`text-overflow: ellipsis`) 처리하되 인스펙터와 `title`에서 전문을 노출한다.
- **Telemetry & Ledger Numbers:** `JetBrains Mono`, `font-variant-numeric: tabular-nums`. 모든 금액, 날짜, 거래번호, `Δ` 차액, 비율, 인덱스 번호에 필수 적용한다.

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
- **저빈도 제한 모션:** 인스펙터 상세 전환·확인 모달·배분 바 폭 변화에만 `140ms cubic-bezier(0.16, 1, 0.3, 1)`을 `transform` / `opacity` / `clip-path`에 한해 허용한다. **`transition: all` 전면 금지.**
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
| 인스펙터 / 상세 작업면 | `[data-role="inspector"]` | `data-record-id`, `data-empty="true"\|"false"`. 0건이거나 미선택이면 `data-empty="true"` |
| 입금 배분 필드 | `[data-field="action"]`, `[data-field="invoice"]`, `[data-field="amount"]`, `[data-field="secondInvoice"]`, `[data-field="secondAmount"]`, `[data-field="reason"]` | `amount` 입력 시 `[data-role="amount-helper"]`에 한글 금액 보조(`32만 원` 등), `[data-role="live-remaining"]`에 예상 미배분 잔액 실시간 표시. 초과 시 `[role="alert"]` 노출 및 제출 차단 |
| 정산 매칭 필드 | `[data-field="posting"]`, `[data-field="bankReceipt"]`, `[data-field="actual"]`, `[data-field="reason"]` | 선택·입력 후 확정 시 `confirmed: true` 상태로 전이 |
| 환불 결재 필드 | `[data-field="decision"]` (`yes`\|`no`), `[data-field="reason"]` | 승인 확정 후 `승인 · 실행 대기` 상태로 전이되며, 같은 `[data-action="submit-command"]`로 `승인된 환불 실행` 2단계 완주 가능 |
| 공통 제출 & 결과 | `[data-action="submit-command"]`, `[role="status"]`, `[role="alert"]` | 제출 중 `disabled` + `저장 중` 표기, 완료 후 `role="status"` 갱신 |
| 이탈 확인 모달 | `[role="alertdialog"]` 또는 `[role="dialog"]` | `계속 작성` 버튼 · `버리고 나가기` 버튼 포함 |
