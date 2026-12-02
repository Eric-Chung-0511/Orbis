/**
 * Representative IANA time zones keyed by ISO 3166-1 alpha-2 country code.
 * Used by CountryIntelCoordinator with standard JS `Intl.DateTimeFormat`
 * so zero external timezone libraries or API calls are required.
 */
export const COUNTRY_TIMEZONES: Readonly<Record<string, string>> = {
  // Asia
  TW: "Asia/Taipei",
  JP: "Asia/Tokyo",
  KR: "Asia/Seoul",
  CN: "Asia/Shanghai",
  HK: "Asia/Hong_Kong",
  MO: "Asia/Macau",
  SG: "Asia/Singapore",
  TH: "Asia/Bangkok",
  VN: "Asia/Ho_Chi_Minh",
  MY: "Asia/Kuala_Lumpur",
  ID: "Asia/Jakarta",
  PH: "Asia/Manila",
  IN: "Asia/Kolkata",
  AE: "Asia/Dubai",
  IL: "Asia/Jerusalem",
  SA: "Asia/Riyadh",
  TR: "Europe/Istanbul",
  // Europe
  GB: "Europe/London",
  IE: "Europe/Dublin",
  FR: "Europe/Paris",
  DE: "Europe/Berlin",
  IT: "Europe/Rome",
  CH: "Europe/Zurich",
  ES: "Europe/Madrid",
  PT: "Europe/Lisbon",
  NL: "Europe/Amsterdam",
  BE: "Europe/Brussels",
  AT: "Europe/Vienna",
  SE: "Europe/Stockholm",
  NO: "Europe/Oslo",
  DK: "Europe/Copenhagen",
  FI: "Europe/Helsinki",
  PL: "Europe/Warsaw",
  CZ: "Europe/Prague",
  GR: "Europe/Athens",
  IS: "Atlantic/Reykjavik",
  // Americas
  US: "America/New_York",
  CA: "America/Toronto",
  MX: "America/Mexico_City",
  BR: "America/Sao_Paulo",
  AR: "America/Argentina/Buenos_Aires",
  CL: "America/Santiago",
  CO: "America/Bogota",
  PE: "America/Lima",
  // Oceania
  AU: "Australia/Sydney",
  NZ: "Pacific/Auckland",
  // Africa
  ZA: "Africa/Johannesburg",
  EG: "Africa/Cairo",
  MA: "Africa/Casablanca",
  KE: "Africa/Nairobi",
  NG: "Africa/Lagos",
};

export function getCountryRepresentativeTimeZone(countryCode: string): string {
  const normalized = countryCode.trim().toUpperCase();
  return COUNTRY_TIMEZONES[normalized] ?? "UTC";
}
