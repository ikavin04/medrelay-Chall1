export const SUPPORTED_CURRENCIES = ["INR", "USD", "EUR"] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

export function getDefaultCurrencyCode(): CurrencyCode {
  const raw = process.env.DEFAULT_CURRENCY?.trim().toUpperCase();
  if (raw === "USD" || raw === "EUR" || raw === "INR") {
    return raw;
  }
  return "INR";
}

export function formatCurrency(
  amount: number | string,
  currencyCode: string = "INR"
): string {
  const numeric = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(numeric)) return `${currencyCode} 0.00`;

  const locale = currencyCode === "INR" ? "en-IN" : "en-US";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}
