# 프론트엔드 품질·심미성 평가 척도

2026-11-27 제정. 학원 CRM+ERP 독립 네이티브 웹(`apps/staff-web` 및 후속 포털)의 기능 명세·구현·완료 검수에 공통으로 적용하는 평가 기준이다. 새 화면을 설계하거나 기존 화면을 개편할 때 [직원 웹 UI·UX 구현 가드레일](UI_UX_GUARDRAILS.md)과 함께 대조하고, 각 마일스톤의 단계 완료 판정에 반영한다. 채택 결정 D-46 (원본 아카이브: `docs/requirements/DECISIONS.md`) · Phase 1 현행 구현 검수 (원본 아카이브: `docs/reviews/PHASE1_FRONTEND_DESIGN_AUDIT.md`)

## 적용 방법과 판정 단계

화면·컴포넌트 변경 전에는 영향을 받는 척도와 목표 동작을 기능 명세에 적고, 구현 후에는 데스크톱(`1440·1024px`)과 모바일(`390·320px`), 밝은 화면·야간 테마, 키보드·터치 환경에서 실제 동작을 대조한다.

| 판정 | 의미 | 마일스톤 처리 기준 |
|---|---|---|
| **충족** | 대상 화면과 공용 부품이 척도를 일관되게 만족하며 브라우저·회귀 근거가 있음 | 기준선 유지. 인접 화면 변경 시 회귀 여부만 점검 |
| **부분 충족** | 핵심 경로에는 적용됐으나 일부 화면·열·상태·접근성 처리에 편차가 있음 | 영향 범위를 기록하고 해당 Phase 또는 지정한 후속 작업에서 마감 |
| **미구현·보완 필요** | 해당 설계가 아직 없거나 운영 규모·오입력 방어에 공백이 있음 | 금전·권한·신뢰도 직결 항목은 현재 Phase에, 대용량·고도화 항목은 목표 Phase에 배치 |

---

## 1. ERP·CRM 기능 및 업무 안전성 척도

화면의 다수를 차지하는 원장·명부 목록의 조작성과 금전·학적·발송 사고를 막는 방어 설계를 평가한다.

### 1-1. 데이터 테이블 및 리스트 밀도 (Data Grid & Density)

