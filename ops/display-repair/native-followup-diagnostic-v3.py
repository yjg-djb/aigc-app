#!/usr/bin/env python3
"""Bounded read-only evidence for the six 2026-09-27 native tests. No paid calls or writes."""
import json
import re
import subprocess

PREFIX = 'ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867'
SQL = r"""
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT coalesce(json_agg(r),'[]'::json) FROM (
 SELECT t.id,t.session_id,t.expected_version,i.expected_price_version,s.template,t.attributes,t.result,t.message,t.created_at,
  previous.task_id previous_task_id,previous.brief_json previous_brief
 FROM ai_designer_turns t JOIN designer_generation.intents i ON i.id=t.id
 JOIN ai_designer_sessions s ON s.id=t.session_id AND s.user_id=t.user_id
 LEFT JOIN LATERAL (
  SELECT source.task_id,source.brief_json FROM (
   SELECT g.id FROM ai_designer_generations g WHERE g.session_id=t.session_id AND g.user_id=t.user_id
    AND g.session_version<t.expected_version+1 AND g.created_at<=i.updated_at
   ORDER BY g.created_at DESC,g.id DESC LIMIT 1
  ) latest LEFT JOIN ai_confirmed_design_sources source ON source.generation_id=latest.id AND source.user_id=t.user_id
 ) previous ON true
 WHERE t.created_at >= '2026-09-27T01:40:40Z'::timestamptz AND t.created_at < '2026-09-27T02:41:00Z'::timestamptz
  AND i.failure_code='AI_AGENT_INPUT_REVIEW_REQUIRED' AND t.state='completed'
 ORDER BY t.created_at LIMIT 10
) r;
ROLLBACK;
"""
TIMINGS_SQL = r"""
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT json_build_object('kind','dialogue','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(t.id::text),12) ref,t.created_at,t.state,i.failure_code,
  round(extract(epoch FROM t.started_at-t.created_at)::numeric,3) queue_s,
  round(extract(epoch FROM t.finished_at-t.started_at)::numeric,3) dialogue_s
 FROM ai_designer_turns t LEFT JOIN designer_generation.intents i ON i.id=t.id
 WHERE t.created_at BETWEEN '2026-09-27T01:40:40Z'::timestamptz AND '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY t.created_at LIMIT 20
) r;
SELECT json_build_object('kind','generation','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(j.id::text),12) ref,left(md5(coalesce(cs.task_id,ds.task_id)::text),12) engine_ref,
  j.created_at,a.agent,j.status,j.error_code,j.attempt_count,c.status credits_state,
  round(extract(epoch FROM j.started_at-j.created_at)::numeric,3) queue_s,
  round(extract(epoch FROM j.completed_at-j.started_at)::numeric,3) execution_s
 FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 LEFT JOIN ai_credit_reservations c ON c.generation_id=j.id AND c.attempt_count=greatest(1,j.attempt_count)
 WHERE j.created_at BETWEEN '2026-09-27T01:40:40Z'::timestamptz AND '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY j.created_at LIMIT 20
) r;
SELECT to_regclass('public.agent_model_invocations') IS NOT NULL AS has_calls \gset
\if :has_calls
WITH selected AS (
 SELECT coalesce(cs.task_id,ds.task_id) task_id FROM ai_generation_jobs j
 JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 WHERE j.created_at BETWEEN '2026-09-27T01:40:40Z'::timestamptz AND '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY j.created_at LIMIT 20
)
SELECT json_build_object('kind','model_calls','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(m.task_id::text),12) engine_ref,m.capability,m.started_at,
  round(extract(epoch FROM m.completed_at-m.started_at)::numeric,3) receipt_s,m.receipt IS NOT NULL has_receipt
 FROM selected s JOIN agent_model_invocations m ON m.task_id=s.task_id ORDER BY m.started_at LIMIT 60
) r;
\endif
ROLLBACK;
"""
JS = r"""
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assessGenerationSafety } from '/app/server/context/ai-generation.ts';
import { generationIpReviewText } from '/app/server/context/ai-generation-safety-text.ts';
import { compileDesignerGeneration } from '/app/server/context/designer-generation.ts';
const rows=JSON.parse(readFileSync(0,'utf8'));
const known=new Set(['creative_agent','creative','text','request_text','product_type','constraints','title','preferences','styles','colors','elements','scenes','base_brief','revision_instruction','designer_origin','brief','designelements','style','usecase']);
const pattern=/仿制|高仿|商标|logo|trademark|名人|celebrity/iu;
const hash=(s,algorithm='sha256')=>createHash(algorithm).update(s).digest('hex');
// User-supplied evidence identifies this one synthetic native test. Show only the
// short clause around its trigger, never other users' prompts or whole briefs.
const targetRef='be5f59a484f0';
const targetFingerprint='9077c16de768a2377823f43cae47686b5726e5af87df5dc15e9e3ac28812a96c';
function triggerContexts(value,ref,fingerprint,path){
 if(ref!==targetRef||fingerprint!==targetFingerprint||path!=='$.creative_agent.creative.text')return [];
 return [...value.matchAll(/商标/gu)].slice(0,2).map(match=>{
  const start=Math.max(0,match.index-40),end=Math.min(value.length,match.index+match[0].length+40);
  const text=value.slice(start,end)
   .replace(/https?:\/\/[^\s，。；;]+/giu,'[url]')
   .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu,'[email]')
   .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/giu,'[id]')
   .replace(/[a-z0-9_/-]{24,}/giu,'[identifier]');
  return {text,leftTruncated:start>0,rightTruncated:end<value.length};
 });
}
console.log(JSON.stringify({kind:'live_compiler',sha256:hash(readFileSync('/app/server/context/designer-generation.ts')),rows:rows.length,method:'read-only reconstruction from persisted turn, immutable session template and prior generation; not a paid replay'}));
for(const row of rows){
 const ref=hash(row.id,'md5').slice(0,12);
 try{
  const session={id:row.session_id,projectId:row.session_id,template:row.template,attributes:row.attributes,
   design:row.result,version:row.expected_version+1,status:'idle',messages:[],failureCode:null,updatedAt:row.created_at,latestGeneration:null};
  const previous=row.previous_task_id?{taskId:row.previous_task_id,brief:JSON.parse(row.previous_brief),instruction:`本次累计设计要求（属性修改已合并，以此为准）：${row.result.generationPrompt}`} : undefined;
  const command=compileDesignerGeneration(session,{idempotencyKey:row.id,expectedVersion:session.version,expectedPriceVersion:row.expected_price_version},previous);
  const assessment=assessGenerationSafety(command.input), fields=[], fieldEvidence=[];
  let budget=5000;
  function visit(value,path,depth=0){
   if(--budget<0||depth>12||fields.length>=16)return;
   if(typeof value==='string'){if(pattern.test(value)){
    fields.push(path);
    // Free text is limited to the already identified test's trigger context above.
    fieldEvidence.push({path,sha256:hash(value),characters:value.length,
     matchedTerms:[...new Set(value.match(/仿制|高仿|商标|logo|trademark|名人|celebrity/giu)??[])].map(s=>s.toLowerCase()),
     explicitOriginal:/\boriginal\b|原创/iu.test(value),
     geometry:[...new Set(value.match(/\b(?:circle|triangle|square|rectangle|diamond|wave|mountain)\b|圆形|圆环|三角形|正方形|矩形|菱形|波浪|山峰/giu)??[])].map(s=>s.toLowerCase()),
     sentenceCount:value.split(/[。.!?！？;；\n]+/u).filter(s=>s.trim()).length,
     fieldOnlyDecision:assessGenerationSafety({prompt:value}).decision,
     triggerContexts:triggerContexts(value,ref,assessment.fingerprint,path)});
   }}
   else if(Array.isArray(value))value.forEach((v,i)=>visit(v,`${path}[${i}]`,depth+1));
   else if(value&&typeof value==='object')for(const [key,v] of Object.entries(value)){
    if(pattern.test(key))fields.push(`${path}.[field-name]`);
    visit(v,`${path}.${known.has(key)?key:'[field]'}`,depth+1);
   }
  }
  if(assessment.decision==='review')visit(JSON.parse(generationIpReviewText(command.input)),'$');
  console.log(JSON.stringify({kind:'admission',turn_ref:ref,created_at:row.created_at,userDecision:assessGenerationSafety({prompt:row.message}).decision,
   compiledDecision:assessment.decision,policyVersion:assessment.policyVersion,ruleIds:assessment.ruleIds,inputFingerprint:assessment.fingerprint,
   reviewFields:fields,fieldEvidence,hasPrevious:!!previous}));
 }catch(error){console.log(JSON.stringify({kind:'admission',turn_ref:ref,status:'reconstruction-failed',code:/^AI_[A-Z0-9_]+$/.test(error.code??'')?error.code:'DIAGNOSTIC_RECONSTRUCTION_FAILED'}));}
}
"""


