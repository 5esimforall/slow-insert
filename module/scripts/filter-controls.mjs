// @ts-check

import { t } from "./i18n.mjs";
import { SCHEMES, GROUPS, CR_OPTIONS, crLabel, activeFilters, normalizeFilters, resetProfile, setGroup, setScheme } from "./filters.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').CrRange} CrRange
 * @typedef {import('../../types/slow-insert.d.ts').FilterGroupValue} FilterGroupValue
 * @typedef {import('../../types/slow-insert.d.ts').FilterOptionEntry} FilterOptionEntry
 * @typedef {import('../../types/slow-insert.d.ts').FilterOptionsByScheme} FilterOptionsByScheme
 * @typedef {import('../../types/slow-insert.d.ts').FilterScheme} FilterScheme
 * @typedef {import('../../types/slow-insert.d.ts').FilterState} FilterState
 */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}
/**
 * @param {string} className
 * @param {string} text
 * @returns {HTMLButtonElement}
 */
function button(className, text) {
  const el = node("button", className, text);
  el.type = "button";
  return el;
}

/**
 * Shared presentation for the display options at the bottom of the drawer.
 * @param {{ label: string, ariaLabel?: string, hint: string }} options
 * @returns {{ root: HTMLLabelElement, input: HTMLInputElement, state: HTMLSpanElement }}
 */
export function createFilterSwitch({ label, ariaLabel = label, hint }) {
  const root = node("label", "si-filter-switch");
  root.title = hint;
  const title = node("span", "si-filter-switch-title", label);
  const state = node("span", "si-filter-switch-state");
  state.setAttribute("aria-hidden", "true");
  const input = node("input", "");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.setAttribute("aria-label", ariaLabel);
  root.append(title, state, input);
  return { root, input, state };
}

/**
 * @param {any} [value]
 * @returns {Record<FilterScheme, Record<string, boolean>>}
 */
export function normalizeFilterExpansion(value) {
  /** @type {Record<string, Record<string, boolean>>} */
  const result = {};
  for (const [scheme, { groups }] of Object.entries(SCHEMES)) {
    result[scheme] = {};
    for (const id of groups) if (typeof value?.[scheme]?.[id] === "boolean") result[scheme][id] = value[scheme][id];
  }
  return /** @type {Record<FilterScheme, Record<string, boolean>>} */ (result);
}

