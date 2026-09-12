"""Run on the existing staging host: project only public payment-client metadata."""
import json
import re
import socket
import subprocess

DEPLOYMENT = "34bcd68236c945dcaa6c181b1d505867"
SQL = """
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5000ms';
SELECT json_build_object(
  'realmFound', EXISTS(SELECT 1 FROM realm WHERE name = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'),
  'clients', COALESCE((SELECT json_agg(row_to_json(c)) FROM (
    SELECT c.client_id AS "clientId", c.enabled, c.protocol, c.public_client AS "publicClient"
    FROM client c JOIN realm r ON r.id = c.realm_id
    WHERE r.name = 'ido-candidate-34bcd68236c945dcaa6c181b1d505867'
      AND c.client_id IN ('ido-alipay-spike', 'ido-alipay-spike-release')
    ORDER BY c.client_id
  ) c), '[]'::json)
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
    if len(query.stdout) > 8192:
        raise ValueError("unexpected output")
    value = json.loads(query.stdout)
    return {"scope": "alipay-public-client-existence-only", "host": "ido-staging-app-01",
            "realmFound": value["realmFound"], "clients": value["clients"],
            "serverModified": False, "registrationValidated": False}


if __name__ == "__main__":
    try:
        print(json.dumps(run(), ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        # Do not print database errors, credentials or unrelated rows.
        print('{"status":"ALIPAY_OIDC_READONLY_FAILED","serverModified":false}')
        raise SystemExit(1)
