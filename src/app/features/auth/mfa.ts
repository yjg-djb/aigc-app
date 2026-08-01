export function toQrCodeImageSource(qrCode: string) {
  const normalized = qrCode.trim();
  return normalized.startsWith("data:image/svg+xml")
    ? normalized
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`;
}

export function readableMfaError(error: unknown) {
  const message = error instanceof Error ? error.message : "账号安全状态暂时无法读取";
  if (/invalid.*verification code|invalid.*totp|challenge.*expired/iu.test(message)) {
    return "验证码无效或已过期，请确认设备时间后重试";
  }
  if (/factor.*already exists/iu.test(message)) return "验证器已存在，请刷新后重试";
  return message;
}
