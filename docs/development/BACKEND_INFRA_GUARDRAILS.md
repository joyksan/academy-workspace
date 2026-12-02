# 백엔드·미들웨어·인프라 구현 가드레일

2026-11-26부터 독립 CRM+ERP의 새 서비스, 공용 미들웨어, 기존 결함 수정, 외부 연동과 운영 설정에 적용한다. 사용자가 제품명이나 구현법을 지정해도 작업자는 먼저 해결할 문제와 기존 동작을 확인한다. 현재 채택한 버전과 배포 상태는 직원 웹 기술 스택 (원본 아카이브: `docs/architecture/STAFF_PLATFORM_STACK.md`)과 [앱 의존성](../../apps/staff-web/package.json)에서 확인한다.

직원 웹 설계·구현·검수 자산 (원본 아카이브: `docs/research/STAFF_WEB_ENGINEERING_ASSETS.md`)에서 변경 계층에 맞는 DB·API·보안·관측 기준과 기존 스킬을 선택한다.

## 구현 전에 내릴 결정

결제·알림 공급자를 추가할 때는 해당 업무의 작은 어댑터와 학원별 연결 설정을 분리한다. 가맹점·발신 채널과 개통 기능을 확인하고, 기본 연결을 바꿔도 기존 거래의 환불·통지·이력이 원래 연결을 사용하는지 두 학원으로 검증한다. ERP·CRM 사례와 연동 설정 기준 (원본 아카이브: `docs/architecture/STAFF_PLATFORM_STACK.md`)

기존 플랫폼에서 설명하지 못하는 동작이나 실패 조건이 있으면 다른 제품·오픈소스 프로젝트의 공식 문서·고정 버전 원본까지 비교한다. 조사한 사례의 동작, 우리 서비스와 다른 전제, 코드나 구성품의 도입 여부를 구분해 남긴다. 공통 레퍼런스 규칙 (원본 아카이브: `docs/research/README.md`)

1. **현재 경로를 찾는다.** 기능 명세에 문제를 재현하는 입력·환경·기대 결과, 현재 책임지는 모듈·설정·시험을 적는다. 결함이면 같은 원인을 공유하는 API·작업자·배치도 찾는다.
2. **재사용을 먼저 검토한다.** 기존 공용 모듈과 현재 플랫폼의 내장 기능, 유지보수되는 라이브러리·공식 SDK·관리형 서비스를 순서대로 대조한다. 결정마다 적용 버전이나 확인일이 있는 공식 문서·고정 소스의 구체적인 동작을 한 건 이상 연결한다. 단독 납품·후속 SaaS의 라이선스와 고지, 설치·업데이트·장애 복구 비용, 데이터 이동 제약을 실제 후보에 대해 확인한다.
3. **채택 근거와 반례를 남긴다.** 기존 기능 재사용, 설정·조합, 작은 어댑터, 직접 구현, 도입 보류 중 하나를 택한다. 직접 구현은 기성 구현이 충족하지 못하는 업무 규칙·격리·성능·배포 조건을 재현할 수 있을 때로 한정한다. 자체 코드의 범위, 유지보수 책임, 회귀 시험, 필요하면 교체·철회 조건을 기록한다. 증상이 같은 호출부마다 조건을 덧붙이는 임시 수정은 피하고 상태의 원본을 소유하는 계층에서 고친다.
4. **시험 가능한 명세를 먼저 쓴다.** 담당 기능 문서에 아래 한 행을 남기고 구현한다. 같은 버전·조건·동작에 이미 근거가 있으면 해당 행을 연결한다. 적용 후 실제 실행 결과와 한계를 같은 결정에 추가한다. 문서 열람, 격리 시험, 외부 공급자 시험, 운영 적용은 각각 확인한 단계까지만 표시한다.