/** The 本书速查 interaction: scheme-specific checkbox groups with All/Clear. */
export class FilterControls {
  /**
   * @param {{
   *   state: any,
   *   dnd5e: boolean,
   *   onChange: (state: FilterState) => void,
   *   expansion?: any,
   *   onExpansionChange?: (expansion: Record<FilterScheme, Record<string, boolean>>) => void
   * }} options
   */
  constructor({ state, dnd5e, onChange, expansion, onExpansionChange }) {
    this.state = normalizeFilters(state);
    this.onChange = onChange;
    this.expansion = normalizeFilterExpansion(expansion);
    this.onExpansionChange = onExpansionChange;
    /** @type {FilterOptionsByScheme} */
    this.options = {};
    /** @type {HTMLElement | null} */
    this.focusTarget = null;
    /** @type {((value: boolean) => void) | undefined} */
    this.onExpanded = undefined;
    this.expanded = false;
    /** @type {FilterScheme | undefined} */
    this.renderedScheme = undefined;
    /** @type {HTMLInputElement | undefined} */
    this.sourceSearch = undefined;
    /** @type {Array<{ id: string, option: FilterOptionEntry, input: HTMLInputElement, label: HTMLLabelElement, counter: HTMLElement }>} */
    this.checks = [];
    /** @type {Array<{ id: string, count: HTMLSpanElement }>} */
    this.groups = [];
    /** @type {Array<{ select: HTMLSelectElement, bound: "min" | "max" }>} */
    this.ranges = [];
    this.root = node("div", "si-filters");
    const schemeRow = node("label", "si-scheme-row");
    schemeRow.append(node("span", "", t("Filter.Scheme")));
    this.dnd5e = dnd5e;
    /** @type {HTMLSelectElement[]} */
    this.schemeSelectors = [];
    this.scheme = this.createSchemeSelect();
    schemeRow.append(this.scheme);
    const toolbar = node("div", "si-filter-toolbar");
    this.toggle = button("si-filter-toggle", t("Filter.Show"));
    this.toggle.setAttribute("aria-controls", "slow-insert-filters");
    this.toggle.setAttribute("aria-expanded", "false");
    this.toggle.addEventListener("click", () => this.setExpanded(!this.expanded));
    this.reset = button("si-filter-reset", t("Filter.Reset"));
    this.reset.setAttribute("aria-label", t("Filter.ResetLabel"));
    this.reset.title = t("Filter.ResetHint");
    this.reset.addEventListener("click", () => {
      this.state = resetProfile(this.state);
      this.updateState();
      this.onChange(this.state);
      (this.focusTarget ?? this.toggle).focus();
    });
    this.toolbar = toolbar;
    toolbar.append(this.toggle);
    this.active = node("div", "si-filter-active");
    this.active.setAttribute("aria-label", t("Filter.Active"));
    this.resultActive = node("div", "si-filter-active");
    this.resultActive.setAttribute("aria-label", t("Filter.Active"));
    /** @type {HTMLElement | null} */
    this.resultFocus = null;
    this.drawer = node("div", "si-filter-drawer");
    this.drawer.id = "slow-insert-filters";
    this.drawer.hidden = true;
    this.drawer.setAttribute("role", "region");
    this.drawer.setAttribute("aria-label", t("Filter.Region"));
    this.drawer.title = t("Filter.Help");
    this.body = node("div", "si-filter-groups");
    const external = createFilterSwitch({ label: t("Filter.ExternalTitle"),
      ariaLabel: t("Filter.IncludeExternal"), hint: t("Filter.ExternalHelp") });
    this.externalToggle = external.input;
    this.externalState = external.state;
    this.externalToggle.addEventListener("change", () => {
      this.state = normalizeFilters({ ...this.state, includeExternal: this.externalToggle.checked });
      this.updateState();
      this.onChange(this.state);
    });
    this.displayOptions = node("div", "si-display-options");
    this.displayOptions.append(external.root);
    this.rulesSwitch = createFilterSwitch({ label: t("Filter.HideRevised"), hint: t("Rules.Hint") });
    if (dnd5e) this.displayOptions.append(this.rulesSwitch.root);
    this.rulesSwitch.input.addEventListener("change", () => {
      this.state = { ...this.state, hideRevised: this.rulesSwitch.input.checked };
      this.updateState();
      this.onChange(this.state);
    });
    const resetRow = node("div", "si-filter-reset-row");
    resetRow.append(this.reset);
    this.drawer.append(resetRow, this.body, this.displayOptions);
    this.root.append(schemeRow, toolbar, this.active, this.drawer);
    this.renderGroups();
  }

  /** @returns {HTMLSelectElement} */
  createSchemeSelect() {
    const select = node("select", "si-scheme");
    select.setAttribute("aria-label", t("Filter.Scheme"));
    select.title = t("Filter.Scheme");
    for (const [id, { label }] of Object.entries(SCHEMES)) {
      if (!this.dnd5e && id !== "all" && id !== "items") continue;
      const option = node("option", "", t(label));
      option.value = id;
      select.append(option);
    }
    select.value = this.state.scheme;
    select.addEventListener("change", () => this.selectScheme(select.value));
    this.schemeSelectors.push(select);
    return select;
  }

  /** @param {string} id */
  selectScheme(id) {
    if (id === this.state.scheme) return;
    this.state = setScheme(this.state, id);
    for (const select of this.schemeSelectors) select.value = this.state.scheme;
    this.renderGroups();
    this.setExpanded(true);
    this.onChange(this.state);
  }

