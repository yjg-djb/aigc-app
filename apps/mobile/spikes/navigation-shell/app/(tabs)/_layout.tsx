import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { spikeCopy } from "../../src/shared/messages/copy";
import { colors } from "../../src/shared/theme/tokens";
import { TabGlyph } from "../../src/shared/ui/TabGlyph";

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      initialRouteName="discover"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.muted,
        tabBarHideOnKeyboard: true,
        tabBarLabelStyle: { fontSize: 12, lineHeight: 16, fontWeight: "600" },
        tabBarItemStyle: { minHeight: 52, paddingTop: 6 },
        tabBarStyle: { height: 62 + insets.bottom, paddingBottom: Math.max(insets.bottom, 6), backgroundColor: colors.surface, borderTopColor: colors.line },
      }}
    >
      <Tabs.Screen name="discover" options={{ title: spikeCopy.tabs.discover, tabBarIcon: ({ focused }) => <TabGlyph name="discover" focused={focused} /> }} />
      <Tabs.Screen name="create" options={{ title: spikeCopy.tabs.create, tabBarIcon: ({ focused }) => <TabGlyph name="create" focused={focused} /> }} />
      <Tabs.Screen name="studio" options={{ title: spikeCopy.tabs.studio, tabBarIcon: ({ focused }) => <TabGlyph name="studio" focused={focused} /> }} />
      <Tabs.Screen name="market" options={{ title: spikeCopy.tabs.market, tabBarIcon: ({ focused }) => <TabGlyph name="market" focused={focused} /> }} />
      <Tabs.Screen name="profile" options={{ title: spikeCopy.tabs.profile, tabBarIcon: ({ focused }) => <TabGlyph name="profile" focused={focused} /> }} />
    </Tabs>
  );
}
