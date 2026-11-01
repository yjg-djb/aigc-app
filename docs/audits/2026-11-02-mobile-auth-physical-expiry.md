# Physical expiry of authentication records

The explicit maintenance module removes expired SMS challenges, SMS quota reservations older
than 24 hours, and native-login quota reservations older than ten minutes. These are the existing
source-module windows. It does not shorten a live challenge, erase live anti-abuse reservations,
change the resend interval, send an SMS, or access a provider account.

Each turn deletes at most 1,000 rows per table and reports a real remaining backlog. The dedicated
NOLOGIN/NOINHERIT role has no direct SELECT or DML on phone/digest/quota tables; it may invoke
only the fixed, expiry-filtered function. Unknown source fields, source triggers, policies, incoming
foreign keys, changed row-security configuration, altered privileged functions and widened worker
source rights are refused before the purge function is invoked. No private values appear in results.

Five real isolated PostgreSQL tests passed with zero skipped: expired-versus-live records, denied
direct reads/deletes, bounded 1,001-record backlog, source schema/trigger drift, and function/capability
tampering. Strict TypeScript checks passed. The tests used synthetic phone text and never sent
messages. Original source SQL and original 31 dirty files were preserved.

The private version table is an explicit extension in the full shape allow-list. Shape allowance
is not authority or data-deletion acceptance. The production scheduler and dedicated login must
be provisioned in the final manual deployment; importing this module does not start maintenance.
