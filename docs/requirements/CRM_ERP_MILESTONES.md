# 학원 CRM+ERP 통합 플랫폼 마일스톤

2026-11-30 갱신. 단일 학원 납품에서 출발해 다른 학원에도 공급할 수 있는 독립 CRM+ERP를 개발한다. 제품 범위는 **7대 모듈·35개 기능군, 총 7단계**다. **Phase 1~4의 개발 검수를 완료했다.** Phase 1은 필수 토스 시험 거래, Phase 2는 입학·학습·보호자·강사 정산, Phase 3은 입학부터 보강·재등록·장학·수강생 대장까지 추적했다. Phase 4는 한 달의 청구·수납·환불·비용·강사료와 지점별 운영 장부를 가명 원본과 대조했다. Phase 3 검수 결과 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`) · Phase 4 검수 결과 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`)

남은 단계는 **Phase 5 교재·시설·현장 운영, Phase 6 채널·자동화, Phase 7 경영 BI·AI**다. 35개 기능군 채택 (원본 아카이브: `docs/requirements/DECISIONS.md`) · 7단계 승인 결정 (원본 아카이브: `docs/requirements/DECISIONS.md`) · 사용자 기능 정의 S-70 (원본 아카이브: `docs/requirements/SOURCES.md`) · Phase 1 완료 증거 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`) · [Phase 2 구현 순서](#phase-2-구현-로드맵)

**구현 기반은 독립 네이티브 웹 애플리케이션으로 확정했다.** 7개 모듈·35개 기능군의 직원 화면, 포털, 업무 API와 원본 모델은 자체 제품에서 설계한다. 범용 구성품과 학사·회계 모듈은 업무 적합도와 단일 학원 납품·후속 공급 조건을 검증해 채택한다. 단계의 완료는 실제 업무 실행 결과로 판단한다. 외주 범위·금액·납품 검수는 별도 전달본을 따른다. 결정 D-40 (원본 아카이브: `docs/requirements/DECISIONS.md`) · [독립 네이티브 설계](../architecture/CRM_ERP_NATIVE_ARCHITECTURE.md) · 외주 P0 전달본 (원본 아카이브: `docs/research/presentations/ily-scope-research/review-20261117-pilot/README.md`)

## 단계별 범위와 완료 판단

Phase 1~4는 개발 검수 결과, Phase 5~7은 승인한 개발 범위와 앞으로 확인할 업무 결과를 담는다. 각 단계의 화면·조작 완성도는 [프론트엔드 품질·심미성 평가 척도](../development/FRONTEND_EVALUATION_RUBRIC.md)로 함께 검수한다(결정 D-46 (원본 아카이브: `docs/requirements/DECISIONS.md`)). 단계별 검수에서는 아래 업무를 원기록부터 결과까지 추적한다. 운영 순서, 담당자의 재량과 자동 발송 조건은 도입 학원의 확인 사항으로 둔다.

| 단계와 상세 명세 | 우선 개발 범위 | 검수 장면 |
|---|---|---|
| **Phase 1 · MVP 코어 · 개발 검수 완료** | 학생·학부모 DB, 클래스·출결, 청구·수납·환불과 PG 연동, 기본 상담 기록, 가명 안내 처리 | 가명 학생과 보호자를 연결하고 반에서 출결을 기록한다. 권한 있는 직원이 같은 학생의 상담 이력을 찾는다. 시험용 청구 1건의 결제·환불을 PG 결과와 대조하고, 같은 통지가 재도착해도 잔액이 한 번만 바뀌는지 확인한다. 가명 안내는 발송 요청과 수신 결과를 구별한다. |
| **Phase 2 · CRM·학사 고도화 · 개발 검수 완료** | 입학 칸반과 학적 전환, 성적·발행 리포트, 보호자·강사 모바일 웹, 월별 강사 복합 정산(RS) | 가명 문의에서 등록한 학생으로 회차 명부·성적·리포트 발행과 보호자 열람을 재현한다. 같은 수강의 정산 금액을 원장·계약으로 대조하고, 두 학원의 격리·정정·재시도·복원을 검증한다. 상세 계획과 완료 기준 (원본 아카이브: `docs/development/PHASE2_CRM_ACADEMICS.md`) |
| **Phase 3 · 학사·재원 운영 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`)** (가명 검수 완료) | 기존 문의·수강·회차 명부에 레벨테스트 예약·채점, 정원·대기, 시간표·보강, 정기 상담, 휴원·퇴원·복귀, 상세 과제·오답, 학생·보호자 신청을 연결한다. 계속 수강·반 변경, 입학·장학 서류 보완과 기준일 수강생 대장을 추가한다. | 마지막 시험 좌석의 중복 예약을 막는다. 두 과목 중 하나만 재등록한 학생의 전월 대장과 다음 달 명부·청구 대상을 각각 대조한다. 휴원·복귀와 보강 전후에도 권한별 명부가 일치해야 한다. |
| **Phase 4 · 재무·인사 마감 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`)** (가명 검수 완료) | 할인·장학·이월금·정기 청구·미수, 입금 배분·환불, 매출·매입·증빙, 근태·전자결재와 계약별 정산을 원거래에 연결했다. 지점별 수강생·직원 명부, 교습비 영수증 원부와 현금 장부를 발급했다. | 가명 월 원장의 순증가 53,000원과 강사 확정 명세 87,600원을 별도 DB 복원 뒤 대조했다. 한 학원 안의 두 지점에서 가족 입금 배분과 최초 발급판·권한 회수를 검수했다. 월 마감 대조표 (원본 아카이브: `docs/verification/PHASE4_MONTH_CLOSE.md`) · 지점별 장부 (원본 아카이브: `docs/development/PHASE4_OPERATING_REGISTERS.md`) |
| **[Phase 5 · 교재·시설·현장 운영](../development/PHASE5_FIELD_OPERATIONS.md)** | 수강 인원·재무 원장에 교재 입출고·발주·반품, 기준시각 실사와 총판 매입명세 대조를 연결한다. 시간표·보강 명부를 강의실 예약, 출결 장비, 셔틀 노선·승하차·위치와 연결한다. 일간 시간표는 세로 시간축에서 호실별·강사별 열을 전환한다. | 같은 반품을 다시 접수해도 재고와 교재비가 한 번만 바뀐다. 같은 날 결석·보강을 반영한 탑승 명단과 기사·보호자의 열람 범위를 현장 장비로 확인한다. |
| **Phase 6 · 채널 연동·마케팅·업무 자동화 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`)** | 입학·상담·미수 원본 위에 채널 문의 수집, 채팅·전화와 녹취, 학부모 요청·민원의 이관·회신·재개, 캠페인·예약 안내, 조건별 업무 실행을 연결한다. 채널별 계약·수신 권한과 실제 도달 결과를 각각 확인한다. | 같은 문의의 재수신은 한 번만 접수하고, 두 채널에서 이어진 민원은 원 접점 두 건과 처리 사건 한 건으로 추적한다. 학원 A는 설정한 규칙으로, B는 수동으로 같은 업무를 마친다. 예약 안내·교재 출고의 중단·재시도·수동 인계를 원기록과 대조한다. |
| **Phase 7 · 다지점 경영 BI·AI (원본 아카이브: `docs/development/PHASE7_BI_AI.md`)** | 지점·역할별 통합 조회와 비용 귀속을 대조한 뒤 전환·손익·ROAS·LTV를 산출한다. 상담 전사·요약, 이탈 위험과 매출 예측은 원본·평가 자료가 확보된 기능부터 검수한다. | 같은 기간 지점 손익 합계를 마감 원장으로 재현한다. 통화 요약은 원문과 대조하고, 이탈 신호는 이후 기간의 실제 결과로 오탐·누락을 확인한다. |