class DiagnosticFailure(Exception):
    def __init__(self, code):
        self.code = code


def run(args, input_text=None):
    try:
        result = subprocess.run(args, input=input_text, text=True, encoding='utf-8', capture_output=True, timeout=30)
    except subprocess.TimeoutExpired:
        raise DiagnosticFailure('PROCESS_TIMEOUT') from None
    except OSError:
        raise DiagnosticFailure('PROCESS_UNAVAILABLE') from None
    if result.returncode:
        # psql VERBOSITY=sqlstate emits the database code without SQL/row context.
        # Even if a host emits verbose stderr, no free text is forwarded.
        match = re.search(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5})(?:\s|:|$)', result.stderr)
        raise DiagnosticFailure('SQLSTATE_' + match.group(1) if match else 'COMMAND_FAILED')
    return result.stdout


def query(sql):
    return run(['docker', 'exec', '-i', PREFIX + '-app-db', 'sh', '-c',
                'exec psql -X -qAt --no-password -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate '
                '-U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}"'], sql)


def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def evidence_lines(output, allowed):
    for line in output.splitlines():
        value = json.loads(line)
        if not isinstance(value, dict) or value.get('kind') not in allowed:
            raise DiagnosticFailure('DIAGNOSTIC_OUTPUT_INVALID')
        emit(value)