| 결정·재현 조건 | 현재 구현 / 후보와 버전·출처 | 관찰한 동작과 채택·보류 이유 | 기대 결과·실패 시나리오 | 실행 근거 |
|---|---|---|---|---|
| 예시 · 청구 목록에서 안내 상태 읽기 | 기존 청구 안내 원본, PostgreSQL 16의 외부 조인 | 안내 행이 없어도 청구를 유지한다. 목록 페이지에서 조직·청구 키로 기존 상태를 읽는다. | 학원 A에서 접수된 안내가 학원 B 목록에 섞이지 않고, 강사의 재무 조회는 거절된다. | [PostgreSQL 조인](https://www.postgresql.org/docs/16/queries-table-expressions.html#QUERIES-JOIN) · [해당 쿼리](../../apps/staff-web/server/billing-query.ts) · [API·DB 시험](../../apps/staff-web/server/billing-notices.test.ts) |

## 테넌트 경계

**직원이 요청한 조직에 소속돼 있는지 서버에서 확인한 뒤 그 조직과 역할을 데이터 접근에 전달한다.** URL·헤더의 조직 ID는 선택 값이다. 직원의 로그인, 대상 학원의 소속, 업무별 권한, 레코드 소유 조직을 각각 확인한다. 본사·지점 통합 조회에도 허용된 조직 집합을 명시한다. 현재 학사는 `SchoolStore.scope`가 같은 DB 트랜잭션에서 소속을 조회하고 조직·역할을 설정한다. PostgreSQL RLS를 시험할 때는 실제 앱 DB 역할을 쓴다. 소유자와 우회 권한 역할은 별도 관리 대상이다. [학사 접근 경로](../../apps/staff-web/server/school.ts) · [AWS 테넌트 컨텍스트](https://docs.aws.amazon.com/whitepapers/latest/saas-tenant-isolation-strategies/identity-and-isolation.html) · [PostgreSQL 16 RLS](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) · [node-postgres 트랜잭션](https://node-postgres.com/features/transactions)

변경이 닿는 목록·상세·쓰기·내보내기뿐 아니라 캐시 키, 파일 경로, 검색 색인·집계, 큐 작업·재시도, 실시간 구독, 분석 결과까지 조직 경계를 추적한다. 시험에는 두 가명 조직, 허용된 직원과 다른 역할, 조직 전환·소속 회수 뒤의 요청을 넣는다. 연결 풀·공유 캐시·백그라운드 작업이 관련되면 이전 조직의 권한이나 데이터가 다음 실행에 남는지도 확인한다.

## 인프라를 도입하거나 바꿀 때

아래는 후보를 비교할 출발점과 검증 질문이다. 전용 서버·클라우드 상품을 추가하는 시점은 기존 구성으로 충족하기 어려운 요구나 측정된 병목이 생겼을 때 결정한다.

| 영역 | 먼저 대조할 기능과 도입 판단 | 검증 장면 |
|---|---|---|
| 웹 서버·API 게이트웨이 | 현재 NestJS/Fastify의 요청 처리 순서와 경계 프록시가 각각 맡을 라우팅·오류·시간 제한을 지정한다. [Nest 요청 수명주기](https://docs.nestjs.com/faq/request-lifecycle) · [API Gateway 응답](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-gatewayResponse-definition.html) | 같은 요청의 정상·거절·시간 초과에서 상태 코드와 진단 식별자를 확인한다. |
| 데이터베이스·스토리지 | 원장은 DB 트랜잭션과 제약, 스키마는 버전 체크섬 [마이그레이션 러너](../../apps/staff-web/server/migrations.ts)로 관리한다. 파일은 접근 권한·버전·복원 요건부터 비교하고 공유폴더는 실제 원본 제공자의 기능을 별도로 검증한다. [PostgreSQL 트랜잭션](https://www.postgresql.org/docs/16/tutorial-transactions.html) · [S3 객체 버전](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) | 실패한 쓰기의 롤백, 체크섬·구버전 DB 업그레이드, 조직별 원본 접근과 가명 백업 복원을 확인한다. |
| 캐시 서버 | 계층을 추가하기 전에 원본 조회의 지연·횟수를 잰다. 키에 조직·권한 범위를 담고 만료·무효화 책임을 정한다. [Redis 캐시 무효화](https://redis.io/docs/latest/develop/reference/client-side-caching/) | 조직 전환·권한 회수·캐시 장애 뒤 다른 학원의 응답이나 철회한 정보가 남지 않는지 확인한다. |
| 스케줄러·메시지 큐 | 시간대·누락 실행과 메시지 재전달을 구별한다. DB 저장과 외부 알림/결과 조회가 함께 필요하면 현재 구현된 [트랜잭셔널 아웃박스](../../apps/staff-web/server/outbox.ts) 경로를 사용한다. 금전 원장 승인·환불 확정은 동기 트랜잭션을 유지한다. [Nest 스케줄러](https://docs.nestjs.com/techniques/task-scheduling) · [BullMQ 멱등 작업](https://docs.bullmq.io/patterns/idempotent-jobs) · [AWS 아웃박스](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) | 작업자 재시작·중복 전달·부분 실패·비활성 조직 뒤에도 알림·청구 안내 결과가 한 번만 반영되는지 확인한다. |
| 외부 연동 모듈 | 공급자의 공식 API·SDK가 정의한 식별자, 접수·최종 결과, 결과 조회·재시도 계약을 제품의 작은 어댑터로 연결한다. [NHN 알림톡 API](https://docs.nhncloud.com/ko/Notification/KakaoTalk%20Bizmessage/ko/alimtalk-api-guide/) | 응답 유실·중복 결과·지연 도달을 시험하고 모의 결과와 공급자가 확인한 결과를 구분한다. |
| 모니터링·로깅 | 요청·작업 추적, 지표, 기술 로그의 공통 수집을 비교한다. 감사 기록은 아래의 업무 계약을 따른다. [OpenTelemetry 신호](https://opentelemetry.io/docs/concepts/signals/) | 실패한 요청을 작업자 로그까지 연결하고 연락처·토큰이 기록되지 않는지 확인한다. |
| 전문 검색 엔진 | PostgreSQL 검색·색인과 전용 엔진의 분석기를 실제 한국어 검색어, 권한 필터, 색인 지연과 운영비로 비교한다. [PostgreSQL 전문 검색](https://www.postgresql.org/docs/16/textsearch-intro.html) · [OpenSearch 분석기](https://docs.opensearch.org/latest/analyzers/) | 한글 검색 품질·응답 시간, 삭제·권한 회수 뒤 결과와 건수를 확인한다. |
| 실시간 통신 서버 | 단방향 갱신에는 SSE, 양방향 상호작용에는 WebSocket 게이트웨이를 현재 조회 방식과 비교한다. [Nest SSE](https://docs.nestjs.com/techniques/server-sent-events) · [Nest WebSocket 게이트웨이](https://docs.nestjs.com/websockets/gateways) | 재접속·권한 회수·조직 전환 뒤 누락·중복·구독 범위를 확인한다. |
| CI/CD·컨테이너 | 기존 빌드·시험을 재사용하고 다단계 이미지와 배포 환경의 단기 자격증명을 비교한다. [Docker 다단계 빌드](https://docs.docker.com/build/building/multi-stage/) · [GitHub Actions OIDC](https://docs.github.com/en/actions/how-tos/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services) | 같은 잠금 파일로 빌드·시험하고 이미지의 비밀값 제외와 이전 버전 롤백을 확인한다. |
| 데이터 웨어하우스·분석 파이프라인 | 운영 DB 집계로 감당할 기간·부하를 측정하고 별도 적재가 필요하면 원장과의 대사·지연 허용치를 정한다. [Redshift 데이터 적재](https://docs.aws.amazon.com/redshift/latest/dg/t_Loading_data.html) | 같은 기간을 재적재한 뒤 늦게 도착한 정정·환불까지 조직별 합계가 원장과 일치하는지 확인한다. |
| 시크릿 매니저·방화벽 | 환경별 비밀의 조회 권한·회전, 네트워크 진입점과 웹 요청 허용 규칙의 담당 계층을 정한다. [Secrets Manager 운영 기준](https://docs.aws.amazon.com/secretsmanager/latest/userguide/best-practices.html) · [AWS WAF 웹 ACL](https://docs.aws.amazon.com/waf/latest/developerguide/web-acl.html) | 비밀 회전 후 서비스 연결, 허용·차단 요청, 로그·이미지에서의 비밀값 제외를 확인한다. |

### 현행 공용 경로와 회귀 조건 (Track 3~4 기준)

- **버전 관리 스키마 마이그레이션.** 신규/기존 DB 초기화([database.mjs](../../apps/staff-web/scripts/database.mjs) `through: '0001'`, [provision-school.mjs](../../apps/staff-web/scripts/provision-school.mjs) `from: '0002'`)와 증분 적용([migrate.mjs](../../apps/staff-web/scripts/migrate.mjs), `npm run db:migrate`) 모두 [migrations.ts](../../apps/staff-web/server/migrations.ts) `runMigrations`를 단일 경로로 사용한다. SHA-256 체크섬(`public.schema_migrations`) 불일치 시 차단하고 `pg_advisory_lock`으로 동시 실행을 직렬화한다. 앱 역할의 쓰기 차단과 빈 DB·구버전 DDL 선적용 DB·`pg_restore` 복원 DB의 수렴을 시험한다. [마이그레이션 회귀](../../apps/staff-web/server/outbox-migrations.test.ts)
- **트랜잭셔널 아웃박스 적용 범위:** [start.ts](../../apps/staff-web/server/start.ts)에서 `STAFF_OUTBOX_POLL_MS ??= '5000'`으로 [OutboxWorker](../../apps/staff-web/server/outbox.ts)를 실행한다. 현재 실제 호출처는 **상담 후속 알림(`inbox.notify`, [consultations.ts](../../apps/staff-web/server/consultations.ts))** 과 **청구 안내 발송 폴백·결과 재조회(`billing.notice.dispatch` / `billing.notice.poll`, [billing-notices.ts](../../apps/staff-web/server/billing-notices.ts))** 로 한정되며, 금전 수납·환불·정정 원장 확정은 여전히 동기 트랜잭션에서 처리한다(`export.audit.async`는 워커 분기만 준비됨). 회귀 조건: `(org, topic, dedupe_key)` 중복 방지, `FOR UPDATE SKIP LOCKED` 클레임, 지수 백오프·최대 시도 초과 `dead`(DLQ) 격리, `sanitizeErrorMessage`의 전화·이메일·비밀키 `[REDACTED]` 마스킹, 실행 시점 활성 조직·담당자 RLS 재검증(`worker_actor_role`).
- **공통 미들웨어·캐시 경계:** 싱글턴 `PlatformExceptionFilter`(동적 조직 HTML 폴백·`/api/*` JSON 404 분기 포함), `RateLimitGuard`, `X-Request-Id`, `redactLogPayload`([platform.ts](../../apps/staff-web/server/platform.ts)) 및 클라이언트 조직·세션 전환 시 쿼리 캐시 전체 폐기([src/api.ts](../../apps/staff-web/src/api.ts))를 유지한다.

## 미들웨어와 공통 서버 동작

| 영역 | 기존 구현·공식 사례와 비교할 기준 | 검증 장면 |
|---|---|---|
| CORS·보안 헤더 | 허용 출처·자격증명 조합, Fastify 호환 플러그인과 등록 순서를 검토한다. [Nest CORS](https://docs.nestjs.com/security/cors) · [Nest 보안 헤더](https://docs.nestjs.com/security/helmet) | 허용·거절 출처, 사전 요청, 정상·오류 응답 헤더를 확인한다. |
| 속도 제한 | 기존 게이트웨이와 공식 제한 모듈에서 키·시간창·여러 인스턴스의 저장소를 비교한다. [Nest Throttler](https://github.com/nestjs/throttler) | 임계 전후 상태, 다른 테넌트에 미치는 영향, 프록시 뒤 키와 재시도 시점을 확인한다. |
| 인증·권한 | 검증된 세션 관리와 제품의 역할·담당별 허용 동작을 연결한다. [Better Auth 세션](https://better-auth.com/docs/concepts/session-management) · [Nest 권한 가드](https://docs.nestjs.com/security/authorization) | 비로그인·만료 세션·허용 역할·역할 회수 후 같은 URL과 API의 결과를 확인한다. |
| 멀티테넌시 분리 | 인증 주체에서 소속과 정책을 확인하고 서버와 저장소에 같은 컨텍스트를 전달한다. [테넌트 경계](#테넌트-경계) | 같은 직원의 A·B 전환과 한 학원에만 속한 직원의 접근을 실제 앱 역할로 비교한다. |
| 데이터 검증·변환 | 공용 스키마나 프레임워크 검증 기능을 먼저 보고 업무 무결성은 도메인·DB에도 적용한다. [Nest ValidationPipe](https://docs.nestjs.com/techniques/validation) | 누락·잘못된 타입·예기치 않은 필드·이전 입력 형식과 동시 변경을 확인한다. |
| 로깅·감사 추적 | 기술 로그의 수집과 업무 감사의 보존·열람 권한을 정한다. 거래에 종속된 감사 기록은 같은 트랜잭션에서 요청자·조직·대상·결과와 연결한다. [OWASP 로깅](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) · [PostgreSQL 트리거](https://www.postgresql.org/docs/16/trigger-definition.html) | 정상 변경·중복 요청·롤백에서 감사 건수를 대조하고 실패 시도 로그와 본문 마스킹을 확인한다. |
| 글로벌 오류 처리 | 프레임워크 예외 필터를 공용 오류 계약에 맞춘다. 사용자 복구 안내와 내부 진단 정보의 노출 범위를 정한다. [Nest 예외 필터](https://docs.nestjs.com/exception-filters) | 검증 실패·권한 거절·충돌·예상 밖 오류의 상태 코드와 응답 형식, 요청 추적, 비밀값 제외를 확인한다. |
