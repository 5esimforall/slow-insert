// @ts-check

import { catalog } from "./catalog-api.mjs";
import { QuickInsertIndex } from "./quick-insert-index.mjs";
import { BrowseSession } from "./browse-session.mjs";
import { ResultsView } from "./results-view.mjs";
import { createGroupingLink } from "./grouping-link.mjs";
import { normalizeGrouping, preferenceSettingKey } from "./grouping-state.mjs";
import { MODULE_ID } from "./module-config.mjs";
import { createBrowseWindow, browseWindowPosition } from "./browse-window.mjs";
import { normalizeSorting, effectiveSort } from "./sorting.mjs";
import { SortControls } from "./sort-controls.mjs";
import { t } from "./i18n.mjs";
import { documentDragData } from "./source.mjs";
import { SCHEMES, activeFilters, normalizeFilters, setScheme } from "./filters.mjs";
import { FilterControls, createFilterSwitch } from "./filter-controls.mjs";
import { reconcilePins } from "./grouping.mjs";
import { initialHideRevised } from "./rules-visibility.mjs";
import { createScrollFeed } from "./shared/scroll-feed.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').BrowsePosition} BrowsePosition
 * @typedef {import('../../types/slow-insert.d.ts').FilterScheme} FilterScheme
 * @typedef {import('../../types/slow-insert.d.ts').FilterState} FilterState
 * @typedef {import('../../types/slow-insert.d.ts').GroupingPreferences} GroupingPreferences
 * @typedef {import('../../types/slow-insert.d.ts').PreparedSlowInsertEnvironment} PreparedSlowInsertEnvironment
 * @typedef {import('../../types/slow-insert.d.ts').GroupedResultSet} GroupedResultSet
 * @typedef {import('../../types/slow-insert.d.ts').SortingState} SortingState
 * @typedef {import('../../types/foundry.d.ts').SlowInsertApi} SlowInsertApi
 */

/** Groups the result list loads per scroll batch. */
const RESULT_BATCH_SIZE = 100;

export { MODULE_ID };
export const MODULE_VERSION = "0.6.28";

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [content]
 * @returns {HTMLElementTagNameMap[K]}
 */
function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

/**
 * @param {string} label
 * @param {string} icon
 * @returns {HTMLButtonElement}
 */
function button(label, icon) {
  const node = element("button", "si-icon-button");
  node.type = "button";
  node.title = label;
  node.setAttribute("aria-label", label);
  const glyph = element("i", `fas ${icon}`);
  glyph.setAttribute("aria-hidden", "true");
  node.append(glyph);
  return node;
}

