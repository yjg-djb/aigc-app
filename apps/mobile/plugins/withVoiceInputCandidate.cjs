const { withInfoPlist, withAndroidManifest } = require("expo/config-plugins");
const { candidate } = require("../config/voice-main-candidate.cjs");

/** ADR-0014: microphone and system speech recognition, asked only when the person holds to talk. */
const MICROPHONE_USAGE = "在你按住说话时使用麦克风，把说话内容识别成可编辑的文字；不保存录音。";
const SPEECH_USAGE = "使用系统语音识别把你说的话转成文字，填入输入框，由你确认后再发送。";
const RECOGNITION_SERVICE = "android.speech.RecognitionService";

module.exports = config => {
  if (candidate.id !== "voice-input-internal-20261109-v1") throw new Error("VOICE_INTERNAL_CANDIDATE_DENIED");
  config = withInfoPlist(config, value => {
    value.modResults.NSMicrophoneUsageDescription = MICROPHONE_USAGE;
    value.modResults.NSSpeechRecognitionUsageDescription = SPEECH_USAGE;
    return value;
  });
  return withAndroidManifest(config, value => {
    const manifest = value.modResults.manifest;
    const permissions = manifest["uses-permission"] ??= [];
    if (!permissions.some(item => item.$?.["android:name"] === "android.permission.RECORD_AUDIO")) {
      permissions.push({ $: { "android:name": "android.permission.RECORD_AUDIO" } });
    }
    // Android 11+ package visibility: the system recognizer must be queryable.
    const queries = manifest.queries ??= [];
    if (!queries.some(query => query.intent?.some(intent => intent.action?.some(item => item.$?.["android:name"] === RECOGNITION_SERVICE)))) {
      if (!queries.length) queries.push({});
      (queries[0].intent ??= []).push({ action: [{ $: { "android:name": RECOGNITION_SERVICE } }] });
    }
    return value;
  });
};
module.exports.MICROPHONE_USAGE = MICROPHONE_USAGE;
