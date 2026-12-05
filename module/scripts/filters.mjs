// @ts-check

import { t, currentLocale, localizeValue } from "./i18n.mjs";
import { resolveSource } from "./source.mjs";
import { canonicalUuid } from "./catalog-api.mjs";
import { lookupReference } from "./reference.mjs";
import { prepareSourceEnvironment } from "./source-resolution.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalogEntry} BrowseCatalogEntry
 * @typedef {import('../../types/slow-insert.d.ts').CrRange} CrRange
 * @typedef {import('../../types/slow-insert.d.ts').FilterConfig} FilterConfig
 * @typedef {import('../../types/slow-insert.d.ts').FilterGroupConfig} FilterGroupConfig
 * @typedef {import('../../types/slow-insert.d.ts').FilterGroupValue} FilterGroupValue
 * @typedef {import('../../types/slow-insert.d.ts').FilterItemData} FilterItemData
 * @typedef {import('../../types/slow-insert.d.ts').FilterOptionDescriptor} FilterOptionDescriptor
 * @typedef {import('../../types/slow-insert.d.ts').FilterOptionEntry} FilterOptionEntry
 * @typedef {import('../../types/slow-insert.d.ts').FilterOptionsByScheme} FilterOptionsByScheme
 * @typedef {import('../../types/slow-insert.d.ts').FilterScheme} FilterScheme
 * @typedef {import('../../types/slow-insert.d.ts').FilterState} FilterState
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultItem} SearchResultItem
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultWrapper} SearchResultWrapper
 * @typedef {import('../../types/slow-insert.d.ts').SlowInsertEnvironment} SlowInsertEnvironment
 */

export const FILTER_INDEX_FIELDS = Object.freeze([
  "system.level", "system.school", "system.activation.type", "system.properties", "system.identifier",
  "system.materials.cost", "system.materials.consumed", "system.rarity", "system.type.value", "system.attunement"
]);
export const ACTOR_FILTER_INDEX_FIELDS = Object.freeze([
  "system.details.cr", "system.details.type.value", "system.traits.size", "system.resources.legact.max"
]);
/**
 * @param {string} group
 * @param {readonly string[]} values
 * @returns {FilterOptionDescriptor[]}
 */