  /** @param {boolean} value @param {boolean} [focus] */
  setExpanded(value, focus = false) {
    this.expanded = value;
    this.onExpanded?.(value);
    this.drawer.hidden = !value;
    this.toggle.setAttribute("aria-expanded", String(value));
    this.updateState();
    if (focus) (this.focusTarget ?? this.toggle).focus();
  }
  /** @param {FilterOptionsByScheme} options */
  setOptions(options) { this.options = options; this.renderGroups(); }

  renderGroups() {
    const sameScheme = this.renderedScheme === this.state.scheme;
    // Snapshot before replacement as native toggle events may still be queued.
    for (const details of this.body.querySelectorAll("details")) {
      if (this.renderedScheme && details.dataset.group) this.rememberExpansion(this.renderedScheme, details.dataset.group, details.open);
    }
    const query = sameScheme ? this.sourceSearch?.value || "" : "";
    this.renderedScheme = this.state.scheme;
    this.body.replaceChildren();
    this.checks = [];
    this.groups = [];
    this.ranges = [];
    /** @type {{ input: HTMLInputElement, count: HTMLElement } | null} */
    this.crUnknown = null;
    const schemeOptions = this.options[this.state.scheme];
    if (!schemeOptions) {
      this.body.append(node("p", "si-filter-help", t("Status.Waiting")));
      this.updateState();
      return;
    }
    for (const id of SCHEMES[this.state.scheme].groups) {
      const group = GROUPS[id];
      const details = node("details", "si-filter-group");
      details.dataset.group = id;
      const scheme = this.state.scheme;
      details.open = this.expansion[scheme][id] ?? !["source", "special", "mundane"].includes(id);
      let lastOpen = details.open;
      details.addEventListener("toggle", () => {
        if (!this.body.contains(details) || details.open === lastOpen) return;
        lastOpen = details.open;
        this.rememberExpansion(scheme, id, details.open);
      });
      details.append(node("summary", "", t(group.label)));
      if (group.range) {
        const row = node("div", "si-cr-range");
        for (const [bound, title] of /** @type {const} */ ([["min", t("Filter.Minimum")], ["max", t("Filter.Maximum")]])) {
          const label = node("label", "", title);
          const select = node("select", "");
          select.setAttribute("aria-label", t("Filter.CRBound", { bound: title }));
          const any = node("option", "", t("Filter.Unlimited"));
          any.value = "";
          select.append(any);
          for (const cr of CR_OPTIONS) {
            const option = node("option", "", crLabel(cr));
            option.value = String(cr);
            select.append(option);
          }
          select.addEventListener("change", () => this.changeGroup(id, {
            .../** @type {CrRange} */ (this.state.profiles[this.state.scheme][id]),
            [bound]: select.value === "" ? null : Number(select.value)
          }));
          label.append(select);
          row.append(label);
          this.ranges.push({ select, bound });
        }
        const label = node("label", "si-filter-choice");
        const input = node("input");
        input.type = "checkbox";
        input.setAttribute("aria-label", t("Filter.UnknownCR"));
        input.addEventListener("change", () => this.changeGroup(id, {
          .../** @type {CrRange} */ (this.state.profiles[this.state.scheme][id]), unknown: input.checked
        }));
        const count = node("small", "si-option-count");
        label.append(input, node("span", "", t("Filter.UnknownCR")), count);
        details.append(row, label);
        this.crUnknown = { input, count };
      } else {
        const actions = node("div", "si-group-actions");
        const count = node("span", "si-group-count");
        const clear = button("si-group-action", t("Filter.Clear"));
        clear.setAttribute("aria-label", t("Filter.GroupAction", { group: t(group.label), action: t("Filter.Clear") }));
        clear.addEventListener("click", () => this.changeGroup(id, []));
        if (!group.optional) {
          const all = button("si-group-action", t("Filter.All"));
          all.setAttribute("aria-label", t("Filter.GroupAction", { group: t(group.label), action: t("Filter.All") }));
          all.addEventListener("click", () => this.changeGroup(id, null));
          actions.append(all);
        }
        actions.append(clear, count);
        details.append(actions);
        this.groups.push({ id, count });
        if (id === "source") {
          this.sourceSearch = node("input", "si-filter-source-search");
          this.sourceSearch.type = "search";
          this.sourceSearch.placeholder = t("Filter.SourcePlaceholder");
          this.sourceSearch.setAttribute("aria-label", t("Filter.SourceLabel"));
          this.sourceSearch.value = query;
          this.sourceSearch.addEventListener("input", () => this.filterSources());
          details.append(this.sourceSearch);
          this.sourceSearch.title = t("Source.FilterHelp");
        }
        if (id === "classes") {
          const summary = details.querySelector("summary");
          if (summary) summary.title = t("Filter.ClassesHelp");
        }
        const choices = node("div", "si-filter-options");
        let sourceSection;
        for (const option of schemeOptions[id] ?? []) {
          if (id === "source" && option.section !== sourceSection) {
            sourceSection = option.section;
            const heading = node("div", "si-source-section", t(sourceSection === "review" ? "Source.ReviewSection" : "Source.BooksSection"));
            if (sourceSection) heading.dataset.section = sourceSection;
            choices.append(heading);
          }
          const label = node("label", "si-filter-choice");
          label.title = t("Filter.OptionHint", { title: option.title, count: option.count });
          if (id === "source" && option.section) label.dataset.sourceStatus = option.section;
          const input = node("input", "");
          input.type = "checkbox";
          input.setAttribute("aria-label", t("Filter.OptionLabel", { group: t(group.label), option: option.label }));
          input.addEventListener("change", () => {
            const values = (this.options[this.state.scheme]?.[id] ?? []).map(x => x.value);
            const selected = new Set(/** @type {string[] | null} */ (this.state.profiles[this.state.scheme][id]) ?? values);
            input.checked ? selected.add(option.value) : selected.delete(option.value);
            const all = !group.optional && selected.size === values.length && values.every(value => selected.has(value));
            this.changeGroup(id, all ? null : [...selected]);
          });
          const counter = node("small", "si-option-count", String(option.count));
          label.append(input, node("span", "", option.label), counter);
          choices.append(label);
          this.checks.push({ id, option, input, label, counter });
        }
        if (!choices.childElementCount) choices.append(node("span", "si-filter-help", t("Filter.NoOptions")));
        details.append(choices);
      }
      this.body.append(details);
    }
    this.filterSources();
    this.updateState();
  }

