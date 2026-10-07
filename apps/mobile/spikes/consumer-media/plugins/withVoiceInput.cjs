const { withInfoPlist } = require("expo/config-plugins");
module.exports = config => withInfoPlist(config, value => {
  value.modResults.NSMicrophoneUsageDescription = "在你使用语音输入时，将说话内容识别成可编辑的文字。";
  value.modResults.NSSpeechRecognitionUsageDescription = "使用系统语音识别将语音转成文字，识别结果由你确认后发送。";
  return value;
});