const pairs = (group, values) => values.map(value => ({ value, label: `Option.${group}.${value}` }));
/** @type {FilterOptionDescriptor} */
const unknown = { value: "unknown", label: "Unknown" };
const special = [ "concentration", "ritual", "vocal", "somatic", "material", "costly" ];
/** @type {Readonly<Record<string, FilterGroupConfig>>} */
export const GROUPS = Object.freeze({
  type: { label: "Group.type" },
  source: { label: "Group.source" },
  special: { label: "Group.special", optional: true, options: [...pairs("special", special), unknown] },
  mundane: { label: "Group.mundane", optional: true, options: [...pairs("mundane", special), unknown] },
  casting: { label: "Group.casting", options: [...pairs("casting", [ "action", "bonus", "reaction", "other" ]), unknown] },
  level: { label: "Group.level", options: [...Array.from({ length: 10 }, (_, n) => ({ value: String(n), label: n ? "Level" : "Cantrip", data: { level: n } })), unknown] },
  school: { label: "Group.school", options: [...pairs("school", [ "abj", "con", "div", "enc", "evo", "ill", "nec", "trs" ]), unknown] },
  classes: { label: "Group.classes", options: [...pairs("classes", [ "bard", "cleric", "druid", "paladin", "ranger", "sorcerer", "wizard", "warlock", "artificer", "none" ]), unknown] },
  rarity: { label: "Group.rarity", options: [...pairs("rarity", [ "common", "uncommon", "rare", "veryRare", "legendary", "artifact", "varies" ]), unknown] },
  category: { label: "Group.category", options: [...pairs("category", [ "armor", "potion", "ring", "rod", "scroll", "staff", "wand", "weapon", "wondrous" ]), unknown] },
  attunement: { label: "Group.attunement", options: [...pairs("attunement", [ "no", "yes", "special" ]), unknown] },
  cr: { label: "Group.cr", range: true, options: [unknown] },
  legendary: { label: "Group.legendary", options: [...pairs("legendary", [ "yes", "no" ]), unknown] },
  size: { label: "Group.size", options: [...pairs("size", [ "tiny", "sm", "med", "lg", "huge", "grg" ]), unknown] },
  creatureType: { label: "Group.creatureType", options: [...pairs("creatureType", [ "aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend", "giant", "humanoid", "monstrosity", "ooze", "plant", "undead" ]), unknown] },
});
/** @type {Readonly<Record<FilterScheme, { label: string, groups: readonly string[] }>>} */
export const SCHEMES = Object.freeze({
  all: { label: "Scheme.all", groups: ["type", "source"] },
  items: { label: "Scheme.items", groups: ["type", "source"] },
  spells: { label: "Scheme.spells", groups: ["casting", "level", "school", "classes", "source", "special", "mundane"] },
  magic: { label: "Scheme.magic", groups: ["rarity", "category", "attunement", "source"] },
  monsters: { label: "Scheme.monsters", groups: ["cr", "legendary", "size", "creatureType", "source"] },
});
export const CR_OPTIONS = Object.freeze([0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, n) => n + 1)]);
/** @type {Record<string, string>} */
const CR_LABELS = { "0.125": "1/8", "0.25": "1/4", "0.5": "1/2" };
/** @param {number | string} value @returns {string} */
export const crLabel = value => CR_LABELS[String(value)] || String(value);
const ITEM_TYPES = new Set(["spell", "weapon", "equipment", "consumable", "feat", "class", "subclass", "race", "background", "tool", "loot", "container", "unknown"]);
/** @param {unknown} value @returns {string} */
const text = value => typeof value === "string" ? value.trim() : "";
/** @param {any} value @param {unknown} key @returns {any} */
const own = (value, key) => Object.hasOwn(value ?? {}, /** @type {PropertyKey} */ (key)) ? value[/** @type {PropertyKey} */ (key)] : undefined;
/** @param {unknown} value @returns {string[]} */
const list = value => Array.isArray(value) ? [...new Set(value.filter(v => typeof v === "string" && v))] : [];
/** @param {unknown} value @returns {number | null} */
const number = value => (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value)) ? Number(value) : null;

/** @param {unknown} value @returns {number | null} */
export function parseCR(value) {
  /** @type {Record<string, number>} */
  const fractions = { "1/8": 0.125, "1/4": 0.25, "1/2": 0.5 };
  const result = own(fractions, value) ?? number(value);
  return result !== null && result >= 0 ? result : null;
}

/**
 * Normalize the current filter schema at the storage boundary.
 * @param {any} [value]
 * @param {boolean} [initialHideRevised]
 * @returns {FilterState}
 */
