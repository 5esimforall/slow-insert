// @ts-check

import { spellClasses } from "./reference.mjs";

import { catalog } from "./catalog-api.mjs";
import { FILTER_INDEX_FIELDS, ACTOR_FILTER_INDEX_FIELDS } from "./filters.mjs";
import { SOURCE_INDEX_FIELDS } from "./source.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').FilterConfig} FilterConfig
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultWrapper} SearchResultWrapper
 * @typedef {import('../../types/slow-insert.d.ts').SlowInsertEnvironment} SlowInsertEnvironment
 */

const SEARCH_FIELDS = ['name', 'type', 'img', 'ownership', 'permission', 'folder', 'items', 'flags', 'originalName',
  ...FILTER_INDEX_FIELDS, ...ACTOR_FILTER_INDEX_FIELDS, ...SOURCE_INDEX_FIELDS];
/**
 * @param {unknown} delta
 * @param {string} [prefix]
 * @returns {boolean}
 */
export function affectsSearch(delta, prefix = '') {
  if (!delta || typeof delta !== 'object' || Array.isArray(delta)) return true;
  return Object.entries(delta).some(([key, value]) => {
    const path = [prefix, key.replace(/(^|\.)-=/g, '$1')].filter(Boolean).join('.');
    if (SEARCH_FIELDS.some(field => path === field || path.startsWith(field + '.'))) return true;
    if (!SEARCH_FIELDS.some(field => field.startsWith(path + '.'))) return false;
    return affectsSearch(value, path);
  });
}
/**
 * @param {string} hook
 * @param {any} document
 * @returns {boolean}
 */
export function isIndexedDocument(hook, document) {
  if (!document || typeof document !== 'object') return true;
  if (document.isToken === true || document.parent?.isToken === true
    || document.parent?.documentName === 'Token' || document.parent?.parent?.documentName === 'Token'
    || (typeof document.uuid === 'string' && /^Scene\.[^.]+\.Token\./.test(document.uuid))) return false;
  if (hook.endsWith('Item') && !document.pack && !document.parent?.pack) {
    const embedded = (typeof document.uuid === 'string' && /^Actor\.[^.]+\.Item\./.test(document.uuid))
      || Boolean(document.parent && (document.parent.documentName === 'Actor'
        || document.parent.items !== undefined
        || (typeof document.parent.uuid === 'string' && document.parent.uuid.startsWith('Actor.'))));
    if (embedded) {
      try { return Boolean(typeof game !== "undefined" ? game?.settings?.get?.('quick-insert', 'embeddedIndexing') : false); }
      catch { return false; }
    }
  }
  return true;
}

/** Foundry/Quick Insert boundary. Completion hooks, not forceIndex promises,
 * own completion; all timers and subscriptions belong to this instance. */
export class QuickInsertIndex {
  /**
   * @param {{
   *   isVisible: () => boolean,
   *   onInvalidate: () => void,
   *   onRefresh: () => void,
   *   onStateChange: () => void,
   *   onFailure: (error: unknown) => void
   * }} options
   */
  constructor({ isVisible, onInvalidate, onRefresh, onStateChange, onFailure }) {
    this.isVisible = isVisible;
    this.onInvalidate = onInvalidate;
    this.onRefresh = onRefresh;
    this.onStateChange = onStateChange;
    this.onFailure = onFailure;
    /** @type {Array<[Hooks.HookName, number]>} */
    this.hooks = [];
    this.indexing = false;
    this.failed = false;
    this.destroyed = false;
    this.recoveryUsed = false;
    /** @type {ReturnType<typeof setTimeout> | null | undefined} */
    this.refreshTimer = undefined;
    /** @type {ReturnType<typeof setTimeout> | null | undefined} */
    this.initialIndexTimer = undefined;
    /** @type {ReturnType<typeof setTimeout> | null | undefined} */
    this.indexTimeout = undefined;
    /** @type {ReturnType<typeof setTimeout> | null | undefined} */
    this.catalogTimer = undefined;
  }

  /** @returns {boolean} */
  allowed() {
    return Boolean(game.modules?.get("quick-insert")?.active
      && (game.user?.isGM || !game.settings?.get("quick-insert", "gmOnly")));
  }

  /** @returns {boolean} */
  get hasIndex() { return Boolean(typeof QuickInsert !== "undefined" && QuickInsert?.hasIndex); }
  /** @returns {unknown} */
  get identity() { return typeof QuickInsert !== "undefined" ? QuickInsert?.searchLib?.index : undefined; }

  /**
   * @param {string} query
   * @param {(result: SearchResultWrapper) => boolean} accept
   * @returns {SearchResultWrapper[]}
   */
  search(query, accept) {
    return typeof QuickInsert !== "undefined" && QuickInsert
      ? QuickInsert.search(query, accept, Number.MAX_SAFE_INTEGER)
      : [];
  }