export class SlowInsertPanel {
  constructor() {
    this.visible = false;
    this.destroyed = false;
    this.swappingLayout = false;
    this.events = new AbortController();
    /** @type {Array<[Hooks.HookName, number]>} */
    this.hooks = [];
    this.filters = normalizeFilters(game.settings?.get(MODULE_ID, "filters"), initialHideRevised(game, MODULE_ID));
    this.sorting = normalizeSorting(game.settings?.get(MODULE_ID, "sorting"));
    this.grouping = normalizeGrouping(game.settings?.get(MODULE_ID, preferenceSettingKey(game.world, game.user?.id ?? game.userId)));
    this.browsePosition = /** @type {BrowsePosition} */ (game.settings?.get(MODULE_ID, "browsePosition") ?? {});
    this.searchInWindow = game.settings?.get(MODULE_ID, "searchInWindow") === true;
    this.collapseDiagnostics = game.settings?.get(MODULE_ID, "collapseDiagnostics") === true;
    this.diagnosticsExpanded = false;
    this.dnd5e = game.system?.id === "dnd5e";
    if (!this.dnd5e) this.filters = { ...setScheme(this.filters, this.filters.scheme === "items" ? "items" : "all"), hideRevised: false };
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    this.searchTimer = undefined;
    /** @type {string | undefined} */
    this.renderedQuery = undefined;
    /** @type {import("../../types/slow-insert.d.ts").BrowseWindowInstance | undefined} */
    this.browseWindow = undefined;
    /** @type {Promise<unknown> | null | undefined} */
    this.windowRender = undefined;
    /** @type {{ app: foundry.applications.sidebar.AbstractSidebarTab.Any, content: HTMLElement }} */
    this.sidebarHost = /** @type {{ app: foundry.applications.sidebar.AbstractSidebarTab.Any, content: HTMLElement }} */ (/** @type {unknown} */ (undefined));
    /** @type {string} */
    this.idPrefix = "";
    /** @type {HTMLElement} */
    this.root = /** @type {HTMLElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLDivElement} */
    this.searchContent = /** @type {HTMLDivElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLDivElement} */
    this.browseContent = /** @type {HTMLDivElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLButtonElement} */
    this.reindexButton = /** @type {HTMLButtonElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLButtonElement} */
    this.searchSwapButton = /** @type {HTMLButtonElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLButtonElement} */
    this.filterSwapButton = /** @type {HTMLButtonElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLButtonElement} */
    this.browseButton = /** @type {HTMLButtonElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLButtonElement} */
    this.searchWindowButton = /** @type {HTMLButtonElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLInputElement} */
    this.input = /** @type {HTMLInputElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLDivElement} */
    this.status = /** @type {HTMLDivElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLSpanElement} */
    this.browseSummary = /** @type {HTMLSpanElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLDivElement} */
    this.list = /** @type {HTMLDivElement} */ (/** @type {unknown} */ (undefined));
    /** @type {FilterControls} */
    this.filterControls = /** @type {FilterControls} */ (/** @type {unknown} */ (undefined));
    /** @type {SortControls} */
    this.sortControls = /** @type {SortControls} */ (/** @type {unknown} */ (undefined));
    /** @type {ResultsView} */
    this.view = /** @type {ResultsView} */ (/** @type {unknown} */ (undefined));
    /** Loads the displayed groups into the result list as it scrolls. @type {import('../../types/shared/bifrost.d.ts').ScrollFeed} */
    this.resultFeed = /** @type {import('../../types/shared/bifrost.d.ts').ScrollFeed} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLInputElement} */
    this.groupToggle = /** @type {HTMLInputElement} */ (/** @type {unknown} */ (undefined));
    /** @type {HTMLSpanElement} */
    this.groupToggleState = /** @type {HTMLSpanElement} */ (/** @type {unknown} */ (undefined));
    /** @type {{ root: HTMLLabelElement, input: HTMLInputElement, state: HTMLSpanElement }} */
    this.diagnosticsControl = /** @type {{ root: HTMLLabelElement, input: HTMLInputElement, state: HTMLSpanElement }} */ (/** @type {unknown} */ (undefined));
    this.index = new QuickInsertIndex({
      isVisible: () => this.searchVisible,
      onInvalidate: () => this.session.invalidate(),
      onRefresh: () => this.refresh(),
      onStateChange: () => { this.reindexButton.disabled = this.index.indexing; },
      onFailure: () => { this.status.textContent = t("Status.IndexFailed"); }
    });
    this.session = new BrowseSession(this.index, { onCatalog: catalog => {
      this.filterControls.setOptions(catalog.options);
    } });
  }

  /** @returns {boolean} */
  allowed() {
    return this.index.allowed();
  }

  /**
   * @template {Event} E
   * @param {EventTarget} target
   * @param {string} event
   * @param {(event: E) => void} callback
   * @param {AddEventListenerOptions} [options]
   */
  listen(target, event, callback, options = {}) {
    target.addEventListener(event, /** @type {EventListener} */ (callback), { ...options, signal: this.events.signal });
  }

