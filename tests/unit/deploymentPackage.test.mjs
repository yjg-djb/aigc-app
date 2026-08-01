import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

function read(relativePath) {
  return readFileSync(path.resolve(process.cwd(), relativePath), "utf8");
}

describe("friends preview deployment package", () => {
  it("builds separate immutable web and Node runtime targets", () => {
    const dockerfile = read("Dockerfile");

    expect(dockerfile).toContain("FROM nginx:1.28-alpine AS web");
    expect(dockerfile).toContain("FROM node-base AS runtime");
    expect(dockerfile).toContain("pnpm install --frozen-lockfile");
    expect(dockerfile).toContain("pnpm install --prod --frozen-lockfile");
    expect(dockerfile).toContain("USER node");
    expect(dockerfile).not.toMatch(/SUPABASE_SECRET_KEY|DOUBAO_API_KEY/);
  });

  it("keeps API and AI worker as independently supervised processes", () => {
    const compose = read("compose.preview.yaml");

    expect(compose).toMatch(/\n {2}web:\n/);
    expect(compose).toMatch(/\n {2}api:\n/);
    expect(compose).toMatch(/\n {2}worker:\n/);
    expect(compose).toContain('command: ["node", "server/index.mjs"]');
    expect(compose).toContain('command: ["node", "server/worker.mjs"]');
    expect(compose.match(/restart: unless-stopped/g)).toHaveLength(3);
    expect(compose).toContain("/api/health/ready");
    expect(compose).toContain("stop_grace_period: 3m");
    expect(compose).toContain('"127.0.0.1:${IDO_HTTP_PORT:-8080}:80"');
    expect(compose).not.toContain('"${IDO_HTTP_PORT:-8080}:80"');
    expect(compose).not.toMatch(/sb_secret_[A-Za-z0-9_-]+/);
  });

  it("serves the SPA and proxies same-origin API requests", () => {
    const nginx = read("deploy/nginx.conf");

    expect(nginx).toContain("proxy_pass http://api:8787");
    expect(nginx).toContain("try_files $uri $uri/ /index.html");
    expect(nginx).toContain("client_max_body_size 16m");
    expect(nginx).toContain('add_header X-Frame-Options "DENY" always');
  });

  it("documents placeholders without committing deploy secrets", () => {
    const env = read(".env.preview.example");

    expect(env).toContain("APP_RELEASE_SHA=replace-with-snapshot-sha256");
    expect(env).toContain("APP_SCHEMA_VERSION=20260801060925");
    expect(env).toContain("ALERT_DELIVERY_RATE_LIMIT_PER_MINUTE=30");
    expect(env).toContain("CATALOG_TASK_CHUNK_SIZE=25");
    expect(env).toContain("APP_ORIGIN=http://127.0.0.1:8080");
    expect(env).toContain("AI_WORKER_DEPLOYMENT_SCOPE=preview");
    expect(env).toContain("SUPABASE_SECRET_KEY=replace-with-sb_secret-key");
    expect(env).toContain("ENABLE_PRESENTATION_DEMO=false");
  });

  it("ships a production template that remains blocked until real providers are approved", () => {
    const env = read(".env.production.example");

    expect(env).toContain("APP_ENV=production");
    expect(env).toContain("APP_SCHEMA_VERSION=20260801060925");
    expect(env).toContain("SUPABASE_SECRET_KEY=replace-with-sb_secret-key");
    expect(env).toContain("PAYMENT_REFUND_PROVIDER=manual");
    expect(env).toContain("DOUBAO_IMAGE_ESTIMATED_COST_MICROS=0");
    expect(env).toContain("ALERT_DELIVERY_PROVIDER=not-configured");
    expect(env).toContain("ALERT_DELIVERY_TIMEOUT_MS=10000");
    expect(env).not.toContain("VITE_SUPABASE_SECRET_KEY");
  });

  it("ships a deployment-first handoff with local-only safety boundaries", () => {
    const handoff = read("部署前必读.md");

    expect(handoff).toContain("DEPLOYMENT-SNAPSHOT.json");
    expect(handoff).toContain("127.0.0.1:${IDO_HTTP_PORT:-8080}");
    expect(handoff).toContain("不得删除 `127.0.0.1` 或改成 `0.0.0.0`");
    expect(handoff).toContain("不复制笔记本 `.env.local`");
    expect(handoff).toContain("未经新确认不得开放给朋友访问");
  });
});