def evidence_document(output, kind):
    # PostgreSQL json_agg(record) inserts physical newlines between records.
    # Each timing SELECT returns ONE document, not JSON Lines. Empty-array tests
    # do not exercise this; parsing each physical line breaks nonempty results.
    value = json.loads(output)
    limit = {'dialogue': 20, 'generation': 20, 'model_calls': 60}[kind]
    if (not isinstance(value, dict) or value.get('kind') != kind
            or not isinstance(value.get('rows'), list) or len(value['rows']) > limit
            or not all(isinstance(row, dict) for row in value['rows'])):
        raise DiagnosticFailure('DIAGNOSTIC_OUTPUT_INVALID')
    emit(value)


def timing_queries():
    # Separate transactions prevent one failed query from aborting/discarding the
    # successful dialogue and generation evidence. No new provider calls.
    body = TIMINGS_SQL.split("SET LOCAL statement_timeout='5s';", 1)[1]
    app, model = body.split("SELECT to_regclass('public.agent_model_invocations')", 1)
    for kind, statement in zip(('dialogue', 'generation'), app.strip().split(';')[:2]):
        yield kind, "BEGIN READ ONLY; SET LOCAL statement_timeout='5s';\n" + statement + ';\nROLLBACK;'
    model = model.split('\\if :has_calls', 1)[1].split('\\endif', 1)[0]
    yield 'model_calls', "BEGIN READ ONLY; SET LOCAL statement_timeout='5s';\n" + model + '\nROLLBACK;'


def attempt(phase, action):
    try:
        action()
        return True
    except (DiagnosticFailure, ValueError, TypeError) as error:
        emit({'kind': 'diagnostic_error', 'phase': phase,
              'code': error.code if isinstance(error, DiagnosticFailure) else 'OUTPUT_INVALID'})
        return False


def main():
    # Full prompts stay within server process memory and are passed only to its existing API container.
    def admission():
        rows = json.loads(query(SQL))
        if not isinstance(rows, list) or len(rows) > 10:
            raise DiagnosticFailure('BOUNDED_RESULT_REQUIRED')
        report = run(['docker', 'exec', '-i', PREFIX + '-api', 'node', '--input-type=module', '-e', JS], json.dumps(rows))
        evidence_lines(report, ('live_compiler', 'admission'))
    checks = [attempt('admission', admission)]
    for kind, sql in timing_queries():
        checks.append(attempt(kind, lambda sql=sql, kind=kind: evidence_document(query(sql), kind)))
    emit({'kind': 'diagnostic_summary', 'version': 3,
          'status': 'complete' if all(checks) else 'partial',
          'successfulSections': sum(checks), 'sections': len(checks), 'readOnly': True})
    return 0 if all(checks) else 1


if __name__ == '__main__':
    raise SystemExit(main())
