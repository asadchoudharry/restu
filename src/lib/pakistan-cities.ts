/**
 * Pakistan cities offered in AI/weather forecast selectors: major metros
 * plus the regional cities our tenants actually operate in. The selector
 * defaults to the tenant's own city when it can be matched from the saved
 * branch address / branch name, otherwise it stays blank — never a guessed
 * default city.
 */
export const PAKISTAN_FORECAST_CITIES = [
  'Karachi',
  'Lahore',
  'Islamabad',
  'Rawalpindi',
  'Faisalabad',
  'Multan',
  'Bahawalpur',
  'Rahim Yar Khan',
  'Peshawar',
  'Quetta',
  'Hyderabad',
  'Gujranwala',
  'Sialkot',
  'Sukkur',
  'Larkana',
  'Sahiwal',
  'Okara',
  'Dera Ghazi Khan',
  'Bahawalnagar',
  'Khanewal',
  'Lodhran',
  'Vehari',
  'Pakpattan',
  'Arifwala',
] as const;

/**
 * Match a tenant city from free-text branch details (saved address, branch
 * name). Returns '' when nothing matches so the selector stays blank.
 */
export function matchTenantCity(...texts: Array<string | null | undefined>): string {
  const haystack = texts.filter(Boolean).join(' · ').toLowerCase();
  if (!haystack) return '';
  // Longest names first so "Rahim Yar Khan" wins over any shorter substring.
  const byLength = [...PAKISTAN_FORECAST_CITIES].sort((a, b) => b.length - a.length);
  return byLength.find((city) => haystack.includes(city.toLowerCase())) || '';
}
