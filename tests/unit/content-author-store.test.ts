import { describe, expect, it } from "vitest";
import { publisherStore } from "../../server/context/content-author-store.ts";

const store = "2ac59846-e789-51cd-bbae-6a472829aacf", profile = "7c7490bc-9900-5516-84f1-2d7357fb7e87";

describe("public creation author store", () => {
  it("names the store only for a store presentation identity publishing for that store", () => {
    expect(publisherStore(profile, { publisherType: "store", publisherProfileId: profile, publisherStoreId: store })).toBe(store);
    // A creator, a mismatched publisher, a malformed id or no payload never becomes a store link.
    expect(publisherStore(profile, { publisherType: "creator", publisherProfileId: profile, publisherStoreId: store })).toBeNull();
    expect(publisherStore(profile, { publisherType: "store", publisherProfileId: "someone-else", publisherStoreId: store })).toBeNull();
    expect(publisherStore(profile, { publisherType: "store", publisherProfileId: profile, publisherStoreId: "store-A" })).toBeNull();
    expect(publisherStore(profile, null)).toBeNull(); expect(publisherStore(profile, [store])).toBeNull();
  });
});
