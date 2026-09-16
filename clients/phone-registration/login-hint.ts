/** A hint only: the identity provider still verifies credentials and MFA. */
export function phoneLoginHint(value?: string): string | undefined {
  const hint = value?.trim();
  if (!hint) return undefined;
  if (hint.length > 128 || /[\r\n\t]/u.test(hint)) throw new Error("请检查登录账号。");
  return /^1[3-9]\d{9}$/u.test(hint) ? `+86${hint}` : hint;
}
