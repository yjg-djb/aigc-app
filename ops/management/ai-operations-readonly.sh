#!/bin/sh
# Run in the existing Aliyun server terminal. Read-only; no provider HTTP calls.
sudo python3 - <<'PY'
import json
import subprocess

P = 'ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-'
def run(args, data=None):
    return subprocess.run(args, input=data, text=True, capture_output=True, check=True, timeout=25).stdout
try:
    print('=== 固定候选服务（不输出凭据） ===')
    for suffix in ('api', 'agent', 'app-db'):
        item = json.loads(run(['docker', 'inspect', P + suffix]))[0]
        env = dict(x.split('=', 1) for x in item['Config'].get('Env', []) if '=' in x)
        allowed = ('AI_OPERATIONS_ENABLED', 'AI_OPERATIONS_SCHEMA_SHA256', 'AGENT_APP_DESIGNER_ENABLED',
                   'AGENT_APP_DESIGNER_ALLOWANCE_ID', 'AGENT_APP_DESIGNER_MODEL', 'DIRECT_ARK_ENABLED',
                   'DIRECT_ARK_ALLOWANCE_ID', 'DIRECT_ARK_IMAGE_MODEL', 'DIRECT_ARK_VISION_MODEL')
        print(json.dumps({'service': suffix, 'image': item['Image'], 'running': item['State']['Running'],
                          'settings': {k: env[k] for k in allowed if k in env}}, ensure_ascii=False))
    sql = """BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT json_build_object('checked_at',clock_timestamp(),'operations_schema_present',to_regnamespace('ai_operations') IS NOT NULL);
SELECT json_build_object('model_allowances',coalesce(json_agg(x),'[]'::json)) FROM
 (SELECT id,policy_sha256,image_limit,image_used,vision_limit,vision_used,expires_at,revoked FROM agent_model_allowances ORDER BY id) x;
SELECT json_build_object('dialogue_allowances',coalesce(json_agg(x),'[]'::json)) FROM
 (SELECT id,maximum_calls,used_calls,daily_user_limit,expires_at FROM ai_designer_allowances ORDER BY id) x;
SELECT json_build_object('review_scopes',coalesce(json_agg(x),'[]'::json)) FROM
 (SELECT b.scope_hash,b.max_calls,count(r.data_id) AS used FROM ai_agent_safety_budgets b LEFT JOIN ai_agent_safety_reviews r USING(scope_hash) GROUP BY b.scope_hash,b.max_calls) x;
SELECT json_build_object('approved_models',count(*),'currently_resolvable',count(*) FILTER(WHERE EXISTS
 (SELECT 1 FROM ai_agent_media_sources s WHERE s.user_id=m.source_user_id AND
 ((s.company_asset_id IS NOT NULL AND s.company_asset_id=m.company_asset_id) OR
 (s.generation_id IS NOT NULL AND s.generation_id=m.generation_id))))) FROM ai_agent_system_models m WHERE m.state='approved';
SELECT json_build_object('company_asset_states',coalesce(json_agg(x),'[]'::json)) FROM
 (SELECT state,expires_at,count(*) AS total FROM ai_agent_company_assets GROUP BY state,expires_at ORDER BY expires_at) x;
ROLLBACK;
"""
    print('=== 当前账本与系统模特（不含账号、图片地址或素材正文） ===')
    print(run(['docker', 'exec', '-i', P + 'app-db', 'psql', '-X', '-qAt', '--no-password',
               '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'], sql))
except (subprocess.SubprocessError, ValueError, KeyError):
    raise SystemExit('READ_ONLY_CHECK_FAILED: 不输出原始环境或数据库错误；请告知检查失败。')
PY
