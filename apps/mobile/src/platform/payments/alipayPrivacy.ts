import { Linking } from "react-native";
export async function openAlipayPrivacy(): Promise<void> {
  await Linking.openURL("https://opendocs.alipay.com/common/02kiq3");
}
