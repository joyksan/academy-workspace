# 로컬 실행 및 검증

Node.js 26.10.0(이관 검증 기준)과 Docker Compose가 필요하다. 저장소 루트에서:

```sh
cd apps/staff-web
npm ci
npm run build
npm run db:up
npm start
```

새 로컬 가명 DB는 Compose 프로젝트 `academy-workspace-local`의 별도 볼륨과 `127.0.0.1:55447`을 사용한다. 최초 실행은 `.env.local`, `.db-owner.env`, `.staff-accounts.env`에 무작위 로컬 자격을 생성한다. 원 저장소의 환경 파일을 복사하지 않는다.

- 직원 웹: [4327](http://127.0.0.1:4327/). 기존 4317과 별개다.
- 프론트 개발 서버: `npm run dev` → [4328](http://127.0.0.1:4328/). 기본 API 프록시는 4327이다.
- 서버 가명 회귀: `npm run test:school`. 검증기는 매 실행 격리 DB를 만든다.
- 브라우저 준비: 기본 시험에는 Google Chrome을 설치한다. WebKit은 `npx playwright install webkit`으로 준비하고 `STAFF_BROWSER=webkit`으로 선택한다. 배포형 빌드 후 `node scripts/check-school.mjs --phase5-access-browser` 등으로 점검한다. 실제 Safari/iPhone 확인과 동일하지 않다.
- Docker 이미지 빌드 컨텍스트는 `apps/staff-web` 자체다. 별도 테마 컨텍스트가 필요 없다.

구 공개 시연 Compose·터널·도메인·외부 키 구성은 이관하지 않았다. 시연 배포 전에는 별도 실행 문서를 만들고 사전 조건을 검증한다.
