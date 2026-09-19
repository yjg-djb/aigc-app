import assert from "node:assert/strict";
import test from "node:test";
import { createCredentialSessionStore, StoredSessionConflictError } from "../src/platform/auth/credentialSessionStore.ts";

const key = name => `ido.session.${name}.v1`;
const session = (owner = "a", rotation = "1") => ({ accessToken: `synthetic-access-token-${owner}-${rotation}`, refreshToken: `synthetic-refresh-token-${owner}-${rotation}`, idToken: null, issuedAt: 1_700_000_000, expiresIn: 300, scope: "openid", sessionBinding: `synthetic-binding-${owner}` });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function fixture() {
  const data = new Map(), calls = []; let intercept = async () => {};
  const store = createCredentialSessionStore(Object.fromEntries(["getItemAsync", "setItemAsync", "deleteItemAsync"].map(method => [method, async (name, value) => {
    calls.push({ method, name }); await intercept(method, name);
    if (method === "getItemAsync") return data.get(name) ?? null;
    if (method === "setItemAsync") data.set(name, value); else data.delete(name);
  }])));
  return { store, data, calls, hook(next) { intercept = next; }, hold(method, name) {
    const entered = deferred(), released = deferred(); let used = false;
    intercept = async (actualMethod, actualName) => { if (!used && actualMethod === method && actualName === key(name)) { used = true; entered.resolve(); await released.promise; } };
    return { entered: entered.promise, release: released.resolve };
  } };
}

test("secure session round trip retains the existing storage format and separates metadata from credentials", async () => {
  const { store, data } = fixture(), input = session();
  const summary = await store.writeStoredMobileSession(input);
  assert.deepEqual(await store.readStoredMobileSession(), input);
  assert.deepEqual(summary, { present: true, expiresAt: "2023-11-14T22:18:20.000Z", sessionBinding: input.sessionBinding });
  assert.equal(JSON.parse(data.get(key("metadata"))).format, 2);
  for (const secret of [input.accessToken, input.refreshToken]) assert.equal(data.get(key("metadata")).includes(secret), false);
});

for (const unavailable of ["metadata", "access-token", "refresh-token", "id-token"]) {
  test(`temporary ${unavailable} read failure preserves the saved login for recovery`, async () => {
    const f = fixture(), saved = session(); await f.store.writeStoredMobileSession(saved);
    const original = new Map(f.data), start = f.calls.length;
    f.hook(async (method, name) => {
      if (method === "getItemAsync" && name === key(unavailable)) throw new Error("synthetic device locked");
    });
    await assert.rejects(f.store.readStoredMobileSessionSummary(), /synthetic device locked/);
    assert.deepEqual(f.data, original);
    assert.equal(f.calls.slice(start).some(call => call.method === "deleteItemAsync"), false);
    f.hook(async () => {});
    assert.deepEqual(await f.store.readStoredMobileSession(), saved);
  });
}

test("a read during a partial write waits for the complete record without cleaning it", async () => {
  const f = fixture(), gate = f.hold("setItemAsync", "refresh-token");
  const writing = f.store.writeStoredMobileSession(session()); await gate.entered;
  let readFinished = false; const reading = f.store.readStoredMobileSession().then(value => { readFinished = true; return value; });
  await Promise.resolve(); assert.equal(readFinished, false); assert.equal(f.calls.filter(call => call.method === "getItemAsync").length, 0);
  gate.release(); await writing; assert.deepEqual(await reading, session());
});

test("concurrent writers cannot mix accounts and readers observe queue order", async () => {
  const f = fixture(), gate = f.hold("setItemAsync", "refresh-token");
  const first = f.store.writeStoredMobileSession(session("a")); await gate.entered;
  const readFirst = f.store.readStoredMobileSession(), second = f.store.writeStoredMobileSession(session("b")), readSecond = f.store.readStoredMobileSession();
  gate.release(); await Promise.all([first, second]); assert.deepEqual(await readFirst, session("a")); assert.deepEqual(await readSecond, session("b"));
});

test("write failure cleans its partial record before the next writer begins", async () => {
  const f = fixture(); let failed = false;
  f.hook(async (method, name) => { if (!failed && method === "setItemAsync" && name === key("refresh-token")) { failed = true; throw new Error("synthetic storage failure"); } });
  const rejected = assert.rejects(f.store.writeStoredMobileSession(session("a")), /synthetic storage failure/);
  const second = f.store.writeStoredMobileSession(session("b")); await Promise.all([rejected, second]); assert.deepEqual(await f.store.readStoredMobileSession(), session("b"));
});

test("failed cleanup remains visible and the queue can still perform explicit recovery", async () => {
  const f = fixture(); f.hook(async () => { throw new Error("synthetic unavailable"); });
  await assert.rejects(f.store.clearStoredMobileSession(), /synthetic unavailable/);
  f.hook(async () => {}); await f.store.writeStoredMobileSession(session()); assert.deepEqual(await f.store.readStoredMobileSession(), session());
});

