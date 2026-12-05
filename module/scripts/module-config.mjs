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
