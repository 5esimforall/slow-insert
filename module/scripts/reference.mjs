// @ts-check

import { QUICK_REFERENCE } from "../data/quick-reference.mjs";
import { DEFAULT_PUBLICATION_CATALOG } from "./publications.mjs";
import { englishTitleKey, recordedEnglish } from "./result-names.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').QuickReferenceRecord} QuickReferenceRecord
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultItem} SearchResultItem
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalogEntry} BrowseCatalogEntry
 * @typedef {import('../../types/slow-insert.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay
 */

// Foundry has no single "magic item" document subtype. Only physical Item
// types may consult that part of the table; a feat, unknown type or NPC cannot.
const physicalTypes = new Set(["weapon", "equipment", "consumable", "tool", "loot", "container", "backpack"]);

/** Index only complete English spellings from the shipped table. Different
 * rows remain different candidates, even when all their classifications agree.
 * @param {readonly QuickReferenceRecord[]} [records] */
export function makeReferenceLookup(records = QUICK_REFERENCE) {
  /** @type {Map<string, QuickReferenceRecord[]>} */
  const byName = new Map();
  for (const row of records) for (const name of new Set(row.names.map(englishTitleKey))) {
    if (!name) continue;
    const key = row.kind + ":" + name;
    const bucket = byName.get(key);
    if (bucket) bucket.push(row);
    else byName.set(key, [row]);
  }
  /**
   * @param {SearchResultItem} item
   * @param {Pick<ResolvedSourceDisplay, "status" | "referenceIds">} source
   * @param {BrowseCatalogEntry} [member]
   * @param {typeof DEFAULT_PUBLICATION_CATALOG} [catalog]
   * @returns {QuickReferenceRecord | null}
   */
  return (item, source, member, catalog = DEFAULT_PUBLICATION_CATALOG) => {
    if (item.documentType !== "Item" || source.status !== "confirmed" || source.referenceIds?.length !== 1) return null;
    const itemType = item.subType?.trim(), memberType = member?.type?.trim();
    if (memberType && itemType && memberType !== itemType) return null;
    const type = itemType || memberType || "";
    const kind = type === "spell" ? "spell" : physicalTypes.has(type) ? "magic" : null;
    if (!kind) return null;
    const original = recordedEnglish(item, member);
    if (original.conflict) return null;
    // A pure English display may be checked as-is. Never try another spelling
    // just because the recorded original failed to match.
    const name = original.key ?? englishTitleKey(item.name);
    if (!name) return null;
    let match = null;
    for (const row of byName.get(kind + ":" + name) ?? []) {
      // Resolve the table's book tag through the same current Truesight
      // catalog as the item, including registered partner books. No raw-label
      // fallback, family/edition substitution or first matching publication.
      const books = new Set([...catalog.lookup(row.book), ...catalog.lookup(row.book, {external:true})].map(b => b.id));
      if (!books.has(source.referenceIds[0])) continue;
      if (books.size !== 1 || match) return null;
      match = row;
    }
    return match;
  };
}

export const lookupReference = makeReferenceLookup();

/** Read explicit system-list membership by UUID, independently of the table.
 * An empty/missing registry is not proof that a spell has no class.
 * @param {string} uuid
 * @param {NonNullable<NonNullable<typeof dnd5e>['registry']>['spellLists']} registry
 * @returns {string[]}
 */
export function spellClasses(uuid, registry) {
  const ids = new Set();
  for (const list of registry?.forSpell?.(uuid) ?? []) {
    if (list?.metadata?.type === "class" && typeof list.metadata.identifier === "string" && list.metadata.identifier.trim()) ids.add(list.metadata.identifier);
  }
  return [...ids];
}