for (const change of ["account", "rotation", "logout"]) {
  test(`stale refresh cannot write after ${change}`, async () => {
    const f = fixture(), original = session(); await f.store.writeStoredMobileSession(original);
    const next = change === "logout" ? null : session(change === "account" ? "b" : "a", "2");
    if (next) await f.store.writeStoredMobileSession(next); else await f.store.clearStoredMobileSession();
    await assert.rejects(f.store.writeStoredMobileSession(session("a", "stale"), original), StoredSessionConflictError);
    assert.deepEqual(await f.store.readStoredMobileSession(), next);
  });
}

for (const change of ["account", "rotation"]) {
  test(`stale logout or invalid_grant cannot delete a newer ${change}`, async () => {
    const f = fixture(), original = session(), next = session(change === "account" ? "b" : "a", "2");
    await f.store.writeStoredMobileSession(next); const before = f.calls.length;
    await assert.rejects(f.store.clearStoredMobileSession(original), { code: "STORED_SESSION_CHANGED" });
    assert.equal(f.calls.slice(before).some(call => call.method !== "getItemAsync"), false);
    assert.deepEqual(await f.store.readStoredMobileSession(), next);
  });
}

test("matching refresh rotates credentials and only the new generation may subsequently clear them", async () => {
  const f = fixture(), original = session(), next = session("a", "2"); await f.store.writeStoredMobileSession(original);
  await f.store.writeStoredMobileSession(next, original); await assert.rejects(f.store.clearStoredMobileSession(original), StoredSessionConflictError);
  await f.store.clearStoredMobileSession(next); assert.equal(await f.store.readStoredMobileSession(), null);
});

test("two conditional refresh writes from one token cannot both succeed", async () => {
  const f = fixture(), original = session(); await f.store.writeStoredMobileSession(original);
  const results = await Promise.allSettled([f.store.writeStoredMobileSession(session("a", "2"), original), f.store.writeStoredMobileSession(session("a", "3"), original)]);
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]); assert.equal(results[1].reason.code, "STORED_SESSION_CHANGED");
  assert.deepEqual(await f.store.readStoredMobileSession(), session("a", "2"));
});

test("absence-conditional cleanup cannot erase a login that appeared before it", async () => {
  const f = fixture(); await f.store.clearStoredMobileSession(null); await f.store.writeStoredMobileSession(session(), null);
  await assert.rejects(f.store.clearStoredMobileSession(null), StoredSessionConflictError);
  await assert.rejects(f.store.writeStoredMobileSession(session("b"), null), StoredSessionConflictError);
  assert.deepEqual(await f.store.readStoredMobileSession(), session());
});

test("queued writes and expected generation are captured before yielding", async () => {
  const f = fixture(), gate = f.hold("setItemAsync", "refresh-token"), original = session();
  const first = f.store.writeStoredMobileSession(original); await gate.entered;
  const next = session("a", "2"), match = { ...original }, second = f.store.writeStoredMobileSession(next, match);
  next.accessToken = "synthetic-mutated-access-token"; match.refreshToken = "synthetic-mutated-refresh-token"; original.sessionBinding = "synthetic-other-binding";
  gate.release(); await Promise.all([first, second]); assert.deepEqual(await f.store.readStoredMobileSession(), session("a", "2"));
});

test("queued cleanup captures its expected generation before yielding", async () => {
  const f = fixture(), original = session(); await f.store.writeStoredMobileSession(original);
  const gate = f.hold("getItemAsync", "metadata"), reading = f.store.readStoredMobileSession(); await gate.entered;
  const deleting = f.store.clearStoredMobileSession(original); original.refreshToken = "synthetic-mutated-refresh-token";
  gate.release(); await Promise.all([reading, deleting]); assert.equal(await f.store.readStoredMobileSession(), null);
});

for (const broken of ["metadata", "credentials", "orphan"]) {
  test(`invalid ${broken} is cleared without being returned as a usable identity`, async () => {
    const f = fixture(); await f.store.writeStoredMobileSession(session());
    if (broken === "metadata") f.data.set(key("metadata"), "{");
    if (broken === "credentials") f.data.delete(key("access-token"));
    if (broken === "orphan") f.data.delete(key("metadata"));
    if (broken === "orphan") assert.equal(await f.store.readStoredMobileSession(), null); else await assert.rejects(f.store.readStoredMobileSession());
    assert.equal(f.data.size, 0); await f.store.writeStoredMobileSession(session("b")); assert.deepEqual(await f.store.readStoredMobileSession(), session("b"));
  });
}

test("invalid incoming metadata does not remove an existing complete session", async () => {
  const f = fixture(); await f.store.writeStoredMobileSession(session());
  for (const invalid of [{ sessionBinding: "" }, { scope: 12 }, { issuedAt: -1 }, { expiresIn: Number.MAX_VALUE }]) {
    await assert.rejects(f.store.writeStoredMobileSession({ ...session("b"), ...invalid }));
    assert.deepEqual(await f.store.readStoredMobileSession(), session());
  }
});

test("conditional conflict errors contain no token or session binding", async () => {
  const f = fixture(), current = session("b"), old = session("a"); await f.store.writeStoredMobileSession(current);
  await assert.rejects(f.store.clearStoredMobileSession(old), error => {
    for (const value of [current.accessToken, current.refreshToken, current.sessionBinding, old.refreshToken]) assert.equal(String(error).includes(value), false);
    return error instanceof StoredSessionConflictError;
  });
});
