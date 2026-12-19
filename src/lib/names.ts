// How to greet someone by name in messages ("Hi Divya", "Hi Dr. Divya").
// A title on its own is never used as the name: "Dr. Divya Shetty" → "Dr. Divya",
// "Mr Ravi" → "Ravi", "K. Ravi" → "Ravi", "anita" → "Anita", "Dr." → fallback.
// Numbers / phone-like names → fallback.

const TITLES = /^(dr|doctor|mr|mrs|ms|miss|mx|prof|sri|shri|smt|kum|er|adv|ca|capt|col|maj|lt|sir|madam|mam|ma'am)\.?$/i;
/** Kept in front of the name (polite in India); the others are dropped. */
const KEEP = /^(dr|doctor|prof|capt|col|maj|adv)\.?$/i;

export function greetName(name: string | null | undefined, fallback = "there") {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length || /^\+?[\d\s()-]+$/.test(name ?? "")) return fallback;
  const titles: string[] = [];
  while (words.length && TITLES.test(words[0])) titles.push(words.shift()!);
  // Initials ("K. Ravi", "K.R. Rao") aren't a name to greet with: use the next word.
  while (words.length > 1 && (/^(\p{L}\.)+\p{L}?$/u.test(words[0]) || /^\p{L}$/u.test(words[0]))) words.shift();
  const raw = words[0];
  if (!raw || !/\p{L}/u.test(raw)) return fallback;
  const first = raw === raw.toLowerCase() ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  const keep = titles.filter((t) => KEEP.test(t)).map((t) => (/^doctor$/i.test(t) ? "Dr." : /\.$/.test(t) ? t : `${t}.`));
  return [...keep.slice(-1), first].join(" ");
}
