import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { colors, radii, shadows, spacing, typography } from "../../shared/theme/tokens";
import { DetailHeader } from "../../shared/ui/DetailHeader";

type ToggleKey = "autoSave" | "publicByDefault" | "searchable" | "recommendations" | "analytics";

export function AccountCenterScreen({ onBack }: { onBack: () => void }) {
  const [displayName, setDisplayName] = useState("演示用户");
  const [bio, setBio] = useState("喜欢把旅行、运动和纪念时刻做成可以使用的作品。");
  const [avatarUrl, setAvatarUrl] = useState("https://images.example.com/avatar.jpg");
  const [toggles, setToggles] = useState<Record<ToggleKey, boolean>>({ autoSave: true, publicByDefault: false, searchable: true, recommendations: true, analytics: false });
  const [exportState, setExportState] = useState<"idle" | "preparing">("idle");
  const [deletePhrase, setDeletePhrase] = useState("");
  const [notice, setNotice] = useState("");

  const flash = (message: string) => {
    setNotice(message);
    setTimeout(() => setNotice(""), 2200);
  };
  const toggle = (key: ToggleKey) => setToggles((current) => ({ ...current, [key]: !current[key] }));
  const requestExport = () => {
    setExportState("preparing");
    flash("数据副本界面已就绪；真实任务需由账号服务创建");
  };

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的" title="账号与隐私" subtitle="公开资料、隐私偏好、安全与账号数据" onBack={onBack} />
      {notice ? <Pressable accessibilityRole="button" onPress={() => setNotice("")} style={styles.notice}><Text style={styles.noticeText}>{notice}</Text></Pressable> : null}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.demoBanner}><Text style={styles.demoEyebrow}>DEMO ACCOUNT</Text><Text style={styles.demoTitle}>当前为账号中心 UI 演示</Text><Text style={styles.demoBody}>资料、导出、MFA、注销和退出不会伪造服务端成功；接入真实身份服务后再提交。</Text></View>

        <Section title="公开资料" subtitle="昵称、简介与 HTTPS 头像地址">
          <Field label="昵称" value={displayName} onChangeText={setDisplayName} maxLength={32} />
          <Field label="个人简介" value={bio} onChangeText={setBio} maxLength={120} multiline />
          <Field label="头像地址" value={avatarUrl} onChangeText={setAvatarUrl} autoCapitalize="none" />
          <Pressable accessibilityRole="button" onPress={() => flash("资料保存界面已验证；当前未写入身份服务")} style={styles.primaryButton}><Text style={styles.primaryButtonText}>保存公开资料</Text></Pressable>
        </Section>

        <Section title="隐私与创作偏好" subtitle="真实账号下应跨设备同步">
          <ToggleRow label="自动保存创作" description="编辑过程中持续保存草稿" enabled={toggles.autoSave} onPress={() => toggle("autoSave")} />
          <ToggleRow label="作品默认公开" description="发布时默认允许社区浏览" enabled={toggles.publicByDefault} onPress={() => toggle("publicByDefault")} />
          <ToggleRow label="允许搜索我的主页" description="其他用户可以通过搜索找到你" enabled={toggles.searchable} onPress={() => toggle("searchable")} />
          <ToggleRow label="个性化推荐" description="根据浏览和收藏调整推荐内容" enabled={toggles.recommendations} onPress={() => toggle("recommendations")} />
          <ToggleRow label="匿名统计" description="默认关闭；开启后只发送非敏感使用指标" enabled={toggles.analytics} onPress={() => toggle("analytics")} />
        </Section>

        <Section title="数据副本" subtitle="导出任务创建后 24 小时内可下载">
          <View style={styles.infoRow}><View><Text style={styles.infoLabel}>最新导出任务</Text><Text style={styles.infoBody}>{exportState === "preparing" ? "准备中 · 演示状态" : "尚未申请"}</Text></View><Text style={styles.infoGlyph}>⇩</Text></View>
          <Pressable accessibilityRole="button" onPress={requestExport} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>{exportState === "preparing" ? "刷新任务状态" : "申请账号数据副本"}</Text></Pressable>
        </Section>

        <Section title="密码与双重验证" subtitle="密码、TOTP 和恢复设置由身份中心管理">
          <ActionRow title="密码与登录设备" description="查看登录会话并修改密码" action="前往身份中心" onPress={() => flash("身份中心尚未接入当前开发构建")} />
          <ActionRow title="双重验证 MFA" description="管理验证器与恢复方式" action="管理" onPress={() => flash("MFA 必须由身份服务完成，App 不读取验证器密钥")} />
          <ActionRow title="退出登录" description="结束身份会话并清理账号级本地状态" action="退出" onPress={() => flash("当前是演示账号，没有可结束的真实会话")} />
        </Section>

        <Section danger title="注销账号" subtitle="真实申请进入 7 天冷静期，期间可以撤销">
          <Text style={styles.deleteHelp}>输入“注销账号”后才能继续。店主或管理员需要先完成权限移交。</Text>
          <TextInput accessibilityLabel="注销确认文字" value={deletePhrase} onChangeText={setDeletePhrase} placeholder="请输入：注销账号" placeholderTextColor={colors.quiet} style={styles.input} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: deletePhrase !== "注销账号" }} disabled={deletePhrase !== "注销账号"} onPress={() => flash("注销确认界面已验证；当前未向服务端提交申请")} style={[styles.dangerButton, deletePhrase !== "注销账号" && styles.buttonDisabled]}><Text style={styles.dangerButtonText}>申请注销账号</Text></Pressable>
        </Section>
      </ScrollView>
    </View>
  );
}

