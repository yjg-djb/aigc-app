import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View
} from "react-native";

import { authPolicy } from "./src/platform/auth/authPolicy";
import {
  clearCredentialFixture,
  isSecureCredentialStorageAvailable,
  readCredentialSummary,
  writeOpaqueFixture,
  type CredentialSummary
} from "./src/platform/auth/credentialStore";
import { runLocalPkceProbe, type PkceProbeResult } from "./src/platform/auth/pkceProbe";
import {
  describeIdentityProbeError,
  readIdentityProbeSummary,
  refreshAndVerifyAccount,
  signInAndVerifyAccount,
  signOutAndClear,
  verifyStoredAccount,
  type IdentityProbeSummary
} from "./src/platform/auth/identityProbe";

type Action = "boot" | "write-a" | "read" | "switch-b" | "clear" | "pkce" | "sign-in" | "verify" | "refresh" | "sign-out" | null;

const emptySummary: CredentialSummary = { present: false, verified: true, account: null, createdAt: null };
const emptyIdentitySummary: IdentityProbeSummary = { present: false, expiresAt: null, accountVerified: false, requestId: null };

export default function App() {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [summary, setSummary] = useState<CredentialSummary>(emptySummary);
  const [identity, setIdentity] = useState<IdentityProbeSummary>(emptyIdentitySummary);
  const [pkce, setPkce] = useState<PkceProbeResult | null>(null);
  const [action, setAction] = useState<Action>("boot");
  const [message, setMessage] = useState("正在检查原生安全存储…");

  useEffect(() => {
    let mounted = true;
    async function boot() {
      try {
        const supported = await isSecureCredentialStorageAvailable();
        const current = supported ? await readCredentialSummary() : emptySummary;
        const currentIdentity = supported ? await readIdentityProbeSummary() : emptyIdentitySummary;
        if (!mounted) return;
        setAvailable(supported);
        setSummary(current);
        setIdentity(currentIdentity);
        setMessage(supported ? "已完成启动检查；界面不会显示或记录原始凭据。" : "当前运行时不支持 SecureStore。请使用 Development Build。 ");
      } catch {
        if (mounted) setMessage("安全存储启动检查失败；未创建本地会话。");
      } finally {
        if (mounted) setAction(null);
      }
    }
    void boot();
    return () => { mounted = false; };
  }, []);

  async function run(nextAction: Exclude<Action, "boot" | null>, operation: () => Promise<void>) {
    setAction(nextAction);
    try {
      await operation();
    } catch (error) {
      setMessage(describeIdentityProbeError(error));
    } finally {
      setAction(null);
    }
  }

  const storageStatus = available === null ? "检测中" : available ? "可用" : "不可用";
  const credentialStatus = !summary.present ? "空" : summary.verified ? `已验证 · 夹具账户 ${summary.account}` : "格式异常 · 应清除";
  const identityStatus = identity.present ? "已安全保存" : "未登录";
  const accountStatus = identity.accountVerified ? "HTTP 200 · 已验证" : identity.present ? "等待正向验证" : "无会话";

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={styles.safeArea.backgroundColor} />
      <ScrollView contentContainerStyle={styles.content} contentInsetAdjustmentBehavior="automatic">
        <Text style={styles.eyebrow}>M2 · ISOLATED AUTH SPIKE</Text>
        <Text accessibilityRole="header" style={styles.title}>身份与安全存储</Text>
        <Text style={styles.lead}>隔离验证 SecureStore、PKCE、真实 Keycloak 登录和 App API 账号校验。不会显示或记录 Token，也不会启用 AI 真实用户流量。</Text>

        <View style={styles.card}>
          <StatusRow label="原生 SecureStore" value={storageStatus} ok={available === true} />
          <StatusRow label="本地凭据状态" value={credentialStatus} ok={summary.verified} />
          <StatusRow label="平台" value={`${Platform.OS} ${String(Platform.Version)}`} ok />
          <StatusRow label="原始凭据显示" value="禁止" ok />
        </View>

        <Text style={styles.sectionLabel}>安全存储动作</Text>
        <View style={styles.grid}>
          <ActionButton label="写入夹具 A" disabled={!available || action !== null} onPress={() => void run("write-a", async () => {
            setSummary(await writeOpaqueFixture("A"));
            setMessage("已写入随机 access/refresh 夹具 A；未显示原值。");
          })} />
          <ActionButton label="读取并校验" disabled={!available || action !== null} onPress={() => void run("read", async () => {
            const current = await readCredentialSummary();
            setSummary(current);
            setMessage(current.present && current.verified ? "读取成功且结构有效；未显示原值。" : current.present ? "读取到异常格式，请清除。" : "安全存储为空。");
          })} />
          <ActionButton label="切换为夹具 B" disabled={!available || action !== null} onPress={() => void run("switch-b", async () => {
            setSummary(await writeOpaqueFixture("B"));
            setMessage("账户切换覆盖完成；旧夹具不再保留。");
          })} />
          <ActionButton label="注销并清除" disabled={!available || action !== null} onPress={() => void run("clear", async () => {
            setSummary(await clearCredentialFixture());
            setMessage("注销清除完成；本地安全存储为空。");
          })} />
        </View>

        <View accessibilityLiveRegion="polite" style={styles.messageBox}>
          {action ? <ActivityIndicator color="#111111" /> : null}
          <Text style={styles.message}>{message}</Text>
        </View>

        <Text style={styles.sectionLabel}>PKCE 本地检查</Text>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>S256 请求结构</Text>
          <Text style={styles.body}>只在本机生成挑战并核对 `ido-mobile` 与精确回调，不打开浏览器、不交换授权码。</Text>
          <ActionButton full label="运行 PKCE 检查" disabled={action !== null} onPress={() => void run("pkce", async () => {
            const result = await runLocalPkceProbe();
            setPkce(result);
            setMessage(result.challengePresent && result.redirectSchemeValid ? "PKCE S256 与精确回调基础检查通过；未打开身份提供商。" : "PKCE 基础检查未通过。");
          })} />
          {pkce ? <Text style={styles.result}>S256：{pkce.challengePresent ? "通过" : "失败"} · 回调：{pkce.redirectSchemeValid ? "通过" : "失败"} · 外部登录：未打开</Text> : null}
        </View>

        <Text style={styles.sectionLabel}>真实 Staging 登录</Text>
        <View style={styles.identityCard}>
          <Text style={styles.identityTitle}>Keycloak Public Client</Text>
          <Text style={styles.identityBody}>系统浏览器登录 · Authorization Code + PKCE S256 · 无 Client Secret</Text>
          <StatusRow label="Issuer" value="ido-staging" ok />
          <StatusRow label="Client / Audience" value={`${authPolicy.clientId} / ${authPolicy.audience}`} ok />
          <StatusRow label="安全会话" value={identityStatus} ok={identity.present} />
          <StatusRow label="/api/account" value={accountStatus} ok={identity.accountVerified} />
          <StatusRow label="Request ID" value={identity.requestId ?? "尚无"} ok={Boolean(identity.requestId)} />
          <StatusRow label="过期时间" value={identity.expiresAt ?? "尚无"} ok={identity.present} />
          <View style={styles.grid}>
            <ActionButton label="浏览器登录并验号" disabled={!available || action !== null} onPress={() => void run("sign-in", async () => {
              const next = await signInAndVerifyAccount();
              setIdentity(next);
              setMessage("真实登录、SecureStore 保存和 /api/account 正向验证已通过；Token 未显示。 ");
            })} />
            <ActionButton label="重新验证账号" disabled={!identity.present || action !== null} onPress={() => void run("verify", async () => {
              const next = await verifyStoredAccount();
              setIdentity(next);
              setMessage("安全存储中的 Access Token 已再次通过 /api/account 验证。 ");
            })} />
            <ActionButton label="刷新并验号" disabled={!identity.present || action !== null} onPress={() => void run("refresh", async () => {
              const next = await refreshAndVerifyAccount();
              setIdentity(next);
              setMessage("Refresh Token 流程和刷新后的 /api/account 验证已通过。 ");
            })} />
            <ActionButton label="远端退出并清除" disabled={!identity.present || action !== null} onPress={() => void run("sign-out", async () => {
              const result = await signOutAndClear();
              setIdentity(result.summary);
              setMessage(result.browserSessionEnded && result.remoteRevocationVerified
                ? "Keycloak 浏览器会话退出、Refresh Token 撤销和本地清除均已通过。"
                : "本地凭据已清除；浏览器退出或 Refresh Token 撤销至少一项尚未取得正向证据。");
            })} />
          </View>
        </View>

        <Text style={styles.footnote}>此页面只面向 Staging 真机证据；全部按钮通过后仍不代表生产 App 已启用登录。Release 真机报告与 registry 审批完成前，生产接入继续保持关闭。</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function StatusRow({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text style={[styles.rowValue, ok && styles.rowValueOk]}>{value}</Text></View>;
}

function ActionButton({ label, disabled, full = false, onPress }: { label: string; disabled: boolean; full?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, full && styles.fullButton, disabled && styles.buttonDisabled, pressed && !disabled && styles.buttonPressed]}>
      <Text style={[styles.buttonText, disabled && styles.buttonTextDisabled]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f4f3f0" },
  content: { paddingHorizontal: 20, paddingTop: Platform.OS === "android" ? 28 : 16, paddingBottom: 48, gap: 16 },
  eyebrow: { color: "#6e6c67", fontSize: 13, fontWeight: "700", letterSpacing: 2 },
  title: { color: "#111111", fontSize: 38, lineHeight: 46, fontWeight: "800" },
  lead: { color: "#45433f", fontSize: 17, lineHeight: 27 },
  sectionLabel: { marginTop: 12, color: "#6e6c67", fontSize: 13, fontWeight: "700", letterSpacing: 1.8 },
  card: { backgroundColor: "#ffffff", borderRadius: 24, padding: 18, gap: 14, borderWidth: 1, borderColor: "#dfddd8" },
  row: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 16, paddingVertical: 4 },
  rowLabel: { flex: 1, color: "#66635e", fontSize: 15, lineHeight: 22 },
  rowValue: { flexShrink: 1, color: "#8b3028", fontSize: 15, lineHeight: 22, fontWeight: "700", textAlign: "right" },
  rowValueOk: { color: "#155f43" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  button: { width: "48%", minHeight: 52, borderRadius: 16, backgroundColor: "#111111", alignItems: "center", justifyContent: "center", paddingHorizontal: 12, paddingVertical: 12 },
  fullButton: { width: "100%", marginTop: 6 },
  buttonDisabled: { backgroundColor: "#dedcd7" },
  buttonPressed: { opacity: 0.78 },
  buttonText: { color: "#ffffff", fontSize: 15, fontWeight: "700", textAlign: "center" },
  buttonTextDisabled: { color: "#8a8883" },
  cardTitle: { color: "#111111", fontSize: 20, lineHeight: 28, fontWeight: "800" },
  body: { color: "#5f5c57", fontSize: 15, lineHeight: 24 },
  result: { color: "#155f43", fontSize: 14, lineHeight: 22, fontWeight: "700" },
  identityCard: { backgroundColor: "#151515", borderRadius: 24, padding: 20, gap: 12 },
  identityTitle: { color: "#ffffff", fontSize: 21, lineHeight: 29, fontWeight: "800" },
  identityBody: { color: "#c8c5bf", fontSize: 15, lineHeight: 24 },
  messageBox: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#e7e4dd", borderRadius: 18, padding: 16 },
  message: { flex: 1, color: "#34322f", fontSize: 14, lineHeight: 21 },
  footnote: { color: "#77746f", fontSize: 13, lineHeight: 20 }
});
