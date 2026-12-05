// @ts-check

import { t, localizeValue } from "./i18n.mjs";
import { resolveSource } from "./source.mjs";
import { resultNames } from "./result-names.mjs";
import { crLabel, itemTypeLabel, SCHEMES } from "./filters.mjs";
import { sortValueLabel } from "./sorting.mjs";

/**
 * @typedef {import('../../types/slow-insert.d.ts').BrowseCatalogEntry} BrowseCatalogEntry
 * @typedef {import('../../types/slow-insert.d.ts').FilterItemData} FilterItemData
 * @typedef {import('../../types/slow-insert.d.ts').GroupedResultSet} GroupedResultSet
 * @typedef {import('../../types/slow-insert.d.ts').PreparedSlowInsertEnvironment} PreparedSlowInsertEnvironment
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultItem} SearchResultItem
 * @typedef {import('../../types/slow-insert.d.ts').SearchResultWrapper} SearchResultWrapper
 * @typedef {import('../../types/slow-insert.d.ts').SortRule} SortRule
 * @typedef {{
 *   environment: PreparedSlowInsertEnvironment,
 *   pins: Record<string, string>,
 *   dataFor: (item: SearchResultItem) => FilterItemData | undefined,
 *   sortKeys: readonly SortRule[],
 *   typeLabels: Record<string, Partial<Record<string, string>> | undefined>
 * }} ResultsViewContext
 * @typedef {SearchResultWrapper & { group: GroupedResultSet }} RenderedSearchResult
 */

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

/** Renders already selected/ordered implementations. Never queries the index
 * or chooses another representative for opening/dragging. */
export class ResultsView {
  /**
   * @param {{ list: HTMLElement, input: HTMLElement, idPrefix: string }} options
   */
  constructor({ list, input, idPrefix }) {
    this.list = list;
    this.input = input;
    this.idPrefix = idPrefix;
    /** @type {RenderedSearchResult[]} */
    this.results = [];
    /** @type {HTMLElement[]} */
    this.rowElements = [];
    this.selected = -1;
    /** @type {Set<string>} */
    this.expandedGroups = new Set();
    /** @type {Map<string, GroupedResultSet>} */
    this.renderedGroups = new Map();
    /** @type {ResultsViewContext | undefined} */
    this.context = undefined;
    /** @type {HTMLDivElement | null} */
    this.diagnosticSection = null;
    /** @type {HTMLDivElement | null} */
    this.diagnosticBody = null;
    /** @type {HTMLButtonElement | null} */
    this.diagnosticToggle = null;
  }

  clear() {
    this.results = [];
    this.rowElements = [];
    this.selected = -1;
    this.diagnosticSection = this.diagnosticBody = this.diagnosticToggle = null;
    this.renderedGroups.clear();
    this.list.replaceChildren();
    this.input.removeAttribute("aria-activedescendant");
    this.input.setAttribute("aria-expanded", "false");
  }

  /**
   * @param {readonly GroupedResultSet[]} groups
   * @param {ResultsViewContext} context
   * @param {boolean} [append]
   * @param {HTMLElement} [target]
   */
  render(groups, context, append = false, target = this.list) {
    this.context = context;
    const { environment, pins } = context;
    if (!append) {
      this.results = [];
      this.rowElements = [];
      this.renderedGroups = new Map();
      this.diagnosticSection = this.diagnosticBody = this.diagnosticToggle = null;
      this.list.replaceChildren();
    }
    for (const group of groups) this.renderedGroups.set(group.key, group);
    const fragment = document.createDocumentFragment();
    for (const group of groups) {
      const wrapper = element("div", "si-result-group");
      wrapper.setAttribute("role", "group");
      wrapper.setAttribute("aria-label", group.representative.result.item.name ?? "");
      const heading = element("div", "si-group-heading");
      heading.append(this.renderRow(group.representative, group, environment));
      wrapper.append(heading);
      if (group.members.length > 1) {
        const expanded = this.expandedGroups.has(group.key);
        const toggle = this.groupAction("expand", group, t(expanded ? "Grouping.Collapse" : "Grouping.Expand", { count: group.members.length }));
        toggle.setAttribute("aria-label", toggle.textContent);
        toggle.classList.add("si-group-toggle");
        toggle.replaceChildren();
        const count = element("span", "si-toggle-count", String(group.members.length));
        const chevron = element("span", "si-toggle-chevron");
        count.setAttribute("aria-hidden", "true");
        chevron.setAttribute("aria-hidden", "true");
        toggle.append(count, chevron);
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.title = t(group.kind === "exact" ? "Grouping.ExactHint" : "Grouping.FamilyHint");
        const childrenId = `${this.idPrefix}-members-${this.results.length}`;
        toggle.setAttribute("aria-controls", childrenId);
        heading.append(toggle);
        const children = element("div", "si-group-members");
        children.id = childrenId;
        children.hidden = !expanded;
        if (expanded) for (const entry of group.members) {
          const member = element("div", "si-member");
          member.append(this.renderRow(entry, group, environment, true));
          const pinned = pins[group.key] === entry.uuid;
          const pin = this.groupAction(pinned ? "unpin" : "pin", group, t(pinned ? "Grouping.Unpin" : "Grouping.Pin"));
          pin.dataset.uuid = entry.uuid;
          pin.classList.add("si-pin");
          pin.setAttribute("aria-label", pin.textContent);
          pin.setAttribute("aria-pressed", String(pinned));
          pin.title = pin.textContent;
          pin.replaceChildren();
          const star = element("i", `${pinned ? "fa-solid" : "fa-regular"} fa-star`);
          star.setAttribute("aria-hidden", "true");
          pin.append(star);
          member.append(pin);
          children.append(member);
        }
        if (expanded && typeof game !== "undefined" && game?.user?.isGM === true) {
          const inspect = this.groupAction("inspect", group, t("Grouping.Inspect"));
          inspect.dataset.uuid = group.representative.uuid;
          inspect.classList.add("si-group-inspect");
          inspect.title = t("Grouping.InspectHint");
          children.append(inspect);
        }
        wrapper.append(children);
      }
      fragment.append(wrapper);
    }
    if (target === this.list && this.diagnosticSection) {
      // Regular pages remain above the diagnostic section even when it is open.
      this.list.insertBefore(fragment, this.diagnosticSection);
      this.syncRowOrder();
    } else target.append(fragment);
  }

