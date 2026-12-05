// @ts-check

import { browseCatalog } from "./catalog-api.mjs";
import { prepareSourceEnvironment } from "./source-resolution.mjs";
import { buildFilterOptions, failedConditions, isSupportedResult, SCHEMES } from "./filters.mjs";
import { matchingMembers, groupMembers } from "./grouping.mjs";
import { sortGroups } from "./sorting.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalog} BrowseCatalog
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalogState} BrowseCatalogState
 * @typedef {import('../../types/slow-insert.d.ts').BrowseIndexAdapter} BrowseIndexAdapter
 * @typedef {import('../../types/slow-insert.d.ts').BrowsePageState} BrowsePageState
 * @typedef {import('../../types/slow-insert.d.ts').FilterScheme} FilterScheme
 * @typedef {import('../../types/slow-insert.d.ts').FilterState} FilterState
 * @typedef {import('../../types/slow-insert.d.ts').GroupedResultSet} GroupedResultSet
 * @typedef {import('../../types/slow-insert.d.ts').GroupingPreferences} GroupingPreferences
 * @typedef {import('../../types/slow-insert.d.ts').PreparedSlowInsertEnvironment} PreparedSlowInsertEnvironment
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultItem} SearchResultItem
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultWrapper} SearchResultWrapper
 * @typedef {import('../../types/slow-insert.d.ts').SortingState} SortingState
 */

const LIMIT = 100;

/** Derived browsing state. No controls, DOM, settings writes or document loads. */
export class BrowseSession {
  /**
   * @param {BrowseIndexAdapter} index
   * @param {{
   *   onCatalog?: (catalog: BrowseCatalogState) => void,
   *   groupingCatalog?: (results: readonly SearchResultWrapper[]) => BrowseCatalog
   * }} [options]
   */
  constructor(index, { onCatalog = () => {}, groupingCatalog = browseCatalog } = {}) {
    this.index = index;
    this.groupingCatalog = groupingCatalog;
    this.onCatalog = onCatalog;
    /** @type {BrowseCatalogState | null} */
    this.catalog = null;
    /** @type {BrowsePageState | null} */
    this.page = null;
  }

  invalidate() { this.catalog = null; }
  clear() { this.page = null; }

  /**
   * @returns {BrowseCatalogState}
   */
  ensureCatalog() {
    const index = this.index.identity;
    if (this.catalog && this.catalog.index === index) return this.catalog;
    const started = performance.now();
    const environment = /** @type {PreparedSlowInsertEnvironment} */ (prepareSourceEnvironment(this.index.sourceEnvironment()));
    const rawResults = this.index.search("", isSupportedResult);
    const grouping = this.groupingCatalog(rawResults);
    const allResults = [...grouping.entries.values()].map(entry => entry.result).filter(isSupportedResult);
    const { options, dataCache } = buildFilterOptions(allResults, environment, this.index.filterConfig, grouping.entries);
    this.catalog = { index, options, dataCache, environment, grouping, revisions: grouping.revisions ?? null };
    this.onCatalog(this.catalog);
    console.debug(`Slow Insert | Catalog: ${allResults.length} entries in ${(performance.now() - started).toFixed(1)}ms`);
    return this.catalog;
  }

  /**
   * @param {{
   *   query: string,
   *   filters: FilterState,
   *   sorting: SortingState,
   *   grouping: GroupingPreferences,
   *   collapseDiagnostics?: boolean,
   *   diagnosticsExpanded?: boolean,
   *   preservePage?: boolean
   * }} options
   * @returns {BrowsePageState}
   */
  search({ query, filters, sorting, grouping, collapseDiagnostics = false, diagnosticsExpanded = false, preservePage = false }) {
    const previousCount = preservePage ? (this.page?.shown ?? 0) : 0;
    const previousDiagnosticPageSize = preservePage ? (this.page?.diagnosticPageSize ?? 0) : 0;
    const catalog = this.ensureCatalog();
    const { environment } = catalog;
    const hits = this.index.search(query, isSupportedResult);
    const matching = [];
    let revisedExcluded = 0;
    const profileGroups = SCHEMES[filters.scheme].groups;
    /** @type {import('../../types/slow-insert.d.ts').FacetCounts} */
    const facetCounts = new Map(profileGroups.map(id => [id, new Map()]));
    // Count each accessible UUID once, including alias-only and sibling hits.
    // Each facet ignores only itself; the rules count ignores only hideRevised.
    for (const entry of matchingMembers(hits, catalog.grouping, query)) {
      const data = catalog.dataCache.get(entry.result.item);
      if (!data) continue; // outside the Item / NPC search scope
      const misses = failedConditions(data, filters);
      if (!misses.length) matching.push(entry);
      else if (misses.length > 1) continue;
      if (misses[0] === "hideRevised") revisedExcluded++;
      for (const id of misses.length ? misses : profileGroups) {
        const counts = facetCounts.get(id);
        if (counts) for (const value of data.values[id]) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    const { groups: unsortedGroups, rawCount } = groupMembers(matching, grouping);
    const groups = sortGroups(unsortedGroups, { profile: sorting.profiles[filters.scheme],
      scheme: filters.scheme, query, environment, dataFor: (/** @type {SearchResultItem} */ item) => catalog.dataCache.get(item) });
    /** @type {GroupedResultSet[]} */
    const regularGroups = [];
    /** @type {GroupedResultSet[]} */
    const diagnosticGroups = [];
    for (const group of groups) {
      // Keep the whole displayed group intact, including its chosen implementation.
      (collapseDiagnostics && group.members.some(entry => entry.warning) ? diagnosticGroups : regularGroups).push(group);
    }
    this.page = { groups: regularGroups, diagnosticGroups, diagnosticsExpanded, environment, rawCount,
      shown: Math.min(regularGroups.length, previousCount || LIMIT),
      diagnosticPageSize: Math.min(diagnosticGroups.length, previousDiagnosticPageSize || LIMIT),
      query, scheme: filters.scheme, facetCounts, revisedExcluded: filters.hideRevised ? revisedExcluded : null };
    return this.page;
  }

  /**
   * @param {{ visible: boolean, query: string, scheme: FilterScheme }} options
   * @returns {{ groups: GroupedResultSet[], diagnostic: boolean, environment: PreparedSlowInsertEnvironment } | null}
   */
  nextPage({ visible, query, scheme }) {
    const page = this.page;
    if (!visible || !page || query.trim() !== page.query || scheme !== page.scheme) return null;
    const diagnostic = page.shown >= page.groups.length;
    if (diagnostic && (!page.diagnosticsExpanded || page.diagnosticPageSize >= page.diagnosticGroups.length)) return null;
    const source = diagnostic ? page.diagnosticGroups : page.groups;
    const countKey = diagnostic ? "diagnosticPageSize" : "shown";
    const end = Math.min(page[countKey] + LIMIT, source.length);
    const groups = source.slice(page[countKey], end);
    page[countKey] = end;
    return { groups, diagnostic, environment: page.environment };
  }
}
