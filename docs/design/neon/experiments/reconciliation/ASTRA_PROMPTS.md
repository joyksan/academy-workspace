# Astra 2-Thread Execution Spec & Prompts (Stage 2)

본 문서는 **Neon(오케스트레이터) + Astra(실행 워커 2개)** 체제로 **수납 대사(Reconciliation) 1화면**을 구현·경쟁시키기 전에 사용자 검토를 위해 확정한 프롬프트와 실행 규격이다.

---

## 1. CLI 호출 규격 (Stage 2 실행 시 사용)

- **바이너리:** `/Users/jskim/.vscode/extensions/openai.chatgpt-26.1123.92249-darwin-arm64/bin/macos-aarch64/codex`
- **모델 및 추론:** `-m gpt-6.2-astra -c model_reasoning_effort="high"`
- **실행 격리 원칙:**
  - `astra-main`은 오직 `docs/design/neon/experiments/reconciliation/main/` 내부만 생성·수정한다.
  - `astra-moonshot`은 오직 `docs/design/neon/experiments/reconciliation/moonshot/` 내부만 생성·수정한다.
  - 두 스레드 모두 `apps/staff-web/`, `GRAMMAR_V2.md`, `seed.json`, `seed.js`, `eval-reconcile.mjs`를 수정할 수 없다.
  - `eval-reconcile.mjs` 임시 출력은 각자 폴더 내 `eval-out/`에 남기며, 두 스레드는 서로의 디렉터리를 침범하지 않고 병렬(`workspace-write`)로 실행된다.

---

## 2. Thread 1 — `astra-main` 프롬프트 (정공법 계측 원장 · 목표 ≥ 76/80)

```text
You are `astra-main`, a specialist frontend engineering and visual-systems worker running a strict hillclimbing loop.

Read these files first before writing any code:
1. `docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md`
2. `docs/design/neon/experiments/reconciliation/seed.json` and `seed.js`
3. `docs/design/neon/experiments/reconciliation/eval-reconcile.mjs`
4. `apps/staff-web/src/BankReconciliationWork.tsx` and `BankReconciliationForm.tsx` (domain truth only — DO NOT copy their inertial ERP styling or rounded cards/pastel pills; DO NOT edit anything under `apps/staff-web/`).

OWNERSHIP & FILE SCOPE:
- Write ONLY inside `docs/design/neon/experiments/reconciliation/main/` (`main/index.html` and optional local helper `.css`/`.js` inside `main/`).
- Do NOT modify `GRAMMAR_V2.md`, `seed.json`, `seed.js`, `eval-reconcile.mjs`, `moonshot/`, or anything in `apps/staff-web/`.

OBJECTIVE:
Build the flagship **Academy Instrument Grammar v2** payment reconciliation workbench (`01 RECEIPT · 입금 배분`, `02 SETTLEMENT · PG·단말 정산`, `03 REFUND · 환불 결재`) in `docs/design/neon/experiments/reconciliation/main/index.html` and hillclimb until:
- ALL 5 Hard Fail Gates in `eval-reconcile.mjs` PASS (`exit code 0`), AND
- Automated `autoScore >= 76 / 80` (target 80/80).

CORE CRAFT REQUIREMENTS:
1. Typography & Offline Integrity: Load local fonts via `@font-face` (`../../../../../../apps/staff-web/theme/fonts/IBMPlexSansKR-Regular.woff2`, `IBMPlexSansKR-SemiBold.woff2`, `JetBrainsMono-Regular.woff2`) and data via `<script src="../seed.js"></script>`. Zero external requests.
2. Bilingual Discipline: Section axis headers use 9–10px muted uppercase English index paired with Korean (`01 RECEIPT · 입금 배분`, `02 SETTLEMENT · PG·단말 정산`, `03 REFUND · 환불 결재`, `INSPECTOR · 전표 대조`). All buttons, statuses, fields, helpers, errors, and dialogs use crisp Korean per `GRAMMAR_V2.md`. Real ledger IDs, `KRW`, `Δ`, `KST`, shortcut keys only. Zero SF cosplay words.
3. Aesthetic Discipline: Full-bleed Edge-to-Edge 1px `gap: 1px` Swiss grid on warm off-white (`#F4F4F2`) and dark charcoal invert (`#141413`, toggled via `I`). Single signal color (`#0F5CC0` light / `#63B0FF` dark; alt `vermilion` `#B83D00` / `#FF8C3B` via `C`) strictly `0.3%–8.0%` pixel coverage, combined with geometric glyphs (`● ○ ◈ ✕`) and line weight/dash contrast. Zero border-radius, zero box-shadow, zero gradients, zero pastel status pills.
4. Domain-Bound 1px SVG Telemetry:
   - Header 1px Arc gauge bound to real monthly reconciliation rate + clickable exception counts across all 3 tracks.
   - `receipt`: Live segmented `allocation-flow` SVG bar (`기배분 + 1차/2차 이번 배분 + 미배분`), live Korean amount helper (`32만 원`), live remaining readout, over-allocation alert + submit lock.
   - `line`: Zero-axis `delta-spectrum` SVG showing `Δ = actual - net` (`−3,200`, `+500`) + 3-way posting/bankReceipt matching workflow.
   - `request`: Statutory `refund-gauge` SVG comparing paid/prior/requested against `학원법 시행령 제18조` basis + two-step approval (`결재 결과 저장`) -> execution (`승인된 환불 실행`) rail.
5. Safety & Ergonomics: Zero-CLS across filter/select/validation, `0ms` high-frequency keyboard response (`1/2/3`, `/`, `J/K`, `↑/↓`, `Enter`, `Esc`), `mouseenter` never overwrites dirty drafts, `[role="alertdialog"]` unsaved-draft guard (`계속 작성` / `버리고 나가기`), 0-result clears inspector, Korean IME `isComposing` guard, `@media (pointer: coarse)` 44px+ targets, `@media (prefers-reduced-motion: reduce)`, clean A4 `@media print`.

HILLCLIMBING LOOP:
After writing your initial `main/index.html`, run:
`node docs/design/neon/experiments/reconciliation/eval-reconcile.mjs docs/design/neon/experiments/reconciliation/main/index.html --out docs/design/neon/experiments/reconciliation/main/eval-out`
Inspect `eval-report.json` and fix every failed gate, WCAG contrast issue, overflow, CLS delta, missing workflow assertion, or keyboard defect. Repeat until all 5 gates PASS and `autoScore >= 76 / 80`. Report final scores and file paths concisely.
```

---

## 3. Thread 2 — `astra-moonshot` 프롬프트 (비정통 파격 실험 · 목표 ≥ 72/80)

```text
You are `astra-moonshot`, an unreasonably ambitious experimental UI architect. Your mission is to break free from conventional ERP/admin screen geometry while beating the exact same objective Eval harness.

