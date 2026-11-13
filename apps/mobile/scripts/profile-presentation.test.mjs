import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { profileUnreadCount, profileWorkCount, resolveProfileIdentity } from "../src/features/profile/profilePresentation.ts";

const session = {
  status: "authenticated", operation: null, sessionBinding: "synthetic-session-binding-a", accountRead: { status: "ready" },
  account: {
    accountId: "11111111-1111-4111-8111-111111111111",
    profile: { displayName: "真实测试昵称", bio: "自己的简介", avatarUrl: "https://synthetic.invalid/avatar.webp", accountStatus: "active", version: 2, updatedAt: null },
    preferences: { autoSaveCreations: true, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: false, version: 1, updatedAt: null },
    exportCount: 0, hasDeletionRequest: false,
  },
};
const works = { status: "content", items: [{ id: "one" }, { id: "two" }], nextCursor: "next", capped: false, authority: { requestId: "synthetic-read", traceId: null } };

test("profile derives nickname, bio and avatar only from the verified account", () => {
  const identity = resolveProfileIdentity(session);
  assert.equal(identity.status, "ready");
  assert.equal(identity.name, session.account.profile.displayName);
  assert.equal(identity.description, session.account.profile.bio);
  assert.equal(identity.bio, session.account.profile.bio);
  assert.equal(identity.accountId, session.account.accountId);
  assert.equal(identity.avatarUrl, session.account.profile.avatarUrl);
  assert.equal(identity.action, "account");
});

test("profile never exposes the retained previous account while identity is unverified or unavailable", () => {
  const variants = [
    { status: "booting" }, { status: "signed-out" }, { status: "unverified" }, { status: "error" },
    { accountRead: { status: "loading" } }, { accountRead: { status: "offline" } },
    { accountRead: { status: "error" } }, { accountRead: { status: "authentication-required" } },
    { sessionBinding: null }, { account: null },
  ];
  for (const override of variants) {
    const identity = resolveProfileIdentity({ ...session, ...override });
    assert.notEqual(identity.status, "ready");
    assert.notEqual(identity.name, session.account.profile.displayName);
    assert.notEqual(identity.description, session.account.profile.bio);
    assert.equal(identity.avatarUrl, null);
    assert.equal(identity.accountId, null);
    assert.equal(identity.bio, null);
  }
});

test("profile suppresses old identity throughout sign-in, sign-out, refresh and verification", () => {
  for (const operation of ["sign-in", "sign-out", "refresh", "verify", "update-profile", "update-preferences"]) {
    const identity = resolveProfileIdentity({ ...session, operation });
    assert.equal(identity.status, "loading");
    assert.equal(identity.action, null);
    assert.equal(identity.avatarUrl, null);
  }
});

test("profile account switch derives B immediately instead of retaining A in a local copy", () => {
  const next = { ...session, sessionBinding: "synthetic-session-binding-b", account: { ...session.account, accountId: "22222222-2222-4222-8222-222222222222", profile: { ...session.account.profile, displayName: "第二个账号", bio: null, avatarUrl: null } } };
  assert.equal(resolveProfileIdentity(session).name, "真实测试昵称");
  const identity = resolveProfileIdentity(next);
  assert.equal(identity.name, "第二个账号");
  assert.equal(identity.accountId, next.account.accountId);
  assert.equal(identity.bio, null);
  assert.equal(identity.avatarUrl, null);
  assert.notEqual(identity.description, session.account.profile.bio);
});

test("profile reports network and authentication recovery distinctly", () => {
  assert.equal(resolveProfileIdentity({ ...session, status: "signed-out", accountRead: { status: "authentication-required" } }).action, "account");
  assert.equal(resolveProfileIdentity({ ...session, status: "unverified", accountRead: { status: "offline" } }).status, "offline");
  assert.equal(resolveProfileIdentity({ ...session, status: "unverified" }).action, "verify");
});

test("profile leaves missing account ID and blank bio empty instead of fabricating identity", () => {
  const identity = resolveProfileIdentity({ ...session, account: { ...session.account, accountId: undefined, profile: { ...session.account.profile, bio: "   " } } });
  assert.equal(identity.status, "ready");
  assert.equal(identity.accountId, null);
  assert.equal(identity.bio, null);
});

test("profile uses a neutral avatar for unsafe or absent references", () => {
  for (const avatarUrl of [null, "", "data:image/png;base64,AAA", "http://synthetic.invalid/a", "https://user:pass@synthetic.invalid/a", "/relative", "invalid"]) {
    const identity = resolveProfileIdentity({ ...session, account: { ...session.account, profile: { ...session.account.profile, avatarUrl } } });
    assert.equal(identity.avatarUrl, null);
    assert.equal(identity.name, session.account.profile.displayName);
  }
});

test("profile displays scheduled deletion and withholds executing or deleted account data", () => {
  const withStatus = (accountStatus) => ({ ...session, account: { ...session.account, profile: { ...session.account.profile, accountStatus } } });
  assert.match(resolveProfileIdentity(withStatus("deletion_scheduled")).description, /注销/u);
  for (const status of ["deletion_executing", "deleted"]) assert.equal(resolveProfileIdentity(withStatus(status)).status, "error");
});

