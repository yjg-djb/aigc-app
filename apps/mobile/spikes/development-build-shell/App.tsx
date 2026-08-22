import React from "react";
import { Platform, SafeAreaView, StyleSheet, Text, View } from "react-native";

type RuntimeGlobals = typeof globalThis & {
  HermesInternal?: unknown;
  RN$Bridgeless?: boolean;
  nativeFabricUIManager?: unknown;
};

const runtimeGlobals = globalThis as RuntimeGlobals;
const isDebugRuntime = __DEV__;

const runtimeChecks = [
  {
    detail: isDebugRuntime
      ? "开发客户端已连接并执行 Debug JS Bundle"
      : "无需 Metro 的内嵌 Release JS Bundle 已启动",
    label: isDebugRuntime ? "Development Build" : "Internal Release",
    passed: true,
  },
  {
    detail: "检测 Fabric 或 Bridgeless 运行时信号",
    label: "New Architecture",
    passed:
      runtimeGlobals.nativeFabricUIManager !== undefined ||
      runtimeGlobals.RN$Bridgeless === true,
  },
  {
    detail: "检测 HermesInternal 运行时对象",
    label: "Hermes",
    passed: runtimeGlobals.HermesInternal !== undefined,
  },
];

export default function App() {
  const title = isDebugRuntime
    ? "Development Build 运行时验证"
    : "Internal Release 运行时验证";

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text accessibilityRole="header" style={styles.eyebrow}>
          M1 · ISOLATED RUNTIME CHECK
        </Text>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        <Text style={styles.summary}>
          {isDebugRuntime
            ? "此工程只验证 Expo Development Build、New Architecture 与 Hermes。"
            : "此工程只验证内部 Release 二进制、New Architecture 与 Hermes。"}
          不接入业务 API、登录、支付或生产数据。
        </Text>

        <View accessibilityLabel="验证状态" style={styles.card}>
          {runtimeChecks.map(check => (
            <View key={check.label} style={styles.checkRow}>
              <View style={styles.checkCopy}>
                <Text style={styles.checkLabel}>{check.label}</Text>
                <Text style={styles.checkDetail}>{check.detail}</Text>
              </View>
              <View
                accessibilityLabel={`${check.label}${check.passed ? "已检测到" : "未检测到"}`}
                style={[styles.status, check.passed ? styles.statusPassed : styles.statusFailed]}
              >
                <Text
                  style={check.passed ? styles.statusTextPassed : styles.statusTextFailed}
                >
                  {check.passed ? "已检测到" : "未检测到"}
                </Text>
              </View>
            </View>
          ))}
        </View>

        <Text style={styles.platform}>
          Runtime：{Platform.OS} {String(Platform.Version)}
        </Text>
        <Text style={styles.disclaimer}>
          {isDebugRuntime
            ? "页面显示成功只代表本次 Debug 运行时，不代表 Release 真机或生产账号验证通过。"
            : "页面显示成功只代表本次内部 Release 运行时，不代表生产包、上架或生产账号验证通过。"}
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#F4F4F4",
  },
  container: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  eyebrow: {
    color: "#707070",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1.8,
    marginBottom: 10,
  },
  title: {
    color: "#111111",
    fontSize: 30,
    fontWeight: "700",
    lineHeight: 38,
  },
  summary: {
    color: "#303030",
    fontSize: 16,
    lineHeight: 25,
    marginTop: 16,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderColor: "rgba(0, 0, 0, 0.09)",
    borderRadius: 18,
    borderWidth: 1,
    gap: 0,
    marginTop: 28,
    padding: 20,
  },
  checkRow: {
    alignItems: "center",
    borderBottomColor: "rgba(0, 0, 0, 0.09)",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 16,
    justifyContent: "space-between",
    paddingVertical: 14,
  },
  checkCopy: {
    flex: 1,
  },
  checkLabel: {
    color: "#111111",
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 21,
  },
  checkDetail: {
    color: "#707070",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 2,
  },
  status: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusPassed: {
    backgroundColor: "#111111",
  },
  statusFailed: {
    backgroundColor: "#EEEEEE",
  },
  statusTextPassed: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700",
  },
  statusTextFailed: {
    color: "#303030",
    fontSize: 12,
    fontWeight: "700",
  },
  platform: {
    color: "#303030",
    fontSize: 13,
    fontWeight: "600",
    marginTop: 20,
  },
  disclaimer: {
    color: "#707070",
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
});
