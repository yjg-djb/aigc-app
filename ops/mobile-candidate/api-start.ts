import { readCandidatePasswordFrame } from "../../scripts/mobile-candidate-secret-input.ts";
try {
  const password = await readCandidatePasswordFrame(process.stdin);
  // No further input is allowed. Release Docker's open pipe so runtime shutdown can exit naturally.
  process.stdin.destroy();
  if (!/^ido_mobile_candidate_[a-f0-9]{32}$/u.test(process.env.CANDIDATE_DATABASE_NAME ?? "")) throw Error("CANDIDATE_SECRET_DATABASE_NAME_INVALID");
  process.env.DATABASE_URL = `postgresql://postgres:${password}@app-db:5432/${process.env.CANDIDATE_DATABASE_NAME}`;
  // This owned, separately hashed launcher calls the unchanged fixed-image API entry point.
  const modulePath = "/app/server/api/app-api.mjs";
  const { startAppApi } = await import(/* @vite-ignore */ modulePath) as { startAppApi(): Promise<unknown> };
  await startAppApi();
} catch { process.stdin.destroy(); process.stderr.write("CANDIDATE_SECRET_API_START_FAILED\n"); process.exitCode = 64; }
