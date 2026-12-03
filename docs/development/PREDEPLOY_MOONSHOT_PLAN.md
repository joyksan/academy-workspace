# 배포 전 문샷: CRM·ERP의 디자인 문법 전면 재설계

**상태: 1차 관문 완료(수납 대사 `v5.2` `fui-spec` 검증 통과) · `apps/staff-web` 전면 마이그레이션 로드맵 확정** *(2026-12-03 개정, 기존 레거시 초안 대체)*

- [Neon 연구 원본](../design/neon/README.md) · [수납 대사 실험 헌법 (`GRAMMAR_V2`)](../design/neon/experiments/reconciliation/GRAMMAR_V2.md) · [v5.2 `fui-spec` 시안](../design/neon/experiments/reconciliation/fui-spec/index.html) · [자동 평가 하네스](../design/neon/experiments/reconciliation/eval-reconcile.mjs)
- [UI·UX 가드레일](UI_UX_GUARDRAILS.md) · [서버 가드레일](BACKEND_INFRA_GUARDRAILS.md) · [필수 역할·경로](../verification/PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md)

---

## 1. 최종 목표 (문샷 선언)

> **토스라이크 · ERP라이크 · 노션라이크 매너리즘 디자인에서 벗어난다.**  
> 건조하고 지루하고 빽빽한 학원 CRM·ERP 업무를 기존 어드민 문법 없이 우리 고유의 디자인 문법으로 녹여내며, **그 파격적인 시각 문법 아래에서도 운영 모듈과 업무 동선, 실무 효율이 깔끔하게(오히려 더 날카롭게) 떨어지는지 증명하고 완성한다.**

궁극적 목표는 독립 시안에 머무르지 않고 [apps/staff-web](../../apps/staff-web/package.json) 전체를 이 디자인 문법으로 마이그레이션하는 것이다. 필요할 경우 기존 프론트엔드 UI 셸과 화면 표피를 완전히 갈아엎되, 이미 검증된 서버 API 계약·역할별 서버 권한·데이터 정합성·편집 복귀 동작·E2E 회귀 테스트 안전선은 100% 보존한다.

---

## 2. 선언적 디자인 문법과 미학 계보

이 프로젝트의 시각·조형 언어는 아래 6개 축의 결합으로 정의한다.

| 축 | 핵심 문법과 적용 원칙 |
| --- | --- |
| **Minimal FUI** *(Futuristic / Fantasy UI)* | 화려한 사이버펑크 효과와 발광 장식을 덜어내고, **`1px` 헤어라인**과 **모노스페이스 계측 조판**만 남긴 미니멀 HUD 구조 |
| **Telemetry / Technical Overlay** | 천문 좌표·카메라 뷰파인더 설정값처럼 계측 메타데이터를 그래픽 요소로 사용하되, **가짜 장식 수치 전면 금지** — 100% 실제 학원 데이터(대사율, 미배분 잔액, 정산 편차 `Δ`, KST 마감 슬롯, 운행 진행률)에만 바인딩 |
| **Swiss Typography / Neo-Grid** | 넓은 여백, 군더더기 없는 산세리프·고정폭 서체, 엄격한 열 정렬, 얇은 직선 분할 |
| **Clean Cyber-minimalism** | 서정적이고 아날로그한 빛·하늘(실시간 `Asia/Seoul` KST `sky_hours` · `selenelion` 스펙트럼)과 차갑고 정밀한 디지털 계측 UI의 대비 |
| **tDR / Vectorheart 계보** | 마이크로 타이포그래피, `+` 레지스트레이션 조준 마크, 기하학적 `1px` 선의 미학의 현대적 정제 |
| **테크니컬 에디토리얼 웹사이트** | 여백을 넓게 쓰고 기하학적 SVG·마이크로 타이포그래피·절제된 모션으로 화면을 채우는 일본식 클린 테크니컬 웹 (`Swiss grid web design · Technical editorial website · Minimalist spec sheet UI · Light mode FUI web`) |

> **정체성 기준점:** *‘공격적인 SF 인터페이스’*가 아니라 ***‘종이 위의 악보 · 계측기 · 장비 스펙 시트’*** — 新目鳥(Symmetori)의 「50秒碧落飛行」 아트워크 감성과 스위스 원장 조판의 결합이다.

---