  /**
   * @param {{ app: foundry.applications.sidebar.AbstractSidebarTab.Any, content: HTMLElement }} sidebarHost
   */
  mount(sidebarHost) {
    this.sidebarHost = sidebarHost;
    this.idPrefix = sidebarHost.app.isPopout ? "slow-insert-popout" : "slow-insert";
    this.root = element("aside", "slow-insert truesight-theme");
    this.root.id = sidebarHost.app.isPopout ? "slow-insert-popout-panel" : "slow-insert-panel";
    this.root.hidden = true;
    this.root.setAttribute("aria-label", "Slow Insert");
    this.searchContent = element("div", "slow-insert truesight-theme si-search-content");
    this.searchContent.setAttribute("aria-label", t("Panel.Label"));

    const header = element("header", "si-header");
    this.reindexButton = button(t("Panel.Reindex"), "fa-arrows-rotate");
    this.searchSwapButton = this.createSwapButton();
    header.append(this.reindexButton, this.searchSwapButton);

    const searchBox = element("div", "si-search-box");
    const searchIcon = element("i", "fas fa-magnifying-glass");
    searchIcon.setAttribute("aria-hidden", "true");
    this.input = element("input", "si-search");
    this.input.type = "search";
    this.input.placeholder = t("Panel.SearchPlaceholder");
    this.input.autocomplete = "off";
    this.input.spellcheck = false;
    this.input.value = game.settings?.get(MODULE_ID, "query") ?? "";
    this.input.setAttribute("aria-label", t("Panel.SearchLabel"));
    this.input.setAttribute("role", "combobox");
    this.input.setAttribute("aria-autocomplete", "list");
    this.input.setAttribute("aria-controls", `${this.idPrefix}-results`);
    this.input.setAttribute("aria-expanded", "false");
    searchBox.append(searchIcon, this.input);
    const searchRow = element("div", "si-search-row");
    this.browseButton = button(t("Browse.Title"), "fa-sliders");
    this.browseButton.classList.add("si-browse-button");
    this.browseButton.setAttribute("aria-haspopup", "dialog");
    this.browseButton.setAttribute("aria-expanded", "false");
    this.browseButton.setAttribute("aria-controls", `${this.idPrefix}-browse`);
    searchRow.append(this.browseButton, searchBox);
    this.listen(this.browseButton, "click", () => {
      if (this.searchInWindow) {
        this.sidebarHost.app.activate();
        this.filterControls.scheme.focus();
      } else void this.openBrowseWindow();
    });

    this.filterControls = new FilterControls({
      state: this.filters, dnd5e: this.dnd5e,
      expansion: game.settings?.get(MODULE_ID, "filterExpansion"),
      onExpansionChange: state => { void this.save("filterExpansion", state); },
      onChange: state => {
        this.filters = state;
        clearTimeout(this.searchTimer);
        void this.save("filters", state);
        this.refresh();
      }
    });

    header.insertBefore(this.filterControls.createSchemeSelect(), this.reindexButton);
    this.filterControls.drawer.id = `${this.idPrefix}-filters`;
    this.filterControls.toggle.setAttribute("aria-controls", this.filterControls.drawer.id);

    this.sortControls = new SortControls({ state: this.sorting, scheme: this.filters.scheme,
      onChange: state => {
        this.sorting = state;
        clearTimeout(this.searchTimer);
        void this.save("sorting", state);
        this.refresh();
      }
    });
    const copies = createFilterSwitch({ label: t("Grouping.ShowCopies"), hint: t("Grouping.ToggleHint") });
    this.groupToggle = copies.input;
    this.groupToggleState = copies.state;
    this.filterControls.displayOptions.append(copies.root);
    this.listen(this.groupToggle, "change", () => {
      this.grouping = { ...this.grouping, enabled: !this.groupToggle.checked };
      void this.save("grouping", this.grouping);
      this.refresh();
    });

    const diagnostics = createFilterSwitch({ label: t("Diagnostics.Option"), hint: t("Diagnostics.OptionHint") });
    this.diagnosticsControl = diagnostics;
    this.filterControls.displayOptions.append(diagnostics.root);
    this.listen(diagnostics.input, "change", () => {
      this.collapseDiagnostics = !diagnostics.input.checked;
      void this.save("collapseDiagnostics", this.collapseDiagnostics);
      this.refresh();
    });

    this.buildBrowseContent();

    this.status = element("div", "si-status");
    this.status.setAttribute("role", "status");
    this.status.setAttribute("aria-live", "polite");
    this.list = element("div", "si-results");
    this.list.id = `${this.idPrefix}-results`;
    this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-label", t("Panel.ResultsLabel"));
    this.view = new ResultsView({ list: this.list, input: this.input, idPrefix: this.idPrefix });
    this.resultFeed = createScrollFeed({ scroller: this.list, batchSize: RESULT_BATCH_SIZE,
      load: (start, count) => this.session.displayBatch(start, count),
      render: batch => this.renderResultBatch(batch) });

    this.filterControls.resultFocus = this.input;
    this.searchContent.append(header, searchRow, this.filterControls.resultActive, this.status, this.list);
    this.root.append(this.searchInWindow ? this.browseContent : this.searchContent);
    this.updateLayoutControls();
    sidebarHost.content.append(this.root);

    this.listen(this.reindexButton, "click", () => this.index.buildIndex());
    this.listen(this.input, "input", (/** @type {InputEvent} */ event) => {
      clearTimeout(this.searchTimer);
      if (!event.isComposing) this.searchTimer = setTimeout(() => this.refresh(), 100);
    });
    this.listen(this.input, "compositionend", () => {
      clearTimeout(this.searchTimer);
      this.refresh();
    });
    for (const content of [this.searchContent, this.browseContent]) {
      this.listen(content, "keydown", (/** @type {KeyboardEvent} */ event) => this.onShortcut(event));
    }
    this.listen(this.searchContent, "keydown", (/** @type {KeyboardEvent} */ event) => this.onKeydown(event));
    this.listen(this.list, "click", event => {
      const target = /** @type {Element | null} */ (event.target);
      const action = /** @type {HTMLButtonElement | null} */ (target?.closest("[data-group-action]"));
      if (action) { void this.onGroupAction(action); return; }
      const row = /** @type {HTMLElement | null} */ (target?.closest(".si-result"));
      if (row) void this.openItem(Number(row.dataset.index));
    });
    this.listen(this.list, "dragstart", (/** @type {DragEvent} */ event) => this.onDragStart(event));
    this.hooks.push(["truesightChanged", Hooks.on("truesightChanged", change => {
      if (Array.isArray(change?.changes) && !catalog.affects(change, ["identity", "names", "access", "sources", "review", "display"])) return;
      if (change.reason === "apply" && ["ready", "unreviewed"].includes(change.status ?? "")) {
        const pins = reconcilePins(this.grouping.pins, catalog.read().entries);
        if (JSON.stringify(pins) !== JSON.stringify(this.grouping.pins)) {
          this.grouping = {...this.grouping, pins}; void this.save("grouping", this.grouping);
        }
      }
      const prev = this.session.catalog?.revisions, next = change?.revisions;
      if (prev && next && !change.changes?.includes("access")
        && prev.index === next.index && prev.sources === next.sources
        && prev.review === next.review && prev.access === next.access) return;
      this.session.invalidate();
      if (change.changes?.includes("access")) this.refresh();
      else this.index.scheduleRefresh();
    })]);
    this.hooks.push(["slowInsertPreferencesChanged", Hooks.on("slowInsertPreferencesChanged", value => {
      this.grouping = normalizeGrouping(value); this.session.invalidate(); this.refresh();
    })]);
    this.hooks.push(["slowInsertDiagnosticsChanged", Hooks.on("slowInsertDiagnosticsChanged", enabled => {
      if (this.collapseDiagnostics === enabled) return;
      this.collapseDiagnostics = enabled;
      this.refresh();
    })]);
    this.index.connect();
  }

