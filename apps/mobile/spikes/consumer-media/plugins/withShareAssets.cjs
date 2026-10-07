const { withInfoPlist, AndroidConfig } = require("expo/config-plugins");
module.exports = config => {
  config = withInfoPlist(config, value => {
    value.modResults.NSPhotoLibraryAddUsageDescription = "仅在你选择保存海报时，将分享海报添加到相册。";
    return value;
  });
  // This isolated module only writes its own image on Android 10+. Expo's template
  // still declares legacy storage permissions: block them at manifest merge as well.
  return AndroidConfig.Permissions.withBlockedPermissions(config, [
    "android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE",
    "android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO",
    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
  ]);
};