| 세부 항목 | 설계·검수 기준 | 공식 레퍼런스와 연결 기준 |
|---|---|---|
| **정보 밀도 조절** | 학생 명부, 상담 목록, 청구·수납 원장, 정산·재고 대장 등 **주력 대장 화면(Type A)**은 바깥 카드 여백 없는 Edge-to-Edge 단일 행 그리드로 구성한다. (초기 조사 목표는 `36px`/`32px` 밀도 전환이었으나, 현행 직원 웹 기본값은 데스크톱 **`34px` 단일 고정**(별도 `촘촘히` 토글 미제공, `1440×900` 기준 `21~22행` capacity)이며 [디자인 시스템](../architecture/STAFF_WEB_DESIGN_SYSTEM.md#파운데이션)이 최신 기준선이다.) 운영판·리포트·설정(Type B)은 별도 `8px` 반경 위젯 평면으로 분리한다. 모바일·터치(`@media (pointer: coarse)`)에서는 오터치를 막기 위해 **`45px` 행 높이**·`44px` 조작 영역을 자동 유지한다. | [디자인 시스템 파운데이션](../architecture/STAFF_WEB_DESIGN_SYSTEM.md#파운데이션) · Twenty·Attio 밀도 조사 (원본 아카이브: `docs/research/TWENTY_ATTIO_HIGH_DENSITY_UI_STUDY.md`) · [WCAG 2.2 Target Size 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |
| **고정(Sticky) 및 정렬 규칙** | 세로 스크롤 시 표 상단 헤더(`thead`)와 하단 집계 바를 고정하고, 가로 스크롤 시 좌측 핵심 식별자 열(선택 체크박스, 학생명·학번 또는 청구 항목)을 고정한다. 모든 속성은 다중 줄 겹침 없이 독립 열과 가로·세로 `1px` 셀 격자선으로 나누며, 금액·수량·건수는 우측 정렬(`tabular-nums`), 일반 텍스트는 좌측 정렬을 적용한다. | [TanStack Table Column Pinning](https://tanstack.com/table/v8/docs/framework/react/guides/column-pinning) · 색상과 숫자 서체 (원본 아카이브: `docs/architecture/STAFF_WEB_VISUAL_DESIGN.md`) |
| **필터·검색·페이지 상태 유지** | 상세 패널, 월간 리포트, 연관 모듈에 들어갔다 닫기·뒤로 가기를 실행했을 때 기존 검색어, 패싯 필터, 조회 기간·날짜 기준, 페이지 번호, 출발 행의 초점이 초기화되지 않고 복원되어야 한다. | [공통 목록·복귀](../../apps/staff-web/src/WorkList.tsx) · [Attio 테이블 뷰](https://attio.com/help/reference/managing-your-data/views/create-and-manage-table-views) |
| **일괄 작업(Bulk Actions)** | 다중 선택 시 선택 건수, 적용 범위(현재 페이지 vs 전체 조건), 가능한 일괄 행동(유형·태그 변경, 금액 합계, 안내 대상 확인, 선택 엑셀, 청구 묶기 등)이 하단 액션 바에 명확히 노출된다. 액션 바 등장 전후에도 검색줄과 표 머리의 세로 위치는 변하지 않는다. | [행 선택과 편집 종료](../architecture/STAFF_WEB_DESIGN_SYSTEM.md#행-선택과-편집-종료) |

### 1-2. 복합 입력 폼 및 트랜잭션 안전성 (Forms, Integrity & Concurrency)

| 세부 항목 | 설계·검수 기준 | 공식 레퍼런스와 연결 기준 |
|---|---|---|
| **실시간 유효성 검사 (`Blur` 인라인)** | 빈 필드를 단순 탐색할 때 성급히 오류를 띄우지 않고, 값을 입력한 뒤 포커스가 빠질 때(`onBlur`) 또는 제출 시도 시 해당 필드 바로 아래에 구체적인 해결 방법을 안내한다(`aria-invalid`, `aria-describedby`). 이미 오류가 표시된 필드는 재입력(`onChange`) 즉시 실시간으로 오류를 해제한다. 오류 문구가 나타날 때 아래 필드가 덜컥 밀리지 않도록 간격·영역을 설계한다. | [W3C Form Notifications](https://www.w3.org/WAI/tutorials/forms/notifications/) · [Carbon Form Validation](https://carbondesignsystem.com/patterns/forms-pattern/#validation) |
| **한국어 입력기(IME) 및 금액·숫자 오입력 방어** | 한글 조합 중(`isComposing` / `keyCode === 229`)에는 `Enter` 확정·검증·자동 변환이 오작동하지 않아야 한다. 청구·수납·환불·정산 금액 입력 시 천 단위 콤마 실시간 포맷팅과 **한글 금액 보조 표기**(예: `1,200,000원` → `일백이십만 원`)를 함께 제공해 `0` 오입력 사고를 막는다. 전화번호·연월일(`20261127`) 연속 숫자 입력은 형식에 맞게 정규화한다. | [제품 문구 기준](../requirements/UI_LANGUAGE.md#국내-전화번호-입력) · [W3C IME 처리](https://www.w3.org/TR/uievents/#events-compositionevents) |
| **이탈 방지·초안 보존과 동시 편집 복구** | 미저장 입력이 있을 때 메뉴 이동·패널 닫기·다른 행 선택 시 인앱 확인창을, 브라우저 닫기 시 `beforeunload` 경고를 띄운다. 일시 연결 끊김에서는 초안을 유지하되 상점 비밀키·민감 본문은 브라우저 저장소에 남기지 않는다. 다중 탭에서 조직 전환·로그아웃을 즉시 동기화(`BroadcastChannel`)하고, 다른 직원과 동시 수정(`409`)이 겹치면 작성 초안을 유지한 채 최신 상태를 대조하게 한다. | [업무 팝업의 수명](UI_UX_GUARDRAILS.md#업무-팝업의-수명) · [초안 이탈 가드](../../apps/staff-web/src/useDraftLeave.ts) |
| **중복 제출 방지(Idempotency UI)** | 저장·발행·수납·환불·발송 클릭 즉시 버튼을 비활성화(`disabled`)하고 **시각적 스피너**와 진행 문구를 표시하며 클라이언트 멱등 키를 함께 보낸다. 응답 유실로 성공 여부가 불명(`Uncertain`)할 때는 새 거래를 만들지 않고 같은 요청의 결과를 재확인하는 버튼을 제시한다. | [서버 재시도·멱등 기준](BACKEND_INFRA_GUARDRAILS.md) · [문구 규칙](../requirements/UI_LANGUAGE.md#의미를-지키는-규칙) |
| **키보드 중심 입력(Keyboard-First)** | 마우스 없이 `Tab`·`Shift+Tab`, 방향키(출결 그리드·달력·팔레트), `Enter`, `Esc`만으로 연속 입력, 팝오버·모달 닫기, 호출 버튼으로의 초점 복귀가 끊김 없이 이어져야 한다. 중첩 선택기에서 누른 `Esc`는 바깥 모달을 함께 닫지 않는다. | [WAI-ARIA Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) · [WAI-ARIA Grid](https://www.w3.org/WAI/ARIA/apg/patterns/grid/) |

### 1-3. ERP–CRM 간 컨텍스트 연결성 (Cross-Module Flow)

| 세부 항목 | 설계·검수 기준 | 공식 레퍼런스와 연결 기준 |
|---|---|---|
| **드릴다운과 중첩 드로어 방지** | 학생 상세 패널 위에 또 다른 편집 드로어를 겹쳐 띄우지 않는다. ① **단건 요약·전표 빠른 조회(Quick Peek)**는 현재 패널 안의 인라인 확장이나 단일 모달로 화면 전환 없이 확인한다. ② **복합 원장·상담 편집**(청구 묶기, 다개월 반환 산정, 상담 정정 등)은 학생 조건이 고정된 원 업무 스플릿 패널로 열되, 상단 복귀 동작으로 직전 학생 상세 위치로 1클릭 복귀한다. | 업무 배치 결정 D-41 (원본 아카이브: `docs/requirements/DECISIONS.md`) · 마스터–디테일 명세 (원본 아카이브: `docs/development/STAFF_WEB_MASTER_DETAIL.md`) |
| **상태 배지(Badge)의 일관성** | ‘수납 대기’, ‘기한 경과’, ‘부분 환불’, ‘후속 대기’, ‘조치 완료’, ‘미기록’ 등 모든 업무 상태는 글자색 단독에 의존하지 않고 **일관된 시각 구분자(상태 점·아이콘·배경/테두리 톤) + 명확한 한국어 텍스트**를 함께 표시해 색각 이상자와 신규 실무자도 즉시 구분할 수 있게 한다. | [WCAG 2.2 Use of Color 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) · [Carbon Status Indicators](https://carbondesignsystem.com/patterns/status-indicator-pattern/) |

### 1-4. 예외 상태 및 권한별 UI 분기 (Edge Cases & RBAC)

| 세부 항목 | 설계·검수 기준 | 공식 레퍼런스와 연결 기준 |
|---|---|---|
| **엣지 케이스 4종 완비** | 모든 목록·상세·위젯에 ① **로딩 스켈레톤**(최초 조회 골격 vs 동일 조건 백그라운드 재조회 구분), ② **빈 상태**(데이터 0건 vs 필터 0건 원인 구분 + 필터 초기화·첫 등록 등 **다음 행동 유도 버튼**), ③ **오류 상태**(원인 안내 + `다시 시도` 버튼), ④ **텍스트 오버플로우**(학번·동명이인 구분자·금액·상태 배지는 말줄임 금지, 긴 제목·비고는 말줄임 `...` + 키보드 접근 가능한 보조 표시 또는 우측 상세 전문 노출)를 구현한다. | [로딩 상태 가드레일](UI_UX_GUARDRAILS.md#데이터를-기다리는-동안에도-업무-위치를-지킨다) |
| **역할 기반 권한 제어(RBAC UI)** | 조회 권한만 있거나 담당 밖인 사용자에게는 허용되지 않은 메뉴와 생성·수정·정정·내보내기 버튼을 사전 숨김(또는 사유 안내 비활성화) 처리해 클릭 후 `403` 오류를 마주하지 않게 한다. 작업 중 권한이 회수되면 이전 행·초안을 즉시 거두고 허용 화면으로 안내한다. | 역할별 권한 검증 (원본 아카이브: `docs/verification/STAFF_WEB_SECOND_PROTOTYPE.md`) |

### 1-5. 대용량 렌더링 퍼포먼스 및 반응성 (Performance & Optimistic Boundaries)

| 세부 항목 | 설계·검수 기준 | 공식 레퍼런스와 연결 기준 |
|---|---|---|
| **페이지네이션 및 가상 스크롤** | 데이터가 수천~10만 건으로 늘어나도 프레임 드랍이 없도록 모든 원장·학생·수업 목록에 서버 사이드 페이지네이션(`LIMIT/OFFSET` 또는 커서)을 기본 적용하고, 한 화면에 수백 행을 연속 편집하는 그리드에는 가상 스크롤(Virtualization)을 검토한다. | [TanStack Table Pagination](https://tanstack.com/table/v8/docs/framework/react/guides/pagination) |
| **낙관적 업데이트와 원장 확정 분리** | ① **비금전·경량 상태**(알림 읽음, 후속 체크, UI 표시 선호, 행 체크)는 서버 응답 전 UI에 즉시 반영하고 실패 시 롤백한다(Optimistic UI). ② **금전·원장·대외 발송·공식 학적/출결 확정**은 완료 오인을 막기 위해 성공 응답 전 완료로 표시하지 않으며, 클릭 후 `100ms` 이내 즉각 Pending 표시(스피너·잠금) 뒤 서버 확정 결과를 반영한다. | [TanStack Query Optimistic Updates](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates) · [문구 규칙](../requirements/UI_LANGUAGE.md#의미를-지키는-규칙) |

---

## 2. B2B SaaS 심미성 평가 척도 (Aesthetic & Visual Craft)

화면 목적에 맞는 구도·표현·상태 피드백을 평가한다. 대장에서는 반복 작업의 속도와 안정성, 운영판·리포트에서는 정보의 우선순위와 빠른 판단, 온보딩에서는 첫 행동의 명료함을 본다. 결함과 표현 개선 기회를 구분하고 항목별 근거를 남긴다. [화면 목적별 가드레일](UI_UX_GUARDRAILS.md#화면-목적에-맞는-시각적-표현)

1. **심미적 사용성 효과 (Aesthetic-Usability Effect):** 첫인상에서 정보 위계와 정렬이 정돈되어 도입 결정권자(원장·운영진)와 실무자에게 안정적이고 다루기 쉬운 시스템이라는 신뢰를 주는가.
2. **시각적 노이즈 및 여백 비율 (Visual Noise & Whitespace Ratio):** 목록 위에 대형 KPI 카드를 중복 적층하거나 바깥에 `16px` 플로팅 박스·`999px` 알약 버튼을 남용하지 않는가. 대장(Type A)은 `44px` 상단 바·`40px` 뷰 바(`28px` Ghost 컨트롤, `6px` 반경)와 `1px` 미세 격자로 절제하고, 운영판(Type B)은 `8px` 반경 위젯과 여백·명도 차이(`canvas` · `surface` · `inset`)로 구획했는가. 고밀도 전환 명세 (원본 아카이브: `docs/development/STAFF_WEB_HIGH_DENSITY_MIGRATION.md`)
3. **타이포그래피 리듬과 숫자 정렬 (Typographic Rhythm):** 한글·영문·숫자가 섞일 때 자간·행간·기준선이 고르고, 모든 금액·건수·날짜·비율에 고정폭 숫자(`IBM Plex Sans KR` + `tabular-nums`)가 적용되어 세로 자릿수가 어긋남 없이 맞는가. 서체와 숫자 기준 (원본 아카이브: `docs/architecture/STAFF_WEB_VISUAL_DESIGN.md`)
4. **디자인 토큰 및 컬러 절제력:** 주 행동 색상(Primary: 라이트 `#252525`, 야간 `#E4E4E4`)은 화면·패널당 핵심 CTA에만 제한적으로 쓰이고, 나머지 면은 정교한 무채색 톤온톤과 청록 포커스(`#006B71` / `#77DBD8`), 제한된 의미 상태색으로 통제되었는가.
5. **마이크로 인터랙션의 정교함 (Motion & Polish):** 모달(`150ms/110ms`), 스플릿 패널·드로어(`240ms/150ms`), 팝오버가 끊김 없는 가속도 곡선으로 열리고 닫히며, 전환이나 셀 피드백이 선택 대상·작업 위치·현재 상태를 분명히 하고 반복 조작을 늦추지 않는가. 전환 중 표·금액이 겹치지 않고, `prefers-reduced-motion`에서는 전환이 즉시 이루어지며 같은 상태 정보와 초점을 제공하는가. [모션 구현 기준](../architecture/STAFF_WEB_DESIGN_SYSTEM.md#모션-구현-기준)
6. **시각화의 업무 가치 (Decision Readiness):** 추세·분포·비교가 실제 판단에 필요한가. 기간·단위·집계 기준이 보이고, 가명 데이터로 지표와 원표의 수가 맞는지 확인했는가. 조치가 필요한 지표는 같은 조건의 목록과 복귀 경로가 있는가. 좁은 화면에서도 텍스트 요약 또는 표로 같은 내용을 읽을 수 있는가. 시각화 필요가 없는 화면에는 해당 없음으로 기록한다.
7. **인쇄물 및 외부 수신자 접점 품격 (Print & Payer Touchpoint):** 보호자가 모바일 링크로 여는 단건 청구·납부 화면과 데스크에서 출력하는 A4 수납 확인서·납부 명세서가 학원 대외 문서로서 충분한 여백·가독성·인쇄 전용 고대비 라이트 팔레트(불필요한 업무 버튼 숨김, 1쪽 정돈)를 갖추었는가.

---

## 3. 운영 도입·확장성 추가 핵심 척도

1. **레이아웃 안정성 및 시선 고정 (Zero Layout Shift):** 패싯 필터 적용·해제, 행 체크박스 선택(하단 바 등장), 인라인 오류·토스트 노출, 백그라운드 재조회 전후에 검색창 좌우 좌표, 표 머리 상단 좌표, 인접 행과 다음 조작 버튼의 위치 변화가 `0px`인가. 좌표 측정 기준 (원본 아카이브: `docs/verification/STAFF_WEB_FILTER_LAYOUT.md`) · [web.dev CLS 최적화](https://web.dev/articles/optimize-cls)
2. **온보딩 및 학습 곡선 (Time-to-Value / Learnability):** 별도 교육 없이 신규 실무자가 첫 로그인 후 핵심 과업(반·학생 등록, 수납 방식 설정, 첫 청구서 발행)을 막힘없이 마칠 수 있는가. 초기 빈 화면의 순서 안내, 필수 선행 조건 링크, 반복 상담·청구 입력의 기본 양식을 제공하는가.
3. **정보 구조 및 내비게이션 깊이 (IA & Click Depth):** 자주 쓰는 핵심 업무에 `2~3클릭` 이내로 도달하며, 상단 검색창에 단축키(`⌘K` / `Ctrl+K`) 힌트가 드러나고 커맨드 팔레트에서 허용 권한 범위 안의 업무·학생·청구·상담·자료로 즉시 이동할 수 있는가.
4. **심리적 신뢰도 및 안정감 (Perceived Reliability / Trust Signals):** 오탈자, 어색한 번역투·홍보성 문구, 깨진 아이콘, 아이콘·글자 수직 중심선이나 `1~2px` 테두리 어긋남이 없는가. 화면·엑셀·리포트·원장 상세의 건수 단위(`회`·`건`·`명`)와 금액 정의(거래일 순수납 vs 현재 미수)가 정확히 일치하는가. [보이스 앤 톤](../requirements/UI_LANGUAGE.md#직원-웹의-보이스-앤-톤)
5. **확장성 및 멀티테넌트 유연성 (Scalability & Multi-Tenancy):** 가명 식별자 고정 없이 새 도입 학원의 경로가 동적으로 동작하는가. 데이터가 10건에서 10만 건으로 늘어나거나 본사·지점·캠퍼스 구조, 긴 학원명·과정명, 학원별 명칭·로고(청구서·영수증 포함)가 들어와도 레이아웃이 무너지지 않는가.
