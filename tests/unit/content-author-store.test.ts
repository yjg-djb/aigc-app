// @vitest-environment node
import { describe, expect, it } from "vitest";
import { authorStore } from "../../server/context/content-author-store.ts";
import { publicCreation } from "../../server/storage/postgres/content-community-repository.ts";
import { presentationStoreSql } from "../../server/storage/postgres/presentation-store-sql.ts";

const store = "2ac59846-e789-51cd-bbae-6a472829aacf", profile = "7c7490bc-9900-5516-84f1-2d7357fb7e87";

describe("public creation author store", () => {
  it("names only the system-resolved store, never the editable payload", () => {
    expect(authorStore(store)).toBe(store);
    expect(authorStore("store-A")).toBeNull(); expect(authorStore(null)).toBeNull(); expect(authorStore([store])).toBeNull();
    const forged = { publisherType: "store", publisherProfileId: profile, publisherStoreId: store };
    expect((publicCreation({ id: "c", user_id: profile, payload: forged }).author as { store_id: unknown }).store_id).toBeNull();
    expect((publicCreation({ id: "c", user_id: profile, payload: forged, author_store_id: store }).author as { store_id: unknown }).store_id).toBe(store);
    expect(publicCreation({ id: "c", user_id: profile, payload: {} }).author).toMatchObject({ name: "具象创作者" });
    expect(publicCreation({ id: "c", user_id: profile, payload: {}, author_badge: "认证创作者" }).author).toMatchObject({ badge: "认证创作者" });
  });
  it("binds the store through the system import event of a login-less store identity", () => {
    const sql = presentationStoreSql("p");
    for (const part of ["to_jsonb(p)->>'account_domain'='store'", "p.identity_issuer is null", "bound_store.owner_id is null", "event.actor_role='system'", "event.actor_id is null"]) expect(sql).toContain(part);
    expect(sql).not.toContain("payload");
    expect(() => presentationStoreSql("p;drop")).toThrow("PRESENTATION_STORE_ALIAS_INVALID");
  });
});