각 기능의 현재 원본과 후속 담당 단계는 [35개 기능군 배정표](#7대-모듈-기능-정의)에서 확인한다. **자동화와 AI의 사용 범위는 학원이 정한다.** 규칙이 하나도 없는 학원도 같은 업무를 수동으로 마칠 수 있다. 학원은 템플릿을 복제하거나 빈 규칙에서 시작해 조건·단계·담당·실행 방식을 바꾼다. 운영 원칙 D-51 (원본 아카이브: `docs/requirements/DECISIONS.md`) · 자동화 템플릿 제안 (원본 아카이브: `docs/research/ACADEMY_WORKFLOW_AUTOMATION.md`) Phase 1·2의 실행 결과는 Phase 1 완료 검수 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`)와 Phase 2 통합 검수 (원본 아카이브: `docs/development/PHASE2_CRM_ACADEMICS.md`)에 있다.

### 1차 시안과 제품 단계의 관계

1차 시안에서는 **공통 직원 웹과 읽기 전용 공유폴더**를 구현했다. 좁은 화면과 넓은 화면에서 가명 폴더·검색 결과의 원문을 열고 보던 행으로 복귀했다. 대상 직원의 열람권 회수와 변경 이력도 가명 API·DB에서 확인했다. 기존 학원 iCloud 공유폴더는 최종 원본이며 제품 출시 시점은 미정이다. 1차 실행 결과 (원본 아카이브: `docs/verification/STAFF_WEB_PROTOTYPE.md`) · 자료 탐색 결정 D-38 (원본 아카이브: `docs/requirements/DECISIONS.md`)

### Phase 1 구현 로드맵

**2026-11-26 Phase 1 프론트엔드 이관 완료.** 토스 시험 상점 등록 시점의 기능을 기준으로 상담·청구 대표 화면과 주야간 공용 색상을 실제 앱에 적용했다. 공통 셸과 업무 목록·설정, 학생·출결·상담·청구의 목록 옆 패널까지 이관했다. 공유폴더 원문 탐색과 복귀, 직원 로그인, 보호자 단건 납부와 상담 단일 행까지 가명 데이터로 검증했다. 토스 시험 상점의 완료 조건과 NHN 재개 조건은 인수인계에 기록했다. Phase 1 전환 계획 (원본 아카이브: `docs/development/STAFF_WEB_FRONTEND_MIGRATION.md`) · 대표 화면 대조 (원본 아카이브: `docs/verification/STAFF_WEB_DESK_APPEARANCE.md`) · 중단 지점과 재개 순서 (원본 아카이브: `docs/HANDOFF.md`)

직원 화면 개편을 Phase 1의 작업 범위에 포함하되, 진행 상태는 **`계획 / 구현(서버·UI 분리) / 가명 검증 / 외부 시험 / 운영 검수`** 다섯 단계로 엄격히 구분한다.

- **Track 1~6 구현·가명 검증 완료(Chrome):** D-47 (원본 아카이브: `docs/requirements/DECISIONS.md`)의 초기 목표(`36/32px` 밀도 토글)는 구현 단계에서 **데스크톱 `34px` 단일 행 고정(별도 `촘촘히` 토글 미제공)·터치(`pointer: coarse`) `45px`** 로 확정하고([디자인 시스템](../architecture/STAFF_WEB_DESIGN_SYSTEM.md#파운데이션)), 공통 `DataSheet` 5개 시트 통합·하단 고정 스크롤바·체크박스 고정폭·사이드바 3모드 스위처(`홈·채팅·설정`) & 상단 조직/Inbox/`⌘K` 전 모드 고정·공통 `440px` Push SidePanel(`360~680px` 리사이즈, 전역 `'staff-panel-width'`)·인라인 설정 표준화·5분류 통합 학생 타임라인(강사 차단)·`FormControls`(`Field` `onBlur`/`reserveSlot`, `AmountInput` 쉼표+한글 보조, `Switch`, `Spinner`)·백엔드 플랫폼 코어(동적 조직 마스터 및 `PlatformExceptionFilter` 정적 폴백 · 마이그레이션 러너 `0001~0013` · 알림 아웃박스 워커)까지 가명 데이터로 검증했다(Track 1~6 재정비 명세 (원본 아카이브: `docs/development/STAFF_WEB_SAAS_STANDARD_REDESIGN.md`)).
- **P1-C 완료.** 동적 학원 주소, 소속 종료 후 접근 차단, 101명 명부의 다음 페이지와 업무 홈 전체 인원, 개인·학원 공유 보기를 가명 환경에서 확인했다. [학생 목록·홈](../../apps/staff-web/src/SchoolPages.tsx) · 101명 실측과 소속 회수 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`)
- **수강료 반환 구현·가명 검증 완료(2026-11-29):** 다개월 수강료 반환(`months[]`, `classroom-multi-month-v1`, 5일 반환 기한)과 묶음 청구의 원 과목별 반환(`0014_grouped_item_refunds.sql`, `target_invoice` FK·미배분 환불 비분배 원칙·PG 동시성 대사)을 구현·검증했다(청구 검증 기록 (원본 아카이브: `docs/verification/STAFF_WEB_BILLING.md`) · 산정·반환 명세 (원본 아카이브: `docs/development/STAFF_WEB_BILLING.md`)).
- **Phase 1 완료 검수.** 오류 로그 마스킹, 학생 101명 명부, 저장 보기와 Chrome 종합 회귀를 검증했다. 격리 주문의 실제 최초 취소 웹훅을 검증했다. 원장에 연결한 토스 시험 주문의 재전송 성공과 전표·감사 행의 불변을 확인했다. WebKit 재실행 범위와 결과는 검수 기록에 남긴다. 잔여 경계와 완료 증거 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`)

| 순서·상태 | 보여 줄 업무 | 완료 근거 |
|---|---|---|
| **2차 프로토타입 · 가명 검증 완료** | 직원 로그인 → 학생·보호자 관계 조회 → 수업 명부 → 출결 입력·정정 | 강사와 운영 담당자의 독립 세션에서 같은 학생의 출결과 변경 이력을 대조했다. 다른 조직·담당 밖 조회 차단, 중복 저장과 동시 정정을 확인했다. 실행 결과와 화면 (원본 아카이브: `docs/verification/STAFF_WEB_SECOND_PROTOTYPE.md`) · 완료 기준 (원본 아카이브: `docs/development/STAFF_WEB_SECOND_PROTOTYPE.md`) |
| **3차 프로토타입 · 가명 검증 완료** | 학생 상세에서 기본 상담을 작성·정정한 뒤 다른 직원이 최신 기록을 확인한다. | 담당 회수·조교 차단, 정정 전 본문 열람 범위, 동시 정정과 응답 유실 시 재시도를 대조했다. 3차 명세 (원본 아카이브: `docs/development/STAFF_WEB_CONSULTATIONS.md`) · 실행 결과와 화면 (원본 아카이브: `docs/verification/STAFF_WEB_CONSULTATIONS.md`) |
| **4차 프로토타입 · 자체 원장과 토스 시험 검수 완료** | 학생 상세에서 청구를 발행하고 시험 수납·부분 환불을 처리한다. | 모의 PG와 자체 원장의 10만 원 승인·3만 원 환불·7만 원 잔액을 대조했다. 취소 통지 선도착·재전송·응답 유실을 검증했다. 토스 시험 상점의 실제 카드 거래·웹훅·재전송을 대조했다. 4차 명세 (원본 아카이브: `docs/development/STAFF_WEB_BILLING.md`) · 검증 결과 (원본 아카이브: `docs/verification/STAFF_WEB_BILLING.md`) |
| **업무 모듈과 청구 안내 · 가명 검증 완료** | 상담·청구 목록에서 일하고 학생 이력에서 같은 기록을 연다. 미수납 청구에서 보호자 안내를 요청한다. | 두 진입점의 기록, 담당권 회수, 수신권 회수, 지연·중복 발송 결과를 검증했다. 업무 명세 (원본 아카이브: `docs/development/STAFF_WEB_WORK_MODULES.md`) · 실행 결과 (원본 아카이브: `docs/verification/STAFF_WEB_WORK_MODULES.md`) |
| **상담 데스크 확장 · 가명 검증 완료** | 상담 지표에서 대상자를 찾고 우측 패널·전체 보기에서 상담과 두 후속 조치를 처리한다. 검색 결과 전체를 엑셀로 내려받고 한 상담 또는 선택한 여러 상담의 태그를 추가하고 이름을 바꾸거나 제거한다. | 역할·버전 충돌·다운로드 감사, 목록 복귀와 모바일 터치 간격을 검증했다. 구현 근거 (원본 아카이브: `docs/development/STAFF_WEB_CONSULTATION_DESK.md`) · 시험과 캡처 (원본 아카이브: `docs/verification/STAFF_WEB_CONSULTATION_DESK.md`) |
| **재무 목록과 월간 수납 리포트** | 운영 담당이 미수납·기한 경과 청구를 찾아 거래 이력을 확인한다. 수신 가능 여부를 확인해 선택 안내를 요청하고 선택 청구를 엑셀로 내보낸다. | 거래일 집계·다운로드 감사·건별 복구와 반응형 상세를 가명 환경에서 검증했다. 채택 범위 (원본 아카이브: `docs/development/STAFF_WEB_FINANCE_DESK.md`) · 검증 기록 (원본 아카이브: `docs/verification/STAFF_WEB_FINANCE_DESK.md`) |
| **Phase 1 MVP 통합 검수 · 완료** | 새로 등록한 학생과 두 반·보호자, 출결·상담·모의 안내·수납·부분 환불을 별도 DB로 복원했다. 토스 시험 승인·부분 취소의 웹훅을 재전송했다. | 가명 복원의 역할별 허용·거부, 순수납 70,000원, 감사 14건을 대조했다. 토스의 실제 재전송과 원장 대조도 통과했다. 복원 검증 (원본 아카이브: `docs/verification/STAFF_WEB_SECOND_PROTOTYPE.md`) · 외부 검수 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`) |

3·4차의 완료 근거는 한 학생의 상담 기록과 청구 거래를 대상으로 한다. 후속 화면은 CRM 상담 목록과 ERP 재무의 청구 목록에서 각각 업무를 처리하고, 학생 상세에서는 해당 기록을 열도록 설계한다. 상담·청구 목록, 학생 이력 바로가기, 역할별 조회와 원래 목록 복귀를 직원 웹에 구현했다. 업무 배치 결정 D-41 (원본 아카이브: `docs/requirements/DECISIONS.md`) · 현재 화면과 점검 근거 (원본 아카이브: `docs/reviews/STAFF_WEB_REFERENCE_AUDIT.md`)

2026-11-25 사용자 결정으로 공유폴더 검증은 후속으로 미룬다. 시험용 iCloud 폴더의 인증·원본 식별·참가자 공유 회수는 별도 연동 작업에서 실측한다. 공유폴더 실연동의 적용 시점은 별도로 정한다.

#### 남은 외부 검수

Phase 1의 필수 외부 시험인 토스 시험 상점 검수를 완료했다. NHN 알림톡 외부 발송과 결제선생 등 추가 공급자 구현·실연동은 공급자 범위를 다시 정할 때 재개한다. 첫 도입 학원의 실제 직원 소속·접근 회수, 업무 예외, 월 마감은 운영 개시 전 도입 검수에서 확인한다. 완료 범위 결정 D-48 (원본 아카이브: `docs/requirements/DECISIONS.md`)

현재 외부 결제 공급자는 토스페이먼츠 1곳이며 시험키 어댑터까지 구현했다. 라이브 결제 연동은 미구현이다. 직원이 현장 카드·계좌·현금 거래를 입력하는 직접 수납과 로컬 모의 PG는 별도 경로다. 가명 A·B는 프로토타입 기능·격리 검증에 사용한다. 시험 상점 거래 대조, 도입 학원의 실제 담당자 업무 검수, 라이브 운영 거래·마감 대조를 각각 기록한다. [결제 어댑터](../../apps/staff-web/server/payment-gateway.ts) · 검수 단계와 완료 증거 (원본 아카이브: `docs/reviews/PHASE1_WORKFLOW_REFERENCE_REVIEW.md`)

첫 온라인 수납은 도입 학원이 계약한 한 공급자에서 단건 승인·취소·전표·원장 대사로 검수한다. 결제선생 호스팅 청구와 토스 자체 결제창의 접점, 자동결제·지역화폐·나눠서 결제의 개통 조건은 결제 연동 검토 (원본 아카이브: `docs/research/ACADEMY_PAYMENT_INTEGRATIONS.md`)에 둔다.

| 검수 | 준비와 현재 상태 | 완료로 기록할 증거 |
|---|---|---|
| 토스 시험 상점 · 완료 | 가명 학원 A에서 100,000원 시험 승인·30,000원 부분 취소와 실제 최초 통지 및 부분 취소 재전송을 검증했다. 검수 기록 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`) | 공개 HTTPS 최초 통지와 실제 재전송이 성공했다. 토스와 직원 원장 순수납 70,000원, 발행·수납·환불 각 1건, 감사 3행을 대조했다. [토스 웹훅 가이드](https://docs.tosspayments.com/guides/v2/webhook) |
| NHN 알림톡 지정 수신 · 보류 | 요청·접수·성공 사례는 로컬에서 검증했다. 수신 결과 1000을 확인해야 완료로 기록하고, 결과가 비면 접수 상태로 재조회한다. 승인 채널·템플릿과 지정 시험 수신자를 준비한다. 토스 시험과 독립적으로 진행할 수 있다. 결과 누락 재현 (원본 아카이브: `docs/verification/STAFF_WEB_WORK_MODULES.md`) · [시험 채널 설정](../../apps/staff-web/README.md#청구-안내-알림톡) | 지정 기기에 청구 안내 한 건이 도달하고 공급자의 요청 ID·수신자별 결과가 직원 화면의 같은 청구와 일치한다. 결과 재조회 뒤에도 실제 발송은 한 건이다. 결과가 불명인 시험 응답에서는 완료 표시를 보류한다. 기록에는 수신 번호·비밀 키를 남기지 않는다. [NHN 발송·조회 규격](https://docs.nhncloud.com/ko/Notification/KakaoTalk%20Bizmessage/ko/alimtalk-api-guide/) |

#### 운영 업무의 보완 순서 제안

2026-11-26 사용자가 이 순서로 Phase 1 진행을 승인했다. 첫 업무는 가명 학원 두 곳과 제한된 직원 계정으로 검증했다.

2026-11-27 재검토로 반환 산정의 검수 단위를 원 과목과 납부 월로 구체화했다. 보호자 연락처 변경, 상담 후속 인계, 반·회차 개설 범위는 도입 학원과 정한다. 첫 도입 환경에서는 시험용 식별자 A·B 외의 새 학원 주소로 로그인과 권한 회수까지 확인한다. 업무 경로별 근거·내부 구현·외부 검수 (원본 아카이브: `docs/reviews/PHASE1_WORKFLOW_REFERENCE_REVIEW.md`)

| 순서 | 현재 직원 웹에서 가능한 일 | 제안하는 첫 범위와 완료 기준 |
|---|---|---|
| **1. 신규 학생을 수업 명부에 올리기 · 가명 검증 완료** | 운영 담당이 학생·보호자·기존 반을 등록하고 담당 강사가 회차 명부에서 출결을 입력한다. 구현 범위와 근거 (원본 아카이브: `docs/development/STAFF_WEB_SECOND_PROTOTYPE.md`) | 동명이인, 두 반 동시 수강, 자녀별 관계 종료, 시작일 전 명부·출결 보존, 학원 격리, 동시 재시도와 별도 DB 복원을 확인했다. 반·회차를 직원이 직접 개설할 최소 범위는 후속 설계에서 정한다. 검증 기록 (원본 아카이브: `docs/verification/STAFF_WEB_SECOND_PROTOTYPE.md`) |
| **2. 보호자 모바일 청구 · 계좌 안내와 시험 상점 연결** | 학원별 단건 대납 기본값은 허용이다. 계좌 입금을 구성한 학원은 미수납 청구에서 링크를 발급한다. 직원 로그인 없이 한 건의 입금 안내를 열고, 입금 기록 후 수납 상태·기존 주소 회수를 확인했다. 대납 결정 (원본 아카이브: `docs/requirements/DECISIONS.md`) · 모바일 검증 (원본 아카이브: `docs/verification/STAFF_WEB_BILLING.md`) | 학원별 시험 상점 선택·청구별 상점 연결 고정·보호자 카드창·동시 승인·부분 취소 재통지를 가명 검증했다. 시험 상점 카드 거래와 재전송을 검수했다. 계약 간편결제, 실제 수신자 본인 확인과 승인된 안내 템플릿은 운영·공급자 검수 범위다. [토스 결제 흐름](https://docs.tosspayments.com/guides/v2/get-started/payment-flow) · [알림톡 어댑터](../../apps/staff-web/server/notice-gateway.ts) |
| **3. 청구·환불 금액의 산정 근거 남기기 · 가명 검증 완료** | 대면 수강료의 1개월·다개월(`months[]`) 교습기간·총 교습시간·기본 수강료와 개별 감액을 저장하고, 묶음(`combined`·`reissue`) 수납 후에는 ‘반환 대상 항목’을 선택해 원 항목별 실납부·기환불과 반환 기한(`+5일`)을 대조해 처리한다. | 1개월 및 1개월 초과 다개월(`1/3` 경계·남은 달 전액·원 미만 분수), 교재비 혼합 묶음의 원 항목별 순차 환불, 상점 직접 취소(`미배분 환불`) 비임의배분, `409` 한도 및 두 학원·역할 격리를 가명 환경에서 검증했다. 학원 귀책·원격수업·학원 공통 감액 배분율과 결재선은 도입 학원 확인 항목으로 남긴다. [학원법 시행령 제18조·별표 4](https://www.law.go.kr/lsInfoP.do?lsId=005397) · 산정 명세 (원본 아카이브: `docs/development/STAFF_WEB_BILLING.md`) · 다개월·원 과목 검증 (원본 아카이브: `docs/verification/STAFF_WEB_BILLING.md`) |

Phase 1 재무에는 같은 학생·수신 보호자의 청구를 선택해 건별 납부 명세서, 합산 납부, 재발행을 만드는 기능도 포함한다. 시험 원장에서는 원 청구 추적, 수납 경합과 부분 환불을 검증했다. 세 방식의 검증 (원본 아카이브: `docs/verification/STAFF_WEB_FINANCE_DESK.md`)

업무 절차를 구현하기 전에는 해당 학원의 역할·과정·결제 수단과 대형·프랜차이즈 학원의 공개 사례를 대조한다. 직접 수납은 운영 담당이 학원마다 계좌 입금·현장 카드·현금을 설정하고 받은 대금과 반환 내역을 거래일 기준으로 기록한다. 외부 PG 수납의 완료 판정에는 상점과 직원 원장을 대조한 증거가 필요하다. 직접 수납 검증 (원본 아카이브: `docs/verification/STAFF_WEB_BILLING.md`) · [학원 운영 사례와 적용 기준](../development/ACADEMY_SOP_GUARDRAILS.md)

**통합 검수 제안.** 새로 등록한 가명 학생으로 수업 명부 → 출결 → 기본 상담 → 보호자 안내·결제 → 부분 환불을 따라간다. 학생 상세와 각 업무 목록에서 같은 기록이 열리는지, 담당권·수신권 회수와 다른 학원 접근이 반영되는지, 별도 DB 복원 후의 금액·이력·감사가 일치하는지 대조한다. 기존 가명 학생의 기준점에 더해 새로 등록한 학생의 두 반·보호자, 출결·상담·모의 수납과 감사 14건을 별도 DB에서 대조했다. 토스 시험 결제·부분 취소의 실제 웹훅 재전송과 직원 원장을 대조했다. 새 서버의 역할·비밀 설정까지 포함하는 운영 복구는 도입 검수에서 다룬다. 기존 통합·복원 결과 (원본 아카이브: `docs/verification/STAFF_WEB_WORK_MODULES.md`) · [재현 명령](../../apps/staff-web/README.md#검증)

**재무 조회와 월 마감.** 청구 목록에서 월 이동·기간 지정·날짜 기준 변경을 지원하고 상세와 리포트에서 복귀할 때 조건을 복원한다. 가명 청구의 1월 발행·2월 수납·3월 환불을 각 날짜 기준의 목록과 거래월별 리포트에서 대조했다. 월경계 검수 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`) 현재 미수와 과거 월말 미수의 업무 목적을 도입처와 확인한다. 수납 현황 바를 채택하면 같은 기간의 청구를 기준으로 금액 또는 건수 하나를 선택하고, 부분 환불·기한 경과가 중복 합산되지 않는지 원장과 대조한다. 기간 선택 검증 (원본 아카이브: `docs/verification/STAFF_WEB_FINANCE_DESK.md`) · 월경계 검수 예 (원본 아카이브: `docs/reviews/PHASE1_WORKFLOW_REFERENCE_REVIEW.md`) · [Stripe 기간별 잔액 보고](https://docs.stripe.com/reports/balance)

### Phase 2 구현 로드맵

2026-11-30 가명 개발 검수 완료. 두 학원에서 문의·학적·회차 명부, 주간·월간 학습 기록, 보호자 납부와 월별 강사 정산을 확인했다. 도입 학원의 실제 본인 확인·운영 결제·계약 검수는 현장 조건에 따른다. 구현 커밋과 통합 결과 (원본 아카이브: `docs/development/PHASE2_CRM_ACADEMICS.md`)

| 순서 | 첫 구현 범위 | 이 작업을 마치는 증거 |
|---|---|---|
| **P2-A 입학 CRM** | 접수 시 중복 후보 확인, 문의 보드·상세, 담당·단계·연락 및 시험 요약, 기존·신규 학적 연결 | 재문의는 기존 카드로 이어가고 형제의 문의는 별건으로 접수한다. 같은 문의를 두 직원이 같은 내용으로 확정하면 등록 1건을 반환하고, 선택이 다르면 충돌을 표시한다. 효력일 이후 명부에서 확정된 수강을 확인한다. |
| **P2-B 성적·리포트** | 담당 반의 평가와 과제 수행 기록, 출결·과제 수행도·테스트 추이·강사 코멘트를 담은 주간·월간 웹·인쇄/PDF | 주간·월간 발행본을 원본과 대조한다. 정정·재발행·회수 이력은 남고, 보호자는 회수본의 기존 웹 주소와 PDF로 다시 열 수 없다. |
| **P2-C 보호자·강사 모바일 웹** | 보호자 본인·자녀 연결, 발행본과 원 청구 수신자의 로그인 납부, 강사의 수업·출결·성적 업무 | 대납을 끈 학원에서도 원 수신자가 납부하고, 전달받은 사람과 학습 열람만 허용된 공동 보호자는 차단된다. 두 자녀·관계 종료·교차 학원·강사 배정 회수도 화면·API·직접 주소·내보내기에서 확인한다. |
| **P2-D 강사 복합 정산** | 원 청구 항목별 수강·당시 강사 귀속, 계약 버전, 기본액과 수납액 배분, 증빙 있는 수당·조정, 마감 명세 | 두 반을 수강한 학생의 강사 교체 후 부분 환불을 이전·새 강사의 명세와 대조한다. 마감 시 미확인 금액과 확정 후 조정을 추적하고 본인 명세 권한을 확인한다. |

개발 완료는 두 가명 학원의 업무·격리, 정정·중복·실패 복구, 기존 학적·청구의 회귀와 DB 복원으로 판정한다. 실제 명부와 계약, 보호자 본인 확인, 라이브 결제·월 마감은 첫 도입 학원의 운영 개시 전에 검수한다. NHN 지정 기기 수신과 결제선생 등 추가 공급자는 보류 상태다. 학생 인증·신청은 Phase 3에 배정했다. 별도 LMS 콘텐츠 전달·녹화·랜딩은 후속 후보다. 통합 완료 기준 (원본 아카이브: `docs/development/PHASE2_CRM_ACADEMICS.md`) · 완료 범위 D-48 (원본 아카이브: `docs/requirements/DECISIONS.md`)

<a id="마일스톤-확장-검토안"></a>

## 단계 간 인계와 공통 설계 근거

Phase 3은 Phase 2의 문의·학적·회차 명부를 받아 시험 좌석과 시간표, 휴원·복귀 효력일을 확정한다. Phase 4는 수강·거래·강사 귀속을 받아 월 마감을 재현한다. Phase 5는 해당일 명부와 청구를, Phase 6은 업무별 확정 사건과 수신 권한을 받는다. Phase 7은 출처와 기간이 있는 기록으로 지표를 재계산한 뒤 예측을 평가한다. 학원 A에서 보강과 환불이 발생한 달을 골라 변경된 명부·탑승 대상·강사료·지점 집계를 따라가고, 학원 B의 금액이나 연락 대상이 섞였는지 각각 검사한다.

| 설계 결정 | 관찰한 근거와 적용 범위 | 대표 검수 장면 |
|---|---|---|
| 직원의 업무 시작점과 학생 이력 | Business Central은 역할별 홈, 레코드 목록, 한 건의 카드를 다른 페이지 유형으로 제공한다. Attio의 목록 미리보기는 선택 행을 강조하고 우측에서 기록을 읽는다. 데스크의 예약·배정과 재무의 월 마감은 각 업무 목록에서 시작하고, 학생 상세에서는 권한이 있는 한 학생의 원기록을 연다. [Business Central 페이지 유형](https://learn.microsoft.com/en-us/dynamics365/business-central/dev-itpro/developer/devenv-pages-overview) · [Attio 레코드 미리보기와 활동 탭](https://attio.com/help/reference/managing-your-data/records/create-and-view-records) | 필터한 명부에서 두 사람을 연속으로 처리한다. 좁은 폭에서 상세를 닫으면 원래 행·검색 조건·초점으로 복귀하고, 전체 보기의 폼은 업무 폭에서 가운데 정렬된다. 공통 패널 실측 (원본 아카이브: `docs/verification/STAFF_WEB_DESK_APPEARANCE.md`) |
| 대장·보고서·현장 화면의 시각 위계 | Attio의 표 화면은 레코드 식별 열·속성 열·필터를 한 작업면에 둔다. 기존 직원 웹의 대장은 학생명·거래번호를 고정하고 금액·수량을 우측 정렬한다. 대기·오류·확정은 문자로도 읽게 하고 운영판의 지표를 원장 행에 연결한다. 편집 그리드는 WAI-ARIA의 셀 간 방향키 이동과 셀 안 편집 전환을 대조한다. [Attio 공식 표 화면](https://attio.com/help/reference/managing-your-data/views/create-and-manage-table-views) · [WAI-ARIA Grid](https://www.w3.org/WAI/ARIA/apg/patterns/grid/) · [직원 웹 시각 기준](../architecture/STAFF_WEB_DESIGN_SYSTEM.md) | 밝게·야간, 1440·1024·390·320px에서 선택·오류·저장 전후 표 머리, 행, 다음 행동의 좌표를 비교한다. 768px 경계와 터치·키보드에서도 고정 식별 열, 마지막 행, 포커스가 보이는지 확인한다. [평가 척도](../development/FRONTEND_EVALUATION_RUBRIC.md) |
| 조회 대상 전환과 서버 권한 | TanStack Query v5는 결과를 구별하는 조회 변수를 쿼리 키에 포함한다. 기존 직원 웹은 권한 버전과 업무 URL로 캐시를 나누며, 서버는 같은 트랜잭션에서 학원·직원·역할을 설정한다. PostgreSQL 16의 행 보안은 역할·행동별로 조회·수정 행을 제한한다. 본사 조회에도 허용 지점 집합을 적용한다. [조회 키](https://tanstack.com/query/v5/docs/framework/react/guides/query-keys) · [PostgreSQL 16 행 보안](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) · [기존 조회](../../apps/staff-web/src/api.ts) · [기존 서버 경계](../../apps/staff-web/server/school.ts) | 이전 학원의 느린 응답 도중 소속을 바꾼다. 목록·직접 주소·내보내기·집계에서 이전 학생과 총액이 나타나지 않고, 담당권 회수가 진행 중인 작업에도 반영되는지 확인한다. |
| 연락처와 민감 필드 | Dataverse는 행을 볼 수 있는 사람에게도 열별로 마스킹·원문 읽기·수정 권한을 지정한다. 직원 웹과 포털은 담당·가족 관계와 업무 목적에 따라 학생 식별값, 연락처, 상담 본문을 서버 응답부터 제한한다. 기사 명단의 연락처 표기 범위는 해당 학원의 운행 정책으로 정한다. [Dataverse 열 단위 접근](https://learn.microsoft.com/en-us/power-platform/admin/field-level-security) · [기사와 보호자 화면](../development/PHASE5_FIELD_OPERATIONS.md#p5-d--셔틀-신청-일자별-명단승하차위치) | 학원 A의 운영관리자·배정 강사·기사·보호자가 같은 학생을 목록, 패널, 직접 조회와 파일로 연다. 가명 연락처 원문이 허용된 응답에만 포함되는지, 배정과 관계 종료 직후에도 같은 기준이 적용되는지 대조한다. |
| 외부 전달과 실행 이력 | AWS의 transactional outbox는 원본 쓰기와 전달할 사건을 한 트랜잭션에 보존하며, 중복 전달에 대비한 수신 측 처리를 설명한다. 직원 앱의 기존 아웃박스와 명령 식별자를 먼저 대조한다. 학적·돈·재고의 확정 시각, 전달 접수, 공급자 결과를 각각 기록한다. [AWS 패턴과 재전달](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) · [직원 웹 워커](../../apps/staff-web/server/outbox.ts) · 업무 쓰기 무결성 (원본 아카이브: `docs/development/ACADEMY_WRITE_INTEGRITY.md`) | 외부 응답 유실 후 같은 건을 재처리한다. 원장 변경 건수와 수신 결과를 대조하고, 실패 이력으로 원거래·직원·학원·요청을 추적한다. |
| 변경 감사와 장애 추적 | PostgreSQL 트리거는 행·명령별 변경을 같은 트랜잭션에서 처리하고, OpenTelemetry 트레이스는 하나의 요청이 거치는 작업을 시간순으로 연결한다. 성적 정정·재고 반품·환불의 감사에는 원기록·학원·담당·결과를 남긴다. 공급자 응답 지연은 요청 번호로 워커와 연결해 조사한다. [PostgreSQL 트리거](https://www.postgresql.org/docs/16/trigger-definition.html) · [OpenTelemetry 트레이스](https://opentelemetry.io/docs/concepts/signals/traces/) · [현재 감사·로깅 계약](../development/BACKEND_INFRA_GUARDRAILS.md) | 취소된 거래의 변경 감사, 중복 제출의 확정 건수와 기술 오류 기록을 대조한다. 가명 DB를 복원한 뒤 원기록·감사의 연결과 열람자 권한을 확인하고 기술 로그에 토큰·연락처·상담 본문이 남았는지 검사한다. |
| 캠퍼스별 SOP와 인계 | 정상어학원 중등 ACE는 상담·예약, 사전 시험, 분원 시험, 반 배정과 결과 상담을 안내한다. 남광주 ECC는 재원 학원에 온라인 수납 이용 신청 후 결제하고 과거 내역은 따로 조회하도록 안내한다. 각각 입학과 수납에서 관찰한 사례이며, 예약 승인자·환불 결재선·기사 열람 범위는 해당 도입처에서 확인한다. [정상어학원 ACE 입학절차](https://www.gojls.com/academy/admission/ace) · [남광주 ECC 수강료 결제](https://www.ybmecc.com/namgwangju/payment) · [SOP 근거 기록 기준](../development/ACADEMY_SOP_GUARDRAILS.md) | 가명 학원 A와 B에 서로 다른 업무 설정을 두고 직원과 보호자의 시작점·인계 결과를 비교한다. 공개 안내로 확인한 단계, 공급자 지원 기능, 도입처가 결정할 예외를 각 단계 명세에서 확인한다. |

공통 기술 근거의 적용 기준은 저장소가 사용하는 React 19.3.1, TanStack Query 5.108.4, NestJS 12.6.0, PostgreSQL 16이다. 제품 사례는 관찰한 화면·동선을 비교하는 자료다. 새 구성품을 실제 배포에 편입할 때는 고정 버전 파일·이용 조건과 기존 공용 구현을 대조한다. [직원 앱 의존성](../../apps/staff-web/package.json) · [서버 구현 가드레일](../development/BACKEND_INFRA_GUARDRAILS.md) · 후보별 재사용 조건 (원본 아카이브: `docs/research/CRM_ERP_OSS_CANDIDATES.md`)

첫 도입 학원의 운영 검수는 필요한 업무가 준비되는 시점부터 병행한다. 이관·직원/보호자 본인 확인·라이브 결제·실제 월 마감은 각각 도입처의 증거로 판정한다. 보류된 NHN 실연동과 추가 PG, 현장 장비·셔틀 등은 도입 여부와 공급 조건을 먼저 기록한다. 각 기능군에는 개발 검증, 외부 시험, 운영 검수 또는 보류 사유와 재개 조건을 남긴다. 도입처가 보류한 기능에는 제품 개발 상태와 해당 도입처의 미검수 상태를 함께 표시한다. 도입과 보류의 검수 경계 (원본 아카이브: `docs/verification/PHASE1_BOUNDARIES_20261129.md`) · Phase 2 운영 조건 (원본 아카이브: `docs/development/PHASE2_CRM_ACADEMICS.md`)

## 7대 모듈 기능 정의

아래 35개 기능군은 제품의 전체 범위다. 현재 확보한 원본·검증 경계와 승인된 단계별 업무를 나란히 표시한다. 마지막 열의 각 업무를 열면 구현 근거와 검수 장면을 확인할 수 있다. 입학·장학 증빙, 입금 배분, 실사 조정, 총판 대사는 관련 기능군의 보강 항목이다. 완료 여부는 개별 동작의 검수 기록으로 판단한다.

### 1. 플랫폼 코어 및 거버넌스

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 멀티테넌트·지점 계층 | 본사(HQ)·직영/가맹 지점·캠퍼스의 데이터 격리와 허용된 범위의 통합 조회 | 학원 A·B 격리·소속 회수 검증. 본사·가맹 통합 조회는 후속 검수 | [3~6은 각 업무의 지점 귀속·학원 격리](#단계-간-인계와-공통-설계-근거), 7은 본사·가맹 통합 조회 검수 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`) |
| 역할 기반 접근 제어(RBAC) | 원장·부원장·상담실장, 전임·파트 강사, 조교, 기사 등 역할별 메뉴, 개인정보 필드·연락처 마스킹, 조회·수정·내보내기 범위를 제어 | 운영관리 그룹·담당 강사·조교·보호자의 업무별 접근 경계 검증. 세부 필드와 기사는 신규 업무별 확인 | 3~7 [각 업무에서 직원·학생·보호자·기사 역할과 필드·내보내기 권한 검수](#단계-간-인계와-공통-설계-근거) |
| 워크플로 빌더 | 학원이 시작 사건·조건·행동을 조합하고 수동 실행·제안·자동 실행을 선택한다. 수강 확정 후 교재 출고 요청 한 건만 만들거나 담당자가 직접 요청할 수 있다. | 고정 업무의 재시도·실행 이력이 출발점. 직원이 규칙을 편집하는 빌더는 후속 범위 | 6 · 조건·행동 설정, 중복 방지와 실패 재개 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) · 학원별 자동화 후보 (원본 아카이브: `docs/research/ACADEMY_WORKFLOW_AUTOMATION.md`) |
| 외부 API 연동 허브 | 결제선생·토스페이먼츠 등 결제/PG, 알림톡·SMS, CTI, 국세청 증빙, OMR 리더기 연결 | 토스 시험 PG·가명 안내. NHN 실연동과 추가 PG는 보류 | 4 · 채택한 PG·세무/입금 대사 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 5 · [출결 장비·OMR](../development/PHASE5_FIELD_OPERATIONS.md#p5-c--출결-기기와-선택형-omr-입력), 6 · 채널·CTI (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`). 추가 공급자는 보류 결정에 따름 |
| 감사 로그 | 성적 수정·환불액 변경·원생 DB 다운로드의 행위자·시각·대상과 처리 결과 추적 | 학적·상담·수납·학습 등 기존 민감 쓰기의 감사 이력과 복원 검증 | 3~7 · [각 민감 업무의 변경·내보내기·외부 실행을 원기록과 대조](#단계-간-인계와-공통-설계-근거) |

### 2. CRM 입학 파이프라인 및 마케팅

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 옴니채널 리드 수집 | 웹 문의 폼·네이버 예약·카카오톡 채널·전화·설명회에서 문의를 수집하고 중복 후보 확인 | Phase 2의 수동 문의·중복 후보 확인 | 6 · 채널별 접수와 중복·재수신 처리 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |
| 칸반 입학 파이프라인 | 문의 접수 → 레벨테스트 예약 → 응시 → 방문/전화 상담 → 등록 대기 → 등록 완료/보류. 카드를 끌어 단계를 바꾸고 등록 결과를 학적에 연결한다. 전형별 입학·장학 증빙의 제출·보완·확인을 추적한다. | 문의의 보드·인계·학적 전환 검증. 지점별 단계·생략 조건 확인 | 2 검증 · 3에서 예약·응시·상담 단계 연결 회귀 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 3 · 서류 확인과 보완 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`) |
| 레벨테스트 예약·채점 | 시험 시간표에서 예약하고 결과를 입력해 영역별 성적표와 상담 자료 생성 | 문의에 연결한 시험 일정·결과 요약 검증 | 3 · 예약 정원·채점·영역별 결과 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 5 · [채택 시 OMR 장비 검수](../development/PHASE5_FIELD_OPERATIONS.md#p5-c--출결-기기와-선택형-omr-입력) |
| 캠페인·유입 성과 | UTM·전단지 QR·지인 추천별 문의와 실제 등록을 연결해 전환율·광고비 대비 매출(ROAS)·학생 생애가치(LTV) 분석 | 문의·등록 연결이 출발점. 광고비·유입 귀속은 후속 검수 | 6 · 유입·등록 귀속 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`), 7 · 광고비·수익 원장 기반 ROAS/LTV (원본 아카이브: `docs/development/PHASE7_BI_AI.md`) |
| 미등록자 리타겟팅 | 상담 후 미등록한 보호자 대상 특강·입시 정보 캠페인을 예약하고 발송 결과 추적 | 기존 청구 안내의 수신권·결과 이력. 홍보 목적 수신 조건은 별도 확인 | 6 · 대상·수신 조건·예약 발송·도달 결과 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |

### 3. CRM 재원생 유지 및 옴니채널 상담

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 학생·학부모 통합 프로필 | 기본 정보와 보호자·형제자매 관계, 수강·출결·성적·수납·상담 이력을 권한 범위 안에서 한 학생 기준으로 조회 | 학생·보호자 관계, 담당 범위와 학생별 업무 이력 검증 | 3 · 형제 관계와 학적 변동 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 자녀별 열람 경계 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 4~6 · 새로 생긴 원본 이력 연결 |
| 옴니채널 상담 데스크 | CTI 통화 녹취를 음성인식(STT)으로 전사하고 AI로 요약한다. 감정 분석과 채팅을 포함한 상담 타임라인 제공 | 직원 상담 목록·학생 이력·상담 정정 검증 | 6 · 전화·채팅 이력과 녹취 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`), 7 · 전사·요약·감정 분석 평가 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`) |
| 정기 상담 일정 | 초기 적응·정기 상담 도래 대상 추출, 담당 강사 할 일 배정, 연락·완료 이력 연결 | 상담 후속 조치·담당 업무 확인. 정기 상담 도래 조건은 학원별 일정 Q-05 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`)에서 확인 | 3 · 상담 도래·배정·완료 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 6 · 선택한 예약 안내 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |
| AI 이탈 위험 감지 | 결석·지각, 과제 미제출, 점수 하락, 학부모 앱 미열람 등의 신호로 위험도를 추정하고 확인할 학생 표시 | 출결·학습 기록의 관측 범위 확인. 위험 추정 성능은 후속 검수 | 7 · 관측 가능한 신호와 추후 실제 이탈을 대조 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`) |
| 휴원·퇴원·복귀 | 퇴원 사유 코드와 통계, 휴원생 복귀 예정일 알림, 복귀 안내·프로모션 관리 | 기존 수강 효력일·학생 명부. 휴퇴원 사유·복귀 정책 확인 | 3 · 상태·효력일·사유와 복귀 예정 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 6 · 복귀 안내 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`), 7 · 통계 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`) |
| 재원생 재등록·반 변경 | 현재 반에서 다음 달·학기 대상자를 열어 과목별 계속 수강·반 변경·미응답·종료를 처리하고 효력일에 명부·담임·청구 대상으로 인계 | 기존 수강 효력일과 회차 명부가 출발점. 재등록 기간·우선권·확정 조건은 도입처에서 확인 | 3 · 재등록 결정과 명부 인계 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 4 · 다음 달 청구 대조 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 학부모 요청·민원 처리 | 여러 채널의 접점을 사건 번호로 연결하고 담당 이관·조치·보호자 회신·종결·재개를 기록 | 상담 이력과 후속 할 일이 출발점. 사건 단위와 보호자 공개 범위는 후속 검수 | 6 · 접수에서 회신·재개까지 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |

### 4. 학사 및 LMS 연계

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 교육과정·클래스 | 학기·특강 개설, 반 정원, 대기 순번, 공석 알림 | 기존 반·수강 효력일·명부 검증 | 3 · 학기·특강 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`)·정원·대기 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 6 · 공석 알림 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |
| 시간표·배정 | 강사 가용 시간·강의실 수용 인원·학생의 타 과목 일정과 겹치는지 확인하며 시간표 구성 | Phase 3에서 일간·주간 회차 목록, 강사·강의실 중복 배정과 개인 보강 시간 충돌을 가명 검수 | 3 · 강사·학생·강의실 충돌 및 보강 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 5 · [시간 × 호실·강사 격자 전환](../development/PHASE5_FIELD_OPERATIONS.md#일간-수업-시간표의-호실별강사별-보기)과 [시설 예약 대조](../development/PHASE5_FIELD_OPERATIONS.md#p5-b--강의실자습실좌석-배정) |
| 다채널 출결 | 정규·보강 출결 기록, 키오스크 번호·QR/바코드·비콘 입력, 등·하원에 맞춘 보호자 알림 | 기본 출결과 강사 모바일 입력·리포트 반영 검증 | 3 · 보강과 정규 명부 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 5 · [장비 입력](../development/PHASE5_FIELD_OPERATIONS.md#p5-c--출결-기기와-선택형-omr-입력), 6 · 보호자 안내 결과 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |
| 성적·과제·오답 | 일일·주간 테스트 점수, 반 평균·백분위, 과제 제출·완성도, 오답·취약 단원 태그 관리 | 성적 원본·정정과 강사가 기록한 과제 수행 상태 검증 | 3 · 상세 과제·오답·취약 단원과 성적 분포 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`) |
| 학습 리포트 | 출결률·과제 수행도·테스트 추이와 강사 코멘트로 주간·월간 웹/PDF 리포트 생성·발행 | 주간·월간 발행·재발행·회수 검증. 출석률 분모는 도입처 확인 | 2 발행·회수 검증 · 3에서 추가한 과제·평가와 발행본 대조 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`) |

### 5. ERP 수납·청구 및 재무회계

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 수강료 정책 | 월·회차·패키지 과금, 형제·다과목·장학 할인과 이월금(크레딧) 차감을 지원한다. 증빙을 확인해 승인한 장학 금액을 해당 학기의 청구에 반영한다. | 월·회차·패키지, 형제·다과목·장학, 이월금 복원과 중복 발행 방지를 검수했다. 도입처의 할인 조합은 청구 Q-03 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`)에서 확인 | 4 · 할인 조합·적용 순서·크레딧 취소 복원 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 4 · 장학 확인 결과와 감액 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 정기 청구·비대면 수납 | 결제일 청구서·알림톡, 학부모 모바일 결제, 현장 단말기 결제 대사. 미확인 입금을 보존하고 납부자 확인 후 부분 납부·과납을 원 청구에 배분·정정한다. | 수동·선택형 정기 발행, 토스 시험 거래, 가명 단말·은행 대사와 가족 청구 배분을 검수했다. 운영 단말·은행 명세는 도입처에서 대조한다. | 4 · 정기 청구 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`)·단말 대사·운영 PG (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 6 · 예약 안내 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`), 4 · 입금 한 건의 배분과 정정 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 미수금 관리 | 연체 경과일별 알림과 담당자의 미수 목록 관리. 입금의 배분·취소에 따라 청구별 잔액과 안내 대상을 다시 계산한다. | 기준일별 미수와 입금 배분·취소 후 잔액을 대조했다. 경과일별 발송 시점은 도입처가 정한다. | 4 · 미수 잔액·경과일 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 6 · 도입처가 선택한 발송 주기와 재시도 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`), 4 · 배분 후 미수 잔액 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 환불 계산·결재 | 반환 사유·교습기간·경과 교습시간에 맞는 계산 근거, 결재 상신, PG 취소 결과와 원장 대조 | 다개월·묶음 반환 계산, 가명 결재·부분 취소의 재시도와 시험 PG 취소를 검수했다. 실제 결재선은 도입처가 정한다. | 4 · 도입처 결재 흐름과 실제 취소 대사 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 매출·매입 및 세무 | 현금영수증·세금계산서 등 증빙 연동, 카드사별 입금 예정액 대사, 지점·과목 손익을 산출한다. 거래처별 명세·지급액·미지급 잔액과 차이를 조회한다. | 지점·과목 현금 원장, 거래처 미지급·선지급, 시험 현금영수증과 납입증명서 발급본을 검수했다. 운영 가맹점 입금 및 세무 증빙은 도입처에서 대조한다. | 4 · 거래·비용·증빙 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`)과 입금 대사 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 7 · 지점·과목 손익 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`), 4 · 총판 지급·미지급 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 5 · [발주·입고·매입명세 대조](../development/PHASE5_FIELD_OPERATIONS.md#purchase-reconciliation) |
| 학원 운영 장부·점검 자료 | 지점·기준일별 수강생 대장, 직원 명부, 교습비등 영수증 원부, 수입·지출 장부를 조회·출력하고 누락을 원기록과 대조 | 같은 학원의 두 지점에서 기준일별 원본·발급판과 지점 권한을 검수했다. 실제 비치·제출과 서식 적용은 관할청·도입처 점검 대상이다. | 3 · 기준일 수강생 대장 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 4 · 장부·원장 대사와 점검 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |

### 6. ERP 인사·강사 정산 및 시설·재고

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 복합 강사료 정산 | 기본급·매출 비율제(RS)·인당 단가·보강 수당·재등록 인센티브를 계약에 따라 조합하고, 해당 공제를 반영한 명세서 발행 | 가명 계약의 기본액·수납 비율·인당·수당, 승인 근태와 마감 후 조정을 명세로 대조했다. 계약·공제 Q-16 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`) | 4 · 계약별 산식·공제·근태 반영과 실제 월 마감 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 교직원 근태·전자결재 | 출퇴근, 연차·휴가 신청, 지출결의·환불 승인 | 출퇴근 원기록·근태 정정, 휴가·지출 결재와 위임 회수를 검수했다. 근태 수집 방식·결재선은 도입처가 정한다. | 4 · 근태·휴가·지출 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`)·환불 승인 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 교재·교구 재고와 공급망 | 입고·출고·반품, 반 배정 인원에 따른 출고 지시, 안전재고 알림·발주, 교재비 청구를 연동한다. 장부와 기준시각 실측 수량을 대조해 재계수·조정하고, 입고·반품 차이를 매입 담당자에게 넘긴다. | 장학 교재 지급일·수량·담당과 총판 매입·지급 원장이 인계 대상이다. 입출고·반품 수량은 P5에서 실물과 대조한다. | 5 · [입출고·반품·발주와 청구 연결](../development/PHASE5_FIELD_OPERATIONS.md#p5-a--교재-입고-지급반품-안전재고와-발주), 6 · 선택한 자동 출고 요청 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`), 5 · [실사 차이 조정](../development/PHASE5_FIELD_OPERATIONS.md#inventory-count)·[총판 명세 대조](../development/PHASE5_FIELD_OPERATIONS.md#purchase-reconciliation) |
| 시설·셔틀 관제 | 강의실·자습실 예약, 셔틀 노선·정류장, 결석·보강을 반영한 일자별 탑승 명단, 기사 앱 공유와 실시간 차량 위치 | 기존 회차·명부가 출발점. 시설·노선·기기와 기사 배정은 도입처 확인 | 5 · [시설 예약](../development/PHASE5_FIELD_OPERATIONS.md#p5-b--강의실자습실좌석-배정)·[노선·탑승 명단·차량 위치·기사 열람](../development/PHASE5_FIELD_OPERATIONS.md#p5-d--셔틀-신청-일자별-명단승하차위치) |

### 7. 포털 앱 및 경영진 BI

| 기능 | 제공할 동작 | 현재 원본·검증 경계 | 승인된 후속 단계와 범위 |
|---|---|---|---|
| 학부모·학생 모바일 웹앱 | 출결 알림, 성적·리포트 열람, 수강료 결제·납입증명서, 결석 사유 제출, 1:1 상담 신청, 셔틀 위치 조회 | 보호자 자녀별 발행본·수신권 있는 청구·납부 검증 | 3 · 학생 인증·결석/상담 신청 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 4 · 납입증명 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`), 5 · [셔틀 조회](../development/PHASE5_FIELD_OPERATIONS.md#p5-d--셔틀-신청-일자별-명단승하차위치), 6 · 출결 안내 (원본 아카이브: `docs/development/PHASE6_CHANNEL_AUTOMATION.md`) |
| 강사·조교 워크스페이스 | 오늘 수업 브리핑, 모바일 출결·과제 체크, 배정 상담 처리, 본인 정산 예상액 조회를 역할에 맞춰 제공 | 강사 담당 수업·출결·성적·발행된 본인 정산 명세 검증. 확인된 사례에서 조교 상담은 차단 | 3 · 역할별 수업·과제 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`)·상담 배정 (원본 아카이브: `docs/development/PHASE3_ACADEMIC_OPERATIONS.md`), 4 · 계약 기반 예상액과 확정 명세 대조 (원본 아카이브: `docs/development/PHASE4_FINANCE_HR.md`) |
| 경영진 실시간 BI 대시보드 | 신규 문의·등록 전환율·재원생 순증·퇴원율·미수금률, 지점·강사·강의실 평당 매출과 순이익·손익분기점(BEP) 달성률, 재원·이탈 추세 기반 향후 3개월 예상 매출 시뮬레이션 | 기존 상담 지표·월별 수납 리포트·가명 정산. 지점 손익·예측은 후속 검수 | 7 · 지점별 지표 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`)·손익분기점·실적 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`)과 3개월 전망 (원본 아카이브: `docs/development/PHASE7_BI_AI.md`) |

