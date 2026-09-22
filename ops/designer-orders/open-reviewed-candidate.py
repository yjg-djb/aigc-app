"""One fixed completed deployment: verified read-only check, then explicit opening.

Loaded separately by SHA; does not alter the installed maintenance bundle.
No service dispatch, migration, provider call or credentials. Failure recloses
only this gate; the successful migration and all historic receipts are retained.
"""
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

PINS = {
    'designer-migration-plan.json': '7dd3dd7748fb4d9cdcbe67c2230ed082ed05277ff7d534f844e0c53b5ddb632b',
    'designer-service-start-dispatch.json': '233ba5b10270487e9bcbc537d040aed26f7354c916ddeb2cc1c9cf34351eb652',
    'designer-stop-intent.json': '5922927ff88572b3fdba7f878543059b857cccda19a4800e48eb512db2737e60',
    'designer-database-retirement.json': 'c660ab2d71f59167ba1d65a0501637aefb23b8fd24cb20a31455e3b966b213fa',
}
PLAN = '11e761a4a9e6bf158e9ed3c34fe9ab8dcb091808089e51cec7a4ee5a7745d7cb'


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_OPEN_REFUSED')


def publish(gate, health, guard):
    require(gate.admission() is False)
    require(guard() is True and health(False) is True)
    try:
        require(gate.set_admission(True) is True)
        require(health(True) is True and guard() is True)
    except Exception:
        # This scope includes closure after a failed post-open check.
        require(gate.set_admission(False) is True)
        require(gate.admission() is False)
        raise
    return {'status': 'designer-candidate-open', 'schema': '0138_designer_order_intents',
            'admissionOpened': True, 'businessAcceptanceComplete': False}


def run(entry, verifier, manifest, *, mode, authorize):
    require(mode in ('check', 'open') and callable(authorize))
    ctx, loaded, sources = entry.context(verifier, manifest)
    C, F, review = ctx['common'], loaded['flow'], loaded['review']
    require(authorize(mode, F.U.MANIFEST) is True)
    C.target()
    original = C.read(C.PRIVATE / 'progress.json', mode=0o600)
    current = json.loads(original)
    require(current['revision'] == 237)
    progress = C.Progress(current['manifestSha256'])
    try:
        lease = F.S.RuntimeStopGuard(ctx, progress).assert_lease
        def records():
            require(lease() is True and C.read(progress.path, mode=0o600) == original)
            for name, sha in PINS.items():
                require(hashlib.sha256(C.read(C.PRIVATE / name, mode=0o400)).hexdigest() == sha)
            require(not (C.PRIVATE / 'designer-service-stop-dispatch.json').exists())
            journal = F.J.MaintenanceJournal(C, progress, baseline_sha256=entry.BASELINE,
                baseline_revision=235, baseline_phase='opened', plan_sha256=PLAN)
            require(journal.read() == {'planSha256': PLAN, 'stage': 'migration-complete'})
            require(verifier.verify(manifest) == sources)
            return True
        records()
        binding = loaded['runtime-binding'].RuntimeBinding(C)
        require(binding.verify_image_delivery(F.U.AFTER, F.U.MANIFEST, F.U.IMAGE) is True)
        transition = loaded['transition-worker']
        reader = transition.state_reader({k: C.read(p) for k, (p, _) in transition.PINS.items()})
        state = reader.read()
        require(state['runtimeTemplateSha256'] == loaded['runtime-binding'].TEMPLATE)
        path = Path(F.U.AFTER) / 'runtime/linux-admission.py'
        candidate_gate = entry.module('verified_candidate_gate', C.read(path), path)
        admission_source = C.read(Path(ctx['modules']['admission'].__file__))
        require(hashlib.sha256(admission_source).hexdigest() ==
                '483f51baa7abeaf80c2523b6aa4f121918feb1793fae63dea84cd03eb5185950')
        admission = entry.module('private_designer_open_gate', admission_source,
                                 Path(ctx['modules']['admission'].__file__))
        admission.DIRECTORIES = {'before': entry.OLD_RUNTIME / 'admission',
                                 'after': Path(F.U.AFTER) / 'admission'}
        def guard():
            records()
            require(reader.read() == state and binding.verify_effective_units('after') is True)
            require(all(g.verify() is False for g in ctx['gates'].values()))
            return True
        def gate_guard(opened, which):
            require(which == 'after' and guard() is True)
            if opened:
                require(authorize('open', F.U.MANIFEST) is True)
                proof = json.loads(C.read(C.PRIVATE / 'designer-review-clock.json', mode=0o400))
                require(review.W.check(proof, review.PLAN, 'finish') is True)
            return True
        gate = admission.Admission(C, {'before': ctx['gates']['after'], 'after': candidate_gate},
                                   lambda: 'after', gate_guard)
        runtime = binding.candidate()
        runtime['state'] = reader.states['after']
        health = ctx['modules']['health'].RuntimeHealth(C, binding, {'after': runtime}, reader.read, gate.admission)
        observer = SimpleNamespace(C=C, reader=reader, state=reader.read)
        db = binding.successor_database(observer, guard, entry.IDENTITIES['databaseIdentity'])
        require(db.readback()['state'] == 'target')
        queries = []
        def capture(sql):
            queries.append(sql)
            return {'scope': review.R.SCOPE} if len(queries) == 1 else {}
        review.R.snapshot(SimpleNamespace(database=capture))
        require(len(queries) == 2)
        db.allowed.update({q: 'json' for q in queries})
        require(review.verify_receipt(C, db, guard) is True)
        gate_guard(True, 'after')
        require(gate.admission() is False and health.verify_ready('after', False) is True)
        if mode == 'check':
            return {'status': 'designer-opening-check-passed', 'admissionOpened': False}
        return publish(gate, lambda opened: health.verify_ready('after', opened), guard)
    finally:
        progress.close()
