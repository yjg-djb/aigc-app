import { readCandidatePasswordFrame } from '/candidate-secret-input.ts';
try {
  const password = await readCandidatePasswordFrame(process.stdin);
  process.stdin.destroy();
  if (!/^ido_mobile_candidate_[a-f0-9]{32}$/.test(process.env.CANDIDATE_DATABASE_NAME ?? '')) throw Error('A4_DATABASE_INVALID');
  process.env.DATABASE_URL = `postgresql://postgres:${password}@app-db:5432/${process.env.CANDIDATE_DATABASE_NAME}`;
  if (process.env.CANDIDATE_ENTRY === 'standard') {
    const { startAppApi } = await import('/app/server/api/app-api.mjs');
    await startAppApi();
  } else if (process.env.CANDIDATE_ENTRY === 'private-operations') {
    const { startPrivateOperationsCandidate } = await import('/app/server/candidates/private-operations-entry.mjs');
    await startPrivateOperationsCandidate();
  } else throw Error('A4_ENTRY_INVALID');
} catch {
  process.stdin.destroy(); process.stderr.write('CANDIDATE_SECRET_API_START_FAILED\n'); process.exitCode = 64;
}
