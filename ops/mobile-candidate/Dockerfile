FROM docker.io/library/node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df

ARG CANDIDATE_RELEASE_SHA
ARG CANDIDATE_ARCHIVE_SHA256
ARG CANDIDATE_MANIFEST_SHA256
ARG CANDIDATE_BUILD_INPUT_SHA256
LABEL org.opencontainers.image.revision=$CANDIDATE_RELEASE_SHA \
      io.ido.candidate.archive=$CANDIDATE_ARCHIVE_SHA256 \
      io.ido.candidate.manifest=$CANDIDATE_MANIFEST_SHA256 \
      io.ido.candidate.build-input=$CANDIDATE_BUILD_INPUT_SHA256

WORKDIR /app
COPY ops/staging/app-gateway/package.runtime.json ./package.json
COPY ops/staging/app-gateway/package-lock.runtime.json ./package-lock.json
COPY ops/staging/app-gateway/runtime-dependency-policy.json ./runtime-dependency-policy.json
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force
COPY server ./server
COPY tests/contract ./tests/contract
COPY source-files.json verify-image.mjs ./

ENV NODE_ENV=production SKIP_LOCAL_ENV_FILE=true APP_RUNTIME_MODE=staging APP_ENV=staging \
    API_HOST=0.0.0.0 API_PORT=8787 APP_RELEASE_SHA=$CANDIDATE_RELEASE_SHA \
    APP_SCHEMA_VERSION=0093_ai_generation_job_state_authority \
    AI_ENGINE_ENABLED=false AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=false \
    AI_INLINE_WORKER=false OBSERVABILITY_INLINE_WORKER=false \
    PAYMENT_QUERY_INLINE_WORKER=false REFUND_COMMAND_INLINE_WORKER=false REQUIRE_ALERT_DELIVERY=false
USER 1000:1000
RUN node verify-image.mjs && npm run test:contract
EXPOSE 8787
CMD ["node", "server/api/app-api.mjs"]