  buildBrowseContent() {
    const filters = this.filterControls, sorting = this.sortControls;
    this.browseContent = element("div", "slow-insert truesight-theme si-browse-content");
    const top = element("header", "si-header");
    this.browseSummary = element("span", "si-browse-summary");
    this.browseSummary.setAttribute("role", "status");
    this.filterSwapButton = this.createSwapButton();
    this.searchWindowButton = button(t("Panel.Label"), "fa-magnifying-glass");
    this.searchWindowButton.setAttribute("aria-haspopup", "dialog");
    this.searchWindowButton.setAttribute("aria-controls", `${this.idPrefix}-browse`);
    this.listen(this.searchWindowButton, "click", () => { void this.openBrowseWindow(); });
    top.append(filters.scheme, this.searchWindowButton, this.filterSwapButton);
    const columns = element("div", "si-browse-columns");
    const left = element("section", "si-browse-filters");
    const filterHeader = element("div", "si-browse-section-header");
    filterHeader.append(element("h3", "", t("Browse.Filters")), filters.reset);
    // Retain the live controls rather than cloning them; closing never resets state.
    filters.focusTarget = filters.scheme;
    filters.drawer.querySelector(".si-filter-reset-row")?.remove();
    filters.setExpanded(true);
    left.append(filterHeader, filters.active, filters.drawer);
    const right = element("div", "si-browse-right");
    const sortSection = element("section", "si-browse-sort");
    sortSection.append(element("h3", "", t("Sort.Advanced")), sorting.root);
    const display = element("section", "si-browse-display");
    display.append(element("h3", "", t("Browse.Display")), filters.displayOptions);
    right.append(sortSection, display, createGroupingLink());
    columns.append(left, right);
    this.browseContent.append(top, this.browseSummary, columns);
  }

  /** @returns {boolean} */
  get searchVisible() {
    return this.searchInWindow ? Boolean(this.browseWindow?.rendered) : this.visible;
  }

  /** @returns {HTMLButtonElement} */
  createSwapButton() {
    const control = button(t("Layout.Swap"), "fa-right-left");
    control.classList.add("si-layout-swap");
    this.listen(control, "click", () => { void this.swapLayout(); });
    return control;
  }