## 3. 배제하는 관습 vs 지켜야 할 실무 효율

시각 어휘는 과감히 재창조하되, 업무 도구의 본질적 판독성과 안전선은 한 치도 양보하지 않는다.

| 전면 배제 (기존 ERP·CRM·어드민·SF 코스프레 관습) | 유지·강화 (실무 동선 · 효율 · 제품 안전선) |
| --- | --- |
| 둥근 카드(`border-radius`), 부유 그림자(`box-shadow`) | **`0px` 직각 · `1px` 헤어라인** 기반 고신호/고여백 지면 |
| 4색 파스텔 상태 배지(녹/황/분홍/보라) 남발 | **2계층 단일 시그널**(`예외 · 불일치 · 경고` 한정) + 무채 완료 상태 |
| 상단 KPI 4카드 적층 + 좌측 고정 어드민 사이드바 강제 | **하드웨어 스텝 시퀀서**(`01/02/03`) + 1클릭/키보드(`N`, `1/2/3`, `⌘K`) 고속 점프 |
| 좁은 표 칸 안에 장황한 텍스트 나열 및 관성적 네이티브 `<select>` | **확인 우선(Read-First) 드로어 · 스플릿 뷰** + `1px` 세그먼트·검색형 콤보박스 |
| 근거 없는 모션·가짜 영문 SF 라벨(`PROTOCOL`, `SYNC`, 더미 수치) | **서버 권한 경계**([필수 역할·경로](../verification/PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md)) · **비낙관적 확정 잠금** · **미저장 이탈 가드** |
| CDN 외부 폰트 의존 및 대비 미달 파스텔 텍스트 | **로컬 OFL 3축 서체** · **WCAG AA ≥ 4.5:1** · **`CLS = 0`** · **터치 ≥ 44px** · **A4 인쇄 서명란** |

*(범위 원칙: 실제 운영 자료·비밀값·실결제·실발송·`4317`·공개 터널은 이 로컬 이관 및 문샷 작업의 범위 밖에 둔다.)*

### 프로토타입 비재활용 원칙

- [`fui-spec`](../design/neon/experiments/reconciliation/fui-spec/index.html)(`v5.2`)은 가장 빽빽한 **수납 대사** 화면에서도 우리 문법이 성립함을 입증한 **동결 프로토타입 아카이브(Proof of Concept)**로 남긴다. 프로덕션 템플릿이나 공용 코드 베이스로 계속 재활용하지 않는다.
- **`fui-spec`의 HTML/CSS/바닐라 JS 마크업과 화면 특화 조형(`114px` 상단 하늘 뷰파인더 + 3-Bay 스텝 시퀀서 + 6열 원장)을 전역 앱 셸이나 타 도메인(셔틀·시간표·상담·학생·설정)에 기계적으로 복제·이식하지 않는다.** 한 프로토타입을 도장 찍듯 반복하면 ERP 매너리즘을 피하려다 **‘`fui-spec` 라이크’ 매너리즘**에 빠진다.
- `apps/staff-web`으로 가져가는 것은 프로토타입 코드가 아니라 **추상 디자인 문법(6축 미학·`0px`/`1px` 물리 규칙·2계층 단일 시그널·실데이터 바인딩·안전선)**이며, 전역 앱 셸과 각 도메인 화면은 실제 `staff-web`의 React 19 계약 위에서 각 업무 본질에 맞게 **백지(Clean-sheet)로 재설계**한다.

---

## 4. 단계별 진행 현황 및 `apps/staff-web` 마이그레이션 로드맵

### Stage 0 — 최고 밀도 험지 돌파: `수납 대사` 동결 프로토타입 아카이브 (`완료`, 커밋 `e83e8d0`)
- 가장 빽빽하고 ERP 관습이 강했던 **수납 대사**를 [`fui-spec`](../design/neon/experiments/reconciliation/fui-spec/index.html) `v5.2`로 재설계·검증하고, 단일 프로토타입 아카이브로 동결.
- Specimen Window(10구간 KST 하늘 · `1px` 궤도 · 라이트/다크 매트 분리), 적응형 2단 스텝 시퀀서(`28건 ↔ 320건` + 일별 히트맵), 컨테이너 쿼리 원장, 확인 우선 전표 드로어, 2계층 시그널(`vermilion` · 코발트-스틸 `blue` · `rose`)이 실무 밀도와 양립함을 입증.
- [eval-reconcile.mjs](../design/neon/experiments/reconciliation/eval-reconcile.mjs) 3종 시그널 모두 `80.0 / 80 ALL PASS` 및 `1440 / 1120 / 390px` 실측 통과.

