FROM ido-registry-sz-registry-vpc.cn-shenzhen.cr.aliyuncs.com/ido/node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY ops/staging/app-gateway/package.runtime.json ./package.json
COPY ops/staging/app-gateway/package-lock.runtime.json ./package-lock.json
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && mkdir -p /app/public/generated \
    && chown -R node:node /app

COPY --chown=node:node server ./server
COPY --chown=node:node tests/contract ./tests/contract

RUN npm run test:contract

USER node
EXPOSE 8787

CMD ["node", "server/api/app-api.mjs"]
