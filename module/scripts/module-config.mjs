// @ts-check

// Init reads these declarations before loading any Truesight-backed code.
export const MODULE_ID = "slow-insert";

/** @param {{apiVersion?: number, catalog?: {apiVersion?: number}} | undefined} api */
export function supportsTruesightApi(api) {
  return api?.apiVersion === 1 && api.catalog?.apiVersion === 1;
}

/** Small metadata only; no descriptions, effects, or document loading. */
export const SOURCE_INDEX_FIELDS = Object.freeze([
  "system.source.book", "system.source.rules", "system.source.custom", "system.source.page"
]);
export const FILTER_INDEX_FIELDS = Object.freeze([
  "system.level", "system.school", "system.activation.type", "system.properties", "system.identifier",
  "system.materials.cost", "system.materials.consumed", "system.rarity", "system.type.value", "system.attunement"
]);
export const ACTOR_FILTER_INDEX_FIELDS = Object.freeze([
  "system.details.cr", "system.details.type.value", "system.traits.size", "system.resources.legact.max"
]);

/**
 * Register compendium index fields. Foundry builds an index projection with `setProperty(projection, field, 1)`
 * over the configured fields followed by each caller's own, so a path after its ancestor (`system.source`, then
 * `system.source.book`) fails that index request. The fields above therefore name leaves, and a field an earlier
 * registration already covers is skipped.
 * @param {string[]} indexFields A `CONFIG[documentName].compendiumIndexFields` array, extended in place.
 * @param {Iterable<string>} fields Leaf paths.
 */
export function addIndexFields(indexFields, fields) {
  for (const field of fields) {
    if (!indexFields.some(listed => field === listed || field.startsWith(`${listed}.`))) indexFields.push(field);
  }
}