  updateLayoutControls() {
    for (const control of [this.searchSwapButton, this.filterSwapButton]) {
      control.title = t(this.searchInWindow ? "Layout.SearchInSidebar" : "Layout.SearchInWindow");
      control.setAttribute("aria-label", control.title);
      control.setAttribute("aria-pressed", String(this.searchInWindow));
    }
    this.searchWindowButton.hidden = !this.searchInWindow;
    this.searchWindowButton.setAttribute("aria-expanded", String(this.searchInWindow && Boolean(this.browseWindow?.rendered)));
    this.browseButton.setAttribute("aria-controls", this.searchInWindow ? this.root.id : `${this.idPrefix}-browse`);
    if (this.searchInWindow) {
      this.browseButton.removeAttribute("aria-haspopup");
      this.browseButton.removeAttribute("aria-expanded");
    } else {
      this.browseButton.setAttribute("aria-haspopup", "dialog");
      this.browseButton.setAttribute("aria-expanded", String(Boolean(this.browseWindow?.rendered)));
    }
  }

  async swapLayout() {
    if (this.destroyed || this.swappingLayout || !this.allowed()) return;
    this.swappingLayout = true;
    const columns = /** @type {HTMLElement | null} */ (this.browseContent.querySelector(".si-browse-columns"));
    const scroll = { results: this.list.scrollTop, filters: columns?.scrollTop ?? 0 };
    for (const control of [this.searchSwapButton, this.filterSwapButton]) control.disabled = true;
    try {
      this.searchInWindow = !this.searchInWindow;
      // Move the same live trees; no search, control rebuild or result selection reset.
      this.root.replaceChildren(this.searchInWindow ? this.browseContent : this.searchContent);
      this.updateLayoutControls();
      await this.openBrowseWindow({ replaceContent: true });
      if (this.destroyed) return;
      this.list.scrollTop = scroll.results;
      if (columns) columns.scrollTop = scroll.filters;
      await this.save("searchInWindow", this.searchInWindow);
      if (this.destroyed) return;
      if (!this.searchInWindow) this.sidebarHost.app.activate();
      this.input.focus();
    } finally {
      this.swappingLayout = false;
      for (const control of [this.searchSwapButton, this.filterSwapButton]) control.disabled = false;
    }
  }

  /** @param {{ replaceContent?: boolean }} [options] */
  async openBrowseWindow({ replaceContent = false } = {}) {
    if (this.windowRender) await this.windowRender;
    if (this.destroyed || !this.allowed()) return;
    if (!this.browseWindow) this.browseWindow = createBrowseWindow(this);
    if (this.browseWindow.rendered && !replaceContent) {
      this.browseWindow.bringToFront();
      if (this.searchInWindow) this.input.focus();
      return;
    }
    this.windowRender = this.browseWindow.render({ force: true,
      window: { title: t(this.searchInWindow ? "Panel.Label" : "Browse.Title"),
        icon: this.searchInWindow ? "fa-solid fa-magnifying-glass" : "fa-solid fa-sliders" },
      position: this.browseWindow.rendered ? undefined : browseWindowPosition(
      { width: window.innerWidth, height: window.innerHeight }, this.root.getBoundingClientRect(), this.browsePosition) });
    try { await this.windowRender; }
    finally { this.windowRender = null; }
    if (this.destroyed) await this.browseWindow.close({ animate: false, restoreFocus: false });
  }

  updateBrowseSummary() {
    const count = activeFilters(this.filters).length;
    const custom = this.sorting.profiles[this.filters.scheme].mode === "manual";
    this.browseButton?.classList.toggle("si-browse-active", count > 0 || custom || !this.grouping.enabled || this.collapseDiagnostics);
    if (this.browseSummary) this.browseSummary.textContent = t("Browse.Summary", {
      scheme: t(SCHEMES[this.filters.scheme].label), count
    });
    if (this.browseButton) this.browseButton.title = `${t("Browse.Title")} · ${t(SCHEMES[this.filters.scheme].label)} · ${t("Browse.FilterCount", { count })}`;
  }

  /**
   * @param {{ isComposing?: boolean, repeat?: boolean }} [event]
   * @returns {boolean}
   */
  openOrSwap(event) {
    if (this.destroyed || !this.allowed() || event?.isComposing) return false;
    if (event?.repeat || this.swappingLayout) return true;
    const app = this.sidebarHost.app;
    const sidebarOpen = app.isPopout ? app.rendered : app.active && Boolean(ui.sidebar?.expanded);
    if (sidebarOpen || this.browseWindow?.rendered) void this.swapLayout();
    else this.open();
    return true;
  }