export function normalizeFilters(value, initialHideRevised = false) {
  const saved = value?.version === 4 ? value : {};
  const profiles = /** @type {Record<FilterScheme, Record<string, FilterGroupValue>>} */ (Object.fromEntries(
    Object.entries(SCHEMES).map(([scheme, { groups }]) => [scheme,
      Object.fromEntries(groups.map(id => {
        const current = own(saved.profiles?.[scheme], id);
        if (GROUPS[id].range) {
          let min = parseCR(current?.min), max = parseCR(current?.max);
          if (min !== null) min = Math.min(30, min);
          if (max !== null) max = Math.min(30, max);
          if (min !== null && !CR_OPTIONS.includes(min)) min = null;
          if (max !== null && !CR_OPTIONS.includes(max)) max = null;
          if (min !== null && max !== null && min > max) [min, max] = [max, min];
          return [id, { min, max, ...(current?.unknown === true ? { unknown: true } : {}) }];
        }
        return [id, GROUPS[id].optional ? list(current) : Array.isArray(current) ? list(current) : null];
      }))
    ])
  ));
  return {
    version: 4,
    includeExternal: saved.includeExternal !== false,
    hideRevised: typeof saved.hideRevised === "boolean" ? saved.hideRevised : initialHideRevised,
    scheme: /** @type {FilterScheme} */ (Object.hasOwn(SCHEMES, saved.scheme) ? saved.scheme : "all"),
    profiles
  };
}
/** @param {FilterState} state @param {string} scheme @returns {FilterState} */
export function setScheme(state, scheme) {
  const next = normalizeFilters(state);
  if (Object.hasOwn(SCHEMES, scheme)) next.scheme = /** @type {FilterScheme} */ (scheme);
  return next;
}
/** @param {FilterState} state @param {string} group @param {FilterGroupValue} selected @returns {FilterState} */
export function setGroup(state, group, selected) {
  const next = normalizeFilters(state);
  if (!SCHEMES[next.scheme].groups.includes(group)) return next;
  next.profiles[next.scheme][group] = selected;
  return normalizeFilters(next);
}
/** @param {FilterState} state @returns {FilterState} */
export function resetProfile(state) {
  const next = normalizeFilters(state);
  next.hideRevised = false;
  next.includeExternal = true;
  next.profiles[next.scheme] = normalizeFilters().profiles[next.scheme];
  return next;
}
/** @param {FilterState} state @returns {Array<{ group: string, selected: FilterGroupValue }>} */
export function activeFilters(state) {
  const conditions = SCHEMES[state.scheme].groups.filter(id => {
    const selected = state.profiles[state.scheme][id];
    if (GROUPS[id].range) {
      const range = /** @type {CrRange} */ (selected);
      return range.min !== null || range.max !== null || range.unknown === true;
    }
    if (GROUPS[id].optional) return /** @type {string[]} */ (selected).length > 0;
    return selected !== null;
  }).map(id => ({ group: id, selected: state.profiles[state.scheme][id] }));
  if (state.hideRevised) conditions.push({ group: "hideRevised", selected: null });
  if (!state.includeExternal) conditions.push({ group: "hideExternal", selected: null });
  return conditions;
}
/** @param {any} result @returns {result is SearchResultWrapper} */
export function isSupportedResult(result) {
  const item = result?.item;
  return typeof item?.uuid === "string" && (item.documentType === "Item" || (item.documentType === "Actor" && item.subType === "npc"));
}

/**
 * @param {string} subType
 * @param {unknown} category
 * @param {boolean} dnd5e
 * @returns {string | null} Null means no native category, rather than a present but unmapped value.
 */
function magicCategory(subType, category, dnd5e) {
  const type = text(category);
  if (["light", "medium", "heavy", "shield", "armor"].includes(type)) return "armor";
  if (["potion", "ring", "rod", "scroll", "staff", "wand", "wondrous", "weapon"].includes(type)) return type;
  if (subType === "weapon" || (dnd5e && subType === "consumable" && type === "ammo")) return "weapon";
  if (dnd5e && ((subType === "equipment" && (type === "trinket" || type === "clothing"))
    || (subType === "consumable" && type === "trinket"))) return "wondrous";
  return type ? "unknown" : null;
}

/**
 * @param {SearchResultItem} item
 * @param {SlowInsertEnvironment} [environment]
 * @param {BrowseCatalogEntry} [member]
 * @returns {FilterItemData}
 */
