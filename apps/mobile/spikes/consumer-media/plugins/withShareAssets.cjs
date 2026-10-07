const { withInfoPlist } = require("expo/config-plugins");
module.exports = config => withInfoPlist(config, value => {
  value.modResults.NSPhotoLibraryAddUsageDescription = "仅在你选择保存海报时，将分享海报添加到相册。";
  return value;
});
