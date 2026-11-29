// @ts-check

import { browseCatalog, canonicalUuid } from "./catalog-api.mjs";
import { prepareSourceEnvironment } from "./source-resolution.mjs";
import { rulesPredicate } from "./rules-visibility.mjs";
import { buildFilterOptions, filterItemData, matchesFilters } from "./filters.mjs";
import { groupSearchResults } from "./grouping.mjs";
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
   * @param {{ hideRevised: boolean }} options
   * @returns {BrowseCatalogState}
   */
  ensureCatalog({ hideRevised }) {
    const index = this.index.identity;
    if (this.catalog && this.catalog.index === index) return this.catalog;
    const started = performance.now();
    const environment = /** @type {PreparedSlowInsertEnvironment} */ (prepareSourceEnvironment(this.index.sourceEnvironment()));
    const acceptRules = rulesPredicate(hideRevised, environment);
    const rawResults = this.index.search("", () => true);
    const grouping = this.groupingCatalog(rawResults);
    const permittedResults = rawResults.filter(result => grouping.entries.has(canonicalUuid(result.item)));
    const allResults = permittedResults.filter(acceptRules);
    const { options, dataCache } = buildFilterOptions(allResults, environment, this.index.filterConfig);
    this.catalog = { index, options, acceptRules, dataCache, environment, grouping, revisions: grouping.revisions ?? null };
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
   *   hideRevised: boolean,
   *   collapseDiagnostics?: boolean,
   *   diagnosticsExpanded?: boolean,
   *   preservePage?: boolean
   * }} options
   * @returns {BrowsePageState}
   */
  search({ query, filters, sorting, grouping, hideRevised, collapseDiagnostics = false, diagnosticsExpanded = false, preservePage = false }) {
    const previousCount = preservePage ? (this.page?.shown ?? 0) : 0;
    const previousDiagnosticPageSize = preservePage ? (this.page?.diagnosticPageSize ?? 0) : 0;
    const catalog = this.ensureCatalog({ hideRevised });
    const { environment } = catalog;
    /** @param {SearchResultWrapper} result @returns {boolean} */
    const accept = result => {
      if (!catalog.grouping.entries.has(canonicalUuid(result.item))) return false;
      if (!catalog.acceptRules(result)) return false;
      let data = catalog.dataCache.get(result.item);
      if (!data) {
        data = filterItemData(result.item, environment);
        catalog.dataCache.set(result.item, data);
      }
      return matchesFilters(data, filters);
    };
    // Limit after grouping, never before: otherwise a group could hide matches
    // past the first 100 raw rows or choose a representative outside filters.
    const matches = this.index.search(query, accept);
    const { groups: unsortedGroups, rawCount } = groupSearchResults(matches, catalog.grouping, {
      preferences: grouping, accept, query
    });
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
      query, scheme: filters.scheme };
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