### Stage 1 — 전역 앱 셸 · IA · 내비게이션 공간 & 대조 도메인 백지 설계 (`다음 단계`)
- **탈사이드바 전역 앱 셸:** `fui-spec` 레이아웃을 재활용하지 않고, 실제 [Workspace.tsx](../../apps/staff-web/src/Workspace.tsx)·[contracts.ts](../../apps/staff-web/shared/contracts.ts)·[navigation.ts](../../apps/staff-web/src/navigation.ts)의 16개 영역·다층 하위 섹션·역할 비대칭·미저장 가드(`requestDraftLeave`)를 수용하는 전역 앱 셸(IA · 내비게이션 공간 · 세로 예산 · 3단 좌표계)을 백지에서 설계.
- **반대편 극한 시안 검증:** 데스크톱 고밀도 정산과 본질이 다른 **현장 모바일 실행([ShuttlePage.tsx](../../apps/staff-web/src/ShuttlePage.tsx) — `CARTO.SYS` 계보)** 및 **입학·상담·학생 CRM(`ARCHIVE.SYS` 계보)** 을 각각 고유의 공간 문법으로 검증.

### Stage 2 — `apps/staff-web` 루트 · 디자인 코어 · 앱 셸 프레임 구축
- [layout.tsx](../../apps/staff-web/app/layout.tsx) 기반의 **루트 레이아웃·오프라인 OFL 3축 서체·디자인 토큰(`0px`/`1px`·라이트/다크/시그널/하늘)** 과 **글로벌 레이아웃·앱 셸 프레임**(도메인 레일·`⌘K` 통합 검색·스플릿/오버레이 슬롯·상태 푸터)을 React 19 백지 구현.
- `Workspace.tsx`의 기존 인증·서버 권한(`Space.areas`)·`useNavigation`·`requestDraftLeave`·`BroadcastChannel` 런타임 코어를 새 셸과 분리 결합.

### Stage 3 — 1호 실전 파일럿 재구축: `입금·환불 대사`
- `fui-spec` 프로토타입 코드를 복사하지 않고, 새 전역 앱 셸과 디자인 코어 위에서 [BankReconciliationWork.tsx](../../apps/staff-web/src/BankReconciliationWork.tsx)를 **React 19 백지 컴포넌트로 재구현**하여 실 API·서버 권한·미저장 가드·감사 이력에 연결(`fui-spec`은 동선·판독성 기준선으로만 참조).
- 기존 Playwright 회귀 테스트([bank-reconciliation-browser.mjs](../../apps/staff-web/tests/bank-reconciliation-browser.mjs)) 통과로 실전 동선·안전선 무결성 입증.

### Stage 4 — 전 영역 패턴별 마이그레이션
- **재무 원장 군:** 청구·수납, 정기 청구·미수, 수입·지출 원장, 거래처 미지급, 운영 장부
- **현장 운영 군:** 셔틀 운행·인계, 교재 재고
- **CRM·학사·기타 군:** 입학·상담·학생 register, 출결·시간표·학습·리포트, 인사·정산 명세, 학원 설정 및 결제·보호자 포털

---

## 5. 완료 판정 기준

1. **디자인 문법 순도:** 토스·노션·전형적 B2B ERP 매너리즘(둥근 카드·그림자·4색 파스텔 배지·좌측 거대 사이드바 강제·가짜 SF 장식) 혼입 `0`, 그리고 단일 프로토타입(`fui-spec`) 조형의 타 도메인 기계적 복제 `0`.
2. **업무 동선 & 효율:** 예외 탐지·행 스캔·전표 처리 클릭/키보드 동선이 기존 ERP 화면과 동등하거나 더 짧고 명확함.
3. **제품 안전선 100% 보존:** 역할별 서버 권한 차단, 비낙관적 저장 잠금, 미저장 이탈 방지, 한글 IME·접근성(`WCAG AA`, `44px` 터치)·인쇄·기존 E2E/복원 회귀 테스트 전수 통과.