export function filterItemData(item, environment = {}, member) {
  const evidence = member?.evidence;
  const prepared = prepareSourceEnvironment(environment);
  const source = resolveSource(item, prepared, evidence?.source);
  const sourceConflict = source.status.endsWith("conflict")
    || ["edition", "source"].some(w => member?.warning === w || evidence?.identityWarning === w);
  const sourceKey = source.keys[0];
  const system = item.system ?? {};
  const isItem = item.documentType === "Item";
  const subType = text(item.subType) || text(member?.type);
  const spell = isItem && subType === "spell";
  const monster = item.documentType === "Actor" && subType === "npc";
  const physical = isItem && !["spell", "feat", "class", "subclass", "race", "background"].includes(subType);
  const dnd5e = !environment.system?.id || environment.system.id === "dnd5e";
  const reference = dnd5e && !sourceConflict && (spell || physical) ? lookupReference(item, source, member, prepared.sourceCatalog) : null;
  const propertiesKnown = system.properties instanceof Set || Array.isArray(system.properties);
  const properties = propertiesKnown ? new Set(system.properties) : new Set();
  /** @type {Record<string, boolean | null>} */
  const flags = Object.fromEntries(special.map(key => [key, propertiesKnown ? properties.has(key) : null]));
  const cost = number(system.materials?.cost);
  const consumed = system.materials?.consumed;
  flags.costly = flags.material === false ? false
    : (cost !== null && cost > 0) || consumed === true ? true
      : cost !== null && cost === 0 && consumed === false ? false : null;
  const level = number(system.level ?? evidence?.level);
  const casting = text(system.activation?.type);
  const rawAttunement = system.attunement;
  const attunement = /** @type {readonly unknown[]} */ (["required", 1, 2]).includes(rawAttunement) ? "yes"
    : /** @type {readonly unknown[]} */ (["optional", "special"]).includes(rawAttunement) ? "special"
      : /** @type {readonly unknown[]} */ (["", "none", 0]).includes(rawAttunement) ? "no"
        : rawAttunement == null ? reference?.attunement ?? "unknown" : "unknown";
  const legendary = number(system.resources?.legact?.max);
  const classes = new Set(spell ? [...list(environment.spellClasses?.(canonicalUuid(item))), ...(reference?.classes ?? [])] : []);
  // "None" in an actual table row represents the empty class set, not an
  // additional class if the system positively records membership.
  if (classes.size > 1) classes.delete("none");
  const rarity = text(system.rarity) || text(evidence?.context?.rarity) || reference?.rarity || "unknown";
  const category = magicCategory(subType, text(system.type?.value) || evidence?.context?.category, dnd5e) ?? reference?.category ?? "unknown";
  const unknownProperties = spell && Object.values(flags).includes(null) ? ["unknown"] : [];
  const cr = monster ? parseCR(system.details?.cr) : null;
  return {
    isItem, spell, monster, magic: physical && (rarity !== "unknown" || properties.has("mgc") || reference?.kind === "magic"),
    source, sourceKey, cr,
    rules: sourceConflict ? null : member ? member.rules : source.rules,
    values: {
      source: source.keys, type: [subType || "unknown"],
      special: spell ? [...Object.keys(flags).filter(key => flags[key] === true), ...unknownProperties] : [],
      mundane: spell ? [...Object.keys(flags).filter(key => flags[key] === false), ...unknownProperties] : [],
      cr: [cr === null ? "unknown" : String(cr)],
      level: [level !== null && Number.isInteger(level) && level >= 0 && level <= 9 ? String(level) : "unknown"],
      school: [text(system.school ?? evidence?.school) || "unknown"],
      casting: [!casting ? "unknown" : ["action", "bonus", "reaction"].includes(casting) ? casting : "other"],
      classes: classes.size ? [...classes] : ["unknown"], rarity: [rarity], category: [category], attunement: [attunement],
      legendary: [legendary === null ? "unknown" : legendary > 0 ? "yes" : "no"],
      size: [text(system.traits?.size) || "unknown"],
      creatureType: [text(system.details?.type?.value) || "unknown"]
    }
  };
}
/** @param {FilterItemData} data @param {FilterScheme} scheme @returns {boolean} */
export function matchesScheme(data, scheme) {
  if (scheme === "all") return data.isItem || data.monster;
  return scheme === "spells" ? data.spell : scheme === "magic" ? data.magic : scheme === "monsters" ? data.monster : data.isItem;
}
/** @param {FilterItemData} data @param {string} id @param {FilterGroupValue} selected */
function matchesGroup(data, id, selected) {
  if (GROUPS[id].range) {
    const range = /** @type {CrRange} */ (selected);
    if (range.min === null && range.max === null) return !range.unknown || data.cr === null;
    if (data.cr === null) return range.unknown === true;
    return (range.min === null || data.cr >= range.min) && (range.max === null || data.cr <= range.max);
  }
  const values = /** @type {string[] | null} */ (selected);
  return values === null || (GROUPS[id].optional
    ? values.every(key => data.values[id].includes(key))
    : values.some(key => data.values[id].includes(key)));
}

/** Report each limiting condition, so an option can count matches with just
 * its own group relaxed. Scheme and permission boundaries never become facets.
 * @param {FilterItemData} data @param {FilterState} state */
export function failedConditions(data, state) {
  const misses = [];
  if (!matchesScheme(data, state.scheme)) return ["scheme"];
  if (data.source.external && !state.includeExternal) misses.push("hideExternal");
  if (data.rules === "2024" && state.hideRevised) misses.push("hideRevised");
  for (const id of SCHEMES[state.scheme].groups) {
    if (!matchesGroup(data, id, state.profiles[state.scheme][id])) misses.push(id);
  }
  return misses;
}
/** @param {FilterItemData} data @param {FilterState} state */
export const matchesFilters = (data, state) => failedConditions(data, state).length === 0;

