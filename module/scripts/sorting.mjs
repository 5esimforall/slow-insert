// @ts-check

import { t, currentLocale } from './i18n.mjs';
import { GROUPS, crLabel, itemTypeLabel } from './filters.mjs';

/**
 * @typedef {import('../../types/slow-insert.d.ts').FilterItemData} FilterItemData
 * @typedef {import('../../types/slow-insert.d.ts').FilterScheme} FilterScheme
 * @typedef {import('../../types/slow-insert.d.ts').GroupedResultSet} GroupedResultSet
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultItem} SearchResultItem
 * @typedef {import('../../types/slow-insert.d.ts').SlowInsertEnvironment} SlowInsertEnvironment
 * @typedef {import('../../types/slow-insert.d.ts').SortProfile} SortProfile
 * @typedef {import('../../types/slow-insert.d.ts').SortRule} SortRule
 * @typedef {import('../../types/slow-insert.d.ts').SortingState} SortingState
 */

/** @type {Readonly<Record<FilterScheme, readonly string[]>>} */
export const SORT_FIELDS = Object.freeze({
  items: ['name', 'type', 'source'],
  spells: ['name', 'level', 'school', 'source'],
  magic: ['name', 'rarity', 'category', 'source'],
  monsters: ['name', 'cr', 'size', 'creatureType', 'source']
});
/** @type {Readonly<Record<FilterScheme, string>>} */
export const DEFAULT_SORT = Object.freeze({ items:'name', spells:'level', magic:'rarity', monsters:'cr' });
/** @type {Readonly<Record<string, readonly string[]>>} */
const ORDER = { rarity:['common','uncommon','rare','veryRare','legendary','artifact'], size:['tiny','sm','med','lg','huge','grg'] };

/**
 * @param {any} [value]
 * @returns {SortingState}
 */
export function normalizeSorting(value) {
  return { version:1, profiles: /** @type {Record<FilterScheme, SortProfile>} */ (Object.fromEntries(
    /** @type {FilterScheme[]} */ (Object.keys(SORT_FIELDS)).map(scheme => {
      const raw = value?.profiles?.[scheme] ?? {};
      /** @type {Set<string>} */
      const used = new Set();
      /** @type {SortRule[]} */
      const keys = (Array.isArray(raw.keys) ? raw.keys : []).filter((/** @type {any} */ k) => {
        if (!k || !['relevance', ...SORT_FIELDS[scheme]].includes(k.field) || used.has(k.field)) return false;
        used.add(k.field); return true;
      }).slice(0,3).map((/** @type {any} */ k) => ({field: String(k.field), direction: k.field==='relevance' ? 'asc' : k.direction==='desc'?'desc':'asc'}));
      /** @type {SortProfile} */
      const profile = {
        mode: raw.mode==='manual' && keys.length ? 'manual' : 'auto',
        keys: keys.length ? keys : [{field:DEFAULT_SORT[scheme],direction:'asc'}],
        nameOrder: raw.nameOrder==='english' ? 'english' : 'local'
      };
      return [scheme, profile];
    })
  )) };
}
/**
 * @param {SortProfile} profile
 * @param {FilterScheme} scheme
 * @param {string} query
 * @returns {SortRule[]}
 */
export function effectiveSort(profile, scheme, query) {
  return profile.mode==='auto' ? [{field:query.trim()?'relevance':DEFAULT_SORT[scheme],direction:'asc'}] : profile.keys;
}
/**
 * @param {string} field
 * @param {SlowInsertEnvironment} [environment]
 * @returns {string}
 */
export function sortFieldLabel(field, environment={}) {
  return t(['name','relevance','source'].includes(field)?`Sort.${field}`:`Group.${field}`,{},environment);
}
/**
 * @param {string} field
 * @param {SearchResultItem} item
 * @param {FilterItemData | null | undefined} data
 * @param {SlowInsertEnvironment} [environment]
 * @returns {string | number | null}
 */
