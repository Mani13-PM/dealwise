/** Courier regions used by the sample-shipping rule. */
export const COURIER_REGIONS = ["EU", "UK", "US", "MIDDLE_EAST", "REST_OF_WORLD"] as const;
export type CourierRegion = (typeof COURIER_REGIONS)[number];

const EU = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT",
  "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
]);
const MIDDLE_EAST = new Set(["AE", "SA", "QA", "KW", "BH", "OM", "IL", "JO", "LB", "IQ", "IR", "YE", "SY", "EG"]);

/** Maps an ISO 3166-1 alpha-2 country code to a courier region. */
export function courierRegionFor(countryCode: string): CourierRegion {
  const code = countryCode.trim().toUpperCase();
  if (EU.has(code)) return "EU";
  if (code === "GB" || code === "UK") return "UK";
  if (code === "US") return "US";
  if (MIDDLE_EAST.has(code)) return "MIDDLE_EAST";
  return "REST_OF_WORLD";
}