function Section({ title, subtitle, danger = false, children }: { title: string; subtitle: string; danger?: boolean; children: React.ReactNode }) {
  return <View style={[styles.section, danger && styles.dangerSection]}><Text style={[styles.sectionTitle, danger && styles.dangerTitle]}>{title}</Text><Text style={styles.sectionSubtitle}>{subtitle}</Text><View style={styles.sectionBody}>{children}</View></View>;
}

function Field({ label, multiline = false, ...props }: React.ComponentProps<typeof TextInput> & { label: string; multiline?: boolean }) {
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput {...props} accessibilityLabel={props.accessibilityLabel ?? label} multiline={multiline} placeholderTextColor={colors.quiet} style={[styles.input, multiline && styles.textarea]} /></View>;
}

function ToggleRow({ label, description, enabled, onPress }: { label: string; description: string; enabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked: enabled }} onPress={onPress} style={styles.toggleRow}><View style={styles.rowCopy}><Text style={styles.rowTitle}>{label}</Text><Text style={styles.rowDescription}>{description}</Text></View><View style={[styles.switchTrack, enabled && styles.switchTrackActive]}><View style={[styles.switchThumb, enabled && styles.switchThumbActive]} /></View></Pressable>;
}

function ActionRow({ title, description, action, onPress }: { title: string; description: string; action: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={styles.actionRow}><View style={styles.rowCopy}><Text style={styles.rowTitle}>{title}</Text><Text style={styles.rowDescription}>{description}</Text></View><Text style={styles.actionText}>{action} ›</Text></Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: 13 },
  notice: { position: "absolute", top: 78, left: spacing.lg, right: spacing.lg, zIndex: 20, minHeight: 42, borderRadius: radii.pill, backgroundColor: colors.darkGlass, paddingHorizontal: 15, alignItems: "center", justifyContent: "center" },
  noticeText: { ...typography.small, color: colors.inverse, fontWeight: "800", textAlign: "center" },
  demoBanner: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: 16 },
  demoEyebrow: { ...typography.utility, color: colors.inverseQuiet },
  demoTitle: { ...typography.heading, color: colors.inverse, marginTop: 4 },
  demoBody: { ...typography.small, color: colors.inverseMuted, marginTop: 5 },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: 15, ...shadows.card },
  dangerSection: { borderWidth: 1, borderColor: "rgba(225,29,72,0.18)" },
  sectionTitle: { ...typography.heading, color: colors.ink },
  dangerTitle: { color: colors.rose },
  sectionSubtitle: { ...typography.small, color: colors.muted, marginTop: 3 },
  sectionBody: { marginTop: 13, gap: 10 },
  field: { gap: 5 },
  fieldLabel: { ...typography.label, color: colors.secondaryInk },
  input: { minHeight: 46, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: 13, ...typography.body, color: colors.ink },
  textarea: { minHeight: 84, paddingTop: 12, textAlignVertical: "top" },
  primaryButton: { minHeight: 46, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  secondaryButton: { minHeight: 44, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  secondaryButtonText: { ...typography.small, color: colors.secondaryInk, fontWeight: "900" },
  toggleRow: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  rowDescription: { ...typography.utility, color: colors.muted, marginTop: 2 },
  switchTrack: { width: 42, height: 24, borderRadius: 12, backgroundColor: colors.subduedFill, padding: 3 },
  switchTrackActive: { backgroundColor: colors.teal },
  switchThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.surface },
  switchThumbActive: { transform: [{ translateX: 18 }] },
  infoRow: { minHeight: 54, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  infoLabel: { ...typography.small, color: colors.ink, fontWeight: "900" },
  infoBody: { ...typography.utility, color: colors.muted, marginTop: 2 },
  infoGlyph: { color: colors.info, fontSize: 20 },
  actionRow: { minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", gap: 10 },
  actionText: { ...typography.label, color: colors.info, maxWidth: 100, textAlign: "right" },
  deleteHelp: { ...typography.small, color: colors.muted },
  dangerButton: { minHeight: 46, borderRadius: radii.md, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center" },
  dangerButtonText: { ...typography.small, color: colors.inverse, fontWeight: "900" },
  buttonDisabled: { opacity: 0.35 },
});