/**
 * Options are scheme-specific and use the entire permission-filtered index.
 * @param {readonly SearchResultWrapper[]} results
 * @param {SlowInsertEnvironment} [environment]
 * @param {FilterConfig} [config]
 * @param {ReadonlyMap<string, BrowseCatalogEntry>} [members]
 * @returns {{ options: FilterOptionsByScheme, dataCache: WeakMap<SearchResultItem, FilterItemData> }}
 */
export function buildFilterOptions(results, environment = {}, config = {}, members) {
  environment = prepareSourceEnvironment(environment);
  const optionMaps = /** @type {Record<FilterScheme, Record<string, Map<string, FilterOptionEntry>>>} */ (Object.fromEntries(
    Object.entries(SCHEMES).map(([scheme, { groups }]) => [scheme,
      Object.fromEntries(groups.map(id => [id,
        new Map((GROUPS[id].options ?? []).map(option => [option.value, {
          ...option,
          label: t(option.label, option.data, environment),
          title: t(option.label, option.data, environment),
          count: 0
        }]))]))])
  ));
  /** @type {WeakMap<SearchResultItem, FilterItemData>} */
  const dataCache = new WeakMap();
  /**
   * @param {FilterScheme} scheme
   * @param {string} id
   * @param {string} value
   * @param {string} label
   * @param {string} [title]
   * @param {"books" | "review"} [section]
   * @param {string} [searchText]
   */
  const add = (scheme, id, value, label, title = label, section, searchText) => {
    const option = optionMaps[scheme][id].get(value);
    if (option) option.count++;
    else optionMaps[scheme][id].set(value, { value, label, title, section, searchText, count: 1 });
  };
  for (const result of results) {
    if (!isSupportedResult(result)) continue;
    const item = result.item;
    const data = filterItemData(item, environment, members?.get(canonicalUuid(item)));
    dataCache.set(item, data);
    for (const [schemeKey, { groups }] of Object.entries(SCHEMES)) {
      const scheme = /** @type {FilterScheme} */ (schemeKey);
      if (!matchesScheme(data, scheme)) continue;
      for (const id of groups) {
        for (const value of data.values[id]) {
          if (id === "source") {
            const option = data.source.options.find(option => option.value === value);
            if (option) add(scheme, id, value, option.label, option.title, option.section, option.searchText);
          }
          else if (id === "type") add(scheme, id, value, itemTypeLabel(value, data.monster ? config.actorTypeLabels : config.typeLabels, environment));
          else add(scheme, id, value, optionMaps[scheme][id].get(value)?.label || value);
        }
      }
    }
  }
  const locale = currentLocale(environment);
  /** @type {FilterOptionsByScheme} */
  const options = {};
  for (const [schemeKey, groups] of Object.entries(optionMaps)) {
    const scheme = /** @type {FilterScheme} */ (schemeKey);
    /** @type {Record<string, FilterOptionEntry[]>} */
    const schemeOptions = {};
    for (const [id, values] of Object.entries(groups)) {
      const list = [...values.values()];
      if (!GROUPS[id].options) list.sort((a, b) => (Number(a.section === "review") - Number(b.section === "review"))
        || a.label.localeCompare(b.label, locale, { numeric: true }));
      schemeOptions[id] = list;
    }
    options[scheme] = schemeOptions;
  }
  return { options, dataCache };
}

/**
 * Prefer the system's own type labels, including active translation modules.
 * @param {string | undefined} value
 * @param {Partial<Record<string, string>> | undefined} typeLabels
 * @param {SlowInsertEnvironment} [environment]
 * @returns {string}
 */
export function itemTypeLabel(value, typeLabels, environment = {}) {
  if (!value) return "";
  const key = own(typeLabels, value);
  if (typeof key === "string" && key) {
    const label = localizeValue(key, environment);
    if (label !== key || !key.includes(".")) return label;
  }
  return ITEM_TYPES.has(value) ? t(`Type.${value}`, {}, environment) : value;
}
