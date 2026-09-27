#!/usr/bin/env python3
"""Round-7 follow-up: exact failure code, first review and numeric runtime limits."""
import datetime
import json
import re
import subprocess

PREFIX = 'ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867'
START = '2026-09-27T06:06:00Z'
END = '2026-09-27T06:19:00Z'
WINDOW = f"j.created_at >= '{START}'::timestamptz AND j.created_at < '{END}'::timestamptz"
SELECTED = f"""WITH selected AS (
 SELECT coalesce(cs.task_id,ds.task_id) task_id FROM ai_generation_jobs j
 JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 WHERE {WINDOW} ORDER BY j.created_at LIMIT 10
)
"""
QUERIES = {
    'dialogue': (10, f"""
 SELECT left(md5(t.id::text),12) ref,t.created_at,t.state,t.failure_code,
 i.state intent_state,i.failure_code intent_failure,
 round(extract(epoch FROM t.started_at-t.created_at)::numeric,3) queue_s,
 round(extract(epoch FROM t.finished_at-t.started_at)::numeric,3) execution_s
 FROM ai_designer_turns t LEFT JOIN designer_generation.intents i ON i.id=t.id
 WHERE t.created_at >= '{START}'::timestamptz AND t.created_at < '{END}'::timestamptz
 ORDER BY t.created_at LIMIT 10
"""),
    'generation': (10, f"""
 SELECT left(md5(j.id::text),12) ref,left(md5(coalesce(cs.task_id,ds.task_id)::text),12) engine_ref,
 j.created_at,j.started_at,j.completed_at,a.agent,j.status,j.error_code,j.attempt_count,
 j.provider,j.model,j.provider_invoked,c.status credits_state,
 round(extract(epoch FROM j.started_at-j.created_at)::numeric,3) queue_s,
 round(extract(epoch FROM j.completed_at-j.started_at)::numeric,3) execution_s
 FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 LEFT JOIN ai_credit_reservations c ON c.generation_id=j.id AND c.attempt_count=greatest(1,j.attempt_count)
 WHERE {WINDOW} ORDER BY j.created_at LIMIT 10
"""),
    'engine_events': (80, SELECTED + """
 SELECT left(md5(e.task_id::text),12) engine_ref,e.sequence,
 e.event->>'occurred_at' occurred_at,e.event->>'event_type' event_type,
 e.event->>'status' status,e.event->'data'->>'stage' stage,
 e.event->'data'->>'failure_code' failure_code,e.event->'data'->>'http_status' http_status,
 e.event->'data'->>'quality_passed' quality_passed,
 e.event->'data'->>'visual_reviewed' visual_reviewed,e.event->'data'->>'visual_passed' visual_passed
 FROM selected s JOIN agent_runtime_task_traces e ON e.task_id=s.task_id
 ORDER BY e.task_id,e.sequence LIMIT 80
"""),
    'display_failures': (20, SELECTED + """
 SELECT left(md5(e.task_id::text),12) engine_ref,
 f->>'kind' output_kind,f->>'stage' stage,f->>'code' code,f->>'attempts' attempts
 FROM selected s JOIN agent_runtime_task_traces e ON e.task_id=s.task_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE
 WHEN jsonb_typeof(e.event->'data'->'diagnostic'->'failures')='array'
 THEN e.event->'data'->'diagnostic'->'failures' ELSE '[]'::jsonb END) f
 WHERE e.event->>'event_type'='presentation_failed'
 ORDER BY e.task_id,e.sequence LIMIT 20
"""),
    'display_reviews': (20, SELECTED + """
 SELECT left(md5(e.task_id::text),12) engine_ref,
 r->>'kind' output_kind,r->>'reviewed' reviewed,r->>'passed' passed,r->>'score' score,
 r->>'product_fidelity_score' fidelity,r->>'aesthetic_coherence' aesthetic,
 r->>'presentation_intent_satisfied' intent_met,r->>'review_failure_code' review_failure_code,
 r->>'scene_compliance_score' scene_score,r->>'core_design_preserved' core_preserved,
 r->>'product_structure_valid' structure_valid,r->>'missing_requirement_count' missing_count,
 r->>'violation_count' violation_count
 FROM selected s JOIN agent_runtime_task_traces e ON e.task_id=s.task_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE
 WHEN jsonb_typeof(e.event->'data'->'diagnostic'->'reviews')='array'
 THEN e.event->'data'->'diagnostic'->'reviews' ELSE '[]'::jsonb END) r
 WHERE e.event->>'event_type'='presentation_failed'
 ORDER BY e.task_id,e.sequence LIMIT 20
"""),
    'model_calls': (40, SELECTED + """
 SELECT left(md5(m.task_id::text),12) engine_ref,m.capability,m.started_at,m.completed_at,
 round(extract(epoch FROM m.completed_at-m.started_at)::numeric,3) receipt_s,
 m.receipt IS NOT NULL has_receipt
 FROM selected s JOIN agent_model_invocations m ON m.task_id=s.task_id
 ORDER BY m.started_at LIMIT 40
"""),
    'review_receipts': (8, SELECTED + """
 SELECT left(md5(m.task_id::text),12) engine_ref,m.started_at,m.completed_at,
 m.receipt->'output'->>'reviewed' reviewed,m.receipt->'output'->>'passed' passed,
 m.receipt->'output'->>'score' score,m.receipt->'output'->>'product_fidelity_score' fidelity,
 m.receipt->'output'->>'aesthetic_coherence' aesthetic,
 m.receipt->'output'->>'presentation_intent_satisfied' intent_met,
 m.receipt->'output'->>'scene_compliance_score' scene_score,
 m.receipt->'output'->>'core_intent_preserved' core_preserved,
 m.receipt->'output'->>'product_structure_valid' structure_valid,
 CASE WHEN jsonb_typeof(m.receipt->'output'->'missing_requirements')='array'
 THEN jsonb_array_length(m.receipt->'output'->'missing_requirements') END missing_count,
 CASE WHEN jsonb_typeof(m.receipt->'output'->'violations')='array'
 THEN jsonb_array_length(m.receipt->'output'->'violations') END violation_count,
 m.receipt->'output'->'try_on'->>'person_count' person_count,
 m.receipt->'output'->'try_on'->>'same_person' same_person,
 m.receipt->'output'->'try_on'->>'person_reference_sufficient' person_reference_sufficient,
 m.receipt->'output'->'try_on'->>'person_consistency_score' person_score,
 m.receipt->'output'->'try_on'->>'head_fully_visible' head_visible,
 m.receipt->'output'->'try_on'->>'feet_fully_visible' feet_visible
 FROM selected s JOIN agent_model_invocations m ON m.task_id=s.task_id
 WHERE left(md5(m.task_id::text),12)='e87871affaff' AND m.capability='vision'
 ORDER BY m.started_at LIMIT 8
"""),
    'garment_review_receipts': (12, SELECTED + """
 SELECT left(md5(m.task_id::text),12) engine_ref,m.started_at,g.ordinality garment_index,
 g.value->>'slot' slot,g.value->>'present' present,g.value->>'correct_slot' correct_slot,
 g.value->>'sufficiently_visible' sufficiently_visible,g.value->>'design_preserved' design_preserved,
 g.value->>'fidelity_score' fidelity
 FROM selected s JOIN agent_model_invocations m ON m.task_id=s.task_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE
 WHEN jsonb_typeof(m.receipt->'output'->'try_on'->'garments')='array'
 THEN m.receipt->'output'->'try_on'->'garments' ELSE '[]'::jsonb END) WITH ORDINALITY g
 WHERE left(md5(m.task_id::text),12)='e87871affaff' AND m.capability='vision'
 ORDER BY m.started_at,g.ordinality LIMIT 12
"""),
}
# The original six sections have already been received; keep this follow-up small.
QUERIES = {key: value for key, value in QUERIES.items()
           if key in {'display_reviews', 'review_receipts', 'garment_review_receipts'}}
