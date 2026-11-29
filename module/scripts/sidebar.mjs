// @ts-check

import { SlowInsertPanel } from "./panel.mjs";

export const SIDEBAR_TAB = "slowinsert";

/** Register through Foundry's native sidebar lifecycle, before UI construction. */
export function registerSidebar() {
  class SlowInsertSidebar extends foundry.applications.sidebar.AbstractSidebarTab {
    static tabName = SIDEBAR_TAB;
    static DEFAULT_OPTIONS = { classes: ["slow-insert-sidebar"], window: { title: "Slow Insert", icon: "fa-solid fa-magnifying-glass" } };
    /** @type {SlowInsertPanel | null} */
    panel = null;

    async _renderHTML() { return null; }
    /**
     * @param {unknown} _result
     * @param {HTMLElement} content
     */
    _replaceHTML(_result, content) {
      if (!this.panel) {
        this.panel = new SlowInsertPanel();
        this.panel.mount({ app: this, content });
      } else content.append(this.panel.root);
    }
    _onActivate() { this.panel?.activateSidebar(); }
    _onDeactivate() { this.panel?.deactivateSidebar(); }
    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.sidebar.AbstractSidebarTab.RenderContext>} context
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.sidebar.AbstractSidebarTab.RenderOptions>} options
     */
    async _onRender(context, options) {
      await super._onRender(context, options);
      if (this.active || this.isPopout) this.panel?.activateSidebar();
    }
    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.sidebar.AbstractSidebarTab.RenderOptions>} options
     */
    async _onClose(options) {
      this.panel?.destroy();
      this.panel = null;
      super._onClose(options);
    }
  }
  CONFIG.ui[SIDEBAR_TAB] = SlowInsertSidebar;
  /** @type {foundry.applications.sidebar.Sidebar.TabDescriptor} */
  const definition = {
    tooltip: "SLOWINSERT.Panel.Launcher", icon: "fa-solid fa-magnifying-glass",
    gmOnly: game.settings?.get("quick-insert", "gmOnly") ?? false
  };
  // Foundry renders tabs in insertion order; keep search directly before settings.
  const sidebarConfig = /** @type {{ TABS: Record<string, foundry.applications.sidebar.Sidebar.TabDescriptor> }} */ (/** @type {unknown} */ (CONFIG.ui.sidebar));
  const tabs = Object.entries(sidebarConfig.TABS).filter(([name]) => name !== SIDEBAR_TAB);
  const settingsIndex = tabs.findIndex(([name]) => name === "settings");
  tabs.splice(settingsIndex < 0 ? tabs.length : settingsIndex, 0, [SIDEBAR_TAB, definition]);
  sidebarConfig.TABS = Object.fromEntries(tabs);
}
