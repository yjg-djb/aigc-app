/** The one price format of the APP (2026-10-27, review item 4.3/B2): ¥1,199 for whole amounts,
 * ¥1,199.50 with cents, other currencies prefixed by their code. No Intl: Hermes may not fully provide it. */
export function formatMoney(amount: number, currency = "CNY"): string {
  if (!Number.isFinite(amount)) return "—";
  const negative = amount < 0, cents = Math.round(Math.abs(amount) * 100);
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
  const fraction = cents % 100 ? `.${String(cents % 100).padStart(2, "0")}` : "";
  return `${negative ? "-" : ""}${currency === "CNY" ? "¥" : `${currency} `}${whole}${fraction}`;
}

/** Server amounts in minor units (fen). */
export function formatMoneyMinor(minor: number, currency = "CNY"): string {
  return formatMoney(minor / 100, currency);
}
