// @ts-check

import {canonicalUuid} from "./catalog-api.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalog} BrowseCatalog
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalogEntry} BrowseCatalogEntry
 * @typedef {import('../../types/slow-insert.d.ts').GroupedResultSet} GroupedResultSet
 * @typedef {import('../../types/slow-insert.d.ts').GroupingPreferences} GroupingPreferences
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultWrapper} SearchResultWrapper
 */

/** @param {unknown} value @returns {string} */
const text = value => typeof value === "string" ? value.trim() : "";
/** @param {unknown} value @returns {string} */
const normalName = value => text(value).normalize("NFKC").toLowerCase().replace(/[\s()（）]/g, "");

/**
 * @param {any} [value]
 * @returns {GroupingPreferences}
 */
export function normalizeGrouping(value) {
  const saved=value?.version===2?value:{};
  const pins=Object.fromEntries(Object.entries(saved.pins??{}).filter(([key,uuid])=>key.length<500&&typeof uuid==="string"&&uuid.length<500).slice(0,5000));
  return {version:2,enabled:saved.enabled!==false,pins};
}

/**
 * Reapplying a review can merge or split groups; reconcile current pins by membership.
 * @param {Record<string, string>} pins
 * @param {Map<string, { key: string | null }>} entries
 * @returns {Record<string, string>}
 */
export function reconcilePins(pins, entries) {
  /** @type {Record<string, string>} */
  const next = {};
  /** @type {Set<string>} */
  const conflicts = new Set();
  for (const uuid of new Set(Object.values(pins))) {
    const key = entries.get(uuid)?.key;
    if (!key || conflicts.has(key)) continue;
    if (next[key] && next[key] !== uuid) { delete next[key]; conflicts.add(key); }
    else next[key] = uuid;
  }
  return next;
}

/**
 * Classify how a member is delivered so installed hot content stays ahead of
 * archived cold vaults and on-demand fallback / external providers.
 * @param {BrowseCatalogEntry} entry
 * @returns {number}
 */
function deliveryTier(entry) {
  const tags = "tags" in entry && Array.isArray(entry.tags) ? entry.tags : null;
  if (tags?.includes("fallback")) return 2;
  const evidence = "evidence" in entry && entry.evidence && typeof entry.evidence === "object"
    ? /** @type {{ source?: { external?: boolean } | null }} */ (entry.evidence)
    : null;
  const external = entry.uuid.startsWith("@") || evidence?.source?.external === true;
  if (external) return 2;
  if (tags?.includes("cold")) return 1;
  return 0;
}

/**
 * @param {BrowseCatalogEntry[]} entries
 * @param {string} key
 * @param {GroupingPreferences} preferences
 * @returns {BrowseCatalogEntry[]}
 */
function prioritizeMembers(entries, key, preferences) {
  const pin = preferences.pins[key];
  // Explicit client pins win first, then delivery tier (installed hot > cold > fallback/external),
  // leaving installed hot sources unbiased relative to one another.
  return entries.slice().sort((a, b) =>
    Number(b.uuid === pin) - Number(a.uuid === pin)
    || deliveryTier(a) - deliveryTier(b)
    || a.uuid.localeCompare(b.uuid));
}

/** Complete query hits from original names and effective family membership.
 * Only catalog members can seed/expand a family; absence is never permission.
 * @param {readonly SearchResultWrapper[]} matches
 * @param {BrowseCatalog} catalog
 * @param {string} query
 * @returns {BrowseCatalogEntry[]}
 */
export function matchingMembers(matches, catalog, query) {
  /** @type {Map<string, BrowseCatalogEntry>} */
  const hits = new Map();
  for (const result of matches) {
    const entry = catalog.entries.get(canonicalUuid(result.item));
    if (entry) hits.set(entry.uuid, entry);
  }
  const needle = normalName(query);
  if (needle) for (const entry of catalog.entries.values()) {
    if ('names' in entry && entry.names.some(name => normalName(name).includes(needle))) hits.set(entry.uuid, entry);
  }
  const families = new Set([...hits.values()].map(entry => entry.key));
  for (const key of families) if (key) {
    for (const sibling of catalog.groups.get(key) ?? []) hits.set(sibling.uuid, sibling);
  }
  return [...hits.values()];
}

/** Choose representatives only from the members left by visible conditions.
 * @param {BrowseCatalogEntry[]} entries @param {GroupingPreferences} preferences
 * @returns {{ groups: GroupedResultSet[], rawCount: number }}
 */
export function groupMembers(entries, preferences) {
  /** @type {Map<string, BrowseCatalogEntry[]>} */
  const buckets = new Map();
  for (const entry of entries) {
    const key = (preferences.enabled && entry.key) || entry.uuid;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(entry);
    else buckets.set(key, [entry]);
  }
  const groups = [];
  for (const [key, bucket] of buckets) {
    const members = prioritizeMembers(bucket, key, preferences);
    const representative = members[0];
    groups.push({ key, members, representative,
      kind: members.length > 1 ? representative.kind ?? null : null, rules: representative.rules,
      warning: representative.warning, pinned: preferences.pins[key] === representative.uuid });
  }
  return {groups, rawCount: entries.length};
}

/**
 * @param {readonly SearchResultWrapper[]} matches
 * @param {BrowseCatalog} catalog
 * @param {{ preferences?: GroupingPreferences, accept?: (result: SearchResultWrapper) => boolean, query?: string }} [options]
 */
export function groupSearchResults(matches, catalog, {preferences=normalizeGrouping(), accept=()=>true, query=""}={}) {
  return groupMembers(matchingMembers(matches, catalog, query).filter(entry => accept(entry.result)), preferences);
}
