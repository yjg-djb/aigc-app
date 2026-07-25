export function readableAuthError(error: unknown) {
  const message = error instanceof Error ? error.message : "账号操作失败，请稍后重试";
  if (/invalid login credentials/i.test(message)) return "邮箱或密码不正确";
  if (/email not confirmed/i.test(message)) return "请先前往邮箱完成验证";
  if (/user already registered/i.test(message)) return "该邮箱已经注册，请直接登录";
  if (/password should be at least/i.test(message)) return "密码至少需要 8 位";
  if (/invalid.*verification code|invalid.*totp|challenge.*expired/i.test(message)) {
    return "验证码无效或已过期，请确认设备时间后重试";
  }
  if (/factor.*already exists/i.test(message)) return "验证器已存在，请刷新后重试";
  return message;
}
