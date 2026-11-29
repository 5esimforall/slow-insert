// @ts-check

import { t } from './i18n.mjs';

/**
 * @typedef {import('../../types/slow-insert.d.ts').BrowsePosition} BrowsePosition
 * @typedef {import('../../types/slow-insert.d.ts').BrowseWindowInstance} BrowseWindowInstance
 */

/**
 * Store only geometry, never transient z-index/scale/native frame state.
 * @param {any} value
 * @returns {BrowsePosition}
 */
export function normalizeBrowsePosition(value) {
  /** @type {BrowsePosition} */
  const result = {};
  for (const key of /** @type {const} */ (['width', 'height', 'left', 'top'])) {
    const number = value?.[key];
    if (typeof number === 'number' && Number.isFinite(number) && (!['width', 'height'].includes(key) || number > 0)) result[key] = number;
  }
  return result;
}

/**
 * @param {{ width: number, height: number }} viewport
 * @param {{ left?: number } | null | undefined} anchor
 * @param {BrowsePosition | null | undefined} [previous]
 * @returns {Required<BrowsePosition>}
 */
export function browseWindowPosition(viewport, anchor, previous) {
  const normalized = normalizeBrowsePosition(previous);
  const width = Math.min(normalized.width || 740, Math.max(280, viewport.width - 24));
  const height = Math.min(normalized.height || 760, Math.max(240, viewport.height - 32));
  const left = Math.max(12, Math.min(normalized.left ?? ((anchor?.left ?? viewport.width) - width - 16), viewport.width - width - 12));
  const top = Math.max(16, Math.min(normalized.top ?? 64, viewport.height - height - 16));
  return { width, height, left, top };
}

/**
 * Native frame owns dragging, resizing, stacking, focus and Escape dismissal.
 * @param {import('./panel.mjs').SlowInsertPanel} panel
 * @returns {BrowseWindowInstance}
 */
export function createBrowseWindow(panel) {
  class BrowseWindow extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      classes: ['si-browse-window', 'truesight-theme'],
      window: { title: 'SLOWINSERT.Browse.Title', icon: 'fa-solid fa-sliders', resizable: true, minimizable: false },
      position: { width: 740, height: 760 }
    };
    async _renderHTML() { return panel.searchInWindow ? panel.searchContent : panel.browseContent; }
    /**
     * @param {unknown} content
     * @param {HTMLElement} host
     */
    _replaceHTML(content, host) { host.replaceChildren(/** @type {Node} */ (content)); }
    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderContext>} context
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions>} options
     * @returns {Promise<void>}
     */
    async _onRender(context, options) {
      const parent = super._onRender(context, options);
      this.element.setAttribute('role', 'dialog');
      this.element.setAttribute('aria-label', t(panel.searchInWindow ? 'Panel.Label' : 'Browse.Title'));
      panel.updateLayoutControls();
      if (options.isFirstRender) {
        if (panel.searchInWindow) {
          if (!panel.session.page || panel.renderedQuery !== panel.input.value) panel.refresh();
          else if (!panel.session.catalog || panel.session.catalog.index !== panel.index.identity) panel.refresh(true);
          panel.index.scheduleInitialIndex();
          panel.input.focus();
        } else panel.filterControls.scheme.focus();
      }
      await parent;
    }
    /**
     * @override
     * @param {foundry.applications.api.ApplicationV2.Position} position
     */
    _onPosition(position) {
      super._onPosition(position);
      // Save as geometry changes, not only on close: reload can happen while open.
      this.rememberPosition(position);
    }
    /** @param {unknown} position */
    rememberPosition(position) {
      const next = normalizeBrowsePosition(position);
      if (Object.keys(next).length !== 4 || JSON.stringify(next) === JSON.stringify(panel.browsePosition)) return;
      panel.browsePosition = next;
      void panel.save('browsePosition', next);
    }
    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions> & { restoreFocus?: boolean }} options
     */
    _onClose(options) {
      super._onClose(options);
      this.rememberPosition(this.position);
      panel.updateLayoutControls();
      if (panel.searchInWindow) void panel.save('query', panel.input.value);
      const sidebarExpanded = typeof ui !== "undefined" ? ui?.sidebar?.expanded : undefined;
      if (!panel.destroyed && (panel.visible && (panel.sidebarHost.app.isPopout || sidebarExpanded)) && options.restoreFocus !== false) (panel.searchInWindow ? panel.searchWindowButton : panel.browseButton).focus();
    }
  }
  return /** @type {BrowseWindowInstance} */ (/** @type {unknown} */ (new BrowseWindow({ id: `${panel.idPrefix}-browse`, window: { title: t('Browse.Title') } })));
}
