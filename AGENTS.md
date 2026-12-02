# Academy Workspace 작업 기준

1. [문서 색인](docs/README.md)에서 제품 범위와 현재 검증 상태를 먼저 확인한다.
2. 실제 운영 자료·비밀값·DB 덤프를 작업물이나 커밋에 넣지 않는다. 별도 로컬 가명 DB로 테스트한다. 화면 메뉴 노출만으로 서버 권한을 판단하지 않는다.
3. 화면 변경은 [UI·UX 가드레일](docs/development/UI_UX_GUARDRAILS.md)과 [제품 언어](docs/requirements/UI_LANGUAGE.md), 서버 변경은 [백엔드 가드레일](docs/development/BACKEND_INFRA_GUARDRAILS.md)을 따른다. 업무 기준 변경은 [SOP 가드레일](docs/development/ACADEMY_SOP_GUARDRAILS.md)을 우선한다.
4. 기능 결정마다 참고한 실제 동작, 적용·배제한 범위, 같은 업무 흐름의 검증 결과를 기록한다. 관련 스킬만 명시적으로 사용한다(예: Impeccable·Taste·Emil Design Engineering·Web Design Guidelines, React/Postgres Best Practices, Playwright). 없는 스킬을 사용했다고 기록하지 않는다.
5. [Neon 시안](docs/design/neon/README.md)은 실험 자료다. 시각 어휘를 바꾸더라도 허용 권한, 데이터 정합성, 밀도, 키보드 흐름과 편집·복귀 동작은 보존한다. 디자인 변경과 저장소 이관을 섞지 않는다.
6. 공개 배포·실결제·실알림·공개 터널은 이 로컬 이관의 범위가 아니다.