FIELDS = set('ref engine_ref created_at started_at completed_at occurred_at state failure_code intent_state intent_failure queue_s execution_s agent status error_code attempt_count provider model provider_invoked credits_state sequence event_type stage http_status quality_passed visual_reviewed visual_passed output_kind code attempts reviewed passed score fidelity aesthetic intent_met capability receipt_s has_receipt'.split())
DATES = {'created_at', 'started_at', 'completed_at', 'occurred_at'}
FIELDS.update('review_failure_code scene_score core_preserved structure_valid missing_count violation_count person_count same_person person_reference_sufficient person_score head_visible feet_visible garment_index slot present correct_slot sufficiently_visible design_preserved'.split())
RUNTIME_FIELDS = {'model_request_timeout_seconds', 'model_image_request_timeout_seconds',
                  'direct_ark_vision_max_output_tokens'}


class DiagnosticFailure(Exception):
    pass


def query(statement):
    sql = "BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='2s';\n"
    sql += "SELECT coalesce(json_agg(r),'[]'::json) FROM (\n" + statement + ") r;\nROLLBACK;"
    command = ['docker', 'exec', '-i', PREFIX + '-app-db', 'sh', '-c',
               'exec psql -X -qAt --no-password -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate '
               '-U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}"']
    try:
        result = subprocess.run(command, input=sql, text=True, encoding='utf-8', capture_output=True, timeout=15)
    except subprocess.TimeoutExpired:
        raise DiagnosticFailure('PROCESS_TIMEOUT') from None
    except OSError:
        raise DiagnosticFailure('PROCESS_UNAVAILABLE') from None
    if result.returncode:
        match = re.search(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5})(?:\s|:|$)', result.stderr)
        raise DiagnosticFailure('SQLSTATE_' + match.group(1) if match else 'COMMAND_FAILED')
    return result.stdout


