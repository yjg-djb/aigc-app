import { timingSafeEqual } from "node:crypto";
import type { Database } from "../../core/database.ts";
import type { PhoneRegistrationStore, RegistrationClaim } from "../../context/phone-registration.ts";
interface Row { id: string; domain: RegistrationClaim["domain"]; phone: string; digest: string; expires_at: Date;
  attempts: number; state: string; fingerprint: string | null; lease_until: Date | null; subject: string | null }
export function createPostgresPhoneRegistrationStore(db: Database): PhoneRegistrationStore {
  return {
    reserve(keys, now) { return db.run(async tx => {
      for (const quota of [...keys].sort((a, b) => a.key.localeCompare(b.key))) await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [quota.key]);
      for (const quota of keys) {
        const result = await tx.query<{ n: string }>("SELECT count(*)::text n FROM phone_registration.quotas WHERE key=$1 AND sent_at>$2", [quota.key, new Date(now - quota.period)]);
        if (Number(result.rows[0]?.n ?? quota.limit) >= quota.limit) return false;
      }
      for (const quota of keys) await tx.query("INSERT INTO phone_registration.quotas(key,sent_at) VALUES($1,$2)", [quota.key, new Date(now)]);
      return true;
    }); },
    async challenge(p) { await db.query("INSERT INTO phone_registration.requests(id,domain,phone,digest,expires_at) VALUES($1,$2,$3,$4,$5)", [p.id,p.domain,p.phone,p.digest,new Date(p.expires)]); },
    async cancel(id) { await db.query("UPDATE phone_registration.requests SET state='cancelled' WHERE id=$1 AND state='pending'", [id]); },
    claim(p) { return db.run(async tx => {
      const row = (await tx.query<Row>("SELECT * FROM phone_registration.requests WHERE id=$1 FOR UPDATE", [p.id])).rows[0];
      if (!row || row.domain !== p.domain || row.phone !== p.phone || row.state === "cancelled") return "invalid";
      if (row.state !== "pending") {
        if (row.fingerprint !== p.fingerprint) return "changed";
        if (row.subject) return { ...p, subject: row.subject };
        if (row.lease_until && new Date(row.lease_until).getTime() > p.now) return "busy";
        // A bounded recovery window avoids turning a consumed SMS into an indefinite credential.
        if (p.now > new Date(row.expires_at).getTime() + 25 * 60_000) return "invalid";
      } else {
        if (row.attempts <= 0 || new Date(row.expires_at).getTime() <= p.now) return "invalid";
        const a = Buffer.from(row.digest,"hex"), b = Buffer.from(p.digest,"hex");
        if (a.length !== 32 || b.length !== 32 || !timingSafeEqual(a,b)) {
          await tx.query("UPDATE phone_registration.requests SET attempts=attempts-1 WHERE id=$1", [p.id]); return "invalid";
        }
        const reserved = await tx.query("INSERT INTO phone_registration.bindings(domain,phone,request_id) VALUES($1,$2,$3) ON CONFLICT(domain,phone) DO NOTHING RETURNING request_id", [p.domain,p.phone,p.id]);
        if (!reserved.rowCount) return "exists";
      }
      await tx.query("UPDATE phone_registration.requests SET state='provisioning',fingerprint=$2,policy_version=$3,consent_at=coalesce(consent_at,$4),lease=$5,lease_until=$6 WHERE id=$1",
        [p.id,p.fingerprint,p.policyVersion,new Date(p.now),p.lease,new Date(p.now+60_000)]);
      return { ...p, subject: null };
    }); },
    async complete(p, subject) { await db.run(async tx => {
      const result = await tx.query("UPDATE phone_registration.requests SET state='registered',subject=$3,lease_until=null WHERE id=$1 AND lease=$2 AND state='provisioning' RETURNING id", [p.id,p.lease,subject]);
      if (result.rowCount !== 1) throw Error("REGISTRATION_LEASE_CHANGED");
      const binding = await tx.query("UPDATE phone_registration.bindings SET subject=$2 WHERE request_id=$1 AND subject IS NULL", [p.id,subject]);
      if (binding.rowCount !== 1) throw Error("REGISTRATION_BINDING_CHANGED");
    }); },
    async uncertain(p) { await db.query("UPDATE phone_registration.requests SET state='uncertain',lease_until=null WHERE id=$1 AND lease=$2 AND state='provisioning'", [p.id,p.lease]); },
  };
}
