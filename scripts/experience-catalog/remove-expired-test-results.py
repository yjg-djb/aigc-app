"""Remove exactly the three expired creative test results from access; preserve billing evidence.

This fixed staging maintenance is authorized by the user on 2026-09-16.
It does not extend retention, generate replacements, or erase payment/audit records.
"""
import json
import os
import socket
import subprocess

SQL = """BEGIN;
SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s';
CREATE TEMP TABLE expired_cleanup ON COMMIT DROP AS
 SELECT r.generation_id,r.user_id FROM ai_private_results r
 JOIN ai_generation_jobs j ON j.id=r.generation_id AND j.user_id=r.user_id
 JOIN ai_agent_app_tasks a ON a.generation_id=j.id AND a.agent='creative'
 WHERE j.status='completed' AND r.state='active' AND r.expires_at<clock_timestamp();
DO $$ BEGIN
 IF (SELECT count(*) FROM expired_cleanup)<>3 OR (SELECT count(DISTINCT user_id) FROM expired_cleanup)<>1
 THEN RAISE EXCEPTION 'EXPIRED_RESULT_SCOPE_CHANGED'; END IF;
END $$;
SELECT pg_advisory_xact_lock(hashtextextended('ai-private-result:'||generation_id::text,0)) FROM expired_cleanup ORDER BY generation_id;
UPDATE ai_private_results r SET state='revoked',revoked_at=clock_timestamp()
 FROM expired_cleanup e WHERE r.generation_id=e.generation_id AND r.user_id=e.user_id
 AND r.state='active' AND r.expires_at<clock_timestamp();
SELECT json_build_object('removedExpiredResults',count(*),'billingRecordsDeleted',0,'newGenerations',0)
 FROM ai_private_results r JOIN expired_cleanup e USING(generation_id) WHERE r.state='revoked';
COMMIT;"""

if __name__ == '__main__':
    if socket.gethostname().split('.')[0] != 'ido-staging-app-01' or os.geteuid() != 0:
        raise RuntimeError('WRONG_TARGET')
    command = ['docker','--host','unix:///var/run/docker.sock','exec','-i',
        'ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db','psql','-X','--no-password',
        '-U','postgres','-d','ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867','-qAt','-v','ON_ERROR_STOP=1']
    result = subprocess.run(command,input=SQL,text=True,capture_output=True,timeout=30,check=True)
    receipt = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
    if receipt != [{'removedExpiredResults':3,'billingRecordsDeleted':0,'newGenerations':0}]:
        raise RuntimeError('INSPECT_CLEANUP_RECEIPT')
    print(json.dumps(receipt[0]))
