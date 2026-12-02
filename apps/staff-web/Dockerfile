FROM node:26.10.0-bookworm-slim@sha256:3ffc19ea878019d9e9ae8971732ad4a03cda44f167107173174b60ed7c65bed3 AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /src/apps/staff-web
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.api.json next.config.mjs ./
COPY app/ ./app/
COPY public/ ./public/
COPY server/ ./server/
COPY shared/ ./shared/
COPY src/ ./src/
COPY scripts/notices.mjs ./scripts/notices.mjs
COPY theme/ ./theme/
RUN npm run build && npm prune --omit=dev --offline --no-audit --no-fund

FROM node:26.10.0-bookworm-slim@sha256:3ffc19ea878019d9e9ae8971732ad4a03cda44f167107173174b60ed7c65bed3
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/apps/staff-web/package.json ./
COPY --from=build /src/apps/staff-web/node_modules ./node_modules
COPY --from=build /src/apps/staff-web/dist ./dist
COPY --from=build /src/apps/staff-web/out ./out
COPY --from=build /src/apps/staff-web/theme/fonts/JetBrainsMonoHangul-Regular.ttf ./report-fonts/JetBrainsMonoHangul-Regular.ttf
USER node
CMD ["node", "dist/server/start.js"]