def parse_rows(output, limit):
    # json_agg(record) contains physical newlines. Parse the whole document.
    rows = json.loads(output)
    if not isinstance(rows, list) or len(rows) > limit:
        raise DiagnosticFailure('OUTPUT_INVALID')
    for row in rows:
        if not isinstance(row, dict) or not set(row) <= FIELDS:
            raise DiagnosticFailure('OUTPUT_INVALID')
        for key, value in row.items():
            if value is None or isinstance(value, (bool, int, float)):
                continue
            if not isinstance(value, str):
                raise DiagnosticFailure('OUTPUT_INVALID')
            if key in DATES:
                datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
            elif not re.fullmatch(r'[A-Za-z0-9_.:-]{1,100}', value):
                # Do not print a provider's arbitrary message, prompt or URL.
                row[key] = '[redacted]'
    return rows


def emit(value):
    print(json.dumps(value, ensure_ascii=False, allow_nan=False), flush=True)


def runtime_limits():
    # Print exactly three numeric settings, never environment or Settings repr.
    code = """import json
try:
 from app.config.settings import Settings
 s=Settings()
 print(json.dumps({k:getattr(s,k) for k in ('model_request_timeout_seconds','model_image_request_timeout_seconds','direct_ark_vision_max_output_tokens')}))
except Exception:
 print('{}')
"""
    try:
        result = subprocess.run(['docker', 'exec', PREFIX + '-agent', 'python', '-c', code],
                                text=True, encoding='utf-8', capture_output=True, timeout=15)
        values = json.loads(result.stdout)
        if (result.returncode or not isinstance(values, dict) or set(values) != RUNTIME_FIELDS
                or any(type(v) not in (int, float) or not 0 < v <= 4000 for v in values.values())):
            raise DiagnosticFailure('RUNTIME_LIMITS_UNAVAILABLE')
        return values
    except (OSError, subprocess.TimeoutExpired, ValueError):
        raise DiagnosticFailure('RUNTIME_LIMITS_UNAVAILABLE') from None


def main():
    emit({'kind': 'diagnostic_scope', 'startUtc': START, 'endUtcExclusive': END,
          'readOnly': True, 'paidCalls': 0,
          'note': 'Correlate by native submit timestamps; the window may include other activity. receipt_s includes transport/provider/journal time.'})
    passed = 0
    for kind, (limit, statement) in QUERIES.items():
        try:
            rows = parse_rows(query(statement), limit)
            emit({'kind': kind, 'rows': rows, 'limitReached': len(rows) == limit})
            passed += 1
        except (DiagnosticFailure, ValueError, TypeError) as error:
            emit({'kind': 'diagnostic_error', 'phase': kind,
                  'code': str(error) if isinstance(error, DiagnosticFailure) else 'OUTPUT_INVALID'})
    try:
        emit({'kind': 'runtime_limits', **runtime_limits()})
        passed += 1
    except DiagnosticFailure as error:
        emit({'kind': 'diagnostic_error', 'phase': 'runtime_limits', 'code': str(error)})
    total = len(QUERIES) + 1
    emit({'kind': 'diagnostic_summary', 'version': 2, 'status': 'complete' if passed == total else 'partial',
          'successfulSections': passed, 'sections': total, 'readOnly': True})
    return 0 if passed == total else 1


if __name__ == '__main__':
    raise SystemExit(main())
