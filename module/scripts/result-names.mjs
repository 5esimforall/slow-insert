// @ts-check

const han = /\p{Script=Han}/u;
const latinTitle = /^[\p{Script=Latin}\p{M}\p{N}\p{P}\s+&]+$/u;
/** @param {unknown} value @returns {string | null} */
const english = value => typeof value === 'string' && /\p{Script=Latin}/u.test(value) && latinTitle.test(value)
  ? value.trim() : null;
/** @param {string} value */
const folded = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** Whole spelling only; preserve punctuation, qualifiers and word boundaries.
 * @param {unknown} value */
export function englishTitleKey(value) {
  const title = english(value);
  return title ? folded(title) : null;
}

/** A complete side of a title, never the longest Latin fragment of a mixed string.
 * This is display evidence only; it must not certify an identity key.
 * @param {string} display */
function englishSide(display) {
  const whole = english(display);
  if (whole || !han.test(display)) return whole;
  // Bracketed, separated and adjacent bilingual titles in either order.
  const pair = display.match(/^[\p{Script=Han}\p{P}\d\s]+?[（(]([^（）()]+)[）)]$/u)
    ?? display.match(/^([^（）()]+?)\s*[（(][\p{Script=Han}\p{P}\d\s]+[）)]$/u)
    ?? display.match(/^[\p{Script=Han}\p{P}\d\s]+?(\p{Script=Latin}[^\p{Script=Han}]*)$/u)
    ?? display.match(/^([^\p{Script=Han}]+?)\s*(?:\/\s*)?[\p{Script=Han}][\p{Script=Han}\p{P}\d\s]*$/u);
  const side = pair?.[1]?.trim();
  return side && /^\p{Script=Latin}/u.test(side) ? english(side) : null;
}

/** Recorded English evidence shared by display and classification. Never derive
 * a lookup key from a mixed display, a system identifier or a translated title.
 * @param {import('../../types/slow-insert.d.ts').SearchResultItem} item
 * @param {import('../../types/slow-insert.d.ts').BrowseCatalogEntry} [entry] */
export function recordedEnglish(item, entry) {
  const names = entry?.names ?? [];
  const catalogKey = entry?.evidence?.englishKey && folded(entry.evidence.englishKey);
  // Truesight lists the member's display first (if present), then its original.
  const originals = names.length === 1 && !item.name?.trim() && catalogKey ? names : names.slice(1);
  const candidates = [item.originalName, item.flags?.babele?.originalName, item.flags?.neptunium?.englishName,
    ...originals].map(english).filter(name => name !== null);
  const keys = new Set(candidates.map(folded));
  if (catalogKey) keys.add(catalogKey);
  const conflict = entry?.evidence?.englishNameConflict === true || keys.size > 1;
  if (conflict) return {spelling:null, key:null, conflict};
  return {spelling:candidates[0] ?? null, key:catalogKey || keys.values().next().value || null, conflict};
}

/** @param {import('../../types/slow-insert.d.ts').BrowseCatalogEntry} entry */
export function resultNames(entry) {
  const item = entry.result.item;
  const display = item.name?.trim() || '';
  const {spelling, conflict} = recordedEnglish(item, entry);
  // A Latin title/qualifier alone does not establish an English original. Use
  // the identifier only to check a complete spelling, never to manufacture one.
  const side = englishSide(display);
  const key = side && folded(side);
  const identifier = entry.evidence?.identifier ?? item.system?.identifier;
  const corroborated = key && (key === entry.evidence?.englishKey || (identifier &&
    key.replace(/’/g, "'").replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') === identifier));
  const original = conflict ? null : spelling ?? (corroborated ? side : null);
  return {display, original, hasChinese: han.test(display) || (entry.names ?? []).some(value => han.test(value)), conflict};
}
