export function toQrCodeImageSource(qrCode: string) {
  const normalized = qrCode.trim();
  return normalized.startsWith("data:image/svg+xml")
    ? normalized
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`;
}