  /**
   * @param {FilterScheme} scheme
   * @param {string} id
   * @param {boolean} open
   */
  rememberExpansion(scheme, id, open) {
    if (!SCHEMES[scheme]?.groups.includes(id) || this.expansion[scheme][id] === open) return;
    this.expansion[scheme][id] = open;
    this.onExpansionChange?.(structuredClone(this.expansion));
  }

  filterSources() {
    const query = this.sourceSearch?.value.trim().toLocaleLowerCase() || "";
    for (const { id, option, label } of this.checks ?? []) {
      if (id === "source") label.hidden = !`${option.label} ${option.title} ${option.searchText || ""}`.toLocaleLowerCase().includes(query);
    }
    for (const heading of /** @type {NodeListOf<HTMLElement>} */ (this.body.querySelectorAll(".si-source-section"))) {
      heading.hidden = !this.checks.some(({ id, option, label }) => id === "source" && option.section === heading.dataset.section && !label.hidden);
    }
  }
  /** @param {string} id @param {FilterGroupValue} selected */
  changeGroup(id, selected) {
    this.state = setGroup(this.state, id, selected);
    this.updateState();
    this.onChange(this.state);
  }
  /** Patch counts in place; selecting a checkbox must not replace the focused control.
   * @param {import('../../types/slow-insert.d.ts').FacetCounts} counts */
  updateCounts(counts) {
    for (const {id, option, label, input, counter} of this.checks) {
      const count = counts.get(id)?.get(option.value) ?? 0;
      counter.textContent = String(count);
      label.title = t("Filter.OptionHint", { title: option.title, count });
      input.setAttribute("aria-description", label.title);
    }
    if (this.crUnknown) {
      const count = counts.get("cr")?.get("unknown") ?? 0;
      this.crUnknown.count.textContent = String(count);
      this.crUnknown.input.setAttribute("aria-description", t("Filter.OptionHint", {title:t("Filter.UnknownCR"),count}));
    }
    for (const {select} of this.ranges) for (const option of select.options) {
      if (option.value) option.textContent = t("Filter.ValueCount", {value: crLabel(option.value), count: counts.get("cr")?.get(option.value) ?? 0});
    }
  }