  /**
   * @param {readonly GroupedResultSet[]} groups
   * @param {{ count: number, expanded: boolean, onToggle: () => void }} options
   */
  renderDiagnostics(groups, { count, expanded, onToggle }) {
    if (!count) return;
    this.diagnosticSection = element("div", "si-diagnostics");
    this.diagnosticToggle = element("button", "si-diagnostics-toggle",
      t(expanded ? "Diagnostics.Collapse" : "Diagnostics.Expand", { count }));
    const caption = element("span", "", this.diagnosticToggle.textContent);
    const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    chevron.setAttribute("class", "si-diagnostics-chevron");
    chevron.setAttribute("viewBox", "0 0 8 8");
    chevron.setAttribute("aria-hidden", "true");
    chevron.setAttribute("focusable", "false");
    chevron.innerHTML = '<polyline points="1 2.5 4 5.5 7 2.5" />';
    this.diagnosticToggle.replaceChildren(chevron, caption);
    this.diagnosticToggle.type = "button";
    this.diagnosticToggle.setAttribute("aria-label", this.diagnosticToggle.textContent);
    this.diagnosticToggle.setAttribute("aria-expanded", String(expanded));
    this.diagnosticToggle.title = t("Diagnostics.Hint");
    this.diagnosticBody = element("div", "si-diagnostics-results");
    this.diagnosticBody.id = `${this.idPrefix}-diagnostics`;
    this.diagnosticBody.hidden = !expanded;
    this.diagnosticBody.setAttribute("role", "group");
    this.diagnosticBody.setAttribute("aria-label", t("Diagnostics.Label"));
    this.diagnosticToggle.setAttribute("aria-controls", this.diagnosticBody.id);
    this.diagnosticToggle.addEventListener("click", onToggle);
    this.diagnosticSection.append(this.diagnosticToggle, this.diagnosticBody);
    this.list.append(this.diagnosticSection);
    if (expanded) this.appendDiagnostics(groups);
  }

  /** @param {readonly GroupedResultSet[]} groups */
  appendDiagnostics(groups) {
    if (this.diagnosticBody && this.context) this.render(groups, this.context, true, this.diagnosticBody);
  }

  syncRowOrder() {
    const selectedRow = this.rowElements[this.selected];
    const byRow = new Map(this.rowElements.map((row, index) => [row, this.results[index]]));
    this.rowElements = /** @type {HTMLElement[]} */ ([...this.list.querySelectorAll(".si-result")]);
    this.results = this.rowElements.map((row, index) => {
      row.dataset.index = String(index);
      row.id = `${this.idPrefix}-result-${index}`;
      return /** @type {RenderedSearchResult} */ (byRow.get(row));
    });
    this.selected = this.rowElements.indexOf(selectedRow);
    this.select(this.selected, false);
  }

  /**
   * @param {string} action
   * @param {GroupedResultSet} group
   * @param {string} label
   * @returns {HTMLButtonElement}
   */
  groupAction(action, group, label) {
    const control = element("button", "si-group-button", label);
    control.type = "button";
    control.dataset.groupAction = action;
    control.dataset.group = group.key;
    return control;
  }

