import hashlib
import json
import pathlib
import re
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
baseline = 'dbe7b318369894035b4783a317ddf9698a9e3e58'
node = pathlib.Path('C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe')
entry = 'tests/unit/ai-private-publication.test.ts'
target = stage / 'private-publication-baseline'
manifest = []
pending = [entry]
seen = set()
while pending:
    name = pending.pop()
    if name in seen:
        continue
    seen.add(name)
    raw = subprocess.check_output(['git', '-c', f'safe.directory={root.as_posix()}', 'show', f'{baseline}:{name}'], cwd=root)
    output = target / name
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(raw)
    actual = (root / name).read_bytes()
    manifest.append({'path': name, 'baselineSha256': hashlib.sha256(raw).hexdigest(),
                     'actualSha256': hashlib.sha256(actual).hexdigest(),
                     'equalIgnoringCRLF': raw.replace(b'\r\n', b'\n') == actual.replace(b'\r\n', b'\n')})
    for relative in re.findall(r'(?:from\s+|import\s*)[\"\'](\.[^\"\']+)[\"\']', raw.decode('utf-8')):
        resolved = (root / name).parent.joinpath(relative).resolve()
        if resolved.suffix in {'.ts', '.mts', '.js', '.mjs'}:
            pending.append(resolved.relative_to(root).as_posix())

source = (root / entry).read_text(encoding='utf-8')
old = '''it("does not invoke the provider for a safety review decision", async () => {
  const s = workerSetup(); s.methods.claimNext.mockResolvedValue({ ...job, input: { prompt: "synthetic celebrity likeness" } });
  await expect(s.worker.processNext(fence.workerId, 60)).rejects.toThrow(); expect(s.engine.generate).not.toHaveBeenCalled(); expect(s.methods.markProviderInvoked).not.toHaveBeenCalled();
});'''
new = '''it("does not invoke the provider for a safety review decision", async () => {
  const s = workerSetup(), input = { prompt: "synthetic forged celebrity endorsement" };
  const fingerprint = generationFingerprint(input);
  s.methods.claimNext.mockResolvedValue({ ...job, prompt: input.prompt, input, input_fingerprint: fingerprint });
  await expect(s.worker.processNext(fence.workerId, 60)).rejects.toMatchObject({
    code: "AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED", statusCode: 503, retryable: false,
    cause: { code: "AI_PRIVATE_WORKER_SAFETY_REVIEW_REQUIRED", statusCode: 422 },
  });
  expect(s.methods.recordSafety).toHaveBeenCalledOnce();
  expect(s.methods.recordSafety).toHaveBeenCalledWith(fence.userId, fence.generationId, "product_worker", "worker", {
    decision: "review", categories: ["ip_or_likeness"], ruleIds: ["safe-101"],
    policyVersion: GENERATION_SAFETY_POLICY_VERSION, fingerprint,
  });
  expect(s.repository.assertAttempt).not.toHaveBeenCalled();
  expect(s.methods.markProviderInvoked).not.toHaveBeenCalled();
  expect(s.engine.generate).not.toHaveBeenCalled();
  expect(s.repository.prepare).not.toHaveBeenCalled();
  expect(s.storage.write).not.toHaveBeenCalled();
  expect(s.repository.complete).not.toHaveBeenCalled();
  expect(s.methods.fail).not.toHaveBeenCalled();
});'''
assert old in source
source = source.replace('import type { GenerationJob }', 'import { generationFingerprint, type GenerationJob }')
source = source.replace('import { privateResultKey,', 'import { GENERATION_SAFETY_POLICY_VERSION } from "../../server/context/ai-generation-safety-text.ts";\nimport { privateResultKey,')
source = source.replace(old, new)
delivery = stage / entry
delivery.parent.mkdir(parents=True, exist_ok=True)
delivery.write_text(source, encoding='utf-8', newline='\n')
def absolute_import(match):
    return match[1] + (root / entry).parent.joinpath(match[2]).resolve().as_posix() + match[3]
execution = re.sub(r'(from\s+[\"\'])(\.[^\"\']+)([\"\'])', absolute_import, source)
green = stage / 'private-publication-green.test.ts'
green.write_text(execution, encoding='utf-8', newline='\n')
records = []
for name, path in [('private-publication-checkpoint-red', target / entry), ('private-publication-fixture-green', green)]:
    config = stage / (name + '.config.mts')
    config.write_text('export default ' + json.dumps({'root': root.as_posix(), 'test': {
        'environment': 'node', 'fileParallelism': False, 'include': [path.as_posix()]}}) + ';\n', encoding='utf-8')
    argv = [str(node), str(root / 'node_modules/vitest/vitest.mjs'), 'run', '--config', str(config), '--reporter=verbose']
    start = time.time()
    run = subprocess.run(argv, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    logfile = stage / (name + '.log')
    logfile.write_bytes(run.stdout)
    records.append({'name': name, 'argv': argv, 'cwd': str(root), 'exitCode': run.returncode,
                    'elapsedSeconds': round(time.time() - start, 3), 'rawLog': str(logfile),
                    'rawSha256': hashlib.sha256(run.stdout).hexdigest()})
    print(run.stdout.decode('utf-8', errors='replace')[-6000:])
result = {'baseline': baseline, 'dependencySources': manifest, 'runs': records,
          'testCount': 19, 'newTests': 0, 'actualFilesModified': [],
          'stagedCorrection': str(delivery), 'stagedCorrectionSha256': hashlib.sha256(delivery.read_bytes()).hexdigest(),
          'boundary': 'The checkpoint runtime dependency closure is materialized from git. The corrected staged test runs actual unchanged production via absolute import substitutions only. No real provider or storage IO.'}
(stage / 'private-publication-fixture-verification.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
print(json.dumps(result, indent=2))
