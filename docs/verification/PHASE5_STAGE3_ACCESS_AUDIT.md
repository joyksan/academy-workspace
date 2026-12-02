# Phase 5 · 3단계 접근권한 회귀 감사

대상: 제품 후보 `e524160e` · 2026-12-02 KST · **가명 권한 관문 통과**. 이전 날짜별 관측·보류 기록은 당시 판정이다. 전체 권한 조합의 인증, 운영 승인, 공개 배포가 아니다.

## 재실행과 등록 목록

- 동결 커밋과 가명 테스트 사본의 직원 웹 추적 파일 510개를 바이트로 대조했다. 제품 차이 없음. 루프백에서만 기존 검수 명령을 실행했고 실제 학원·외부 결제·메시징·실기기를 사용하지 않았다.
- 실제 API 등록 목록 (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_INVENTORY.csv`): Nest 등록 279개(GET 141, PUT 113, POST 24, DELETE 1)와 동일 GET에서 자동 생성되는 HEAD 141개, 총 420개. 컨트롤러 선언을 AST로 열거한 뒤 DB 초기화를 통과시키지 않는 로컬 인스턴스의 Fastify 등록 훅과 대조했다. 목록은 경로 등록 증거이며 권한 실행 횟수가 아니다.
- 선언된 가드: SchoolGuard 263, SessionGuard 9, 개별 처리 경로 7. 개별 처리 경로는 로그인·로그아웃·세션 조회, 단건 대납 두 메서드, 결제 공급자 통지 두 형식이다. [로그인](../../apps/staff-web/server/login.ts), [단건 대납](../../apps/staff-web/server/payer-links.ts), [결제 통지](../../apps/staff-web/server/billing.ts)의 자격이 일반 직원 세션과 다르다. 정적 파일·화면 셸, Fastify 요청 훅, 공개 시연의 호스트·조직 제한은 등록 목록 밖에서 [운영 시작점](../../apps/staff-web/server/start.ts)과 [공개 시연 제한](../../apps/staff-web/server/public-demo.ts)으로 확인했다. 화면 셸 접근은 데이터 접근 승인이 아니다.
- 서버 업무·권한 회귀 113개 통과. Phase 3 Chrome 11개 통과. Phase 4 Chrome 첫 묶음: 셔틀 노선 등록 응답 대기 시간 초과 1건, 나머지 15개 통과. 같은 셔틀 시나리오 단독 재실행과 Phase 4 전체 묶음의 순차 재실행(16/16)이 모두 통과했다. 처음 시간 초과의 원인을 권한 결함이나 무해한 불안정으로 확정하지 않는다.

## 확인한 역할·조직·관계

아래는 실행한 기존 검증에 근거한 대표 경계다. 각 파일의 단언이 직접 확인하지 않는 역할·필드·부수 효과까지 통과로 확장하지 않는다. [감사 기준](../development/PHASE5_ACCESS_AUDIT_GATE.md), [OWASP 접근권한 검증 기준](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

| 주체와 경계 | 확인한 서버 동작 | 브라우저 또는 별도 한계 |
|---|---|---|
| 비로그인·일반 직원 / 조직 A·B | [학사 세션](../../apps/staff-web/server/school.test.ts)·[포털](../../apps/staff-web/server/portal.test.ts)에서 세션별 역할, 가명 조직·담당 및 로그아웃·권한 회수. [통합검색·저장 보기](../../apps/staff-web/server/platform.test.ts)에서 분야별 허용 범위 및 비활성 학원 제한 | [워크스페이스](../../apps/staff-web/tests/workspace-tree-browser.mjs), [공개 진입](../../apps/staff-web/tests/access-entry-browser.mjs). 전 경로 비로그인·HEAD 표는 별도 |
| 운영 담당 / 교재·시설·가명 출결 | [교재](../../apps/staff-web/server/textbook-stock.test.ts)의 재고 수불·참조, [시설](../../apps/staff-web/server/lesson-schedule.test.ts)의 조직·배정·원장 보호, [단말](../../apps/staff-web/server/attendance-device.test.ts)의 원 수신 및 명시 승인. 단말 기록은 운영 직원이 입력하는 가명 검수 수단이며 실제 기기 자격은 없다 | 교재 재고·시설 예약·단말 브라우저 동선 통과. 조교의 모든 신규 P5 업무·회수 후 같은 화면을 이 증거로 대체하지 않는다 |
| 담당 강사·조교 / 반·시험·내보내기 | [시험 위임·회수](../../apps/staff-web/server/exam-assignment.test.ts), [입학 증빙](../../apps/staff-web/server/admissions-evidence.test.ts), [상담](../../apps/staff-web/server/consultations.test.ts), [상담 내보내기](../../apps/staff-web/server/desk.test.ts)의 담당과 상태별 범위 | 운영 역할이나 담당 강사에서 내린 결과를 조교 UI에 자동 승계하지 않는다 |
| 기사 / 본인 배정·승하차·최신 위치 | [셔틀](../../apps/staff-web/server/shuttle-dispatch.test.ts)로 운영·기사의 API 분리, 조직 제한, 배정·회수·종료, 승하차 및 최신 위치 제한을 확인. [DB 정책](../../apps/staff-web/server/migrations/0062_shuttle_boarding.sql)이 조직·현재 기사·종료를 대조한다 | 기사 시나리오 통과. 기사 응답에서 운영용 학사 결과·변경 사유를 내리지 않는 것은 해당 응답 조립을 확인했다. 이미 열린 기사 화면의 배정 변경 후 재표시는 별도 |
| 보호자·학생 / 연결 대상·목적·배정 | [포털](../../apps/staff-web/server/portal.test.ts) 및 [학사 신청](../../apps/staff-web/server/academic-requests.test.ts)의 관계·목적·신청자 범위. [좌석 함수](../../apps/staff-web/server/migrations/0055_portal_study_seats.sql), [셔틀 함수](../../apps/staff-web/server/migrations/0064_shuttle_manifest_changes.sql)의 현재 관계 검사 | [포털 브라우저](../../apps/staff-web/tests/portal-browser.mjs)의 자녀 전환, 관계 회수 뒤 좌석·셔틀·납입증명 재접근 차단. 학생·보호자의 모든 조합을 커버하지는 않는다 |
| 대납·결제 공급자 / 제한 자격 | [결제 회귀](../../apps/staff-web/server/billing.test.ts)의 단건 대납, 공급자 서명, 승인·취소·재전송과 원장 변화 | 가명 공급자만. 실제 공급자 자격·알림·배포 설정은 운영 검수 범위 |

## 닫기 전에 필요한 증거

1. 노출된 메서드별 권한표에서 가명 주체·조직/관계와 기대/실제 결과를 연결해야 한다. 현재 경로 등록은 전수, 실행 증거는 대표 경계다. 특히 자동 HEAD의 동일 권한·응답 본문 계약과 조교의 P5 신규 변경/출력 경계를 목록 등록만으로 통과 처리하지 않는다.
2. 이미 열린 기사 화면의 권한 회수 후 재조회와 조교 직접 진입은 기존 API 단언과 별도로 확인해야 한다. 거절 응답만 있는 쓰기 사례는 가명 원장·감사 이벤트가 바뀌지 않았는지도 확인한다.
3. 가명 장비와 셔틀의 **배포 설정**은 로컬 출처 설정으로 제한된다. 운영 환경에서 비활성화되는지 실서비스에 접속하거나 권한 없이 배포해서 확인하지 않는다. 실제 기기·차량 자격은 미구현/미도입이며 검수에 포함하지 않는다. 이들은 실제 계약이 생길 때 별도 관문으로 등록한다.

## 후속 검증 · 2026-12-02 KST

- [가명 접근권한 시나리오](../../apps/staff-web/tests/phase5-access-browser.mjs)가 Chrome에서 통과했다. 운영 담당·조교·비로그인 3종의 **교재 대장, 일정, 단말 수신함, 셔틀 노선** 조회 4종에 GET/HEAD 24개를 대조했다. 각 역할에서 GET과 HEAD 상태가 같았고, HEAD는 본문 없이 `no-store`를 반환했다. 조교의 교재 주소 차단, 출결에서 운영 수신함 미노출, 셔틀에 등록 버튼 미노출도 확인했다.
- 기사 승하차 창이 열린 상태에서 운영 담당이 배정을 정상 회수했다. 기사 화면에서 **브라우저 새로고침 후** 창과 배정 버튼은 사라졌고, 운영 담당 원래 명단의 학생은 남았다. 페이지를 새로고침하지 않은 상태에서 자동 폐쇄되는지와는 별개다.
- 가명 테스트만 추가했다. 제품 소스·마이그레이션·4317·공개 서버는 유지했다. 재현: 동결 제품 빌드가 있는 가명 실행 환경에서 `node scripts/check-school.mjs --phase5-access-browser`.
- 4개 조회 자원 표본은 자동 HEAD 141개 또는 조교 신규 쓰기/내보내기 전체를 대신하지 않는다. 권한 차단 뒤 원장·감사 이벤트의 불변도 각 작업의 명시적 근거로 확인해야 한다. **3단계 최종 관문은 계속 보류**한다.

## 상담 권한 회수 후 업무 기록 보존 · 2026-12-02 KST

- [상담 데스크 가명 회귀](../../apps/staff-web/server/desk.test.ts)의 기존 강사 세션에서 담당을 회수하고 조교로 바꿨다. 태그 요청 및 기간 지정/미지정 Excel 다운로드는 403이었다. 두 다운로드 모두 스프레드시트 응답이나 첨부 헤더를 보내지 않았다.
- 상담 판본·업무 감사·내보내기 이력 3종의 비어 있지 않은 전체 행을 전후 비교했고 모두 동일했다. 접근 거절의 보안 로그가 없어야 한다는 뜻은 아니다. 격리 가명 DB에서 TypeScript 컴파일과 `node scripts/check-school.mjs --suite desk` 9개가 통과했다. 제품 소스·4317은 그대로이며, 다른 조교 쓰기·다른 내보내기·자동 HEAD 전체는 이 증거로 갈음하지 않는다.

## 입학 시험의 채점과 결과 공개 분리 · 2026-12-02 KST

[입학 증빙·시험 회귀](../../apps/staff-web/server/admissions-evidence.test.ts)에서 시험 배정 전 조교의 명부 조회는 403, 배정 후 본인 시험 조회와 점수 기록은 성공했다. 결과 공개는 운영 담당만 성공했다. 시험에 배정된 같은 조교가 현재 판본으로 결과 공개를 요청했을 때는 403이었고, 해당 가명 지원자의 공개 기록 전후 비교에서 변경이 없었다. 지원자에게는 운영 담당이 고른 점수만 표시됐으며 내부 메모는 없고, 공개 철회 뒤에는 결과가 비었다.

| 메서드 및 등록 경로 | 이번에 연결한 관측값 | 이 행이 대신하지 않는 것 |
|---|---|---|
| POST `/api/school/:org/consultations/export` | 가명 A / 강사 권한 회수 후 조교 / 403, 파일 헤더 없음, 업무 기록 동일 | 선택 엑셀·다른 역할·조직의 실행 증거 |
| POST `/api/school/:org/consultations/tags` | 같은 세션 / 403, 상담 판본·업무 감사 동일 | 유형 변경 등 별도 쓰기 경로 |
| PUT `/api/school/:org/exam-access/:id/releases/:inquiry/:command` | 지정 조교 403, 운영 담당 성공, 공개 기록 동일 | 다른 시험·조직·주체의 모든 조합 |
| GET `/api/portal/exam-results/:role` | 가명 지원자 / 선택 점수만 표시, 미연결 계정·철회 뒤 0건 | 학생·보호자 및 HEAD의 직접 실행 증거 |

동결 제품 후보의 격리 사본에서 TypeScript 컴파일 및 `node scripts/check-school.mjs` 전체 113개가 통과했다. 변경은 회귀 시험과 감사 기록에 한정했다. 증거가 없는 경로/역할을 통과 처리하지 않으며, 3단계 최종 관문은 보류한다.

## 거절 뒤 선택 엑셀·현장 업무 기록 보존 · 2026-12-02 KST

| 유지한 가명 권한 계약 | 거절 직후 관측값 |
|---|---|
| 조교의 선택 엑셀 POST | 403, 스프레드시트·첨부 없음, 상담 판본·감사·출력 이력 동일 |
| 비운영 강사 또는 타 학원에서의 교재 수불 PUT | 강사 403, 타 학원에서 해당 보관 위치를 참조할 수 없어 404; 명령별 원장 조회 404, 원·목적지 잔량 동일 |
| 비운영 강사 또는 타 학원에서의 가명 단말 검토 PUT | 강사 403, 타 학원 404; 수업 출결 및 검토 표시를 포함한 단말 수신함 동일 |
| 배정 기사 또는 타 학원에서의 운영용 셔틀 명단 정정 PUT | 기사 403, 타 학원 404; 운영·기사 화면의 데이터 동일. 운영 담당으로 정상 정정하면 양쪽에 반영 |

격리 가명 DB에서 컴파일 및 `--suite desk`(9), `attendance-device`(1), `shuttle-dispatch`(1), `textbook-stock`(1) 통과. 셔틀 첫 비교는 정상 기사 배정 전의 기준값을 잡아 실패했고, 배정 뒤·거절 전으로 기준을 옮긴 재실행이 통과했다. 제품 수정은 없었다. 위 기록·권한 조합 이외를 통과로 확장하지 않는다.

## 포털 본문·문서 조회와 현재 보호자 관계 · 2026-12-02 KST

- [포털 가명 회귀](../../apps/staff-web/server/portal.test.ts)에서 자녀 상세·학습 리포트 PDF·납입증명 PDF 3종을 연결 보호자·비로그인·연결 종료 후 기존 보호자 세션으로 대조했다. GET/HEAD 18개에서 각각 200/401/404로 일치했다. HEAD는 본문 없이 `no-store`였고 거절 시 PDF 유형을 내리지 않았다.
- 격리 가명 DB에서 TypeScript 컴파일과 `node scripts/check-school.mjs --suite portal` 3개 통과. 보호자 조회 표본이며 학생 계정, 다른 포털 경로와 모든 HEAD를 포괄하지 않는다.

## 경로 실행 증거의 범위 · 2026-12-02 KST

등록 목록 (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_INVENTORY.csv`)에 가명 서버 회귀에서 실제 관측한 메서드·경로·상태 코드 집계 (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_OBSERVATIONS.csv`)를 연결했다. 동결 후보와 위 시험 변경으로 전체 113개 재통과. 가명 서버에 응답 관찰 훅을 추가해 등록된 경로 템플릿·메서드·상태만 집계했다. 추가 요청을 넣지 않았고 요청 URL의 실제 인자, 계정, 헤더, 본문은 집계하지 않았다. 총 2,659건이며 등록 목록에 없는 관측 경로는 없었다.

| 메서드 | 이번 서버 회귀에서 관측 | 이번 서버 회귀에서 미관측 |
|---|---:|---:|
| GET | 120/141 | 21 |
| PUT | 108/113 | 5 |
| POST | 22/24 | 2 |
| DELETE | 1/1 | 0 |
| HEAD | 3/141 | 138 |

관측된 254/420행은 라우트가 한 번 이상 실행됐다는 뜻이다. 이 표는 역할·조직별 권한 합격률이 아니며, 별도 Chrome 실행은 집계하지 않았다. 예를 들어 앞에서 확인한 브라우저 HEAD 4개가 이번 서버 표에서 미관측이어도 기존 증거가 없어지는 것은 아니다. 다음 증거는 등록 목록과 관측 목록의 차집합부터 연결하고, 실행됐지만 역할·대상·실패 후 기록 근거가 없는 경우도 계속 구분한다. **최종 관문은 보류한다.**

## 브라우저 증거 합산 · 2026-12-02 KST

가명 Chrome Phase 3(11/11), Phase 4(15/16, 교재 발주 상태 표시 대기 시간 초과), 교재 단독 재실행(1/1), Phase 5 권한(1/1)의 등록 경로 관측치를 같은 CSV의 `browser_status_counts`에 합쳤다. Phase 4 처음 실행의 관측은 실제 응답으로만 남기며 시나리오 통과를 뜻하지 않는다. 교재 단독 재실행은 통과했지만 처음 시간 초과의 원인은 확인하지 못했다.

- 서버·브라우저 중 한 번 이상 응답을 관측한 것은 **277/420행**(GET 135, HEAD 7, PUT 112, POST 22, DELETE 1). 이 중 23행은 브라우저에서만 관측했다.
- 미관측은 HEAD 134행과 그 외 9행이다. 후자 중 7행은 별도 시안 세션, 2행은 직원 학습의 학생별 항목·리포트 접근 설정 조회다. 별도 시안 세션 여부는 적용 제외나 권한 통과 판정이 아니다.
- 다음은 직원 학습 조회 두 경로, 시안 경로의 배포 노출·스코프 분류, HEAD와 역할·조직별 기대/실제 연결이다. 관측률과 별도로 최종 권한 관문은 **보류**한다.

## 학생별 학습 이력과 리포트 권한 표시 · 2026-12-02 KST

| 메서드/등록 경로 | 가명 회귀 결과 |
|---|---|
| GET/HEAD `/api/school/:org/learning/students/:student/items` | 담당 강사에게 해당 가명 학생의 평가 반환. 담당을 모두 회수하자 같은 세션의 두 요청은 404, 운영 담당은 계속 조회 가능. 강사에게 소속이 없는 다른 학원의 GET은 403. HEAD는 성공과 거절 모두 본문 없이 `no-store` |
| GET/HEAD `/api/school/:org/learning/students/:student/report-access` | 학원 내 운영 담당과 별도 읽기권 부여 전 강사의 표시는 `false`, 부여 후 담당 강사는 `true`이며 리포트는 읽되 회수 조작은 못함. 타 학원 GET은 403. 부여 후 HEAD 200, 본문 없음과 `no-store` |

TypeScript 컴파일 및 [가명 학습 회귀](../../apps/staff-web/server/learning.test.ts) `--suite learning` 4개 통과. 첫 시험은 한 반의 배정만 종료한 상태를 학생의 전체 담당 회수로 가정했고, 가명 강사의 활성 배정을 모두 회수한 뒤 검증하고 원래 배정만 복원했다. CSV는 앞선 집계의 원본이므로 이번 네 메서드/경로는 이 항목에서 보충한다.

별도 시안 경로 7개는 [시안 전용 세션 가드](../../apps/staff-web/server/api.ts)로 일반 직원 로그인과 구별된다. 후보의 [기동 코드](../../apps/staff-web/server/start.ts)는 공개 시연 모드일 때 [허용 경로 제한](../../apps/staff-web/server/public-demo.ts)을 붙이며, 그 코드상 `/api/w/*`와 `/api/session/org`는 허용 목록 밖이다. 실제 배포 상태 또는 일반 로컬 모드의 권한을 이 정적 대조로 갈음하지 않는다. **3단계 최종 관문은 계속 보류**한다.

## 별도 시안의 로컬 세션과 공개 시연 경계 · 2026-12-02 KST

- 격리 가명 DB에서 기존 [시안 API 회귀](../../apps/staff-web/server/api.test.ts) 5개 통과. 시안 조직 전환, 목록·검색·감사·원본과 공지 읽음·시안 조작을 별도 세션으로 다뤘고, 해당 시험에서 조직/공유 범위, 권한 회수와 읽음 재시도·이력을 확인했다.
- [포털 회귀](../../apps/staff-web/server/portal.test.ts) 3개 통과. 공개 모드와 같은 경로 제한을 붙인 가명 인스턴스에서 시안 API 7개(조회 4, 변경 3)는 404였다. 시안 조회 네 HEAD도 404에 본문이 없었다. 포털 입구는 200, 비로그인 자녀 API 401도 유지했다. 실제 배포 또는 외부 접속 시험은 아니다.
- 두 시험은 TypeScript 컴파일 후 `node scripts/check-school.mjs --suite api` 및 `--suite portal`로 실행했다. 앞선 관측 CSV의 남은 일반 메서드 9행은 학습 2개 및 이번 시안 7개로 개별 증거를 보충했다. HEAD 전체와 경로별 필수 역할·대상 검증까지 완료했다는 뜻은 아니다.

## 자동 HEAD의 가드 분류와 세션 예외 · 2026-12-02 KST

등록 목록 (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_INVENTORY.csv`)의 HEAD 141행은 모두 Fastify가 GET 등록 옵션에서 생성한다. 동결 사본의 Fastify 5.12.8 소스에서 GET 핸들러 옵션을 재사용하고 HEAD 응답용 처리기를 붙이는 것을 대조했다. 요청 메서드는 HEAD로 남으므로 GET과 가드·핸들러를 공유해도 결과가 항상 같지는 않다.

| 선언 경계 | HEAD 경로 수 | 소스 대조와 신규 가명 증거 |
|---|---:|---|
| [SchoolGuard](../../apps/staff-web/server/school.ts) | 135 | HEAD에서도 직원 또는 해당 기능의 세션을 확인하고 GET 핸들러의 업무 조건을 거친다. 가드 자체는 GET과 달리 HEAD에도 출처 검사를 적용한다. 직원 학적 한 경로에서 담당 강사 성공, 비로그인 401, 같은 학원 미담당 404, 타 학원 미소속 403, 타 학원 소속 운영 담당 성공을 GET과 대조했다. |
| [SessionGuard](../../apps/staff-web/server/api.ts) | 5 | 일반 로컬 시안의 비로그인 HEAD 세션 조회는 401이고 쿠키를 발급하지 않는다. 비로그인 GET은 200으로 시안 세션을 만든다. 기존 세션으로 조회하면 HEAD 200, 소속 학원 시안 목록은 200, 비소속 학원은 403이다. |
| [LoginController 자체 처리](../../apps/staff-web/server/login.ts) | 1 | 직원 세션 확인은 비로그인·담당 강사 모두 GET/HEAD 200이다. 비로그인 GET은 세션 없음으로 반환하며, 보호된 학적 조회 승인과는 별개다. |

신규 HEAD 11건 모두 본문 0바이트 및 `private, no-store`. TypeScript 컴파일 후 격리 가명 DB에서 [시안](../../apps/staff-web/server/api.test.ts) 6개와 [학사](../../apps/staff-web/server/school.test.ts) 9개 통과. 역사 관측 CSV를 수정하지 않았다. 그 CSV와 후속 표본의 HEAD 경로 합집합은 17/141이며, 분류 141개는 직접 검증 141개 또는 역할·관계별 전수 통과가 아니다. 남은 필수 권한 조합은 업무 기능별 소스·표준 회귀 근거에 연결한다. 제품·4317·배포는 변경하지 않았다.

## 학생 본인 연결과 리포트 철회 후 조회 · 2026-12-02 KST

[학사 신청 회귀](../../apps/staff-web/server/academic-requests.test.ts)에서 가명 학생이 본인 연결로 받은 학사 신청 목록·발행 리포트·PDF를 표준 GET/HEAD로 대조했다. 학생 PDF는 발행 때 200 및 PDF 유형, 비로그인 401, 운영 담당이 발행을 철회한 뒤 같은 학생 세션에서 404 및 PDF 유형 없음이다. 학사 신청 목록의 HEAD는 학생 본인 연결이 유효할 때 200, 연결을 회수한 뒤 404이며, 보호자는 연결 효력 종료 후 404였다. HEAD 7건은 모두 본문 0바이트 및 `private, no-store`.

동결 제품의 격리 사본에서 TypeScript 컴파일 및 `node scripts/check-school.mjs --suite academic-requests` 1개 통과. 이 시험에서 직접 관측한 신규 HEAD 템플릿은 3개로, 역사 CSV 이후 누적 표본을 포함하면 20/141이다. 운영자·학생·보호자 표본이며 모든 대상/역할 조합 또는 브라우저 검증으로 확장하지 않는다. 제품·4317·배포는 변경하지 않았다.

## 셔틀 기사 배정·보호자 열람 회수와 HEAD · 2026-12-02 KST

[셔틀 회귀](../../apps/staff-web/server/shuttle-dispatch.test.ts)에서 가명 기사의 배정 회차 조회와 가명 보호자의 자녀 셔틀 조회 HEAD는 유효할 때 200, 같은 세션에서 배정·열람권 회수 직후 각각 404였다. 비로그인 보호자 경로는 401. HEAD 5건 모두 본문 없음 및 `private, no-store`. 이 시험의 GET은 회차 명단 및 최신 위치를 정상 권한에만 제공하고, 회수 뒤 제공하지 않는 것도 확인한다. 기사 목록의 HEAD나 실제 기사·보호자 단말을 뜻하지 않는다.

동결 제품의 격리 사본에서 직전까지의 기본 서버 회귀 **114/114** 통과. 별도 시안은 기본 묶음 밖이므로 `--suite api` 6/6을 별도 기록한다. 이번 변경 후에는 TypeScript 컴파일과 `--suite shuttle-dispatch` 1/1을 다시 통과했다. HEAD 직접 관측 템플릿 누적 22/141이며, 제품·4317·배포는 그대로다. 다음은 P5 변경 경로별 역할·관계·조작 증거표를 작성해 표본의 빈칸을 좁히고, 배포 전 반드시 확인해야 할 경계를 판정한다.

## P5 변경 영역의 권한 증거와 남은 범위 · 2026-12-02 KST

아래는 P5 핵심 컨트롤러 6개의 부분표다. 등록·관측 CSV (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_OBSERVATIONS.csv`)를 메서드·경로로 조인하면 일반 경로 68/68, HEAD 4/28에 응답 기록이 있다. 위 셔틀 후속 HEAD 두 템플릿까지 포함하면 이 부분표의 HEAD는 6/28이다. 단순 응답 관측과 표준 역할·대상 계약을 입증한 시험은 별도로 읽는다. 공격 재현이나 실제 운영 데이터 시험은 포함하지 않았다.

| 영역 | 일반/HEAD 등록 | 정책·직접 증거 | 추가로 확인할 필수 경계 |
|---|---:|---|---|
| 교재 재고 | 27/12 | [코드](../../apps/staff-web/server/textbook-stock.ts)의 운영 담당·학원 스코프. [서버](../../apps/staff-web/server/textbook-stock.test.ts)에서 발주 조회·서지 정정·반품 회수 등의 강사/학원 제한, 교재 수불 거절 직후 원장과 잔량 동일. [브라우저](../../apps/staff-web/tests/phase5-access-browser.mjs)의 조교 진입 및 대장 GET/HEAD 차단 | 조교의 승인·명세 대조·반품 회수를 접점별로 분리하고, 중요한 변경 거절 후 원장·업무 상태를 명시적으로 확인 |
| 시간표·시설 | 20/6 | [코드](../../apps/staff-web/server/lesson-schedule.ts)의 운영 담당·학원 스코프. [서버](../../apps/staff-web/server/lesson-schedule.test.ts)에서 강사의 편성·실명 정정·좌석·휴실 권한 제한, 타 학원 호실 및 세션 소속 회수. 조교의 편성판 읽기 GET/HEAD 차단 | 조교의 좌석·기간 취소·정원 정정 직접 동작 및 거절 후 기존 배정 기록 보존을 구분 |
| 포털 좌석 | 1/1 | [코드와 DB 연결](../../apps/staff-web/server/portal-study-seats.ts)의 본인 또는 목적별 보호자 권한. [학생 UI·조회](../../apps/staff-web/tests/academic-requests-browser.mjs), [보호자 UI·조회](../../apps/staff-web/tests/portal-browser.mjs)에서 가명 배정, 관계 회수, 내부 메모 비노출을 각 해당 범위에서 확인 | 같은 조건의 HEAD와 타 학원 동명 학생 비교를 별도 기록 |
| 가명 단말 | 5/2 | [코드](../../apps/staff-web/server/attendance-device.ts)의 로컬 조건 및 운영자 경계. [서버](../../apps/staff-web/server/attendance-device.test.ts)에서 강사 등록/수신함/검토와 타 학원 참조 차단, 검토 거절 후 출결·수신함 원본 동일. 조교는 입구 숨김 및 수신함 GET/HEAD 거절 | 조교 등록·수신·검토의 변경 경계와 관련 회차 읽기를 나누고 정상 가명 데이터만 사용. 실기기·실제 자격은 범위 밖 |
| 셔틀 직원·기사 | 14/6 | [코드](../../apps/staff-web/server/shuttle-dispatch.ts)에서 운영 담당과 현재 배정 기사를 분리. [서버](../../apps/staff-web/server/shuttle-dispatch.test.ts)에서 기사 정정 차단과 명단 보존, 배정 회수 후 상세 GET/HEAD 거절. [브라우저](../../apps/staff-web/tests/phase5-access-browser.mjs)에서 조교 운영 버튼 미노출과 기사 새로고침 후 배정 미표시 | 조교 운영 변경·기사 목록 HEAD 및 타 학원 동일 식별자에 대한 증거를 상세와 분리 |
| 셔틀 보호자 | 1/1 | [코드](../../apps/staff-web/server/shuttle-portal.ts)의 로컬 조건 및 현재 보호자 관계. [서버](../../apps/staff-web/server/shuttle-dispatch.test.ts)에서 비연결/타 학원 GET 거절, 권한 회수 뒤 GET/HEAD 404 및 최신 위치의 가명 상태 구분 | 현 증거는 가명 보호자 조회이며 실제 위치·운행 또는 공개 서버를 보증하지 않음 |

공용 검색, 대납 링크, 승인·접수, 발행 문서와 나머지 직원·포털 경로는 이 부분표 밖이며 등록 목록 (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_INVENTORY.csv`) 및 앞선 증거를 사용해 별도 대조한다. 이번 추가는 증거 색인과 공백 판정으로, 새 실행이나 새 통과 판정은 없다. **3단계·배포 관문 보류**.

## 가명 단말의 조교·운영 업무 분리 · 2026-12-02 KST

[가명 단말 서버 회귀](../../apps/staff-web/server/attendance-device.test.ts)에 학원 A의 조교를 별도로 추가했다. 조교가 정상 직원 세션으로 단말 등록·이벤트 수신·관련 회차 읽기·검토를 요청했을 때 각각 403이었다. 등록 거절 때 가명 단말 행은 없고, 수신·검토 거절 이후 운영자 수신함과 해당 회차 출결은 직전과 동일했다. 같은 가명 자료에 대한 운영 담당의 등록·수신·회차 읽기·검토는 성공했다. 앞서 확인한 조교 수신함 GET/HEAD 차단과 합쳐 읽되, 없는 장치나 실제 하드웨어 자격의 검증은 아니다. TypeScript 컴파일 및 `--suite attendance-device` 1/1. 제품·4317·배포 변경 없음.

## 교재 발주·거래명세·반품 회수의 조교 경계 · 2026-12-02 KST

[교재 서버 회귀](../../apps/staff-web/server/textbook-stock.test.ts)에서 가명 조교의 발주 승인, 거래명세 조회·대조 등록, 공급사 거절 반품 회수는 각각 403이었다. 각 거절 직후 운영 담당 조회로 발주 원본·입고 예정 수량, 명세 연결·공급사 장부, 반품 상태·공급사 명세·재고 잔량이 직전과 같은지 확인했다. 동일한 승인·대조·회수 요청은 운영 담당으로 성공했다. 서버 타입 검사와 격리 가명 `--suite textbook-stock` 1/1. [P5 접근권한 관문](../development/PHASE5_ACCESS_AUDIT_GATE.md)의 주체·대상·동작과 거절 직후 상태 대조를 적용한 표본이며, 제품 코드·4317·공개 환경은 변경하지 않았다.

## 시설 좌석·기간 취소·정원 정정의 조교 경계 · 2026-12-02 KST

[시설 서버 회귀](../../apps/staff-web/server/lesson-schedule.test.ts)에서 같은 학원 조교의 일일 좌석 배정·기간 배정 취소·예약 정원 정정은 모두 403이었다. 각 요청 직후 운영 담당 조회로 당일 배정, 기간 양일의 배정 상태, 정원과 변경 이력이 각각 그대로임을 확인했다. 같은 요청은 운영 담당으로 성공했고, 기간 취소 2건 반영과 정정된 정원 28명을 검증했다. TypeScript와 격리 가명 `--suite lesson-schedule` 4/4. [P5 접근권한 관문](../development/PHASE5_ACCESS_AUDIT_GATE.md)의 업무 원본과 역할을 나눈 서버 표본이며, 포털 동명이인 및 브라우저 결과로 확대하지 않는다. 제품 코드·4317·공개 환경은 변경하지 않았다.

## 셔틀 조교 운영 변경과 기사 목록 · 2026-12-02 KST

[셔틀 서버 회귀](../../apps/staff-web/server/shuttle-dispatch.test.ts)에서 조교의 기사 배정·명단 정정은 각각 403, 거절 뒤 운영 목록과 당시 명단은 불변이었다. 운영 담당의 같은 요청은 성공했다. 기사 목록은 배정 중 해당 회차만 반환하고 배정을 회수한 같은 세션에서는 GET 200·빈 목록(상세는 404)이었다. 미배정 조교 역시 GET 200·빈 목록, 비로그인 목록 HEAD는 401이었다. 목록 HEAD는 로그인·관계 변화 조건에서 본문 없음 및 no-store를 확인했으므로 빈 목록 판정은 GET에만 귀속한다. 신규 HEAD 템플릿을 합치면 전체 직접 관측 23/141, P5 부분표 7/28이다. 타 학원 동명 노선 시험은 이번 범위가 아니다. [P5 접근권한 관문](../development/PHASE5_ACCESS_AUDIT_GATE.md)에 따라 서버 타입 검사와 격리 가명 `--suite shuttle-dispatch` 1/1. 제품·4317·공개 환경 변경 없음.

## 포털 자습 좌석의 두 학원·관계 종료 · 2026-12-02 KST

[포털 서버 회귀](../../apps/staff-web/server/academic-requests.test.ts)에서 가명 학원 A/B에 이름과 식별자가 같은 학생을 두고 각기 다른 호실·좌석을 운영 세션에서 실제 배정했다. A 학생·보호자 세션에는 A 좌석과 공개 필드만 GET으로 반환됐다. B 동명 학생과 A 미연결 학생은 GET/HEAD 404, 비로그인은 401, A 학생 연결 회수와 보호자 관계 효력 종료 후 같은 세션은 GET/HEAD 404였다. HEAD 9건은 본문 없음 및 no-store였다. [포털 좌석 조회 함수](../../apps/staff-web/server/migrations/0055_portal_study_seats.sql)의 현재 연결과 학원·학생 키를 [P5 접근권한 관문](../development/PHASE5_ACCESS_AUDIT_GATE.md)에 따라 대조했다. 서버 타입 검사와 격리 가명 `--suite academic-requests` 1/1. 신규 HEAD 템플릿 포함 전체 직접 관측 24/141, P5 부분표 8/28. 실사용자·공개 환경 시험이 아니며 제품과 4317은 변경하지 않았다.

## 공용 검색의 역할·현재 담당 · 2026-12-02 KST

[공용 검색 회귀](../../apps/staff-web/server/platform.test.ts)에서 반을 배정한 가명 조교도 학생·상담·수납 검색 결과가 비었다. 이는 [검색 핸들러](../../apps/staff-web/server/platform-features.ts)와 [학생 명부의 운영/담당 강사 조건](../../apps/staff-web/server/school.ts)의 현행 정책이다. 같은 세션을 담당 강사로 바꾸면 학생 결과가 생기고, 담당 회수 뒤 결과가 다시 비었다. 운영 담당 조회는 유지했다. HEAD 네 건은 소속 A 200·비소속 B 403·비로그인 401·담당 회수 후 200으로 본문과 캐시 제한을 확인했다. 빈 데이터 검증은 GET으로만 판정한다. 조교도 명부를 검색해야 한다는 정책은 이 감사에서 추가하지 않는다. 최초 가명 시험의 두 실패는 인증 연결 스키마와 조교를 담당 강사와 같다고 본 가정을 정정했다.

서버 전체 기본 회귀는 이 검색 시험을 추가하기 전까지 26회 실행·114/114 통과했고, 검색 추가 후 타입 검사와 격리 `--suite platform` 10/10을 별도 통과했다. 자동 HEAD의 직접 관측 템플릿은 25/141, 일반 등록 279개는 앞선 응답 관측과 보충을 합쳐 279/279다. 역할·조직별 승인으로 보지 않으며, 공용 결제와 나머지 민감 조작을 별도 증거에 연결할 때까지 관문은 보류한다. 제품·4317·공개 환경은 바꾸지 않았다.

## 입학·장학 증빙 첨부의 현재 접근권 · 2026-12-02 KST

[증빙 회귀](../../apps/staff-web/server/admissions-evidence.test.ts)에서 가명 담당자와 연결 보호자의 첨부 HEAD는 200 및 적합한 첨부/미리보기 헤더였다. 미담당 재무 403, 미연결 계정 404, 비로그인 401, 파일 열람 권한 또는 보호자 관계 효력 종료 후 동일 세션 404였다. 일곱 HEAD의 본문은 비어 있고 no-store를 유지했으며, 거절 응답에는 Content-Disposition이 없었다. [직원·포털의 개별 접근 판단](../../apps/staff-web/server/admissions-evidence.ts)과 [공용 파일 응답](../../apps/staff-web/server/evidence-records.ts)을 따로 대조했다. 신규 HEAD 두 템플릿을 포함해 전체 직접 관측 27/141. 서버 타입 검사와 격리 가명 `--suite admissions-evidence` 1/1 통과. 새 첨부 HEAD를 추가하기 직전 검색을 포함한 기본 서버 회귀는 26회·115/115였다. 실제 첨부, 실서버, 모든 파일 엔드포인트를 검증했다는 뜻은 아니다.

## 대납 링크 관리와 가명 결제 계약 · 2026-12-02 KST

[결제 서버 회귀](../../apps/staff-web/server/billing.test.ts)에서 현 청구 링크 관리 HEAD는 운영 담당 200·강사 403·비로그인 401·같은 운영 담당의 다른 학원 범위 404이며 본문 없음과 no-store였다. 정상 입력으로 링크를 발행하려던 강사는 403이고 전후 링크 상태가 같았다. 운영은 이후 같은 청구에서 발행·회수에 성공했다. [직원의 청구 링크 관리](../../apps/staff-web/server/payer-links.ts)와 공개 대납의 단건 토큰 자격은 다른 경계다. 기존 회귀에서 토큰 교체·철회·만료·보호자 납부 목적 회수와 결제 통지의 서명·장부 멱등성을 별도 검증했다. 타입 검사 및 격리 가명 `--suite billing` 19/19 통과. 신규 HEAD 템플릿 포함 28/141이며, 실제 결제 또는 운영 통지의 증거는 아니다.

## 공용 경계의 감사 색인과 최종 판정 조건 · 2026-12-02 KST

실제 등록 CSV (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_INVENTORY.csv`)의 **45개 컨트롤러 / 일반 279 / 자동 HEAD 141**를 중복 없이 업무 영역에 모았다. 일반 API 279개 응답 관측과 HEAD 28개 직접 관측은 합산 관측 범위다. 표의 링크는 기존 시험에서 근거를 찾는 색인이며, 이 표의 어떤 행도 역할별 전수 합격을 뜻하지 않는다.

| 업무 영역 | 컨트롤러 / 일반 / HEAD | 기존 서버 시험 | 갈라서 판단할 자격·범위 | 남은 판정 작업 |
|---|---:|---|---|---|
| 세션·시안·직원 학적·공용 검색 | 5 / 26 / 15 | [api](../../apps/staff-web/server/api.test.ts), [school](../../apps/staff-web/server/school.test.ts), [platform](../../apps/staff-web/server/platform.test.ts) | 공용 세션 가드·학적·조직·검색. 시안의 공개 설정 제한은 로컬 가명 설정으로만 검증 | 직원 계정 정지 후 영역별 캐시·직접 진입 증거를 표에 연결 |
| 학생 명부·수강·상담·업무 기록 | 6 / 38 / 19 | [student-register](../../apps/staff-web/server/student-register.test.ts), [enrollment-operations](../../apps/staff-web/server/enrollment-operations.test.ts), [consultations](../../apps/staff-web/server/consultations.test.ts), [desk](../../apps/staff-web/server/desk.test.ts), [phase2-chain](../../apps/staff-web/server/phase2-chain.test.ts) | 담당 학생·운영 관리와 상담의 조교·출력 거절 | 명부 변경·승인·업무 기록의 역할별 대상/판본 근거 분리 |
| 청구·수납·납입증명 | 7 / 20 / 6 | [billing](../../apps/staff-web/server/billing.test.ts), [billing-notices](../../apps/staff-web/server/billing-notices.test.ts), [portal](../../apps/staff-web/server/portal.test.ts), [bank-reconciliation](../../apps/staff-web/server/bank-reconciliation.test.ts) | 직원 청구 / 공개 단건 대납 / 결제 통지를 별개 자격으로 분리; 시험 어댑터 및 가명 원장 | 통지·입금 대사·납입증명 승인/출력의 민감 조작과 동일 후보 화면 증거 연결; 실제 공급자 별도 |
| 학습·리포트·학사 신청 | 7 / 38 / 26 | [learning](../../apps/staff-web/server/learning.test.ts), [learning-evidence](../../apps/staff-web/server/learning-evidence.test.ts), [academic-requests](../../apps/staff-web/server/academic-requests.test.ts), [makeup](../../apps/staff-web/server/makeup.test.ts), [class-waitlist](../../apps/staff-web/server/class-waitlist.test.ts) | 담당 반·별도 리포트 권한·학습 목적·학생 계정 연결 | 업무별 접수/승인/철회와 공개/이력 응답을 역할·경로별로 추적 |
| 입학·증빙·시험 | 6 / 34 / 19 | [admissions](../../apps/staff-web/server/admissions.test.ts), [level-tests](../../apps/staff-web/server/level-tests.test.ts), [admissions-evidence](../../apps/staff-web/server/admissions-evidence.test.ts), [exam-assignment](../../apps/staff-web/server/exam-assignment.test.ts) | 수탁 증빙, 연결 보호자, 공개 판본과 시험 위임·채점·운영 승인 분리 | 미연결/철회와 승인·이관·보관 종료에서 읽기와 쓰기 증거 분리 |
| 포털 계정과 대상 전환 | 3 / 9 / 7 | [portal](../../apps/staff-web/server/portal.test.ts), [phase2-chain](../../apps/staff-web/server/phase2-chain.test.ts) | 목적별 자녀 조회와 계정 연결, 교직원 별도 포털 읽기 | 보호자 다자녀 전환·계정 해제 및 직접 파일 링크의 현재 시점 증거를 경로별 연결 |
| 재무 장부·정산·인사 | 5 / 46 / 21 | [supplier-accounts](../../apps/staff-web/server/supplier-accounts.test.ts), [settlement](../../apps/staff-web/server/settlement.test.ts), [personnel](../../apps/staff-web/server/personnel.test.ts), [rate-policy](../../apps/staff-web/server/rate-policy.test.ts), [operating-registers](../../apps/staff-web/server/operating-registers.test.ts), [phase4-month](../../apps/staff-web/server/phase4-month.test.ts) | 운영 장부와 본인 명세·신청에서 소유·검토·정정·판본 분리 | 조교·강사의 인사 첨부·급여·월 마감 직접 요청과 거절 전후 원장 표본 우선 |
| P5 현장 운영 | 6 / 68 / 28 | [textbook-stock](../../apps/staff-web/server/textbook-stock.test.ts), [lesson-schedule](../../apps/staff-web/server/lesson-schedule.test.ts), [academic-requests](../../apps/staff-web/server/academic-requests.test.ts), [attendance-device](../../apps/staff-web/server/attendance-device.test.ts), [shuttle-dispatch](../../apps/staff-web/server/shuttle-dispatch.test.ts) | 조교 변경 거절, 현재 기사·학생·보호자 관계, 좌석의 동명·동일 ID 가명 조직 비교 | 정확한 역할 표본은 상세 보고서의 후속 절 참조. 목록/상세·실행/소스·가명/운영을 구별 |

최종 판정에서는 각 민감한 조작과 파일/리포트의 요구된 주체·조직·현재 관계를 직접 단언에 연결한다. 공용 가드가 동일해도 해당 업무의 대상 검사·응답 필드·부수 효과를 생략할 수 없다. 반대로 직원에 적용될 수 없는 공개 대납·공급자 통지는 일반 직원 역할과의 모든 조합을 강제로 요구하지 않고 별도 자격의 근거를 기록한다. 미확인 조합을 색인 링크만으로 통과하지 않는다. **현재 3단계 보류, 공개 배포 없음.**

## 인사 첨부·본인 정산·운영 마감 · 2026-12-02 KST

[인사·정산 가명 회귀](../../apps/staff-web/server/personnel.test.ts)에서 비용 증빙 HEAD는 신청자·운영 담당 200, 다른 강사와 타 학원 범위 404, 비로그인 401이었다. 본인 정산 HEAD는 200, 다른 강사의 운영 기간 조회는 403. HEAD의 본문은 없고 no-store였으며, 거절에는 첨부 헤더가 없었다. 다른 강사의 정상 형식 월 마감 요청은 403이었고 운영 담당이 본 정산 판본·내역은 직전과 동일했다. 그 뒤 운영 담당의 같은 마감은 성공했다. [인사 조회](../../apps/staff-web/server/personnel.ts)와 [정산](../../apps/staff-web/server/settlements.ts)을 대조했다. 타입 검사·격리 가명 `--suite personnel` 1/1. 자동 HEAD 직접 관측 템플릿은 누적 31/141이며 실제 급여나 사용자 첨부를 사용하지 않았다.

## 학사 신청 처리·학생 연결과 조교의 인사·정산 경계 · 2026-12-02 KST

- [학사 신청 회귀](../../apps/staff-web/server/academic-requests.test.ts): 강사·조교는 처리 이력 GET/HEAD, 신청 처리, 학생 포털 연결 해제를 각각 403으로 거절당했다. 운영 담당 재조회에서 신청 목록·이력·학생 연결이 직전과 동일했다. 운영 담당의 같은 신청 처리와 이후 학생 연결 해제는 성공했다. 이력 HEAD는 운영 담당 성공과 두 거절 모두 본문 없이 `private, no-store`.
- [인사 회귀](../../apps/staff-web/server/personnel.test.ts): 조교의 다른 직원 비용 증빙 GET/HEAD와 결재는 404, 본인 정산 및 운영 정산 GET/HEAD와 월 마감은 403이었다. 비용 신청·승인 행과 정산 미리보기 상태를 운영 담당 조회로 대조했고, 정상 결재·마감은 이어서 성공했다.
- TypeScript 검사와 격리 가명 DB의 `academic-requests`·`personnel` 각 1/1 통과. 학사 이력의 신규 HEAD를 포함해 직접 관측은 32/141; 인사 HEAD 세 경로는 기존 템플릿의 새 역할 표본이다. [종료 관문](../development/PHASE5_ACCESS_AUDIT_GATE.md)의 주체·대상·조작 및 거절 전후 대조를 적용했으며, 두 영역 전체나 운영 환경의 통과를 뜻하지 않는다. 제품·4317·공개 배포 변경 없음.

## 청구 안내·입금 대사·납입증명 권한 · 2026-12-02 KST

- [청구 안내](../../apps/staff-web/server/billing-notices.test.ts): 안내 HEAD는 운영 200, 강사 403, 비로그인 401, 타 조직 404. 본문 없음과 no-store를 확인했다. 거절 뒤 발송 이력과 가명 발송 행은 비어 있었다. 정상 가명 발송 및 결과 조회는 후속 시험에서 성공했다.
- [입금 대사](../../apps/staff-web/server/bank-reconciliation.test.ts): 대사판 HEAD는 운영 200, 강사 403, 비로그인 401. 본문 없음과 no-store를 확인했다. 강사의 정상 형식 배분과 권한을 잃은 대리인의 환불 결정 거절 뒤 운영 대사판은 동일했고, 운영자의 정상 배분·결정은 성공했다.
- [납입증명](../../apps/staff-web/server/portal.test.ts): 납부 자격이 없는 공동 보호자·비로그인의 발급은 각각 404·401이었고 발급 목록은 빈 상태였다. 원 보호자가 1판을 발급했다. 목록 GET/HEAD는 원 보호자 200, 비로그인 401, 관계 종료 후 같은 세션은 404였고 새 발급도 404였다. PDF 거절·정상 발급과 별개인 목록 경계다.
- 타입 검사, 격리 가명 `billing-notices` 6/6, `bank-reconciliation` 7/7, `portal` 3/3. 새 HEAD 3개로 직접 관측 35/141. 기존 관측 CSV는 역사 증거로 보존한다. 실제 Toss 결제·NHN 발송 및 운영 데이터는 사용하지 않았다.

## 입학 인계·등록 권한과 직원 소속 중지 · 2026-12-02 KST

- [입학 회귀](../../apps/staff-web/server/admissions.test.ts): 강사와 조교는 정상 형식의 인계·등록을 각각 403으로 거절당했다. 문의 상태와 이벤트 내역은 그대로였고 가명 학생도 생성되지 않았다. 운영 담당의 같은 문의 등록은 성공했고, 동시 시도에서도 등록 이벤트는 한 건이었다. 문의 상세 HEAD는 운영 200, 강사·조교 403, 비로그인 401이며 본문 없음과 no-store를 확인했다.
- [플랫폼 회귀](../../apps/staff-web/server/platform.test.ts): 담당 반만 회수하면 해당 직원의 검색은 200·빈 결과, 소속 자체를 비활성화하면 같은 세션의 GET/HEAD가 403으로 바뀌었다. 거절 응답은 학생 결과를 돌려주지 않았고 운영 담당의 검색은 유지됐다. 공용 검색 서버 근거이며 브라우저의 기존 표시·캐시 제거는 별도다.
- 타입 검사와 격리 가명 `admissions` 1/1 및 `platform` 10/10 통과. 첫 실행은 가명 인증 연결의 검색 경로 오류였고 기존 authPool로 대조 후 통과했다. 신규 HEAD 한 경로를 넣어 직접 관측 36/141. 제품과 4317, 공개 환경은 변경하지 않았다.

## 소속 중지 후 열린 검색과 최신 전체 서버 회귀 · 2026-12-02 KST

- [격리 Chrome 시나리오](../../apps/staff-web/tests/phase5-access-browser.mjs): 학원 A에만 소속된 가명 담당 강사가 화면 검색에서 담당 학생을 확인한 뒤 소속을 중지했다. 동일 인증의 검색 API는 403 및 학생 결과 없음. 기존 창을 정상 새로고침하면 직원 세션 조회도 403, 검색 창과 학생 표시가 사라졌다. 운영 담당의 검색은 계속 200이었다. 로그인 세션이 존재하나 소속이 없을 때 현재 화면은 로그인으로 돌아가는 대신 일반 오류를 표시한다. 이는 본 시험에서 개인정보가 남았다는 뜻은 아니며, 복귀 안내가 구체적이지 않은 UX로 구분한다. 새로고침 없이 서버 변경을 즉시 푸시하는 계약은 시험하지 않았다.
- 동결 후보 `e524160e` 제품과 감사 시험 `6216c85d` 기준 정적 서버 타입 검사 및 격리 기본 서버 전체 회귀 **26회 실행, 115/115 통과**. 이 문서 추가 직전 별도 `--phase5-access-browser` 시나리오도 통과했다. 실운영 및 외부 연동을 사용하지 않았으며 전체 권한 관문은 이 실행만으로 승인되지 않는다.

## 교재 실사 확정·취소와 입고 검수 권한 · 2026-12-02 KST

[교재 가명 회귀](../../apps/staff-web/server/textbook-stock.test.ts)에서 강사·조교의 실사 조회(GET/HEAD)·확정·취소는 403이었다. 거절 직후 운영 담당이 조회한 실사 상태 및 해당 보관 위치 잔량은 직전과 동일했다. 입고 검수 등록과 검수 합격 반영도 403, 검수 목록 및 잔량은 각각 거절 전과 동일했다. 운영 담당은 이후 같은 정상 조작에 성공했다. 실사·검수 HEAD는 운영 담당 200·비로그인 401·강사/조교 403, 다른 학원의 검수 HEAD는 404; 전부 본문 없음 및 no-store. TypeScript 및 격리 가명 `textbook-stock` 1/1 통과. 신규 HEAD 두 경로로 직접 관측 38/141. 실운영 및 제품 코드는 변경하지 않았다.

## P5 현장 운영: 공용 권한과 개별 업무 검사의 구분 · 2026-12-02 KST

등록 CSV (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_INVENTORY.csv`)에서 P5 계열 **일반 68개·HEAD 28개**의 권한 진입점을 아래처럼 분리했다. 교재·시설·가명 단말·셔틀 운영 **일반 62·HEAD 24**는 학원 내 운영 역할 검사를 업무 처리 전에 공유한다. 이 근거는 공통 역할 검사에 한정된다. 화면에서 본문이 숨겨지거나 응답이 거절됐다는 사실만으로 다른 학원 대상, 업무 원장 또는 조회 필드까지 통과시키지 않는다.

| 범위 | 일반 / HEAD | 정책 경계와 기존 증거 | 남은 개별 판정 |
|---|---:|---|---|
| 교재 | 27 / 12 | [공용 operate](../../apps/staff-web/server/textbook-stock.ts)와 [가명 회귀](../../apps/staff-web/server/textbook-stock.test.ts). 이동·실사·검수·발주 승인·명세·반품 회수의 허용/거절 표본 | 품목·창고·수불 상세의 학원 경계와 발주 파생 조작의 거절 뒤 원장 증거를 개별 연결 |
| 시간표·시설 | 20 / 6 | [공용 operate](../../apps/staff-web/server/lesson-schedule.ts)와 [가명 회귀](../../apps/staff-web/server/lesson-schedule.test.ts). 조교 지정 좌석·기간 배정 취소·정원 정정 차단 | 휴실 해제·단건 배정 취소·기간 배정 생성, 조회별 회수/학원/HEAD 근거를 개별 연결 |
| 가명 단말 | 5 / 2 | [로컬 조건과 operator](../../apps/staff-web/server/attendance-device.ts) 및 [가명 회귀](../../apps/staff-web/server/attendance-device.test.ts). 수신함·후보 회차와 단말 등록·수신·검토를 분리; 거절 뒤 출결·수신함 동일 | 후보 회차 HEAD, 운영 설정에서 실기기 자격 없음과 환경별 적용 제외 근거 명시 |
| 셔틀 운영 | 10 / 4 | [로컬 조건과 operate](../../apps/staff-web/server/shuttle-dispatch.ts). [운영/기사 시험](../../apps/staff-web/server/shuttle-dispatch.test.ts)의 명단 정정·기사 배정 거절 후 원본 보존 | 운행 마감, 노선/운행/명단 생성의 조교 거절과 동일 운영 기록을 개별 연결 |
| 셔틀 기사 | 4 / 2 | 같은 컨트롤러의 별도 기사 경로. 직원 조직 소속 다음에 현재 운행 배정을 확인. 기존 목록·상세 및 배정 회수 증거 | 목록 200·빈 목록과 상세 404를 구분. 배정 회수 뒤 승하차·위치 변경 거절과 기록 보존을 따로 판정 |
| 포털 좌석 | 1 / 1 | [좌석 조회](../../apps/staff-web/server/portal-study-seats.ts) 및 [회귀](../../apps/staff-web/server/academic-requests.test.ts). 본인 및 해당 학생과의 보호자 관계, 타 학원 같은 ID, 연결 회수, 내부 메모 없음 | 가명 API의 직접 증거를 UI의 재조회 증거와 구분 |
| 셔틀 포털 | 1 / 1 | [보호자 조회](../../apps/staff-web/server/shuttle-portal.ts) 및 [회귀](../../apps/staff-web/server/shuttle-dispatch.test.ts). 로컬 조건·현재 보호자 관계·학원·회수 | 실제 차량 위치, 실단말, 공개 모드가 증명된 것은 아님 |

이 분류는 소스·인벤토리 대조이며 새 실행이나 합격 수 증가가 아니다. 일반 279 경로의 응답 관측 및 HEAD 38 직접 관측을 역할·대상 전체 합격으로 해석하지 않는다.

## 좌석·휴실 변경과 셔틀 배정 회수의 기록 보존 · 2026-12-02 KST

- [시설 회귀](../../apps/staff-web/server/lesson-schedule.test.ts): 조교의 단건 좌석 취소, 기간 배정 등록, 휴실 해제는 각각 403이었다. 각 거절 뒤 대상 날짜의 좌석 및 휴실 조회가 그대로였고 운영 담당의 동일 조작은 성공했다. 좌석·정원·휴실 HEAD는 운영 200, 조교·강사 403, 비로그인 401이며 본문 없음과 no-store였다.
- [가명 셔틀 회귀](../../apps/staff-web/server/shuttle-dispatch.test.ts): 기사 배정 회수 뒤 같은 세션의 승하차(재시도·새 요청)와 위치 변경은 404, 조교의 운행 마감은 403이었다. 기존 승하차 두 행, 위치 한 행과 운영 명단이 그대로였다. 운영 담당은 재배정과 마감에 성공했다.
- 타입 검사와 격리 가명 `lesson-schedule` 4/4, `shuttle-dispatch` 1/1 통과. HEAD 세 경로가 추가되어 직접 관측 41/141. 제품·4317·공개 환경 변경 없음.

## P5 직접 HEAD 관측 28/28 · 2026-12-02 KST

가명 환경에서 P5 현장 운영의 미관측 HEAD 15개를 추가했다. [교재](../../apps/staff-web/server/textbook-stock.test.ts) 9개, [시설](../../apps/staff-web/server/lesson-schedule.test.ts) 2개, [단말](../../apps/staff-web/server/attendance-device.test.ts) 1개, [셔틀](../../apps/staff-web/server/shuttle-dispatch.test.ts) 3개다. 동결 제품의 정상 가명 자료에서 운영 200, 강사·조교 403, 비로그인 401, 일부 동일 참조의 타 학원 404를 확인했다. HEAD 본문은 모두 0바이트였고 no-store였다. 단말 후보 회차는 HEAD 5가지로 직접 확인했으며 나머지 추가 경로는 GET과 같은 상태를 확인했다.

격리 가명 시험 7/7 및 TypeScript 통과. 이전 관측 포함 P5 HEAD 28/28, 전체 HEAD 56/141 직접 관측이다. 이는 경로별 응답 증거이며, 모든 조직·대상·조작 및 비P5 경로의 권한 충족과는 별개다. 제품·4317·공개 배포 변경 없음.

## 학사 신청·보강·등록 대기 읽기 권한 · 2026-12-02 KST

- [학사 신청·학생 포털](../../apps/staff-web/server/academic-requests.test.ts): 직원 신청판·학생 검색·신청 설정·회차·상담 조회는 운영 200, 강사·조교 403, 비로그인 401을 GET/HEAD로 대조했다. 학생 프로필·회차·발행 목록의 HEAD를 추가했다. 회차·목록은 본인 연결 200, 미연결 또는 연결 회수 후 기존 세션 404. 발행 목록 GET은 공표 직후 해당 판본만 포함하고 철회 후 비었다. 프로필 GET은 연결 회수 후 빈 목록, HEAD는 여전히 200이다.
- [보강](../../apps/staff-web/server/makeup.test.ts) 명부·이력 HEAD는 운영 200, 강사 403, 비로그인 401, [등록 대기](../../apps/staff-web/server/class-waitlist.test.ts) 조회는 같은 조건 및 타 학원에서 원 문의의 참조가 404였다. HEAD 본문 없음·no-store 확인.
- TypeScript와 격리 가명 `academic-requests` 1/1, `makeup` 6/6, `class-waitlist` 1/1 통과. 추가 HEAD 11개, 전체 67/141 직접 관측. 제품·4317·공개 환경은 변경하지 않았다.

## 평가·과제와 직원 리포트의 HEAD 읽기 경계 · 2026-12-02 KST

[학습 회귀](../../apps/staff-web/server/learning.test.ts)에서 회차 평가 목록·평가 상세·채점 이력 HEAD는 운영 및 담당 강사 200, 담당 회수 후 같은 강사 세션 404였다. 별도로 리포트 열람을 부여한 강사는 발행 목록·상세·PDF를 조회하고, 판본 철회 뒤 목록은 200·GET 빈 목록, 상세·PDF는 404였다. PDF 유형은 허용된 응답에만 있었다. 학생별 미리보기의 다른 대상은 404, 전체 발행 목록은 운영 200·강사 403이었다. [평가 비교](../../apps/staff-web/server/learning-evidence.test.ts)는 운영·담당 강사 200, 다른 학원 참조 및 담당 회수 404, 미소속 강사의 타 학원 403이었다. HEAD의 본문 없음 및 no-store를 확인했다.

타입 검사, 격리 가명 `learning` 4/4·`learning-evidence` 1/1 통과. 신규 HEAD 9개로 전체 76/141. 이 시험은 역할/관계 표본이며 실데이터나 공개 배포 검증은 아니다.

## 입학 목록·학생 명부·상담 읽기 · 2026-12-02 KST

- [입학](../../apps/staff-web/server/admissions.test.ts): 목록·상세는 운영 200, 강사·조교 403, 비로그인 401. 운영이 다른 학원에서 원 문의를 조회하면 404. [학생](../../apps/staff-web/server/school.test.ts): 명부 목록·학생 수는 소속 강사 및 해당 학원 운영 200, 미소속 강사 403, 비로그인 401. 명부가 담당 학생으로 좁혀지는 것은 기존 GET 결과에 귀속한다.
- [상담](../../apps/staff-web/server/consultations.test.ts): 학생별 상담·정정 이력·상담판·개요를 GET과 HEAD로 대조했다. 운영은 네 경로 200, 소속 강사는 운영 전용 정정 이력만 403이며, 미소속 범위는 403, 비로그인은 401. 같은 세션을 조교로 전환하면 학생별 상담은 404, 나머지는 403이었다. HEAD는 본문 없음 및 no-store.
- 타입 검사 및 격리 가명 `admissions` 1/1, `consultations` 6/6, `school` 9/9. 이전 확인 경로인 입학 상세를 중복 집계하지 않아 신규 HEAD 7개, 누적 83/141. 모든 역할·대상이나 브라우저 통과를 뜻하지 않는다. 제품·4317·공개 환경 변경 없음.

## 수강 변경·수강생 대장 및 출력 읽기 · 2026-12-02 KST

- [수강 변경](../../apps/staff-web/server/enrollment-operations.test.ts): 목록·상세 GET/HEAD는 해당 학원의 두 독립 운영 계정에 200, 강사 403, 비로그인 401. 두 학원에 소속된 운영이 B에서 A 학생 참조를 조회하면 404이고, A에만 소속된 운영의 B 조회는 403이었다.
- [수강생 대장](../../apps/staff-web/server/student-register.test.ts): 옵션·학생 원본·원본 이력·미리보기·발급본·열람 이력·PDF HEAD는 운영 200, 소속 회수 세션 403, 비로그인 401. 타 학원 발급 PDF는 404. 응답 본문은 비어 있고 no-store이며, 거절은 첨부 헤더나 열람 감사 기록을 남기지 않았다. 허용 HEAD는 GET 핸들러를 경유해 기존 열람 감사 행 5개를 남겼다. 현재 다운로드 감사 행은 파일 본문 전송 증거가 아니며, 이번에는 제품 동작을 변경하지 않았다.
- 타입 검사와 격리 가명 `student-register` 5/5, `enrollment-operations` 2/2. 신규 HEAD 9개로 누적 92/141. 제품·4317·공개 환경 변경 없음.

## 입학 증빙의 공유 범위와 학생 등록 선택지 읽기 · 2026-12-02 KST

- [증빙 회귀](../../apps/staff-web/server/admissions-evidence.test.ts): 직원 목록·선택지·인계·상세는 담당 운영 200, 강사·조교 403, 비로그인 401. B에도 소속된 운영이 B에 없는 A 증빙을 조회하면 404다. 처음 새 시험의 403 기대는 조직 미소속과 레코드 미존재를 혼동한 것으로 정정했다.
- 보호자 포털의 대상 선택·목록·상세를 GET/HEAD에서 대조했다. 미연결 계정은 대상·목록 GET에서 빈 배열, 상세에서 404. 보호자 공유를 회수하면 같은 세션에서 목록 GET이 비고 상세는 404였다. 비로그인 세 경로 401, 타 학원 증빙 상세 404. HEAD 본문 없음과 no-store 확인.
- [학생 등록 선택지](../../apps/staff-web/server/school.test.ts): 반 옵션·보호자 검색은 운영 200, 강사 403, 비로그인 401. B 보호자를 찾는 A의 검색 GET은 빈 배열이다. 타입 검사 및 격리 가명 `school` 9/9, `admissions-evidence` 1/1. 신규 HEAD 9개로 누적 101/141. 제품·4317·공개 환경 변경 없음.

## 청구·수납 목록과 운영 설정 읽기 · 2026-12-02 KST

[청구·수납 회귀](../../apps/staff-web/server/billing.test.ts)의 전체 목록, 월 보고서, 결제 연결 목록, 수납 수단, 학생 청구 GET/HEAD는 운영 200, 강사 403, 비로그인 401이었다. B 학원에 소속되지 않은 강사는 403, B에도 소속된 운영의 A 학생 참조는 B에서 404였다. HEAD 본문 없음과 no-store 확인. 타입 검사와 가명 `billing` 20/20, 신규 HEAD 5개로 누적 106/141. 실제 결제·웹훅 전송은 하지 않았으며 제품·4317·공개 환경은 그대로다.

## 운영장부·강사 정산 읽기 · 2026-12-02 KST

[운영장부](../../apps/staff-web/server/supplier-accounts.test.ts)의 증빙·거래처 목록/상세·반품 상계·현금/발생주의 월 조회와 [강사 정산](../../apps/staff-web/server/settlement.test.ts)의 선택지·원 거래·미귀속 조회를 GET/HEAD로 대조했다. 운영 200, 강사 403, 비로그인 401. B 학원에서 A의 공급사 명세·상계 및 정산 원 거래를 조회하면 404였다. HEAD 본문 없음과 no-store 확인. 타입 검사와 격리 가명 `supplier-accounts` 1/1, `settlement` 1/1. 신규 HEAD 9개로 누적 115/141. 이번 추가는 서버 읽기이며 실제 세금 문서·이체·제품·4317·공개 환경은 변경하지 않았다.

## 입학 시험의 운영·배정·공개 읽기 · 2026-12-02 KST

[입학 시험](../../apps/staff-web/server/level-tests.test.ts)의 전체·배정 목록·회차·문의별 시험·채점 이력과 [공개 회귀](../../apps/staff-web/server/admissions-evidence.test.ts)의 직원 배정·공개 목록 및 지원자 결과를 GET/HEAD로 대조했다. 운영 조회는 200, 비로그인은 401. 임시 운영 역할로 경쟁을 시험한 세션은 역할 복원 뒤 전체·문의별 조회와 미배정 이력이 403, 배정 목록은 GET 200·빈 배열이었다. 배정 조교의 공개 관리 목록은 403이었다. 지원자의 공개 철회 및 미연결 계정은 GET 200·빈 배열이고, HEAD는 본문 없음과 no-store였다. 타입 검사와 가명 `level-tests`·`admissions-evidence` 각 1/1, 신규 HEAD 8개로 누적 123/141. 제품·4317·공개 환경은 그대로다.

## 인사 신청과 수강료 정책 조회 · 2026-12-02 KST

[인사](../../apps/staff-web/server/personnel.test.ts)에서 조교의 자기 인사판은 200이며 다른 직원 비용 신청이 GET 목록에 없었다. 같은 신청 상세는 신청자·운영 200, 동료 강사·조교 404, 비로그인 401이었다. [수강료 정책](../../apps/staff-web/server/rate-policy.test.ts)에서 정책판·청구 원본·재검토는 운영 200, 강사 403, 비로그인 401로 GET/HEAD가 일치했다. HEAD 본문 없음과 no-store, 타입 검사 및 가명 `personnel`·`rate-policy` 각 1/1. 신규 HEAD 다섯 경로, 누적 128/141. 제품, 4317, 공개 환경은 변경하지 않았다.

## 운영 대장의 열람권·출력권 분리 · 2026-12-02 KST

[운영 대장](../../apps/staff-web/server/operating-registers.test.ts)의 옵션·미리보기·발급판·PDF HEAD는 운영 200, 강사 403, 비로그인 401이었다. 타 학원 PDF는 404. 열람 전용 계정은 발급판을 열되 PDF는 조회할 수 없었고, 열람권까지 회수한 동일 세션에서 발급판이 403이었다. HEAD 본문 없음·no-store, 거절의 첨부 헤더 부재. 타입 검사 및 격리 가명 `operating-registers` 1/1, 신규 HEAD 4개로 누적 132/141. 제품·4317·공개 환경 변경 없음.

## 포털 자녀·출결·공용 조회 대조 · 2026-12-02 KST

- [포털](../../apps/staff-web/server/portal.test.ts): 계정 연결 관리는 운영 200, 강사 403, 비로그인 401. 보호자 자녀 목록·리포트 상세·청구 상세·담당 강사 일정 HEAD를 보강했다. 연결 종료 뒤 기존 보호자 세션의 리포트·청구 상세는 404였다.
- [출결](../../apps/staff-web/server/school.test.ts): 담당 강사의 날짜·회차 목록과 담당 명부는 200, 미담당 명부는 404, 미소속 목록은 403. [공용](../../apps/staff-web/server/platform.test.ts): 업무 공간은 소속 역할 200·미소속 403이며, 저장 보기에서 강사의 재무 범위 명시 요청은 403이다. HEAD 본문 없음·no-store를 확인했다.
- 타입 검사 및 격리 가명 `portal` 3/3, `school` 9/9, `platform` 10/10. 이번에 확인한 열 경로 중 기존 관측과 중복되는 행은 등록표와 다시 대조한다. 누적 141/141 또는 3단계 승인을 이 기록만으로 선언하지 않는다. 제품·4317·공개 환경은 그대로다.

## 등록 경로 누적치를 가명 재실행으로 재계수 · 2026-12-02 KST

동결 제품 `e524160e`, 검사 코드 `8ecc1fed`에서 서버 기본 26개 묶음 **117/117**, 시안 6/6, Phase 5 접근권한 Chrome 1/1을 순차 통과했다. 서버 타입 검사와 제품 추적 파일 차이 없음도 확인했다.

재계수에는 격리 사본의 Fastify `onResponse`에서 요청 메서드·등록 경로 템플릿(`request.routeOptions.url`)·상태만 기록했다. URL 인자·사용자·헤더·본문은 수집하지 않았다. 이 세 항목을 등록 CSV에 메서드·경로로 조인했다. 이번 420행 집계 (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_RERUN_8ECC1FED.csv`)는 GET 141/141, PUT 113/113, POST 24/24, DELETE 1/1, HEAD 141/141이며, 빈 행이나 중복 키가 없다. 앞선 수동 누적 추정치를 대체하되 과거 관측 CSV (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_OBSERVATIONS.csv`)는 보존한다. 기록 훅은 저장소나 제품에 넣지 않았다.

응답 경로 전부를 관측했을 뿐 역할·조직·관계별 합격표가 아니다. 이전 후보에서 검증한 접근권한 화면 외의 브라우저 전체, 실사용 데이터·외부 결제·실기기는 이 결과에 포함하지 않는다. 필수 변경 조합과 차단 뒤 업무 원본 보존의 증거를 계속 연결한다. **3단계 관문 보류, 공개 배포 없음.**

## 교재 발주·공급사 반품과 셔틀 신규 운영의 기록 보존 · 2026-12-02 KST

| 경계 | 가명 조교 / A 학원 | 같은 요청의 운영 담당 / A 학원 |
|---|---|---|
| [교재 발주 발송·발주분 입고](../../apps/staff-web/server/textbook-stock.test.ts) | 각각 403. 발주판, 보유·입고 예정·추천 수량이 직전과 동일 | 발송·입고 각각 200. 예정 입고와 실재 재고는 해당 순서에서만 반영 |
| [공급사 반품 발송·결과 등록](../../apps/staff-web/server/textbook-stock.test.ts) | 각각 403. 반품판 및 창고 상태 동일 | 발송·결과 등록 각각 200. 발송 이후에만 재고 차감, 결과는 별도 기록 |
| [셔틀 노선 판본·운행·탑승 명단 등록](../../apps/staff-web/server/shuttle-dispatch.test.ts) | 각각 403. 노선 목록·일 운행판·운행 명단이 작업별 거절 직후 동일 | 같은 노선·운행·명단 등록 모두 200 |

동결 제품의 타입 검사와 가명 `shuttle-dispatch`·`textbook-stock` 각 1/1 통과. 새 역할·동작 결과를 추가한 것이고 등록 경로 수는 증가하지 않았다. 타 학원 증거는 각 시험의 기존 직접 단언과 별개이며, 실제 재고·운행·4317·공개 환경은 건드리지 않았다.

## 시설 원본 등록과 단일 회차 편성 · 2026-12-02 KST

[시설 회귀](../../apps/staff-web/server/lesson-schedule.test.ts)에서 학원 A 조교의 호실 등록·이름 정정·정원 변경·휴실 등록·단일 회차 편성은 모두 403이었다. 각 거절 직후 운영 담당이 조회한 호실판·정원·휴실 목록·시간표가 이전과 동일했고, 운영 담당의 같은 요청은 성공했다. 타입 검사 및 격리 가명 시험 4/4. 기존 좌석과 정원 정정·휴실 해제 증거는 별개로 유지한다. 반복 편성과 휴강·대체는 별도 경계다.

## 반복 편성과 휴강·대체의 조교 경계 · 2026-12-02 KST

[학기·특강 회귀](../../apps/staff-web/server/schedule-series.test.ts)에서 학원 A의 가명 조교는 반복 편성 미리보기·등록, 휴강, 대체 배정이 모두 403이었다. 반복 편성은 대상 날짜 3개가 그대로였고, 휴강·대체는 원 회차와 대체 날짜의 시간표 및 원 회차 이력이 그대로였다. 운영 담당의 같은 미리보기·등록·대체는 200이며, 별도 운영 취소도 성공했다. 타입 검사와 격리 가명 시험 4/4. 제품·4317·공개 환경 변경 없음.

## 교재·창고와 발주 준비의 등록 권한 · 2026-12-02 KST

[교재 회귀](../../apps/staff-web/server/textbook-stock.test.ts)에서 가명 A 조교의 교재 등록·서지 정정·창고 등록·보충 기준 저장·실사 시작·발주 등록은 각각 403이었다. 운영 담당 조회의 카탈로그·창고·보충 기준·실사·발주 원본은 각 거절 직후 바뀌지 않았다. 미등록 상태는 상세 404로도 확인했고, 같은 등록·정정은 운영 담당으로 성공했다. 타입 검사와 격리 가명 시험 1/1. 제품·4317·공개 환경 변경 없음.

## 교재 세 수불 종류와 보호자 목적 권한 등록 · 2026-12-02 KST

- [교재](../../apps/staff-web/server/textbook-stock.test.ts): 창고 이동·학생 지급·학생 반품에 A 조교는 각각 403, 거절된 명령의 원장 상세는 404였다. 두 위치의 잔량과 지급·반품 대상 조회를 비교했다. 운영의 세 조작은 성공했다. 첫 실행의 지급 목록은 수업 날짜가 없는 시험 전제 오류였고, 가명 회차 날짜로 실제 200 조회와 지급 행 존재를 확인한 뒤 재실행했다.
- [학사](../../apps/staff-web/server/academic-requests.test.ts): 보호자의 신청 목적권한 부여는 강사·조교 403 및 비로그인 401, 세 요청 뒤 설정 조회 불변과 해당 보호자의 기존 세션 404를 확인했다. 같은 운영 요청은 정상 부여됐다. 타입 검사 및 격리 가명 시험 각 1/1. 제품·4317·공개 서버 변경 없음.

## 셔틀의 두 학원 동일 식별자 직접 대조 · 2026-12-02 KST

[셔틀 회귀](../../apps/staff-web/server/shuttle-dispatch.test.ts)에서 두 가명 학원에 같은 노선 판본·운행·학생 ID를 두고, 학원 B에 다른 차량과 승객을 정상 등록했다. 두 학원에 소속된 운영 담당은 조회한 학원의 차량·명단만 받았고 A 명단은 B의 작업 뒤에도 불변이었다. B의 명단 HEAD는 운영 200, B 미소속 조교 403, A 보호자의 B 학생 조회 GET/HEAD는 404였으며 A 보호자의 A 운행 조회는 유지됐다. 타입 검사 및 가명 셔틀 1/1. 제품·4317·공개 환경 변경 없음.

## 보호자 계정 연결·해제와 직원 리포트 발행 · 2026-12-02 KST

[포털 회귀](../../apps/staff-web/server/portal.test.ts)에서 가명 강사·조교의 보호자 계정 연결 및 해제는 각각 403, 비로그인은 401이었다. 각 거절 뒤 운영 계정 목록은 그대로였고, 신규 연결 전 자녀는 보이지 않았으며 해제 거절 뒤 기존 보호자 PDF 접근은 유지됐다. 운영의 동일 연결·해제는 성공했고 해제 뒤에는 기존 보호자 PDF가 404였다. 학생 리포트 발행도 강사·조교 403·비로그인 401 뒤 발급 목록 불변, 동일 운영 요청 201을 확인했다. 타입 검사 및 가명 포털 3/3. 제품·4317·공개 환경 변경 없음.

## 역할표 반영 후 전체 회귀와 철회·불합격 분기 · 2026-12-02 KST

제품 `e524160e` 유지, 시험 `3595beae` 기준 TypeScript, 기본 가명 서버 117/117, 시안 6/6, 접근권한 Chrome 1/1 통과. 이후 아래 두 사례를 추가하고 TypeScript·포털 3/3·교재 1/1을 별도 통과했다.

- [리포트 철회](../../apps/staff-web/server/portal.test.ts): 강사·조교 403·비로그인 401 이후 발행본과 보호자의 PDF 조회는 그대로였다. 운영 철회 뒤 기존 보호자 조회에서 사라졌다.
- [입고 검수 불합격 반송](../../apps/staff-web/server/textbook-stock.test.ts): 조교 403 이후 검수판과 잔량이 그대로였다. 운영 반송은 200으로 반송만 기록하고 재고를 더하지 않았다.

[권한 대조표](./PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md)를 업데이트했다. 420개 응답 관측과 필수 역할별 증거는 다르다. 다음은 운영장부 증빙·결제 설정 변경과 담당권 회수 뒤 직원 내보내기의 기존 직접 근거 및 공백 대조다. **3단계 보류**, 제품·4317·공개 환경 변경 없음.

## 운영장부 증빙·결제 설정·담당 회수 뒤 상담 파일 · 2026-12-02 KST

- [거래처·장부](../../apps/staff-web/server/supplier-accounts.test.ts): 가명 강사 및 비로그인의 증빙 요청 등록은 403/401, 강사의 발급 결과 정리는 403. 거절 직후 해당 증빙과 월 원장은 불변이었고 운영의 같은 요청은 성공했다.
- [청구](../../apps/staff-web/server/billing.test.ts): 수납 수단과 가명 Toss 연결 등록은 강사·조교 403, 비로그인 401. 거절 뒤 설정 조회는 그대로였고 운영의 같은 입력은 성공했다. 실상점에 연결하지 않았다.
- [상담](../../apps/staff-web/server/desk.test.ts): 직책을 조교로 바꾸기 **전**, 반 담당만 회수한 기존 강사 세션의 예전 선택 엑셀 요청이 403이었다. 파일 헤더가 없고 상담 판본·업무 감사·출력 이력도 그대로였다. 조교로 전환한 뒤의 앞선 근거와 별개다.

TypeScript 및 격리 가명 `supplier-accounts` 1/1, `billing` 20/20, `desk` 9/9. 제품·4317·공개 환경 변경 없음. 필요 역할별 감사 판정은 [대조표](./PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md)를 따른다.

## 학적 등록·수강 인계·담당 회수 뒤 채점 · 2026-12-02 KST

- [학적](../../apps/staff-web/server/school.test.ts): 조교의 신규 학생 등록과 보호자 관계 종료는 403, 등록 명령 및 관련 감사 행은 생성되지 않았고 보호자 효력도 그대로였다. 운영 정상 등록·종료 성공.
- [수강](../../apps/staff-web/server/enrollment-operations.test.ts): 가명 강사·조교의 미응답 인계 등록 403, 비로그인 401. 학생 수강 상세와 예정 명부가 유지됐으며 운영의 같은 동작은 성공했다.
- [채점](../../apps/staff-web/server/learning.test.ts): 반 담당을 모두 회수한 기존 강사 세션에서 과거 채점 재요청과 새 정정 요청 모두 404, 기존 채점 이력 전체가 동일했다.

TypeScript 및 격리 가명 `school` 9/9, `enrollment-operations` 2/2, `learning` 4/4. 제품·4317·공개 환경은 그대로다.

## 리포트 발행 유지 상태에서 직원 열람권만 회수 · 2026-12-02 KST

[학습 회귀](../../apps/staff-web/server/learning.test.ts): 발행이나 반 담당은 바꾸지 않고 별도 읽기권만 정리했다. 같은 가명 강사 세션에서 권한 표시가 false, 목록 GET/HEAD 및 상세 GET·PDF HEAD가 403, PDF 유형 미노출이었다. 운영은 미철회 발행본을 계속 열었다. 별도 읽기권을 복원하자 같은 강사 PDF HEAD는 다시 200이었다. 읽기권 정리는 가명 DB에서 했으며 새로운 제품 운영 명령의 검증이 아니다. 타입 검사·격리 가명 학습 4/4. 4317·제품·공개 환경 변경 없음.

## 수강 후속 검토와 가족 연결 · 2026-12-02 KST

[수강 회귀](../../apps/staff-web/server/enrollment-operations.test.ts): 정상 형식의 후속 검토 등록과 두 학생의 형제 연결은 강사 세션 및 조교로 전환한 같은 세션에서 403이었다. 거절 직후 대상 수강 상세와 형제 관계 양쪽이 이전과 동일했다. 운영 담당의 같은 입력은 성공했다. 타입 검사와 격리 가명 시험 2/2. 제품·4317·공개 환경 변경 없음.

## 대기·정원과 수강료 쓰기 대조 · 2026-12-02 KST

- [정원·대기](../../apps/staff-web/server/class-waitlist.test.ts): 가명 강사 403, 비로그인 401 뒤 반 정원·대기 등록·취소·승급의 원본을 비교했다. 승급 거절 뒤 수강 명부도 불변이었다. 운영의 동일 요청 성공.
- [수강료](../../apps/staff-web/server/rate-policy.test.ts): 가명 강사 403, 비로그인 401 뒤 정책·이월금·수동 청구·청구 취소·청구 정정의 수강료 업무판을 비교했다. 취소의 원 청구와 정정 검토판도 불변이었다. 운영의 동일 요청 성공.

동결 제품 `e524160e`, 시험 `0c6f3bca`까지 TypeScript·기본 서버 전체·시안 API 6/6·접근권한 Chrome 1/1 재실행 통과. 이후 위 두 보강을 포함한 TypeScript와 정원·수강료 대상 시험 각 1/1 통과. 교재 인계 쓰기와 대기·수강료 조교 역할은 위 두 보강의 범위가 아니며, 다음 전체 회귀에는 이번 보강도 포함한다. 4317·공개 데모는 변경하지 않았다.

## 정원·대기·수강료의 별도 조교 자격 · 2026-12-02 KST

[정원·대기](../../apps/staff-web/server/class-waitlist.test.ts) 및 [수강료](../../apps/staff-web/server/rate-policy.test.ts)에 정상 로그인하는 별도의 가명 조교를 추가했다. 위 A 학원의 9개 업무 동작은 조교도 모두 403이고, 거절 직후 원본은 유지됐다. B에 실제 소속된 가명 조교의 교재 인계 요청도 403, 비로그인 401이었다. 인계가 없던 원 청구 검토판과 업무판이 유지됐고, B 운영 담당의 동일 요청은 성공했다. B 소속 강사 조합은 이 시험에서 실행하지 않았다.

초기 시험의 가명 조교 생성은 인증 스키마를 지정하지 않은 연결이라 준비에서 중단됐다. 기존 인증 연결과 일치시킨 뒤 동결 제품의 TypeScript 및 격리 대상 시험 2/2가 통과했다. 제품·4317·공개 데모 변경 없음.

## 최신 회귀와 보호자 화면 권한 회수 재확인 · 2026-12-02 KST

동결 제품 `e524160e`, 시험 `ca4e45e6`에서 TypeScript, 기본 가명 서버 117/117, 시안 API 6/6, 접근권한 Chrome 1/1을 통과했다. 추가로 [보호자 포털 시나리오](../../apps/staff-web/tests/portal-browser.mjs) 1/1을 독립 재실행했다. 390/320px 가명 포털에서 보호자 연결의 효력 종료 후 명시적으로 ‘권한과 기록 다시 조회’를 누르면 자녀 권한 없음이 표시되고 기존 납입증명 PDF·좌석·셔틀 조회가 404였다. 열린 탭에서 아무 조작 없이 즉시 닫히는 계약을 확인한 것은 아니다.

[현재 필수 접근 대조표](./PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md#다음-판정)에 다음 직접 확인 범위를 표시했다. 실행 성공과 감사 승인, 운영 배포는 각각 별개다.

## 교재 인계와 입학·장학 증빙 검토 및 폐기 · 2026-12-02 KST

[교재 인계](../../apps/staff-web/server/rate-policy.test.ts)는 B에 소속된 강사의 정상 요청도 403, 거절 후 청구 검토판·업무판 불변을 확인했다. [입학·장학 증빙](../../apps/staff-web/server/admissions-evidence.test.ts)의 확인·승인·철회는 강사·조교·미배정 운영 403과 비로그인 401, 보존 기한이 끝난 파일의 폐기는 강사·조교 403과 비로그인 401이었다. 매 거절 뒤 증빙 상세·인계판과 가명 저장소의 파일 다이제스트·크기·폐기 시각을 비교했다. 배정 담당자의 동일 조작은 정상 수행됐다. 이미 기한이 끝난 파일은 폐기되기 전에도 다운로드가 404이므로 실제 폐기 여부를 그 응답에서 추정하지 않았다.

동결 제품에서 타입 검사와 두 대상 회귀 2/2. 제품·4317·공개 배포 변경 없음.

## 증빙 계정 부여·회수와 보관 책임 인수 · 2026-12-02 KST

[증빙 회귀](../../apps/staff-web/server/admissions-evidence.test.ts)에서 가명 강사·조교·미배정 운영의 계정 변경은 403, 비로그인은 401이었다. 거절 뒤 권한 설정·파일·증빙판은 그대로였고, 부여 거절 후 보호자는 여전히 접근 불가, 회수 거절 후는 기존 첨부 HEAD 200이었다. 실제 보관 담당자의 조작 뒤 보호자 접근은 기대대로 전환됐다. 보관 책임 인수는 전임자의 운영 효력이 종료된 뒤에도 강사·조교 403 및 비로그인 401, 담당자 및 이관 이력 불변이었다. 현재 운영의 같은 입력은 성공했다.

TypeScript와 격리 증빙 대상 회귀 1/1. 제품·4317·공개 배포 변경 없음.

## 증빙 변경 포함 전체 회귀와 동일 식별자 교재 격리 · 2026-12-02 KST

제품 `e524160e`, 시험 `8cda1a1a`에서 타입 검사, 가명 기본 서버 117/117, 시안 6/6, Chrome 권한 시나리오 1/1을 통과했다. 그 이후 [교재 회귀](../../apps/staff-web/server/textbook-stock.test.ts)에 A와 같은 이름·ID를 가진 B의 교재·창고와 같은 입고 요청 ID를 추가했다. B에서 정상 입고한 17권은 B 잔량에만 반영됐다. A 원래 잔량·입고 이력이 그대로이며 B 미소속 조교는 B 입고 상세 403이었다. 최신 타입 검사와 해당 격리 대상 시험 1/1을 별도 통과했다.

제품·4317·공개 환경 변경 없음. 시설과 가명 단말의 조직별 증거는 [필수 대조표](./PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md#다음-판정)에서 계속 분리해 확인한다.

## 동일 호실과 가명 단말의 학원 분리 · 2026-12-02 KST

- [호실](../../apps/staff-web/server/lesson-schedule.test.ts): 이름·등록 ID·표기 정정 ID가 같은 A/B 호실에서 B의 38석과 B 표시명이 B에만 나타났다. A 호실 등록판 불변, B 미소속 가명 조교의 B 등록판 조회 403.
- [가명 단말](../../apps/staff-web/server/attendance-device.test.ts): 동일 단말·이벤트 소스·검토 ID를 사용해도 B의 별도 학생 퇴실·제외는 B 수신함에만 나타났다. A의 수신함과 확정 출결은 그대로였고 B 미소속 조교는 수신함 403.

제품 `e524160e`에서 타입 검사 및 시설 5/5·단말 1/1 대상 회귀. 제품·4317·공개 배포 변경 없음. 실제 장치 또는 사용자 환경은 시험하지 않았다.


## 3단계 가명 권한 최종 판정 · 2026-12-02 KST

**동결된 제품 `e524160e`에서 정의된 P5 현장 운영·포털·공유 권한의 개발 관문을 통과했다.** [필수 대조표](./PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md)는 직접 역할·조직·관계 증거를, 응답 관측 CSV (원본 아카이브: `docs/verification/PHASE5_STAGE3_ROUTE_RERUN_8ECC1FED.csv`)는 경로 실행만 나타낸다. 등록표와 CSV는 메서드·경로 기준 중복 없이 420/420 일치한다(GET 141, HEAD 141, POST 24, PUT 113, DELETE 1). 이를 모든 역할의 전 경로 조합이 통과한 수치로 해석하지 않는다.

| 판정 단위 | 닫은 범위 |
|---|---|
| 비로그인·운영·강사·조교 | 정상 권한과 제한 역할, 거절 뒤 업무 원본 보존. 교재·시설·가명 단말·셔틀의 교차 학원 활성 표본과 공용 검색·내보내기·승인 경계는 [필수 대조표](./PHASE5_STAGE3_REQUIRED_ACCESS_MATRIX.md) 참조 |
| 현재 담당·기사·본인·보호자 | 담당·소속·기사 배정·계정 연결을 회수한 기존 가명 세션의 다음 요청과 재조회. 학생 좌석의 본인 값·비공개 메모 비노출, 보호자 좌석·셔틀·PDF의 권한 회수를 화면과 API에서 분리 검증 |
| 단건 대납·공급자·가명 단말 | 직원 세션 권한으로 대체하지 않는 별도 가명 계약. 실제 가맹점·통지 공급자·차량·단말 권한 및 공개 운영은 이 판정 밖 |

실행: `f84762c8`의 타입 검사, 서버 118/118, 시안 API 6/6, Chrome 권한 1/1, 학생 포털 Chrome 1/1 정상 종료. 새 [보호자 권한 전용 시나리오](../../apps/staff-web/tests/portal-browser.mjs)는 Chrome·Playwright WebKit 각각 1/1로, 자녀가 명시된 포털에서 관계 효력을 종료하면 좌석·셔틀·PDF가 404이고 파일 첨부가 없으며, 포털 재조회 뒤 기존 자녀 콘텐츠는 제거되었다. 즉시 푸시 방식과 실제 Safari 또는 모바일 기기는 검증하지 않았다.

**배포 전 별도 UI 항목:** 보호자 종합 시나리오는 WebKit 390px에서 납입 월과 발급 버튼의 배치 단언이 실패했다. 격리 진단에서 같은 배치가 한 번 정상(간격 12px, 높이 차 0px)이었으나 월 선택기의 ‘월’ 조작이 대기 시간 내 잡히지 않았다. 원인은 미확정이며, 종합 WebKit 회귀를 통과했다고 기록하지 않는다. 권한 전용 시나리오는 해당 양식 조작과 무관한 별도 실행이다. 배포 전에 이 UI를 재현·분류하고 [문샷](../development/PREDEPLOY_MOONSHOT_PLAN.md)을 별도 진행한다. 4317과 공개 서버는 바꾸지 않았다.