  /**
   * @param {BrowseCatalogEntry} entry
   * @param {GroupedResultSet} group
   * @param {PreparedSlowInsertEnvironment} environment
   * @param {boolean} [member]
   * @returns {HTMLButtonElement}
   */
  renderRow(entry, group, environment, member = false) {
    const { item } = entry.result;
    const index = this.results.length;
    this.results.push({ ...entry.result, group });
    const data = this.context?.dataFor(item);
    const source = data?.source ?? resolveSource(item, environment, entry.evidence?.source);
    const row = element("button", "si-result");
    row.type = "button";
    row.tabIndex = -1;
    row.draggable = true;
    row.dataset.index = String(index);
    row.id = `${this.idPrefix || "slow-insert"}-result-${index}`;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", "false");
    const names = resultNames(entry);
    const display = names.display || t("Panel.Unnamed");
    row.title = `${display}\n${source.title}\n${item.uuid}`;
    row.dataset.uuid = item.uuid;
    const image = element("img", "si-image");
    image.src = item.img || (item.documentType === "Actor" ? "icons/svg/mystery-man.svg" : "icons/svg/item-bag.svg");
    image.alt = ""; image.loading = "lazy"; image.draggable = false;
    image.addEventListener("error", () => { image.hidden = true; }, { once: true });
    const label = element("span", "si-label");
    const nameLine = element("span", "si-name-line");
    if ('risk' in entry && entry.risk) {
      const hint = t(`Grouping.Risk.${entry.risk}`);
      const risk = element("span", "si-risk");
      risk.setAttribute("role", "img");
      risk.setAttribute("aria-label", hint);
      risk.title = hint;
      risk.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2 19 18H1Z"/><path class="si-risk-mark" d="M10 7v5m0 2v1"/></svg>';
      nameLine.append(risk);
      row.title += `\n${hint}`;
    }
    nameLine.append(element("span", "si-name", display));
    label.append(nameLine);
    const subtitle = data?.monster ? t("Panel.MonsterCR", { cr: data.cr === null ? t("Unknown") : crLabel(data.cr) })
      : itemTypeLabel(item.subType || "unknown", this.context?.typeLabels?.[item.documentType], environment);
    const details = [subtitle];
    const sortKeys = this.context?.sortKeys ?? [];
    for (const key of sortKeys) {
      if (key.field === "cr" && data?.monster) continue;
      const value = sortValueLabel(key.field, item, data, environment);
      if (value && !details.includes(value)) details.push(value);
    }
    if (group.members.length > 1) {
      if (group.rules) details.push(group.rules);
      if (!member && group.kind === "exact") details.push(t("Grouping.Exact"));
      if (member) {
        if (entry.uuid === group.representative.uuid) details.push(t("Grouping.Default"));
        if ('tags' in entry && entry.tags) for (const tag of entry.tags) details.push(t(`Grouping.Tag.${tag}`));
      }
    }
    const detailText = details.filter(Boolean).join(" · ");
    const typeLabel = element("span", "si-type", detailText);
    typeLabel.title = detailText;
    label.append(typeLabel);
    const nameNotes = [];
    if (!names.hasChinese) nameNotes.push(t("Panel.MissingChinese"));
    if (names.conflict) nameNotes.push(t("Panel.ConflictingEnglish"));
    else if (!names.original) nameNotes.push(t("Panel.MissingEnglish"));
    else if (!display.includes(names.original)) nameNotes.push(names.original);
    const missing = [];
    if (data) {
      const scheme = data.spell ? "spells" : data.magic ? "magic" : data.monster ? "monsters" : "items";
      for (const id of SCHEMES[scheme].groups) {
        if (id === "source" || id === "mundane" || !data.values[id]?.includes("unknown")) continue;
        missing.push(t(id === "special" ? "Panel.SpellProperties" : `Group.${id}`));
      }
    }
    if (missing.length) nameNotes.push(t("Panel.MissingFields", {fields: missing.join(" / ")}));
    if (nameNotes.length) {
      const note = element("span", "si-evidence-note", nameNotes.join(" · "));
      label.append(note);
      row.title += `\n${note.textContent}`;
    }
    if (member) label.append(element("span", "si-pack", String(item.packageName || item.package || entry.uuid)));
    for (const code of new Set([entry.warning, entry.evidence?.identityWarning])) {
      if (!code || (code === "excluded" && !(typeof game !== "undefined" && game?.user?.isGM === true))) continue;
      const warning = element("span", "si-warning", localizeValue(`TRUESIGHT.Grouping.Review.${code}`, environment));
      warning.title = t("Grouping.ReviewHint");
      label.append(warning);
    }
    const badge = element("span", `si-source si-source--${source.kind}${source.external ? " si-source--external" : ""}`, source.label);
    badge.dataset.sourceStatus = source.status;
    badge.title = group.members.length > 1 && !member ? t("Grouping.DefaultSource", { source: source.title }) : source.title;
    row.append(image, label, badge);
    this.rowElements.push(row);
    return row;
  }

  /**
   * @param {number} index
   * @param {boolean} [scroll]
   */
  select(index, scroll = true) {
    this.rowElements[this.selected]?.setAttribute("aria-selected", "false");
    this.selected = index;
    const row = this.rowElements[index];
    if (!row) { this.input.removeAttribute("aria-activedescendant"); return; }
    row.setAttribute("aria-selected", "true");
    this.input.setAttribute("aria-activedescendant", row.id);
    if (scroll) row.scrollIntoView({ block: "nearest" });
  }

}