export function sortValue(field, item, data, environment={}) {
  if (field==='name') return item.name?.trim() || null;
  if (field==='source') {
    const books = data?.source?.options?.filter(o=>o.section==='books');
    return books?.length ? books.map(o=>o.title).sort().join(' / ') : null;
  }
  if (field==='cr') return data?.cr ?? null;
  const raw = data?.values?.[field]?.[0];
  if (!raw || raw==='unknown') return null;
  if (field==='level') return Number.isFinite(Number(raw))?Number(raw):null;
  if (ORDER[field]) { const rank=ORDER[field].indexOf(raw); return rank<0?null:rank; }
  if (field==='type') return itemTypeLabel(raw,environment.typeLabels,environment);
  const option=GROUPS[field]?.options?.find(o=>o.value===raw);
  return option ? t(option.label,option.data,environment) : raw;
}
/**
 * @param {string} name
 * @param {boolean} english
 * @returns {string}
 */
function nameKey(name, english) {
  if (!english || !/[\u3400-\u9fff]/u.test(name)) return name;
  // Only use a visible Latin title; do not invent translations for Chinese-only names.
  return name.match(/[A-Za-z][A-Za-z0-9\s'’:,/()\-]*/gu)?.map(s=>s.trim()).sort((a,b)=>b.length-a.length)[0] || name;
}
/**
 * @param {readonly GroupedResultSet[]} groups
 * @param {{ profile: SortProfile, scheme: FilterScheme, query?: string, dataFor: (item: SearchResultItem) => FilterItemData | undefined, environment?: SlowInsertEnvironment }} options
 * @returns {GroupedResultSet[]}
 */
export function sortGroups(groups, {profile,scheme,query='',dataFor,environment={}}) {
  const keys=effectiveSort(profile,scheme,query);
  const locale=profile.nameOrder==='english'?'en':currentLocale(environment);
  const collator=new Intl.Collator(locale,{numeric:true,sensitivity:'base'});
  const rows=groups.map((group,rank)=> {
    const item=group.representative.result.item, data=dataFor(item);
    const name=nameKey(item.name||'',profile.nameOrder==='english');
    return {group,rank,name,values:keys.map(k=>k.field==='relevance'?(query.trim()?rank:null):k.field==='name'?(name||null):sortValue(k.field,item,data,environment))};
  });
  rows.sort((a,b)=> {
    for(let i=0;i<keys.length;i++) {
      const av=a.values[i],bv=b.values[i];
      if(av===null && bv===null)continue;
      if(av===null)return 1; if(bv===null)return -1; // Unknown always last, including descending.
      const c=typeof av==='number'&&typeof bv==='number'?av-bv:collator.compare(String(av),String(bv));
      if(c)return keys[i].direction==='desc'?-c:c;
    }
    return collator.compare(a.name,b.name) || String(a.group.key).localeCompare(String(b.group.key),'en');
  });
  return rows.map(r=>r.group);
}
/**
 * @param {string} field
 * @param {SearchResultItem} item
 * @param {FilterItemData | null | undefined} data
 * @param {SlowInsertEnvironment} [environment]
 * @returns {string}
 */
export function sortValueLabel(field,item,data,environment={}) {
  if (['name','relevance','source'].includes(field)) return '';
  const value=sortValue(field,item,data,environment);
  if(field==='rarity' && data?.values?.rarity?.[0]==='varies')return t('Option.rarity.varies',{},environment);
  if(value===null)return `${sortFieldLabel(field,environment)}: ${t('Unknown',{},environment)}`;
  if(field==='level')return value===0?t('Cantrip',{},environment):t('Level',{level:value},environment);
  if(field==='cr')return `CR ${crLabel(value)}`;
  const raw = data?.values?.[field]?.[0];
  if(ORDER[field] && raw)return t(`Option.${field}.${raw}`,{},environment);
  return String(value);
}
