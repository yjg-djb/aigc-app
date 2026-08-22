import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { initializeRootShell } from "../src/platform/runtime/startupPolicy";
import { getPublicAppConfig } from "../src/shared/config/appConfig";
import { colors, spacing, typography } from "../src/shared/theme/tokens";

const splashPrepared = SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [startupError, setStartupError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function initialize() {
      const result = await initializeRootShell({
        prepare: async () => { await splashPrepared; },
        readConfig: getPublicAppConfig,
        hideSplash: () => SplashScreen.hideAsync(),
      }).catch((error: unknown) => ({
        status: "error" as const,
        message: error instanceof Error ? error.message : "无法关闭启动画面",
      }));
      if (mounted && result.status === "error") {
        setStartupError(result.message);
      }
    }
    void initialize();
    return () => { mounted = false; };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {startupError ? (
        <View style={styles.error}>
          <Text accessibilityRole="header" style={styles.errorTitle}>启动配置错误</Text>
          <Text style={styles.errorBody}>{startupError}</Text>
        </View>
      ) : (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.canvas } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="product/[id]" />
          <Stack.Screen name="result/[id]" />
          <Stack.Screen name="orders" />
          <Stack.Screen name="route-check" options={{ presentation: "modal" }} />
          <Stack.Screen name="+not-found" />
        </Stack>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  error: { flex: 1, padding: spacing.xl, backgroundColor: colors.canvas, justifyContent: "center" },
  errorTitle: { ...typography.title, color: colors.ink },
  errorBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.md },
});