  /** @returns {FilterConfig} */
  get filterConfig() {
    return { typeLabels: CONFIG.Item.typeLabels, actorTypeLabels: CONFIG.Actor.typeLabels, spellSchools: CONFIG.DND5E?.spellSchools,
      activationTypes: CONFIG.DND5E?.abilityActivationTypes };
  }

  connect() {
    this.hooks.push(["QuickInsert:IndexCompleted", Hooks.on("QuickInsert:IndexCompleted", () => this.onIndexCompleted())]);
    // A sidebar may mount before ready. Importers can replace QI's index there.
    this.hooks.push(["ready", Hooks.on("ready", () => this.scheduleInitialIndex())]);
    for (const hook of /** @type {const} */ (["createItem", "updateItem", "deleteItem", "createActor", "updateActor", "deleteActor"])) {
      this.hooks.push([hook, Hooks.on(hook, (/** @type {unknown} */ document, /** @type {unknown} */ delta) => {
        if (!isIndexedDocument(hook, document)) return;
        if (hook.startsWith("update") && !affectsSearch(delta)) return;
        this.onInvalidate();
        // Let Quick Insert finish replacing document index entries first.
        this.scheduleRefresh();
      })]);
    }
  }

  scheduleRefresh() {
    clearTimeout(this.refreshTimer ?? undefined);
    this.refreshTimer = setTimeout(() => {
      if (!this.destroyed && this.isVisible()) this.onRefresh();
    }, 0);
  }

  scheduleInitialIndex() {
    if (typeof game === "undefined" || !game.ready || !this.isVisible() || this.indexing || this.initialIndexTimer || this.failed) return;
    if (typeof QuickInsert !== "undefined" && QuickInsert?.hasIndex) return;
    // Yield past ready callbacks, including their microtasks. When QI owns a
    // delayed automatic build, let it run rather than creating a second build.
    if (game.settings?.get("quick-insert", "automaticIndexing") !== -1) return;
    this.initialIndexTimer = setTimeout(() => {
      this.initialIndexTimer = null;
      if (!this.destroyed && this.isVisible() && (typeof QuickInsert === "undefined" || !QuickInsert?.hasIndex)) void this.buildIndex(false);
    }, 0);
  }

  onIndexCompleted() {
    if (this.destroyed) return;
    clearTimeout(this.indexTimeout ?? undefined);
    this.indexing = false;
    this.onStateChange();
    this.onInvalidate();
    // Other completion listeners may still update the index. Refresh once,
    // after the hook dispatch, not once here AND once after forceIndex returns.
    clearTimeout(this.catalogTimer ?? undefined);
    this.catalogTimer = setTimeout(() => {
      if (this.destroyed) return;
      if (typeof QuickInsert === "undefined" || !QuickInsert?.hasIndex) {
        if (!this.recoveryUsed) {
          this.recoveryUsed = true;
          console.warn("Slow Insert | Index reference lost during startup; retrying once");
          void this.buildIndex(false);
        } else this.failIndex(new Error("Index reference missing after recovery"));
        return;
      }
      this.failed = false;
      this.scheduleRefresh();
    }, 0);
  }

  /** @param {unknown} error */
  failIndex(error) {
    clearTimeout(this.indexTimeout ?? undefined);
    this.indexing = false;
    this.failed = true;
    this.onStateChange();
    console.error("Slow Insert | Indexing failed", error);
    this.onFailure(error);
  }

  /** @param {boolean} [manual] */
  async buildIndex(manual = true) {
    if (typeof game === "undefined" || !game.ready || this.destroyed || this.indexing || !this.allowed()) return;
    if (manual) this.recoveryUsed = false;
    this.failed = false;
    this.indexing = true;
    this.onStateChange();
    this.onRefresh();
    // forceIndex returns immediately if QI is already building. Only its
    // completion event is evidence of completion; a resolved promise isn't.
    this.indexTimeout = setTimeout(() => {
      if (!this.destroyed && this.indexing) this.failIndex(new Error("No index completion event within 60 seconds"));
    }, 60000);
    try {
      await QuickInsert?.forceIndex();
    } catch (error) {
      if (!this.destroyed) this.failIndex(error);
    }
  }

  /** @returns {SlowInsertEnvironment} */
  sourceEnvironment() {
    const spellLists = typeof dnd5e !== "undefined" ? dnd5e?.registry?.spellLists : undefined;
    return { ...catalog.sourceEnvironment(), spellClasses: (/** @type {string} */ uuid) => spellClasses(uuid, spellLists) };
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.initialIndexTimer ?? undefined);
    clearTimeout(this.indexTimeout ?? undefined);
    clearTimeout(this.catalogTimer ?? undefined);
    clearTimeout(this.refreshTimer ?? undefined);
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.hooks = [];
  }
}
