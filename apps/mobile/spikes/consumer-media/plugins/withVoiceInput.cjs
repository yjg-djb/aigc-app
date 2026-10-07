const { withInfoPlist, withAndroidManifest } = require("expo/config-plugins");
module.exports = config => {
  config = withInfoPlist(config, value => {
    value.modResults.NSMicrophoneUsageDescription = "在你使用语音输入时，将说话内容识别成可编辑的文字。";
    value.modResults.NSSpeechRecognitionUsageDescription = "使用系统语音识别将语音转成文字，识别结果由你确认后发送。";
    return value;
  });
  return withAndroidManifest(config, value => {
    const manifest = value.modResults.manifest;
    const permissions = manifest["uses-permission"] ??= [];
    if (!permissions.some(item => item.$?.["android:name"] === "android.permission.RECORD_AUDIO")) {
      permissions.push({ $: { "android:name": "android.permission.RECORD_AUDIO" } });
    }
    const queries = manifest.queries ??= [];
    const action = "android.speech.RecognitionService";
    if (!queries.some(query => query.intent?.some(intent => intent.action?.some(item => item.$?.["android:name"] === action)))) {
      if (!queries.length) queries.push({});
      (queries[0].intent ??= []).push({ action: [{ $: { "android:name": action } }] });
    }
    return value;
  });
};