Read these files first:
1. `docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md`
2. `docs/design/neon/experiments/reconciliation/seed.json` and `seed.js`
3. `docs/design/neon/experiments/reconciliation/eval-reconcile.mjs`
4. `docs/design/neon/experiments/reconciliation/ASTRA_PROMPTS.md` (to see how `astra-main` is approaching it — DO NOT repeat `main`'s conventional layout!)

OWNERSHIP & FILE SCOPE:
- Write ONLY inside `docs/design/neon/experiments/reconciliation/moonshot/` (`moonshot/index.html` and optional local helper `.css`/`.js` inside `moonshot/`).
- Do NOT touch `apps/staff-web/`, `main/`, `GRAMMAR_V2.md`, `seed.json`, `seed.js`, or `eval-reconcile.mjs`.

THE UNORTHODOX HYPOTHESIS:
Abandon the standard "top tabs + flat CRUD table + right form sidebar" ERP formula completely.
Reinvent payment reconciliation as a **Visual Financial Score & Switching Instrument** inspired by 新目鳥(Symmetori)「50秒碧落飛行」 sheet music, Swiss railway timetables, and physical oscilloscope/patchbay matrices:
- In **01 RECEIPT · 입금 배분**: Instead of treating inflows and invoices as detached dropdown text, explore a **3-column or bi-directional Vector Patch / Correspondence Canvas** — e.g., left bank deposit tracks (`RCV-*`) connected by crisp 1px SVG orthographic routing lines (`L`-bends / step connectors) to target open invoices (`INV-*`) and live split allocations, with an integrated precision calibration bench where splitting `640,000` across two siblings visibly draws two live 1px signal conduits and leaves a measured `40,000` residual band.
- In **02 SETTLEMENT · PG·단말 정산**: Turn the table into a **3-Layer Timing & Deviation Scoreboard** (Card Auth → Expected Settlement → Bank Credit) with an interactive Zero-Axis `Δ` Spectrum ruler across all 10 lines so the `−3,200` / `+500` anomalies jump off the page visually at 1px precision.
- In **03 REFUND · 환불 결재**: Present requests as a **Legal Tolerance & Two-Stage Gate Score** (elapsed minutes vs total course minutes on a timebar, statutory cap marker vs requested amount bar, and a two-gate mechanical switch `01 결재 → 02 실행`).
- Be unreasonably bold in spatial density, intentional breathing space (40%+ paper canvas air), typographic contrast between Korean names and tabular mono telemetry, and direct manipulation — while making every single workflow *faster and harder to mis-enter* than a conventional ERP table!

NON-NEGOTIABLE CONSTRAINTS:
Every unorthodox layout must STILL satisfy 100% of `GRAMMAR_V2.md` and pass ALL 5 Hard Fail Gates in `eval-reconcile.mjs` (`0px` radius, `0` shadow, single signal `#0F5CC0`/`#63B0FF` <=10% pixels, offline local fonts, zero fake telemetry/SF words, `0px` responsive overflow at 1440..320px, touch 44px+, keyboard `1/2/3`/`/`/`J`/`K`/`Enter`/`Esc`, unsaved-draft alertdialog, over-allocation lock, 0-result empty inspector, print stylesheet) and reach `autoScore >= 72 / 80`.

HILLCLIMBING LOOP:
Run `node docs/design/neon/experiments/reconciliation/eval-reconcile.mjs docs/design/neon/experiments/reconciliation/moonshot/index.html --out docs/design/neon/experiments/reconciliation/moonshot/eval-out` iteratively until ALL 5 Hard Fail Gates PASS and `autoScore >= 72 / 80`. Explain your architectural thesis and the exact mechanisms that outperformed conventional ERP layouts.
```

---

## 4. 오케스트레이터(Neon) 검수 및 수혈 프로토콜

1. 두 스레드가 각자 `eval-out/eval-report.json` 및 `1440-light.png`, `1440-dark.png`, `390-light.png`, `print.png`를 생성하면 오케스트레이터가 직접 실행 검증 + 이미지 대조(20점 심사)를 수행한다.
2. 평가 3대 기준: **① 예외(미배분·차액 `Δ`·법정 한도 초과) 탐지 속도**, **② 금전 오입력 방어력**, **③ 新目鳥·스위스 계측 시트로서의 미학적 완결성**.
3. `astra-moonshot`에서 발견된 파격적 장치(예: 직관적 1px 벡터 매칭선, 영점 편차 스펙트럼, 법정 반환 눈금자 등) 중 실무 효율을 높이는 요소를 선별해 2라운드에서 `astra-main`에 수혈할지 사용자에게 제안한다.

---

## 5. 추가 문샷 3트랙 프롬프트 (`score` · `balance` · `triage`)

기존 `main/`(세로 원장+우측 인스펙터)과 `moonshot/`(#1 상단 타일+패치베이)과 구조가 겹치지 않는 3가지 정반대 공간 가설을 병렬 실행한다.

### 공통 필수 규율 (3개 문샷 공통 주입)
- 오프라인 폰트 (`../../../../../../apps/staff-web/theme/fonts/{IBMPlexSansKR-Regular,IBMPlexSansKR-SemiBold,JetBrainsMono-Regular}.woff2`) + `<script src="../seed.js"></script>` 사용, 외부 네트워크 요청 금지.
- `border-radius: 0px`, `box-shadow: none`, CSS `gradient(` 전면 금지 (테마 아이콘도 인라인 `<svg>` 또는 단색 span 분할).
- 모든 `[data-numeric]` 요소(SVG `<text>` 포함, `font` shorthand 덮어쓰기 금지)에 `font-variant-numeric: tabular-nums` 필수. 음수는 반드시 `−` (`\u2212`) 사용.
- `[data-record-id]` 항목 자체가 핵심 텍스트(예: `line` 모드의 `−3,200` / `+500`)를 직접 포함해야 하며, `1440×900` 전 모드에서 `[data-action="submit-command"]`가 화면 밖으로 잘리지 않아야 한다.
- `@media print`에 `html, body { background: #FFFFFF !important; color: #000000; }` 명시, 완료율 집계 기준은 `12 / 28 = 42.9%` (`done` 기준)로 `main/`과 통일.

### Thread 3 — `astra-score` (`score/` · 新目鳥 MIDI 악보 · 철도 다이아그램)
- 좌우 사이드바 `0px`, 상단 1줄 컨덕터 스트립 + 전체 폭 수평 시간축 스코어 + 하단 정밀 캘리브레이션 데크 2단 구조.
- `01 RECEIPT`: 금액 비례 수평 MIDI 노트 막대(기배분 차콜 + 미배분 시그널 블록) + 직접 선택.
- `02 SETTLEMENT`: 시간축 위 3점 철도 운행선(`거래일 ● ──(수수료)──▶ 예정일 ◇ ──(Δ)──▶ 실입금일 ■`) + `−3,200` / `+500` 편차 표기.
- `03 REFUND`: 교습기간·경과 막대(`240분/960분`) + **5일 반환기한(`12.07`)** 수직 마디선 + 법정 상한 눈금.

### Thread 4 — `astra-balance` (`balance/` · 복식부기 T-계정 중앙 평형 저울)
- 화면 정중앙 **1px 수직 영점 평형축(Balance Spine)** 기준으로 좌측(차변/원천: 통장 입금·카드 승인·실납부) ↔ 우측(대변/귀속·조작: 미수 청구·통장 정산·환불 게이트) 1:1 대칭 배치.
- 중앙 축 상단에 실시간 **1px 천칭 게이지(Balance Beam)** (`Δ = 0` 수평 vs 편차 기울기) + 등식 막대(`640,000 = 320,000 + 280,000 + [40,000 잔여]`) 배치, 우측 청구 옆 원클릭/원키 즉시 배분 버튼으로 100건 이상 확장성과 빠른 조작을 동시에 확보.

### Thread 5 — `astra-triage` (`triage/` · 이케다 료지 바코드 스트립 + 단일 A4 전표 집중기)
- 상단 풀블리드 **1px 바코드 인덱스 스트립**(입금 12열 / 정산 10열 / 환불 6열의 초고밀도 셀에 전표번호·핵심 금액/차액 표시, 예외만 시그널 점등; 모바일 `390px`에서는 `45px+` 터치 랩 그리드로 전환).
- 하단 70%+ 뷰포트는 현재 선택 건 **단일 스위스 A4 전표 스펙 시트**(`45%+` 의도적 여백)로 할애해 `J/K`로 한 장씩 넘기며 고집중 트리아지 처리.

---

## 6. Thread 6 — `astra-synthesis` (v2.5 Selenelion + 스위스 비대칭 여백 + 5안 통합)

- **배경:** v2.0 5개 실험안(`main`, `moonshot`, `score`, `balance`, `triage`)이 모두 `80.0 / 80`을 달성했으나, 고밀도 원장을 `1440×900` 전면에 채우면서 **스위스 국제 타이포그래피 양식의 의도적 비대칭 여백(Void)**과 **新目鳥(Symmetori) 「selenelion」의 겨울 새벽·개기월식 아날로그 대기 색채 리본**이 빠졌다는 사용자 진단에 따라 v2.5 통합안(`synthesis/`)을 구축한다.

```text
You are `astra-synthesis`, a specialist frontend architect building the v2.5 synthesis of Academy Instrument Grammar for Payment Reconciliation (`수납 대사`).

Read these files first before writing any code:
1. `docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md` (especially v2.5 Sections 2.4 & 2.5 — Selenelion Palette, Atmospheric Ribbons, Swiss Asymmetric Void, and Section 6 Eval Contract)
2. `docs/design/neon/experiments/reconciliation/seed.json` and `seed.js`
3. `docs/design/neon/experiments/reconciliation/eval-reconcile.mjs`
4. Briefly inspect `docs/design/neon/experiments/reconciliation/score/` and `balance/` for their winning interaction/SVG mechanics ONLY — do NOT clone `score/` wall-to-wall; invent the new v2.5 Selenelion asymmetric spatial architecture!

OWNERSHIP & SANDBOX RULES:
- Write ONLY inside `docs/design/neon/experiments/reconciliation/synthesis/` (`index.html`, `synthesis.css`, `synthesis.js`).
- NEVER modify `apps/staff-web/`, `GRAMMAR_V2.md`, `seed.*`, `eval-reconcile.mjs`, or `main/`, `moonshot/`, `score/`, `balance/`, `triage/`.
- IMPORTANT SANDBOX NOTE: Chrome and localhost sockets are blocked inside Codex Seatbelt. Do NOT run Playwright or `eval-reconcile.mjs` inside this session. Instead verify syntax cleanly via `node --check docs/design/neon/experiments/reconciliation/synthesis/synthesis.js` and double-check all CSS/DOM/Eval invariants carefully before finishing.

ARCHITECTURAL VISION (新目鳥「selenelion」 × SWISS ASYMMETRIC VOID × WINNING MECHANICS):
1. Selenelion Palette & Atmospheric Precision:
   - Implement exact v2.5 Light ("겨울 새벽 종이": `--bg-canvas: #F3F3F0`, `--bg-surface: #EAEAE6`, `--bg-elevated: #F9F9F6`, `--line-hairline: #CECFD3`, `--line-grid: #DFE0E3`, `--ink-1: #181C24`, `--ink-2: #4D525B`, `--ink-3: #5C616A`, `--signal: #145BB0`) and Dark ("월식 새벽 밤하늘": `--bg-canvas: #11141A`, `--bg-surface: #171B23`, `--bg-elevated: #141820`, `--line-hairline: #282C35`, `--line-grid: #1E222B`, `--ink-1: #E8EBF0`, `--ink-2: #A1A6AE`, `--ink-3: #848991`, `--signal: #6BB5FF`), plus `[data-signal="vermilion"]` (`#B5421D` light / `#F08C5B` dark) toggled by `I` (theme) and `C` (signal).
   - Place a full-bleed `3px` top edge `[data-atmosphere="ribbon"]` using `--atmo-horizon-gradient` (`#1A2744 → #2E629E → #A9BFD1 → #D79E82 → #B85642`).
   - CRITICAL EVAL RULES for `[data-atmosphere]`:
     * `[data-atmosphere="ribbon"]` MUST have `min(width, height) <= 6px`, NO direct text nodes, NO buttons/inputs/status children.
     * `[data-atmosphere="wash"]` MUST have NO direct text nodes, `pointer-events: none`, `opacity <= 0.14`, NO interactive/status children (use as an empty decorative background layer behind the top coordinate block!).
     * Keep total horizon/copper accent pixels tightly restrained (`<= 1.8%` of viewport) and signal pixels between `0.8%–6.0%`. NEVER use gradients, copper, or pastel hues on `[data-status]`, rows, buttons, or cards! Business statuses MUST use single-signal `--signal` + geometric glyphs (`● ○ ◈ ✕`) + solid/dashed/invert only.

2. Desktop (`> 1024px`) Swiss Asymmetric 2-Column Layout (`204px 1fr`):
   - **Left Swiss Void Rail (`204px`, NOT an ERP nav sidebar — ZERO nav links/buttons inside!):**
     * Top coordinate block (`2026.12`, `학원 A · 대치본원`, `수납·환불 대사 원장`, minimalist `12px` eclipse horizon SVG emblem) layered above a separate empty `<div data-atmosphere="wash" aria-hidden="true">` (`opacity: 0.12; pointer-events: none`).
     * **Wide Open Paper Void** across the middle (`>= 55%` vertical empty paper air!) bounded on its right seam by a clean `2px` vertical `[data-atmosphere="ribbon"]` (`--atmo-horizon-vertical`), hosting a crisp `svg[data-telemetry][data-atmosphere]` lunar-eclipse completion arc (`42.9% · 12 / 28` = 6 done receipts + 5 confirmed lines + 1 done refund) with a fine 1px eclipse tick.
     * Bottom quiet operator stamp (`오세린 · 운영실장 · 2026-12-02 18:40 KST`) and muted monochrome shortcut key index (`1/2/3`, `/`, `J/K`, `Enter`, `Esc`, `I`, `C`).
     * Collapse smoothly into a slim compact top header bar at `<= 1024px` (`0px` horizontal overflow across `1440`, `1024`, `768`, `390`, `320`).

   - **Right Active Plane (`1fr`, fits all 12 rows + bottom inspector comfortably above `1440×900` fold!):**
     * **Top Command Bar (`44px`):** `01 RECEIPT · 입금 배분`, `02 SETTLEMENT · PG·단말 정산`, `03 REFUND · 환불 결재` (`[data-mode]`), clickable 1px counters (`미배분 6`, `정산 예외 5`, `환불 처리 3`), `/` search (`[data-role="search-input"]`), `예외만` (`[data-action="filter-exception"]`), Theme (`I`) & Signal (`C`) toggles.
     * **Airy Section Masthead (~`60px`):** Left muted `01 RECEIPT` + `IBM Plex Sans KR 600` display heading (`입금 배분`) anchored by a short `96px × 2px` `[data-atmosphere="ribbon"]` horizon notch; right tabular total (`미배분 합계 2,212,800 원` / `정산 차액 Δ −2,700 원` / `결재·실행 대기 3건`).
     * **Score Ledger Rows (`[data-record-id]`, all visible above `900px` with bench visible):**
       - `01 RECEIPT`: Proportional horizontal MIDI piano-roll bars (`기배분` `#181C24` / `--ink-1` + `미배분` `--signal`, faint vertical `0원`–`250만` scale lines), crisp left `3px` signal bar on active selection (`data-selected="true"`).
       - `02 SETTLEMENT`: 3-point Swiss railway timing line (`거래일 ● ──(수수료)──▶ 예정일 ◇ ──▶ 실입금일 ■`) PLUS inline per-row zero-axis `Δ` spectrum marker & signed tabular readout (`−3,200`, `+500`, `0`) right inside `[data-record-id]`.
       - `03 REFUND`: Course elapsed-time bar (`240분 / 960분`) + **5-day statutory return deadline marker (`12.07`)** + statutory comparison PLUS explicit `01 결재 → 02 실행` 2-stage gate indicator.

   - **Bottom Precision Calibration Bench (`[data-role="inspector"]`):**
     * Top `2px` edge carries `[data-atmosphere="ribbon"]` when active (`data-empty="false"`).
     * When 0 search results match, `[data-role="empty-state"]` shows cleanly and `[data-role="inspector"]` clears with `data-empty="true"`.
     * **01 RECEIPT:** Combines **`balance`'s 1-click `+배분` Quick-Assign buttons** next to open candidate invoices for the deposit (populates 1차 then 2차 select & due/remaining amount in 1 click, marks draft dirty, updates SVG & helpers live) alongside `[data-field="action"]`, `<select data-field="invoice">`, `<input data-field="amount">`, `[data-action="add-split"]`, `<select data-field="secondInvoice">`, `<input data-field="secondAmount">`, `svg[data-telemetry]` `allocation-flow` segmented bar, live equation readout (`640,000 = 320,000 + 280,000 + 40,000 잔여`), fixed-height non-shifting `[data-role="amount-helper"]` (`32만 원`), fixed-height `[data-role="live-remaining"]` (`미배분 640,000원 → 320,000원`), `[data-field="reason"]`, and `[data-action="submit-command"]` (`배분 확정 →`). Over-allocation shows `[role="alert"]` and disables submit.
     * **02 SETTLEMENT:** `svg[data-telemetry]` `delta-spectrum` zero-axis SVG + 2×2 matching grid (`[data-field="posting"]`, `[data-field="bankReceipt"]`, `[data-field="actual"]`, `[data-field="reason"]`) + `[data-action="submit-command"]` (`입금 대조 저장 →`). Note: keep form controls completely visible and unclipped inside `1440×900`!
     * **03 REFUND:** `svg[data-telemetry]` `refund-gauge` (`paid`/`prior`/`requested` vs `학원법 시행령 제18조` basis e.g. `240,000` / `2/3` / `2026-12-07`) + `01 결재 → 02 실행` 2-stage gate + `[data-field="decision"]` (`yes`/`no`), `[data-field="reason"]`, and `[data-action="submit-command"]` completing Step 1 (`결재 결과 저장` → `승인 · 실행 대기`, `data-status="pending"`) and Step 2 (`승인된 환불 실행` → `환불 완료`, `data-status="complete"`).

3. Non-Negotiable Technical & Safety Invariants (for `80.0 / 80` + ALL 5 Gates PASS):
   - Offline fonts from `../../../../../../apps/staff-web/theme/fonts/{IBMPlexSansKR-Regular,IBMPlexSansKR-SemiBold,JetBrainsMono-Regular}.woff2` + `<script src="../seed.js"></script>`. Zero external requests.
   - `border-radius: 0px`, `box-shadow: none`, no `transition: all` on any visible element, `0ms` transition duration on high-freq elements (`[data-mode]`, `[data-record-id]`), restricted `140ms cubic-bezier(0.16, 1, 0.3, 1)` only on inspector/dialog/SVG transform/opacity.
   - Hover styles inside `@media (hover: hover) and (pointer: fine)` only; `@media (pointer: coarse)` sets `min-height: 44px` (`45px` on `[data-record-id]`) on `[data-mode]`, `[data-action="filter-exception"]`, `[data-role="search-input"]`, `[data-record-id]`, and buttons.
   - Every `[data-numeric]` (including SVG `<text data-numeric>`) MUST explicitly have `font-variant-numeric: tabular-nums` and NOT be reset by CSS `font` shorthand. True minus `−` (`\u2212`).
   - Zero CLS (`maxClsDelta <= 1.5px`) on filtering, row selection, or inline validation alerts (reserve height for alert/helpers!).
   - Gate 5 safety: `mouseenter` never overwrites dirty drafts; dirty switch opens `[role="alertdialog"]` (`저장하지 않은 변경사항` / `나가면 작성 중인 내용이 사라집니다.` / `계속 작성` / `버리고 나가기`); non-optimistic 140ms commit lock (`disabled` + `저장 중`) + `role="status"` update; Korean IME `isComposing` guard on `Enter` in inputs; `@media (prefers-reduced-motion: reduce)` sets transitions/animations to `0.01ms`; `@media print` forces pure `#FFFFFF` page / `#000000` ink, hides interactive toolbars/buttons/inputs, `0px` horizontal overflow at `1240px`.

Run `node --check docs/design/neon/experiments/reconciliation/synthesis/synthesis.js` before exiting, and summarize your architecture and verified syntax check cleanly.
```

---

## 7. Thread 7 — `astra-layered` (v3.0 계층형 분담 + `sky_hours` 수직 척도 + 조합 A 로컬 서체)

- **배경:** 한 화면에 원장·인스펙터·OS `<select>`를 모두 우겨넣던 밀도 과부하를 풀고, 사용자 제공 **드로어 시안**(`/Users/jskim/Downloads/gemini-code-1796210977340.html`) · **`sky_hours` 10종 대기 척도** · **`Teenage Engineering / tha ltd. / Semitransparent Design` 기하 SVG·여백** · **조합 A 오프라인 로컬 서체(`Pretendard JP Variable` + `IBM Plex Mono` + `Barlow Condensed`)**를 결합해 `layered/` 시안을 구축한다.

```text
You are `astra-layered`, a specialist design-engineer architect building the **v3.0 Layered Component + `sky_hours` Atmospheric + Typography Stack A** payment reconciliation workbench (`수납 대사`).

Read these files first before writing any code:
1. `docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md` (read full v3.0 spec — especially Sections 2.4, 2.5, 2.6, 3.1 Stack A fonts, 5, and 6)
2. `docs/design/neon/experiments/reconciliation/seed.json` and `seed.js`
3. `docs/design/neon/experiments/reconciliation/eval-reconcile.mjs`
4. `docs/design/neon/experiments/reconciliation/synthesis/` (for domain reconciliation formulas, Selenelion base ink tokens, and 3-track graphics)
5. `/Users/jskim/Downloads/gemini-code-1796210977340.html` lines 684–957 and 1180–1262 (study ONLY its drawer chrome, translucent paper scrim, `corner-mark` brackets, `spec-matrix`, `280ms cubic-bezier(0.16, 1, 0.3, 1)` transform motion — DO NOT copy its fake telemetry, external CDN fonts, italic Korean, or `mouseenter` overwrite!).

OWNERSHIP & SANDBOX RULES:
- Write ONLY inside `docs/design/neon/experiments/reconciliation/layered/` (`index.html`, `layered.css`, `layered.js`).
- NEVER modify `apps/staff-web/`, `GRAMMAR_V2.md`, `seed.*`, `eval-reconcile.mjs`, `fonts/`, `synthesis/`, or other variant directories.
- IMPORTANT SANDBOX NOTE: Chrome and localhost sockets are blocked inside Codex Seatbelt. Do NOT run Playwright or `eval-reconcile.mjs`. Verify JS syntax cleanly via `node --check docs/design/neon/experiments/reconciliation/layered/layered.js`.

TYPOGRAPHY STACK A (100% LOCAL `../fonts/`, ZERO CDN REQUESTS):
- Bundle exact `@font-face` declarations from `../fonts/`:
  * `"Pretendard JP"` -> `../fonts/PretendardJPVariable.woff2` (`font-weight: 45 920`) — primary Korean/English body & upright display titles (ZERO italic!).
  * `"IBM Plex Mono"` -> `../fonts/ibm-plex-mono-latin-400.woff2`, `latin-500.woff2`, `latin-ext-400.woff2`, `latin-ext-500.woff2` — ALL `[data-numeric]` ledger numbers, voucher IDs, Δ deltas, percentages, and telemetry with `font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1, "zero" 1;` (crisp slashed zero!). Use `"IBM Plex Mono", "Pretendard JP", monospace` so Korean units (`원`, `−`, `Δ`, `→`, `↗`, `⌘`) fall back cleanly onto unified baseline!
  * `"Barlow Condensed"` -> `../fonts/barlow-condensed-latin-500.woff2`, `600.woff2` — tracked uppercase English spec captions ONLY (`01 RECEIPT`, `02 SETTLEMENT`, `03 REFUND`, `INSPECTOR`, `TELEMETRY`, `SPEC MATRIX`, `KRW`, `KST`), upright (`font-style: normal`), `letter-spacing: 0.1em`.

ARCHITECTURAL VISION (SWISS GRID × `sky_hours` × TEENAGE ENGINEERING / tha ltd. × 4-LAYER SEPARATION):
### Layer 1 — Primary Canvas (Default = Drawer CLOSED, Ultra-Airy Breathing Sheet)
- Full-bleed `3px` top `[data-atmosphere="ribbon"]` using `--sky-horizon-h` (`#1E2A5A → #3E5A9A → #8FB8E0 → #E8EEF3 → #EBD7B1 → #B85642`).
- Desktop (`> 1024px`) `212px 1fr` asymmetric grid:
  1. **Left `sky_hours` Atmospheric Calibrator Rail (`212px`, zero nav link tree):**
     - Attached uploaded images show exact `sky_hours` anatomy: reproduce it faithfully in clean instrument proportions, bound 100% to REAL completion data!
     - Empty backdrop `<div class="rail-wash" data-atmosphere="wash" aria-hidden="true"></div>` using `--sky-rail-wash` (`04/10 Morning Haze` light `#8FB8E0 → #BFD6EC → #E8EEF3 → #F7EFE2` / `10/10 Midnight` dark `#04060F → #0A1024 → #14213F → #22355E`), `opacity: 0.14` light / `0.16` dark, softly feathered via `mask-image`, `pointer-events: none`, NO direct text inside.
     - Top header: Left `2026.12 · 12 / 28`, crisp large tabular `42.9%` (`#rate`), `학원 A · 대치본원`; Right: **`sky_hours` 10-step vertical micro-square completion meter** (`<svg data-telemetry="decile-meter">` with 10 stacked `5×5px` squares: 4 filled + 5th active signal bar reflecting real `42.9%`!).
     - Middle `60%+` Open Paper Void: **`sky_hours` Vertical Calibration Spine** (`<svg id="eclipse" data-atmosphere data-telemetry="header-arc" ...>`):
       * Left `1px` vertical bracket spine with hairline ticks at **`100%`**, **`67%`**, **`33%`**, **`0%`** plus crisp real track completions (`입금 6/12`, `정산 5/10`, `환불 1/6`).
       * Floating cleanly in empty vertical paper air at exact real completion altitude (`42.9%` from `0%` bottom to `100%` top): a serene **celestial sun/moon disc (`<circle>`)** + subtle hairline level tick (`transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1)`).
     - Right edge of rail: razor-sharp `4px` vertical `[data-atmosphere="ribbon"]` (`--sky-horizon-v`).
     - Bottom block (`border-top: 1px solid var(--line-hairline)`): `수납·환불 대사`, operator stamp (`오세린 · 운영실장 · 2026-12-02 18:40 KST`), single compact `⌘K 명령 팔레트` trigger (`[data-action="open-palette"]` — keep `< 5` buttons inside `<aside class="rail">` for GATE-3!), and inline `<svg data-atmosphere>` showing the **4 miniature `1px`-framed `sky_hours` swatches**!
  2. **Right Active Plane (`1fr`, roomy full-height sheet because the inspector drawer starts CLOSED):**
     - **Quiet 1-Line Top Bar (`44px`):** Place `[data-mode]` (`01 RECEIPT · 입금 배분`, `02 SETTLEMENT · PG·단말 정산`, `03 REFUND · 환불 결재`, active = `3px` bottom `--signal` bar), clickable exception counters (`미배분 6`, `정산 예외 5`, `환불 처리 3`), inline `/` search (`[data-role="search-input"]`), and `예외만` (`[data-action="filter-exception"]`) all within the **left `< 840px`** region so they remain clickable even when the `520px` right slide-over drawer is open! Far right carries compact `⌘K`, `I`, `C`.
     - **Airy Section Masthead (`~74px`):** `Barlow Condensed` uppercase index + `Pretendard JP 600` title + `96px × 2px` `[data-atmosphere="ribbon"]` notch + right `IBM Plex Mono` tabular summary.
     - **Generous Full-Height Score Ledger (`--row: 44px` on `1440×900`):**
       * `01 RECEIPT`: Proportional horizontal MIDI piano-roll bars (`0원`–`250만`), status glyph, crisp `.row-arrow` (`↗`, `160ms` translateX on hover; `.record` itself stays `0ms`!).
       * `02 SETTLEMENT`: 3-point Swiss railway timing line + inline zero-axis `Δ` spectrum (`−3,200`, `+500`).
       * `03 REFUND`: Elapsed-time bar (`240분 / 960분`) + 5-day return deadline (`12.07`) + over-cap highlight (`REF-2612-002` `+15,000 초과`) + dynamic stage status (`01 결재 → 02 실행`, `01 ✓ → 02 실행`, `01 ✓ · 02 ✓`, `결재 종결`).
     - Quiet ledger footer (`12 / 12건`, legend, live `role="status"`, `행 클릭 · Enter로 대조 드로어 열기`).

### Layer 2 — Right Slide-Over Dossier Drawer (`> 768px`, `520px`) / Bottom Sheet (`<= 768px`)
- Translucent paper scrim `.drawer-scrim` (`rgba(243, 243, 240, 0.56)` light / `rgba(17, 20, 26, 0.64)` dark, `opacity 220ms cubic-bezier(0.16, 1, 0.3, 1)`).
  * **CRITICAL DESKTOP INTERACTION:** On desktop (`> 768px`), `.drawer-scrim` MUST have `pointer-events: none` so clicking or hovering left-side ledger rows (`RCV-2612-002`, etc.) works directly in 1 click (triggering `[role="alertdialog"]` unsaved-draft guard if dirty!), while `ESC [×]`, `Esc`, or clicking empty canvas closes the drawer & restores focus to the row. On mobile (`<= 768px`), `.drawer-scrim.open { pointer-events: auto; }` dismisses the Bottom Sheet on backdrop tap.
- Drawer `<aside data-role="inspector" data-presentation="drawer" data-open="false" data-empty="true" role="region" aria-label="전표 대조 드로어">`:
  * Starts CLOSED (`data-open="false"`, `data-empty="true"`, no `data-record-id`), positioned fixed (`top: 3px; right: 0; bottom: 0; width: min(520px, 100vw); transform: translateX(100%); transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1);`) sliding to `translateX(0)` when `data-open="true"`. Left seam carries `2px` vertical `[data-atmosphere="ribbon"]` (`--sky-horizon-v`).
  * On `<= 768px` (Bottom Sheet): `top: auto; left: 0; right: 0; bottom: 0; width: 100vw; height: min(85svh, 680px); border-left: 0; border-top: 1px solid var(--ink-1); transform: translateY(100%);` -> `data-open="true"` slides to `translateY(0)`. Top edge carries `2px` horizontal `[data-atmosphere="ribbon"]`.
  * **3-Row Drawer Chrome (`44px` header / scrollable body / sticky footer):**
    1. `44px` Header: `[signal-dot]` + `INSPECTOR · <id>` + `← 이전` (`[data-action="prev-record"]`) + `다음 →` (`[data-action="next-record"]`) + `ESC [×]` (`[data-action="close-drawer"]`).
    2. Scrollable `1px`-divided body: title + glyph, framed `1px` Telemetry Monitor with subtle `corner-mark` brackets (`allocation-flow` / `delta-spectrum` with `− 0 +` / `refund-gauge`) + equation, `1px` `spec-matrix`, and custom calibration controls (ZERO native `<select>` elements!).
    3. Sticky Footer: Reserved-height `[role="alert"]`, `[data-role="amount-helper"]`, `[data-role="live-remaining"]`, and primary `[data-action="submit-command"]`.

### Layer 3 — Custom Instrument Widgets (ZERO `<select>` Elements, `nativeSelectCount === 0`)
1. **1px Segmented Radio Switch** (`role="radiogroup"`, `button[role="radio"][data-value]`): `[data-field="action"]` (`single`/`split`) and `[data-field="decision"]` (`yes`/`no`).
2. **1px Custom Instrument Combobox** (`[data-field="invoice"]`, `[data-field="secondInvoice"]`, `[data-field="posting"]`, `[data-field="bankReceipt"]`):
   - Trigger `<button type="button" role="combobox" aria-expanded="false" aria-haspopup="listbox">` inside `.combobox[data-field="<key>"]`, displaying selected name + right tabular amount + 1px SVG chevron.
   - Anchored `<div role="listbox" hidden>` (`160ms cubic-bezier(0.16, 1, 0.3, 1)` transform+opacity, `0px`, `1px solid var(--ink-1)`) with quick filter input + `<button type="button" role="option" data-value="<id>" aria-selected="...">` (`●` check glyph + title + tabular amount). Full `ArrowUp/Down/Enter/Escape` + outside click close (note: if listbox is open on `Esc`, close ONLY the listbox first, leaving Drawer open!).
3. **1-click `+배분` Quick-Assign rows** in `01 RECEIPT` + `[data-action="add-split"]` button.

### Layer 4 — Command Palette (`[data-role="command-palette"]`, `⌘K` / `Ctrl+K`, `180ms`)
- `<div class="palette-scrim" hidden>` + `<div data-role="command-palette" role="dialog" aria-modal="true" aria-label="명령 팔레트" hidden>` (`2px` top `sky_hours` ribbon), autofocus search input + grouped results: ① 실행 명령 (`입금 배분`, `PG·단말 정산`, `환불 결재`, `예외만 토글`, `테마 (I)`, `시그널 (C)`, `드로어 닫기`), ② 전체 28건 전표 빠른 점프 (선택 시 해당 트랙 이동 및 드로어 즉시 오픈). Full `↑/↓/Enter/Esc` + Korean IME safe.

NON-NEGOTIABLE INVARIANTS (80/80 + ALL 5 GATES PASS):
- Zero external requests, zero SF words, zero `border-radius`, zero `box-shadow`, zero `transition: all`, **ZERO native `<select>` elements** (`nativeSelectCount === 0`).
- Completion `12 / 28 = 42.9%`, refund open count `3`. True minus `−` (`\u2212`) + `tabular-nums` + `"zero" 1` on `[data-numeric]` (including SVG `<text>`).
- Zero horizontal overflow at `1440`, `1024`, `768`, `390`, `320`; `maxClsDelta <= 1.5px`; `@media (pointer: coarse)` `44px+` on `.tools button`, `.modes button`, `[data-role="search-input"]`, `[data-action="filter-exception"]`, `[role="combobox"]`, `[role="option"]`, `[role="radio"]`, and `45px` on `.record`.
- Gate 5: 0-result search empties & closes drawer (`data-empty="true"`, `data-open="false"`), hover never overwrites dirty draft, dirty switch (row click, `← 이전`/`다음 →`, `Esc`/`close-drawer`, mode change, command palette jump) opens `<dialog role="alertdialog">` (`저장하지 않은 변경사항` / `나가면 작성 중인 내용이 사라집니다.` / `계속 작성` / `버리고 나가기`), `계속 작성` preserves draft + focus; closing drawer restores focus to active `.record`; over-allocation disables submit + shows `[role="alert"]`; non-optimistic `140ms` commit lock + `role="status"`; IME safe; `prefers-reduced-motion: reduce` (`0.01ms`); clean `#FFFFFF` `@media print` with `6mm` margins hiding drawer/palette/controls.

Run `node --check docs/design/neon/experiments/reconciliation/layered/layered.js` before finishing and report concisely.
```

---

## Thread 8 — `astra-editorial` (`docs/design/neon/experiments/reconciliation/editorial/`, **v4.0**)

7대 실무·미학 비판을 전면 해결하고 `Asia/Seoul` KST 실시간 연동 `sky_hours` 마감 계기를 통합한 **v4.0 최종 에디토리얼 원장 시안**.

```
Build a new standalone reconciliation prototype v4.0 in `docs/design/neon/experiments/reconciliation/editorial/` (`index.html`, `editorial.css`, `editorial.js`). Do NOT modify `layered/`, `synthesis/`, `score/`, or `apps/staff-web/`.

Before coding, read carefully:
1. `docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md` (especially Section 2.7 — v4.0 rules, Section 3 typography, Section 6 eval contract).
2. `docs/design/neon/experiments/reconciliation/seed.js` (reuse `window.RECONCILE_SEED` via `<script defer src="../seed.js"></script>`, matching all data fields: `purpose`, `invoices`, `postings`, `receipts`, `lines`, `requests`).
3. `docs/design/neon/experiments/reconciliation/eval-reconcile.mjs` (read DOM/style/gate/interaction selectors so every automated check passes cleanly).

Core v4.0 Mandates (Every one is non-negotiable):
1. Remove Fake Left Rail -> Executive 3-Track Horizontal `SUMMARY`:
   - Zero left vertical gauge rail (`hasLeftNavSidebar: false`).
   - Top full-width `SUMMARY` band with 3 independent track cards (`01 입금 배분` `50.0% 6/12`, `02 정산 대조` `50.0% 5/10`, `03 환불 결재` `16.7% 1/6`), each with its own `0%→100%` horizontal `svg[data-telemetry]` bar, exact exception metrics, and click-to-switch-track behavior.
   - Zero unlabeled swatch squares in the sidebar/corner.

2. Functional Live KST `sky_hours` Engine (`[data-role="kst-sky"]`):
   - Top `3px` horizon ribbon (`div.sky-ribbon[data-atmosphere="ribbon"]`, zero text/children) reflects the current `Asia/Seoul` time band using the exact 10 gradients from `GRAMMAR_V2.md` Section 2.7(2).
   - Header includes an interactive `<button data-role="kst-sky">` showing live `KST HH:MM:SS` (`Asia/Seoul`), current band (`05/10 High Noon`, etc.), contextual academy cut-off status (e.g., `14:30–16:59` -> `오후 수납 · 16:00 은행 마감 임박`, `18:10–18:39` -> `일일 정산 마감`), and 4 miniature `12px x 4px` swatch chips (each `<span class="sky-chip" data-atmosphere="ribbon"></span>` with `height: 4px`, no text, no interactive child).
   - Clicking `[data-role="kst-sky"]` or using `⌘K` opens a 1px popover/commands allowing preview of all 10 KST bands + `AUTO (실시간 KST)` restore. Do NOT paint a large `sky-wash` gradient overlay behind text.

3. Pure Signal Role Split + Warm Charcoal Dark Palette + WCAG Contrast:
   - Use ONLY local OFL fonts via `../fonts/`: `Pretendard JP` (body weight `450`, tracking `0.005em`), `IBM Plex Mono` (`[data-numeric]` `tabular-nums`), `Barlow Condensed` (uppercase headers). Zero external font requests.
   - Light tokens: `--bg-canvas:#F5F4F0`, `--bg-surface:#ECEBE5`, `--bg-elevated:#FAF9F6`, `--ink-1:#1A1A18`, `--ink-2:#52514C`, `--ink-3:#61605A`, `--hairline:#DCDAD2`, `--hairline-strong:#B8B5AA`, `--signal:#1559A8` (`[data-signal="vermilion"]`: `#B83E16`).
   - Warm Charcoal Dark tokens (NO navy `#0D1117`): `--bg-canvas:#151513`, `--bg-surface:#1D1D1A`, `--bg-elevated:#1A1A17`, `--ink-1:#ECEBE6`, `--ink-2:#B3B1AA`, `--ink-3:#8F8D86`, `--hairline:#2E2D29`, `--hairline-strong:#45433D`, `--signal:#6FA2D6` (`vermilion`: `#DF7F4E`).
   - Strict role separation: `--ink-1` solid invert (`canvas on ink-1`) marks active tab, selected row edge, active radio segment, and prominent CTAs. `--signal` is strictly reserved for exceptions (`미배분`, `Δ 차액`, `+초과`, `결재 대기`, active exception counters, validation alerts, and exception segments in bars — ensure open exception badges/indicators keep light-mode `--signal` pixel share cleanly between `0.25%` and `4%`).

4. Zero SF Jargon & Header 3-Way Grouping:
   - Never use `TELEMETRY`, `SPEC MATRIX`, `INSPECTOR`, `[SYS]`, or corner brackets (`┌ ┐ └ ┘`). Use dry accounting sub-labels: `SUMMARY`, `LEDGER`, `VOUCHER`, `DETAILS`, `AUDIT`.
   - Split top header into 3 clear visual zones: (A) Branch/Actor + KST Sky Clock, (B) Track Tabs + Exception Counters (`data-mode`), (C) Search (`/` `[data-role="search-input"]`), Exception Toggle (`[data-action="filter-exception"]`), Light/Dark, Signal Toggle, Print, `⌘K` Palette. Ensure all interactive targets reach `>= 44px` height on mobile (`390px`), zero horizontal overflow at `1440/1024/768/390/320`.

5. Dual-Scale `01 RECEIPT` Ledger:
   - Group rows into Group A (`row.purpose !== 'settlement'` — `개별 수강료 입금`, `0원–70만 원 축`, scale ruler `0 / 35만 / 70만`) and Group B (`row.purpose === 'settlement'` — `PG·단말 일괄 정산 입금`, `0원–250만 원 축`, scale ruler `0 / 125만 / 250만`).
   - Preserve `[data-record-id="..."]` wrapper continuity so `document.querySelector('[data-record-id]')?.parentElement` never changes vertical `top` (`maxClsDelta === 0`) when selecting a row or showing validation alerts! Keep ledger toolbar/headers single-line fixed height (`maxClsDelta <= 2`).

6. Adaptive Split View (`> 1024px`) + Zero `<select>` + Comma Formatting + High-Weight CTA:
   - `[data-role="inspector"][data-presentation="drawer"]` docks as a `420px` right split pane on desktop (`> 1024px`) when `data-open="true"` while compressing `[data-role="ledger"]` to crisp `[전표번호 · 대상/가맹점 · 핵심 금액 · 상태]` columns (hiding verbose bars/subtext cleanly via CSS so ledger values stay visible beside the voucher). Tablet (`<= 1024px`) uses overlay drawer; Mobile (`<= 768px`) uses bottom sheet (`max-height: 82vh`).
   - Keep `transition-duration: 0s` on `[data-mode]` tabs and `[data-record-id]` rows (`instantHighFreqDur` check!), animate drawer entrance subtly (`<= 240ms` transform/opacity only, disabled under `prefers-reduced-motion: reduce`), never use `transition: all`, zero `border-radius`, zero `box-shadow`.
   - Zero `<select>` elements inside inspector: use 1px `role="radiogroup"` segmented switches (`단일 배분 | 분할 배분`, `승인 | 반려`) and custom 1px `role="combobox"` + `role="listbox"` popovers (filterable, right-aligned tabular numbers, `●` selection glyph, keyboard `↑/↓/Enter/Esc`).
   - Live comma formatting on ALL numeric inputs (`307,200`, `10,000`, `320,000`, `280,000`, `349,200`) preserving arithmetic & `[data-role="amount-helper"]` (`32만`), `[data-role="live-remaining"]` (`320,000원`, `40,000원`), `[role="alert"]`, dirty `[role="alertdialog"]` (`계속 작성` / `버리고 나가기`), and prominent `[data-action="submit-command"]` (`min-width: 156px; height: 40px;` `--ink-1` solid fill).

7. Operational Ledger Completeness & Print Sheet:
   - `[data-sort]` sortable columns (`일자`, `금액`, `예외/차액`, `상태`).
   - `[data-bulk-check]` row checkboxes + bulk confirm bar (`일괄 확정`).
   - `01 ↔ 02` cross-links (`연결 통장 입금 RCV-... 열기 →`) and invoice trace metadata.
   - `AUDIT` trail log inside every voucher (`KST HH:MM:SS · 오세린 · 처리 내역`).
   - Clear empty/100%-complete Zero State with `전체 보기` reset.
   - `@media print` A4 header + signature sheet (`.print-only`: `작성자: 오세린 | 담당 확인 | 원장 결재 | 출력 KST`).

After writing `index.html`, `editorial.css`, and `editorial.js`, run `node --check docs/design/neon/experiments/reconciliation/editorial/editorial.js`. Do NOT launch Chrome/Playwright or edit anything outside `editorial/`.
```

---

## Thread 9 — `astra-editorial-v41` (`docs/design/neon/experiments/reconciliation/editorial-v41/`, **v4.1**)

v4.0 검수 답신과 `新目鳥`·`sky_hours` 파스텔-뮤트 기준을 전면 반영한 **v4.1 최종 에디토리얼 원장 시안** (`editorial/`·`layered/` 미수정).

```
Build a new standalone reconciliation prototype v4.1 in `docs/design/neon/experiments/reconciliation/editorial-v41/` (`index.html`, `editorial-v41.css`, `editorial-v41.js`). Do NOT modify `editorial/`, `layered/`, `synthesis/`, `score/`, or `apps/staff-web/`.

Before coding, read carefully:
1. `docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md` (especially Section 2.8 — v4.1 rules & Section 6 eval contract).
2. `docs/design/neon/experiments/reconciliation/seed.js` (reuse `window.RECONCILE_SEED` via `<script defer src="../seed.js"></script>`, inspect `REF-2612-002` `snapshot.target.title`, `snapshot.basis.paid`, `groupMode`).
3. `docs/design/neon/experiments/reconciliation/eval-reconcile.mjs` (notice `isSignalHue` supports `vermilion`, `blue`, and `rose`; keep every selector/axis invariant 80/80 compliant).

Core v4.1 Mandates (Every one is non-negotiable):
1. Muted Vermilion Default + 3-Way Signal + Time-of-Day Paper + Dynamic Alpha-Mix Wash:
   - Start `<html lang="ko" data-theme="light" data-signal="vermilion" data-tod="noon">`.
   - Cycle signal `vermilion -> blue -> rose` on `[data-action="signal"]`, `C` hotkey, and `⌘K`. Attach a `MutationObserver` on `document.documentElement` (`attributeFilter: ['data-signal', 'data-theme']`) so button labels (`강조: 버밀리온` / `강조: 스틸 블루` / `강조: 더스티 로즈`, `테마: 라이트` / `테마: 다크`) always reflect DOM state immediately.
   - Tokens (WCAG AA >= 5.5:1 for all text):
     - Light `vermilion`: `--signal:#A84426; --signal-rgb:168,68,38` | `blue`: `--signal:#3B628A; --signal-rgb:59,98,138` | `rose`: `--signal:#9A4752; --signal-rgb:154,71,82`.
     - Dark `vermilion`: `--signal:#DF8262; --signal-rgb:223,130,98` | `blue`: `--signal:#7DA4CC; --signal-rgb:125,164,204` | `rose`: `--signal:#D48F97; --signal-rgb:212,143,151`.
     - Inks: Light `--ink-1:#1A1A18; --ink-2:#52514C; --ink-3:#61605A; --ink-rgb:26,26,24`; Dark `--ink-1:#ECEBE6; --ink-2:#B3B1AA; --ink-3:#8F8D86; --ink-rgb:236,235,230`.
     - Time-of-day subtle paper tints (`data-tod`, all RGB channel spread `<= 8`):
       Light `dawn` (`#F5F5F9`/`#ECECF2`/`#FAF9FD`), `morning` (`#F5F7FA`/`#ECF0F4`/`#FAFBFC`), `noon` (`#F7F9FC`/`#EDF1F6`/`#FBFDFF`), `golden` (`#FAF7F2`/`#F1ECE4`/`#FDFBF7`), `dusk` (`#F8F4F5`/`#EFEAE9`/`#FCF9FA`), `night` (`#F4F5F7`/`#EAECEF`/`#F9FAFB`).
       Dark `dawn`/`morning`/`noon` (`#14161A`/`#1C1F24`/`#181A1F`), `golden` (`#171614`/`#201E1B`/`#1B1917`), `dusk`/`night` (`#17161C`/`#201E26`/`#1B1A21`).
     - Selected row `[data-selected="true"]`: dynamic alpha-mix ONLY (`background: rgba(var(--signal-rgb), 0.085);` light, `0.14` dark, + `border-inline-start: 4px solid var(--ink-1);` — NO fixed hex!). Hover: `rgba(var(--ink-rgb), 0.035)`.
     - Use muted pastel wash ONLY on surfaces, tracks, ribbon, and status/chart backgrounds (`rgba(var(--signal-rgb), 0.14)`), NEVER raw low-contrast pastel on text.

2. Dry Academy Schedule Clock + 4-Step Closing Bar + Muted 3px Top Ribbon (`[data-role="kst-sky"]`):
   - Replace astronomical names (`HIGH NOON`, `Astronomical Dawn`, etc.) completely with dry Korean academy schedule slots (`01 오전 개원 · 수납`, `02 정오 수납 · 점검`, `03 16:00 은행 마감 임박`, `03 정산 대조 마감`, `04 야간 환불·결재 마감`, `04 심야 자동 마감`, `01 새벽 마감 전`).
   - Top `3px` `.sky-ribbon[data-atmosphere="ribbon"]` (no text/children) renders the muted 10-band gradient (`GRAMMAR_V2.md` §2.8); `[data-role="kst-sky"]` header button shows ONLY live `KST HH:MM:SS` + 1 concise schedule slot label + **4-segment daily closing progress bar** (4 clean `12px x 4px` blocks: past `--ink-2`, active `--ink-1`, future `--hairline`).
   - Clicking `[data-role="kst-sky"]` opens the 10-band KST schedule preview dialog (each band's `HH:MM–HH:MM KST`, Korean slot, and muted 4-chip spectrum ribbon + `AUTO (실시간 KST)` reset + `[프리뷰]` header tag when pinned).

3. Chrome Diet (6 Tiers -> 4 Tiers): Integrated 3-Tab `SUMMARY`:
   - Delete `nav.tracks` entirely! Turn the 3 `SUMMARY` cards inside `<nav class="summary-tabs" aria-label="대사 업무 요약">` directly into `[data-mode="receipt"|"line"|"request"]` tabs with `aria-pressed` and `transition-duration: 0s`.
   - Give unambiguous tab affordances: reserve `border-top: 3px solid transparent` on inactive tabs (`maxClsDelta === 0`!), set `border-top: 3px solid var(--ink-1)`, `--bg-elevated` surface lift, inverted `01`/`02`/`03` serial chip (`background: var(--ink-1); color: var(--bg-canvas)`), bold title, and distinct hover border/surface on inactive tabs.
   - Integrate overall completion (`전체 12/28 · 42.9%`) cleanly into masthead/top strip and merge ledger header (`LEDGER · 원장명 · 건수 · 합계`) into a single slim `34px` bar so row 1 starts ~26% down `900px`.

4. `02 SETTLEMENT` Central Timeline Density + `01 RECEIPT` Dual-Scale + Unified Single-Line Sort:
   - In `02 SETTLEMENT`, show a crisp `거래일 → 예정일 (T+N)` 1px SVG progress timeline + `카드사 · 수수료` metadata in the wide center column (zero empty `|` void!), keeping `Δ −3,200` / `+500` in the right `예외/차액` column.
   - Keep `01 RECEIPT` Dual-Scale (`개별 수강료 입금 · 0원–70만 원 축` vs `PG·단말 일괄 정산 입금 · 0원–250만 원 축`) with all 12 rows above the `900px` fold.
   - Never split sort buttons across 2 rows in Split View! Keep aligned column `[data-sort]` buttons (`금액 ↕` strictly right-aligned) in full mode, and switch cleanly to ONE single-line `.sort-strip` (`정렬: 기본 · 일자 · 금액 · 예외 · 상태`) inside `.ledger-tools` in Split View while `.columns` becomes static aligned labels.

5. Read-First Compact 2-Column Voucher (`REF-2612-002` Above 900px Fold!) + Data Integrity Fixes:
   - Sticky `.voucher-nav` always displays `VOUCHER · <ID> · <대상명>` + `← 이전` `다음 →` `닫기 ×` when scrolling.
   - Fix `REF-2612-002` (민지호) conflicts & spacing:
     - Read `대상 과목` as `r.snapshot.target?.title || r.snapshot.targetTitle || r.title` (`겨울특강 수학`).
     - Split identical labels cleanly: `과목 실납부(교습비) / 기환불` (`360,000 / 60,000원`) vs `원청구 실납부(묶음) / 기환불` (`480,000 / 60,000원`).
     - Update `details()` so ONLY numeric/ID/date/money values get `data-numeric` (`IBM Plex Mono`); Korean sentences stay in `Pretendard JP` with clean spacing!
     - Highlight `신청액 − 기준액` (`+15,000원`) with `.exception` (`--signal`) whenever `> 0`, and place a concise 1-line legend directly below `refundChart(r)` (`기환불 60,000 · 기준 내 180,000 · 초과 +15,000 | 기준선`).
   - Read-First order in every voucher:
     1. Compact `.voucher-title` (`대상` + `금액`) & Key Metrics strip
     2. Compact **2-column read-only verification grid** (`전표 명세` + `반환 기준/차트+범례` + `원청구/수납 근거`)
     3. Interactive Action Form (`결재 결과: 승인 | 반려` + `처리 근거`, or `청구별 배분`, or `입금 대조`) — tuned so **even `REF-2612-002`'s `승인 | 반려` & `처리 근거` appear cleanly above `.voucher-foot` on `1440×900` without scrolling!**
     4. `AUDIT 처리 이력` (state transitions & review confirmations ONLY; REMOVE `audit(r.id, '전표 조회')` completely!) + `padding-bottom: 28px` in `.voucher-scroll`.
   - Disabled `[data-action="submit-command"]:disabled`: hollow `background: transparent; color: var(--ink-3); border: 1px dashed var(--hairline-strong); cursor: not-allowed;` (unmistakable vs enabled solid `--ink-1`).
   - Search focus: `.search input:focus-visible { outline: none }` and `.search:focus-within { border-color: var(--ink-1); }`.

6. Clear Bulk Action Bar + A4 Print Polish:
   - Bulk bar (`#bulk`): shows `선택 N건 · 합계 X원` + explicit actionable count (`검토 가능 K건`, plus `미처리 M건 제외` if unresolved rows checked) + `검토 완료 기록 (K건)` (disabled if `K === 0`) + `선택 해제` button. Only completed/confirmed rows receive `검토 완료 기록` in `AUDIT`.
   - Print (`@media print`): breathing space below `12 수납 대사` underline, `14px` gap before `.state-cell`, `.print-only.print-totals` footer row at table bottom (`합계`), and 1.5× taller `.signatures > *` boxes (`min-height: 68px`).

Preserve ALL local OFL fonts (`../fonts/`), zero `<select>`, comma-formatted numeric inputs (`307,200`), all `eval-reconcile.mjs` Gate 1–5 & Axis 1–4 invariants (`maxClsDelta: 0`, zero overflow at 1440/1024/768/390/320, mobile >= 44px touch targets). Verify with `node --check docs/design/neon/experiments/reconciliation/editorial-v41/editorial-v41.js`. Do NOT run Chrome/Playwright inside Codex.
```

---

## Thread 10 — `astra-fui-spec` (v5.0 Moonshot: Light-Mode FUI Spec-Sheet + 28-Cell Step-Sequencer + Selenelion×sky_hours Viewfinder)

Goal: Escape conventional ERP/admin inertia completely while keeping 100% of v4.1's accounting accuracy and surpassing ERP throughput via FUI-native interactions. Create ONLY `docs/design/neon/experiments/reconciliation/fui-spec/{index.html,fui-spec.css,fui-spec.js}`.

```text
Work ONLY inside docs/design/neon/experiments/reconciliation/fui-spec/ creating index.html, fui-spec.css, and fui-spec.js. Do NOT touch apps/staff-web/, layered/, editorial/, editorial-v41/, or any other directory. Do NOT launch Chrome or Playwright inside Codex; verify JS with `node --check`.

Read first:
1. docs/design/neon/experiments/reconciliation/GRAMMAR_V2.md (Section 2.9 v5.0 Moonshot & Section 6 Eval Contract)
2. docs/design/neon/experiments/reconciliation/seed.js (reuse `window.RECONCILE_SEED` via `<script defer src="../seed.js"></script>`)
3. docs/design/neon/experiments/reconciliation/eval-reconcile.mjs (every DOM/pixel/workflow/keyboard/print contract)

Aesthetic Manifesto (Attached stills = `selenelion` + `sky_hours`):
- Minimal Light-Mode FUI · Real Domain Telemetry Overlay · Swiss Neo-Grid · Japanese Clean Technical Web (`tha ltd.`, `Semitransparent Design`, `50秒碧落飛行`) · Teenage Engineering Step-Sequencer · tDR / Vectorheart geometric precision.
- Never use fake SF labels (`PROTOCOL`, `BYPASS`, `SYS REV`, `CLEARANCE`, `ENCRYPTION`, `SYNC TELEMETRY`, `OPERATOR ID`, `T+00:00:00`, `TELEMETRY`, `SPEC MATRIX`, `INSPECTOR`).
- Strictly right-angle (`border-radius: 0`), `box-shadow: none`, zero CSS gradients outside `[data-atmosphere="sky-aperture"]`, zero `transition: all`, instant `0ms` on high-frequency switches/rows, damped `cubic-bezier(0.32, 0.72, 0, 1)` on drawer/dialogs with tactile `:active { transform: scale(0.97) }`.

Exact Architecture:
1. `<header>` Tier 1 — Full-Bleed `126px` `Selenelion × sky_hours` Viewfinder (`div.sky-viewfinder[data-atmosphere="sky-aperture"]`, must stay `<= 15.5%` of `1440×900` viewport):
   - Set explicit CSS `background-color: var(--sky-base)` AND `background-image: linear-gradient(180deg, ...)` across all 10 `data-tod-band` (`01`..`10`) bands with auto-switched monochrome `--sky-fg` / `--sky-fg-sub` (RGB delta `<= 6`, `>= 5.43:1` across all 4 stops).
   - Full-bleed `svg.sky-hud[data-atmosphere]` renders: sweeping 1px orbital arc + diagonal meridian + live KST celestial orb + **45° angled `P1–P4` closing callouts (`P1 09:00 개원`, `P2 12:00 정오`, `P3 16:00 마감`, `P4 21:00 결산`)** placed in the open center band so they never touch left clock or right coordinates (`<= 768px` hide dense callout labels cleanly).
   - Left: clickable button `[data-role="kst-sky"]` with large tabular `KST HH:MM:SS`, 10-pip band meter (`07/10`), Korean closing slot, `[프리뷰]` pin flag.
   - Right (`selenelion` right-aligned lockup): `2026 / 12` + `수납 대사` + stacked mono coordinates (`SITE : 대치본원 DAEC-01`, `DONE : 12/28 (42.9%)`, `OPEN : 예외 10 · 미확인 3`, `UNALLOC : 2,212,800 KRW`).
   - Integrated `24px` bottom HUD rail inside viewfinder: left `OP-01 오세린 · 운영실장  //  2026-12-02  //  KRW`; right inline hairline controls (`테마: 라이트/다크`, `강조: 버밀리온/블루/로즈`, `인쇄`, `명령 ⌘K`).

2. `<header>` Tier 2 — 28-Cell Teenage Engineering Hardware Step-Sequencer Deck (`~58px`, `gap: 1px`):
   - 3 hairline bays (`01 RECEIPT · 입금 배분`, `02 SETTLEMENT · PG·단말 정산`, `03 REFUND · 환불 결재`). Each bay's top bar IS the `[data-mode="receipt"|"line"|"request"]` tab (`aria-pressed`, `0ms`, reserved `3px transparent` top border -> `3px solid var(--ink-1)` active cap so `maxClsDelta === 0`).
   - Inside each bay: 12 / 10 / 6 clickable tactile cells with `data-seq-id="<id>"` (NEVER `data-record-id`!):
     - Exception = solid `--signal-vivid` (`1px` crisp block)
     - Complete = muted `--ink-2` low bar
     - Pending = hollow `1px dashed var(--hairline-strong)`
     - Rejected/Declined = inverted charcoal cross/hatch SVG
     - Currently active voucher = outer `2px` `--ink-1` reticle outline
   - Hover updates fixed-height command strip micro-readout; click jumps immediately to that track + row + opens its Spec-Sheet Drawer!

3. `<header>` Tier 3 — Slim `38px` Instrument Command Strip (`maxClsDelta === 0`):
   - `[data-role="search-input"]` (`/` keycap, `1px` `:focus-within`), `[data-action="filter-exception"]` (`예외만`, solid `--signal-vivid` when active), `[data-action="next-exception"]` (`다음 예외 · N`), plus right-aligned fixed-height single-line live readout / track exception summary.

4. 2-Tier FUI Signal & Neutral Ink Tokens (`GRAMMAR_V2.md` §2.9):
   - `html` starts `data-theme="light" data-signal="vermilion"` and live `data-tod` + `data-band`.
   - `MutationObserver` keeps theme/signal button labels synced with `data-theme`/`data-signal` for `blue`, `vermilion`, and `rose`.
   - Solid inverted `--signal-vivid` + `--signal-ink` exception badges (`미배분 640,000`, `Δ −3,200`, `초과 +15,000`, `결재 대기`); selected rows use subtle alpha wash (`rgba(var(--signal-rgb), 0.075)` light / `0.13` dark) + `4px` `--signal-vivid` left bar, while `--signal-text` (`>= 5.0:1` even on wash) paints inline alert/diff figures.

5. Main Workspace — Spacious Japanese Technical Spec-Sheet Ledger (`36px` desktop margins, `+` corner Vectorheart crosshairs SVG, `54px` airy rows, `Dual-Scale 01`, `T+N SVG vector 02`, `18조 bullet chart + legend 03`) + Adaptive `440px` Spec-Sheet Drawer (`data-presentation="drawer"`, `REF-2612-002` `겨울특강 수학` vs `묶음 원청구` separation, Read-First 2-col verification above `900px` fold, 1-click quick-fill chips `[청구 잔액 채우기]` `[입금 전액 채우기]` `[예정액 자동 입력]` `[후보 1-클릭 매칭]` `[결재 사유 프리셋]`, zero `<select>`, comma-formatted numeric inputs, clean `AUDIT`, mixed bulk bar, clean A4 print with totals + tall signatures).
```