  /** @param {KeyboardEvent} event */
  onShortcut(event) {
    if (event.defaultPrevented || event.isComposing) return;
    // Foundry suppresses bindings in inputs. Handle only this action inside our
    // live content trees, using its current bindings and native key semantics.
    const keyboard = /** @type {(typeof foundry.helpers.interaction.KeyboardManager & { _getMatchingActions(context: foundry.helpers.interaction.KeyboardManager.KeyboardEventContext): foundry.helpers.interaction.ClientKeybindings.KeybindingAction[] }) | undefined} */ (game.keyboard?.constructor);
    if (!keyboard) return;
    const context = keyboard.getKeyboardEventContext(event);
    if (!keyboard._getMatchingActions(context).some(action => action.action === `${MODULE_ID}.toggle`)) return;
    if (!this.openOrSwap(event)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  toggle() {
    const active = this.searchInWindow ? this.browseWindow?.rendered : this.sidebarHost.app.active && ui.sidebar?.expanded;
    active ? this.close() : this.open();
  }

  activateSidebar() {
    if (!this.allowed()) return;
    this.visible = true;
    this.root.hidden = false;
    if (!this.session.page || this.renderedQuery !== this.input.value) this.refresh();
    else if (this.session.catalog?.index !== this.index.identity) this.refresh(true);
    this.index.scheduleInitialIndex();
    if (this.searchInWindow) void this.openBrowseWindow();
  }

  deactivateSidebar() {
    if (this.sidebarHost.app.isPopout) return;
    this.visible = false;
    clearTimeout(this.searchTimer);
    void this.save("query", this.input.value);
  }

  open() {
    if (!this.allowed()) return;
    this.sidebarHost.app.activate();
    this.activateSidebar();
    if (!this.searchInWindow) this.input.focus();
  }

  close() {
    if (this.sidebarHost.app.isPopout) void this.sidebarHost.app.close();
    else {
      ui.sidebar?.collapse();
      if (this.searchInWindow) void this.browseWindow?.close({ restoreFocus: false });
      this.input.blur();
    }
  }

  /**
   * @overload
   * @param {"grouping"} key
   * @param {GroupingPreferences} value
   * @returns {Promise<void>}
   */
  /**
   * @overload
   * @param {"searchInWindow" | "collapseDiagnostics"} key
   * @param {boolean} value
   * @returns {Promise<void>}
   */
  /**
   * @overload
   * @param {"query"} key
   * @param {string} value
   * @returns {Promise<void>}
   */
  /**
   * @overload
   * @param {"filters"} key
   * @param {FilterState} value
   * @returns {Promise<void>}
   */
  /**
   * @overload
   * @param {"sorting"} key
   * @param {SortingState} value
   * @returns {Promise<void>}
   */
  /**
   * @overload
   * @param {"browsePosition"} key
   * @param {BrowsePosition} value
   * @returns {Promise<void>}
   */
  /**
   * @overload
   * @param {"filterExpansion"} key
   * @param {Record<FilterScheme, Record<string, boolean>>} value
   * @returns {Promise<void>}
   */
  /**
   * @param {string} key
   * @param {any} value
   * @returns {Promise<void>}
   */
  async save(key, value) {
    try {
      if (key === "grouping") {
        const preferences = normalizeGrouping(value);
        await game.settings?.set(MODULE_ID, preferenceSettingKey(game.world, game.user?.id ?? game.userId), preferences);
        this.grouping = preferences;
        Hooks.callAll("slowInsertPreferencesChanged", preferences);
      } else await game.settings?.set(MODULE_ID, /** @type {Exclude<foundry.helpers.ClientSettings.KeyFor<typeof MODULE_ID>, `browseGrouping-${string}`>} */ (key), value);
    } catch (error) {
      console.warn("Slow Insert | Could not save client preference", error);
      ui.notifications?.warn(t("Grouping.SaveFailed"));
    }
  }

  /** @param {string} message */
  clearResults(message) {
    this.session.clear();
    this.session.invalidate();
    this.filterControls.setOptions({});
    this.view.clear();
    this.status.textContent = message;
  }

  /** @type {SlowInsertApi["registerPublications"]} */
  registerPublications(providerId, records) { return catalog.registerPublications(providerId, records); }
  /** @type {SlowInsertApi["unregisterPublications"]} */
  unregisterPublications(providerId) { return catalog.unregisterPublications(providerId); }

  /**
   * Search again and render the result list. `preserveLoaded` keeps the loaded rows and scroll offset when the
   * same query is redisplayed (grouping, pins, diagnostics or index changes); a new query starts from the top.
   * @param {boolean} [preserveLoaded]
   */
  refresh(preserveLoaded = false) {
    const scrollTop = preserveLoaded ? this.list.scrollTop : 0;
    const loadedCount = preserveLoaded ? this.resultFeed.loadedCount : 0;
    if (!this.visible && !this.browseWindow?.rendered) return;
    if (!preserveLoaded) this.diagnosticsExpanded = false;
    this.diagnosticsControl.input.checked = !this.collapseDiagnostics;
    this.diagnosticsControl.state.textContent = t(this.collapseDiagnostics ? "Diagnostics.Collapsed" : "Diagnostics.Inline");
    this.updateBrowseSummary();
    this.groupToggle.checked = !this.grouping.enabled;
    this.groupToggleState.textContent = t(this.grouping.enabled ? "Grouping.CopiesGrouped" : "Grouping.CopiesShown");
    if (!this.allowed()) { this.clearResults(t("Status.Unavailable")); return; }
    if (this.index.failed) { this.clearResults(t("Status.IndexFailed")); return; }
    if (this.index.indexing) { this.clearResults(t("Status.Indexing")); return; }
    if (!this.index.hasIndex) { this.clearResults(t("Status.Waiting")); return; }
    const query = this.input.value.trim();
    this.renderedQuery = this.input.value;
    this.sortControls.update(this.filters.scheme, query);
    try {
      const page = this.session.search({ query, filters: this.filters, sorting: this.sorting,
        grouping: this.grouping, collapseDiagnostics: this.collapseDiagnostics,
        diagnosticsExpanded: this.diagnosticsExpanded });
      this.filterControls.updateCounts(page.facetCounts);
      void this.resultFeed.reset({ minCount: loadedCount });
      this.updateResultCount();
      this.list.scrollTop = scrollTop;
      this.input.setAttribute("aria-expanded", String(this.view.results.length > 0));
      this.view.select(this.view.results.length ? 0 : -1, false);
    } catch (error) {
      console.error("Slow Insert | Search failed", error);
      this.clearResults(t("Status.SearchFailed"));
    }
  }

  updateResultCount() {
    const page = this.session.page;
    if (!page) return;
    const diagnosticCount = page.diagnosticGroups.length;
    const total = page.groups.length + diagnosticCount;
    this.status.textContent = total ? t("Grouping.Status", {
      total, raw: page.rawCount, scheme: t(SCHEMES[page.scheme].label)
    }) : t("Status.NoResults");
    if (page.revisedExcluded != null) this.status.textContent += ` · ${t("Rules.Excluded", { count: page.revisedExcluded })}`;
    if (diagnosticCount && !page.diagnosticsExpanded) this.status.textContent += ` · ${t("Diagnostics.HiddenCount", { count: diagnosticCount })}`;
  }

  /**
   * Render one feed batch of the displayed sequence. Regular groups come first; the diagnostic disclosure follows
   * once every regular group is shown, and expanded diagnostic groups continue the same sequence inside it.
   * @param {{ items: readonly GroupedResultSet[], start: number }} batch
   */
  renderResultBatch({ items, start }) {
    const page = this.session.page;
    if (!page) return;
    const regular = items.slice(0, Math.max(0, page.groups.length - start));
    const diagnostic = items.slice(regular.length);
    if (start === 0) this.view.render(regular, {
      environment: page.environment, pins: this.grouping.pins,
      dataFor: item => this.session.catalog?.dataCache.get(item),
      sortKeys: effectiveSort(this.sorting.profiles[page.scheme], page.scheme, page.query),
      typeLabels: { Item: CONFIG.Item?.typeLabels, Actor: CONFIG.Actor?.typeLabels }
    });
    else if (regular.length && this.view.context) this.view.render(regular, this.view.context, true);
    if (start + items.length < page.groups.length) return;
    if (this.view.diagnosticSection) { if (diagnostic.length) this.view.appendDiagnostics(diagnostic); return; }
    this.view.renderDiagnostics(diagnostic, {
      count: page.diagnosticGroups.length, expanded: page.diagnosticsExpanded,
      onToggle: () => {
        this.diagnosticsExpanded = !this.diagnosticsExpanded;
        this.refresh(true);
        this.view.diagnosticToggle?.focus();
      }
    });
  }

  /**
   * @param {{ dataset: Record<string, string | undefined>, disabled?: boolean }} control
   */
  async onGroupAction(control) {
    const group = control.dataset.group ? this.view.renderedGroups?.get(control.dataset.group) : undefined;
    if (!group) return;
    const action = control.dataset.groupAction;
    if (action === "inspect") {
      if (control.disabled || (typeof game !== "undefined" ? game?.user?.isGM : undefined) !== true
        || !group.members.some(entry => entry.uuid === control.dataset.uuid)) return;
      control.disabled = true;
      try { await catalog.openReview({memberUuid: control.dataset.uuid}); }
      catch (error) { console.error(error); if (typeof ui !== "undefined") ui.notifications?.warn(t("Grouping.OpenFailed")); }
      finally { control.disabled = false; }
      return;
    }
    if (action === "expand") {
      if (this.view.expandedGroups.has(group.key)) this.view.expandedGroups.delete(group.key);
      else this.view.expandedGroups.add(group.key);

    } else if (action === "pin" && control.dataset.uuid && group.members.some(entry => entry.uuid === control.dataset.uuid)) {
      this.grouping = { ...this.grouping, pins: { ...this.grouping.pins, [group.key]: control.dataset.uuid } };
    } else if (action === "unpin") {
      const pins = { ...this.grouping.pins }; delete pins[group.key];
      this.grouping = { ...this.grouping, pins };
    } else return;
    if (action !== "expand") void this.save("grouping", this.grouping);
    this.refresh(true);
    const index = this.view.results.findIndex(result => result.group?.key === group.key);
    if (index >= 0) this.view.select(index, false);
    this.input.focus();
  }

  /** @param {KeyboardEvent} event */
  onKeydown(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.target === this.input && ["ArrowRight", "ArrowLeft"].includes(event.key)
      && event.altKey && !event.ctrlKey && !event.metaKey) {
      const group = this.view.results[this.view.selected]?.group;
      if (group && group.members.length > 1 && this.view.expandedGroups.has(group.key) !== (event.key === "ArrowRight")) {
        event.preventDefault(); event.stopPropagation();
        void this.onGroupAction({ dataset: { group: group.key, groupAction: "expand" } });
      }
      return;
    }
    if (event.target === this.input && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(this.searchTimer);
      // Flush a pending query before Enter so it cannot open a stale result.
      if (this.renderedQuery !== this.input.value) {
        this.refresh();
      }
      if (!this.view.results.length) return;
      if (event.key === "Enter") { void this.openItem(this.view.selected); return; }
      const next = this.view.selected + (event.key === "ArrowDown" ? 1 : -1);
      // Moving past the last loaded row loads the next batch before wrapping to the top.
      if (next >= this.view.results.length) void this.resultFeed.ensureLoaded(this.resultFeed.loadedCount);
      this.view.select((next + this.view.results.length) % this.view.results.length);
    }
  }

  /** @param {number} index */
  async openItem(index) {
    if (!this.allowed()) return;
    const item = this.view.results[index]?.item;
    if (!item) return;
    this.view.select(index, false);
    try {
      await item.show?.();
    } catch (error) {
      console.error("Slow Insert | Could not open item", error);
      ui.notifications?.warn(t("Status.OpenFailed"));
    }
  }

  /** @param {DragEvent} event */
  onDragStart(event) {
    const row = /** @type {HTMLElement | null} */ (/** @type {Element | null} */ (event.target)?.closest(".si-result"));
    const item = row && this.view.results[Number(row.dataset.index)]?.item;
    if (!item || !this.allowed() || !event.dataTransfer) { event.preventDefault(); return; }
    // Standard Foundry document drag data; destinations enforce their own permissions.
    event.dataTransfer.setData("text/plain", JSON.stringify(documentDragData(item)));
    event.dataTransfer.effectAllowed = "copy";
  }

  destroy() {
    this.destroyed = true;
    void this.browseWindow?.close({ animate: false, restoreFocus: false });
    this.index.destroy();
    clearTimeout(this.searchTimer);
    this.events.abort();
    this.resultFeed?.dispose();
    for (const [name, id] of this.hooks) Hooks.off(name, id);
    this.root.remove();
    this.searchContent.remove();
    this.browseContent.remove();
  }
}
