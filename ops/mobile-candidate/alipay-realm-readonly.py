"""Run on the existing staging host: project only flow names, execution flags and scope mapper names/keys."""
import datetime
import json
import re
import socket
import subprocess

DEPLOYMENT = "34bcd68236c945dcaa6c181b1d505867"
SQL = """
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5000ms';
WITH target AS (SELECT id,enabled,browser_flow FROM realm WHERE name='ido-candidate-34bcd68236c945dcaa6c181b1d505867')
SELECT json_build_object(
 'realmFound',EXISTS(SELECT 1 FROM target),
 'enabled',(SELECT enabled FROM target),
 'browserFlow',(SELECT f.alias FROM authentication_flow f JOIN target r ON f.id=r.browser_flow),
 'flows',COALESCE((SELECT json_agg(t ORDER BY alias) FROM (SELECT f.alias,f.provider_id AS provider,f.top_level AS "topLevel",f.built_in AS "builtIn" FROM authentication_flow f JOIN target r ON f.realm_id=r.id) t),'[]'::json),
 'executions',COALESCE((SELECT json_agg(t ORDER BY flow,priority) FROM (SELECT f.alias AS flow,e.authenticator,e.requirement,e.priority,sub.alias AS "subFlow" FROM authentication_execution e JOIN target r ON e.realm_id=r.id JOIN authentication_flow f ON f.id=e.flow_id LEFT JOIN authentication_flow sub ON sub.id=e.auth_flow_id) t),'[]'::json),
 'scopes',COALESCE((SELECT json_agg(t ORDER BY name) FROM (SELECT s.name,s.protocol,COALESCE((SELECT json_agg(json_build_object('name',p.name,'type',p.protocol_mapper_name,'configKeys',(SELECT json_agg(c.name ORDER BY c.name) FROM protocol_mapper_config c WHERE c.protocol_mapper_id=p.id)) ORDER BY p.name) FROM protocol_mapper p WHERE p.client_scope_id=s.id),'[]'::json) AS mappers FROM client_scope s JOIN target r ON s.realm_id=r.id WHERE s.name IN ('basic','profile','email')) t),'[]'::json),
 'targetClients',COALESCE((SELECT json_agg(c.client_id ORDER BY c.client_id) FROM client c JOIN target r ON c.realm_id=r.id WHERE c.client_id IN ('ido-alipay-spike','ido-alipay-spike-release')),'[]'::json)
);
ROLLBACK;
"""


def run():
    if socket.gethostname().split(".")[0] != "ido-staging-app-01":
        raise ValueError("wrong host")
    result = subprocess.run(["sudo", "-n", "docker", "ps", "-q", "--no-trunc", "--filter",
                             "label=io.ido.mobile-candidate-deployment=" + DEPLOYMENT,
                             "--filter", "label=io.ido.mobile-candidate-role=identity-db"],
                            capture_output=True, text=True, timeout=15, check=True)
    identifiers = result.stdout.splitlines()
    if len(identifiers) != 1 or not re.fullmatch(r"[a-f0-9]{64}", identifiers[0]):
        raise ValueError("identity database not unique")
    query = subprocess.run(["sudo", "-n", "docker", "exec", "-i", identifiers[0], "psql",
                            "--no-password", "--username", "keycloak", "--dbname", "keycloak",
                            "-XAtq", "--set", "ON_ERROR_STOP=1"],
                           input=SQL, capture_output=True, text=True, timeout=15, check=True)
    if len(query.stdout) > 65536:
        raise ValueError("unexpected output")
    value = json.loads(query.stdout)
    return {"scope": "alipay-realm-public-configuration", "host": "ido-staging-app-01",
            "observedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            **value, "serverModified": False, "registrationValidated": False}



if __name__ == "__main__":
    try:
        print(json.dumps(run(), ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        # Do not print database errors, credentials or unrelated rows.
        print('{"status":"ALIPAY_OIDC_READONLY_FAILED","serverModified":false}')
        raise SystemExit(1)