test("profile keeps a long nickname and bio intact for accessible wrapping", () => {
  const displayName = "这是一段用于双倍字体验证的较长中文昵称与完整身份信息";
  const bio = "简介内容不应该被省略，而应随屏幕宽度和字体大小自然换行。".repeat(3);
  const identity = resolveProfileIdentity({ ...session, account: { ...session.account, profile: { ...session.account.profile, displayName, bio } } });
  assert.equal(identity.name, displayName);
  assert.equal(identity.description, bio);
});

test("profile shows loaded work counts as a lower bound until pagination is complete", () => {
  assert.deepEqual(profileWorkCount(works, true), { value: "2+", label: "已显示 2 件作品，还有更多" });
  assert.equal(profileWorkCount({ ...works, nextCursor: null, capped: true }, true).value, "2+");
  assert.deepEqual(profileWorkCount({ ...works, nextCursor: null }, true), { value: "2", label: "共 2 件作品" });
  assert.equal(profileWorkCount({ ...works, status: "empty", items: [], nextCursor: null }, true).value, "0");
});

test("profile distinguishes missing counts from an authoritative zero", () => {
  for (const status of ["loading", "authentication-required", "offline", "error"]) {
    assert.equal(profileWorkCount({ status }, true).value, "—");
    assert.equal(profileUnreadCount({ status }, true).count, null);
  }
  assert.equal(profileWorkCount(works, false).value, "—");
  assert.equal(profileUnreadCount({ status: "content", unreadCount: 7 }, false).count, null);
  assert.deepEqual(profileUnreadCount({ status: "empty", unreadCount: 0 }, true), { count: 0, label: "通知，0 条未读" });
  assert.equal(profileUnreadCount({ status: "content", unreadCount: 7 }, true).label, "通知，7 条未读");
});

test("profile wires authoritative presentation and segregates samples without extra counting requests", async () => {
  const screen = await readFile(new URL("../src/features/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  assert.match(screen, /resolveProfileIdentity\(ownedWorks\.session\)/u);
  assert.match(screen, /state=\{ownedWorks\.state\}/u);
  const messageCenter = await readFile(new URL("../src/features/messages/MessageCenterProvider.tsx", import.meta.url), "utf8");
  assert.match(screen, /const unread = useMessageUnread\(\)/u);
  assert.match(screen, /const unreadCount = unread\.count/u);
  assert.match(screen, /accessibilityLabel=\{unread\.label\}/u);
  assert.match(screen, /unreadCount !== null && unreadCount > 0/u);
  assert.doesNotMatch(screen, /profileUnreadCount\(|getMessageSummary\(/u);
  assert.match(messageCenter, /value\?\.enabled && !value\.summaryError && value\.summary \? value\.summary\.total : null/u);
  assert.match(messageCenter, /epoch\.current\+\+; setSummary\(null\); setSummaryError\(false\)/u);
  assert.doesNotMatch(screen, /demoOrders|copy\.name|copy\.account|stat\.value|setAutoSaveEnabled|setPublicByDefault|\bfetch\s*\(/u);
  assert.match(screen, /activeTab === 2 && allowLocalPreview/u);
  assert.match(screen, /activeTab === 2 && !allowLocalPreview && savedFilter === "creation" \? <ProfileProductFavorites/u);
  assert.match(screen, /activeTab === 2 && savedFilter === "sharing"/u);
  assert.match(screen, /identityReady \? workFilter === "creation" && onOpenConfirmedProduct && ownedWorks\.session\.sessionBinding\s+\? <ProfileConfirmedWorks[^\n]+\s+: <ProfileOwnedWorks sessionAuthenticated[^\n]+\s+: <View[^\n]+accountCopy\.protectedBody/u);
  const destinations = await readFile(new URL("../src/features/profile/ProfileDestinations.tsx", import.meta.url), "utf8");
  assert.match(screen, /onOpenDestination\("messages"\)/u);
  assert.match(destinations, /<ProfileNotifications controller=\{notifications\}/u);
  assert.match(screen, /identityReady \? <NotificationPreferencesSwitches/u);
  assert.match(screen, /preferences=\{identityReady \? <NotificationPreferencesSwitches controller=\{notificationCenter\} \/> : null\}/u);
  assert.match(screen, /onError=\{\(\) => setFailed\(true\)\}/u);
  assert.match(screen, /profileRowStacked: \{[^}]*flexDirection: "column"/u);
  assert.match(screen, /stackedIdentity = layoutPolicy\.isLargeText \|\| identity\.name\.length > 16/u);
  assert.match(screen, /worksHeader: \{[^}]*flexWrap: "wrap"/u);
  assert.doesNotMatch(screen, /<Text[^>]*numberOfLines[^>]*style=\{styles\.(?:name|account|accountName|accountMeta)\}/u);
});