## 도입 전에 확인할 운영 조건

- **지점과 사용자.** 초기 설계에서 학원 간 격리와 한 학원 내 지점 통합 조회를 구별한다. 본사·가맹 조직, 전임·파트 강사·기사 역할은 제품이 수용할 유형이다. 같은 학원 안의 지점 간 관계와 권한은 도입할 때 운영 근거로 정한다. 외부 학원 판매·요금제·프랜차이즈 출시는 미정이다. 직원 구분 (원본 아카이브: `docs/requirements/STAFF_STRUCTURE.md`) · 권한 Q-11 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`)
- **직원과 보호자 동선.** Phase 1의 제품 목표는 직원이 학생·보호자 관계를 관리하고 보호자가 청구 안내에서 결제하는 것이다. 현재 직원 시연에서 이어 개발할 업무와 검수 기준은 [운영 업무의 보완 순서 제안](#운영-업무의-보완-순서-제안)에 있다. Phase 2 로그인 포털에서는 본인·자녀 연결, 공동 보호자의 열람 범위와 관계 해제 후 접근을 시험한다. 담당 강사의 학생 이력, 조교의 상담·비상연락처 제한은 기존 결정을 적용한다. 학생·보호자 Q-06 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`) · 담임의 조회 범위 D-32 (원본 아카이브: `docs/requirements/DECISIONS.md`)
- **청구·환불과 발송.** PG·알림톡 제공사와 대사 기준을 정하고 시험 거래의 성공·실패·재통지를 검증한다. 환불은 해당 시점의 교습비 반환기준과 개별 사례를 대조해 검수 금액을 정한다. 청구 등 정보성 안내는 알림톡 템플릿으로, 미등록자 특강 홍보는 수신 동의와 광고 발송이 가능한 채널을 확인해 설계한다. 외부 서비스 Q-08 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`) · [학원법 시행령 제18조·별표 4](https://www.law.go.kr/lsInfoP.do?lsId=005397) · [카카오 알림톡 심사 가이드](https://kakaobusiness.gitbook.io/main/ad/infotalk/audit)

Phase 1 상세 명세는 가명 학생 한 명의 보호자 연결, 반 배정·출결, 상담, 청구·수납·환불·알림을 따라 작성한다. 각 동작에 직원 웹의 진입점, 권한을 판단하는 업무 API, 원본을 기록하는 모듈과 실패 후 복구 결과를 적는다. 학사·회계 구성품을 고를 때 이 사례로 실제 동작과 필요한 보완량을 대조한다. 기술·공급 조건 Q-15 (원본 아카이브: `docs/requirements/OPEN_QUESTIONS.md`)
