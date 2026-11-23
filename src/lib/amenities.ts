/** Longest name for an amenity someone types in. */
export const CUSTOM_AMENITY_MAX = 40;

/** Why a typed amenity can't be used, or null. Keeps phone numbers, emails and links out. */
export function customAmenityError(name: string, existing: string[]): string | null {
  const v = name.trim();
  if (v.length < 2) return "Type at least 2 characters.";
  if (v.length > CUSTOM_AMENITY_MAX) return `Keep it under ${CUSTOM_AMENITY_MAX} characters.`;
  if (looksLikeContact(v)) return "No phone numbers, emails or links.";
  if (existing.some((e) => e.toLowerCase() === v.toLowerCase())) return "Already in the list.";
  return null;
}

/** Phone numbers, emails, web addresses ("x.co", "wa.me/…", "x dot com") or social handles. */
function looksLikeContact(v: string): boolean {
  return (
    (v.match(/\d/g) ?? []).length >= 5 ||
    /@|https?:|www|\/\//i.test(v) ||
    /[a-z0-9]\s*\.[a-z]{2,}/i.test(v) ||
    /\bdot\s*(com|in|net|org|co|me|io)\b/i.test(v)
  );
}
