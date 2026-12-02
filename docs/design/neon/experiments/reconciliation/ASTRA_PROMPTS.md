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
