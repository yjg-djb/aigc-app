import { describe,expect,it } from "vitest";
import {
  platformStoreGovernanceDetailRecord,
  platformStoreGovernanceEventRecord,
  platformStoreGovernanceQueueRecord,
  qualificationStateForStore,
} from "../../server/services/store-governance-read-model.mjs";

const now=Date.UTC(2026,6,31,12);

describe("local store-governance read projection",() => {
  it("classifies qualification changes against one explicit 30-day window",() => {
    expect(qualificationStateForStore({},now)).toBe("missing");
    expect(qualificationStateForStore({ qualification_expires_at:new Date(now - 1).toISOString() },now)).toBe("expired");
    expect(qualificationStateForStore({ qualification_expires_at:new Date(now + 29 * 86_400_000).toISOString() },now)).toBe("expiring");
    expect(qualificationStateForStore({ qualification_expires_at:new Date(now + 31 * 86_400_000).toISOString() },now)).toBe("current");
  });

  it("keeps queue rows public and only returns a fixed application detail summary",() => {
    const raw={
      id:"local-store-1",owner_id:"private-owner",name:"本地治理店铺",slug:"local-store",store_type:"merchant",description:"店铺摘要",status:"pending",
      application:{ entity_type:"company",entity_name:"本地治理有限公司",contact_name:"林岚",contact_phone:"13800009999",product_categories:["服饰"],agreement_version:"private-version",qualification_url:"private-object" },
      qualification_expires_at:"2027-07-31T12:00:00.000Z",submitted_at:"2026-07-31T10:00:00.000Z",updated_at:"2026-07-31T11:00:00.000Z",
      reviewed_by:"private-reviewer",qualification_updated_by:"private-operator",
    };
    const queue=platformStoreGovernanceQueueRecord(raw);
    const detail=platformStoreGovernanceDetailRecord(raw);

    expect(queue).not.toHaveProperty("application");
    expect(queue).not.toHaveProperty("owner_id");
    expect(detail.application).toEqual({ entity_type:"company",entity_name:"本地治理有限公司",contact_name:"林岚",contact_phone:"13800009999",product_categories:["服饰"] });
    expect(JSON.stringify(detail)).not.toMatch(/private-owner|private-version|private-object|private-reviewer|private-operator/);
  });

  it("removes actor identity, idempotency source keys and metadata from local history",() => {
    const event=platformStoreGovernanceEventRecord({
      id:"event-1",store_id:"local-store-1",action:"disable",from_status:"active",to_status:"disabled",reason:"资质到期",created_at:"2026-07-31T12:00:00.000Z",
      actor_id:"private-actor",source_event_key:"private-source",metadata:{ internal:true },
    });
    expect(event).toEqual({ id:"event-1",store_id:"local-store-1",action:"disable",from_status:"active",to_status:"disabled",reason:"资质到期",created_at:"2026-07-31T12:00:00.000Z" });
  });
});