  updateState() {
    this.externalToggle.checked = this.state.includeExternal;
    this.externalState.textContent = t(this.state.includeExternal ? "Filter.ExternalIncluded" : "Filter.ExternalHidden");
    this.rulesSwitch.input.checked = this.state.hideRevised;
    this.rulesSwitch.state.textContent = t(this.state.hideRevised ? "Filter.ExternalHidden" : "Filter.ExternalIncluded");
    const active = activeFilters(this.state);
    const toggleLabel = t(this.expanded ? "Filter.Hide" : "Filter.Show");
    this.toggle.textContent = active.length ? t("Filter.ToggleCount", { label: toggleLabel, count: active.length }) : toggleLabel;
    this.toggle.setAttribute("aria-label", this.toggle.textContent);
    this.reset.disabled = !active.length;
    for (const root of [this.active, this.resultActive]) {
      root.hidden = !active.length;
      root.replaceChildren();
    }
    const profile = this.state.profiles[this.state.scheme];
    for (const { id, option, input, label } of this.checks ?? []) {
      const selected = /** @type {string[] | null} */ (profile[id]);
      input.checked = selected === null || selected.includes(option.value);
      label.dataset.checked = String(input.checked);
    }
    for (const { id, count } of this.groups ?? []) {
      const selected = /** @type {string[] | null} */ (profile[id]);
      count.textContent = selected === null ? t("Filter.AllSelected") : t("Filter.SelectedCount", { count: selected.length });
    }
    for (const { select, bound } of this.ranges ?? []) {
      const range = /** @type {CrRange} */ (profile.cr);
      select.value = range[bound] === null ? "" : String(range[bound]);
    }
    if (this.crUnknown) this.crUnknown.input.checked = /** @type {CrRange} */ (profile.cr).unknown === true;
    for (const { group, selected } of active) {
      const config = GROUPS[group];
      const global = group === "hideRevised" || group === "hideExternal";
      const title = global ? t(group === "hideRevised" ? "Filter.HideRevised" : "Filter.HideExternal") : t(config.label);
      let value = "";
      if (config?.range) {
        const range = /** @type {CrRange} */ (selected);
        const bounds = range.min === null && range.max === null ? "" :
          `${range.min === null ? t("Filter.Unlimited") : crLabel(range.min)}–${range.max === null ? t("Filter.Unlimited") : crLabel(range.max)}`;
        value = [bounds, range.unknown && t("Unknown")].filter(Boolean).join(" / ");
      } else if (!global) {
        const list = /** @type {string[]} */ (selected);
        value = list.length === 1 ? this.options[this.state.scheme]?.[group]?.find(o => o.value === list[0])?.label ?? list[0]
          : t(list.length ? "Filter.SelectedCount" : "Filter.NoneSelected", { count: list.length });
      }
      for (const root of [this.active, this.resultActive]) {
        const chip = button("si-filter-active-chip", global ? `${title} ×` : t("Filter.ActiveChip", { group: title, value }));
        chip.dataset.condition = group;
        chip.setAttribute("aria-label", t("Filter.ResetGroup", { group: title }));
        chip.addEventListener("click", () => {
          if (global) {
            this.state = group === "hideRevised" ? {...this.state, hideRevised: false} : {...this.state, includeExternal: true};
            this.updateState();
            this.onChange(this.state);
          } else this.changeGroup(group, config.range ? { min: null, max: null } : config.optional ? [] : null);
          (root === this.resultActive ? this.resultFocus : this.focusTarget ?? this.toggle)?.focus();
        });
        root.append(chip);
      }
    }
  }
}
