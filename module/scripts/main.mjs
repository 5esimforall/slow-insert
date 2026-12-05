// @ts-check

import { preferenceSettingKey } from "./grouping-state.mjs";
import { registerSidebar, SIDEBAR_TAB } from "./sidebar.mjs";
import { t } from "./i18n.mjs";
import { MODULE_ID } from "./panel.mjs";
import { SOURCE_INDEX_FIELDS } from "./source.mjs";
import { FILTER_INDEX_FIELDS, ACTOR_FILTER_INDEX_FIELDS } from "./filters.mjs";
import { normalizeGrouping } from "./grouping.mjs";

import { registerRulesDisplay } from "./rules-visibility.mjs";

/** @type {import("./panel.mjs").SlowInsertPanel | null | undefined} */
let panel;

Hooks.once("init", () => {
  registerRulesDisplay(game, MODULE_ID);
  // Register before Quick Insert requests pack indexes. No full-pack loads.
  if (game.system?.id === "dnd5e") {
    const fields = CONFIG.Item.compendiumIndexFields;
    for (const field of [...SOURCE_INDEX_FIELDS, ...FILTER_INDEX_FIELDS]) if (!fields.includes(field)) fields.push(field);
    const actorFields = CONFIG.Actor.compendiumIndexFields;
    for (const field of [...SOURCE_INDEX_FIELDS, ...ACTOR_FILTER_INDEX_FIELDS]) if (!actorFields.includes(field)) actorFields.push(field);
  }
  if (game.settings) {
    game.settings.register(MODULE_ID, preferenceSettingKey(game.world, game.user?.id ?? game.userId), { scope: "client", config: false, type: Object, default: normalizeGrouping() });
    game.settings.register(MODULE_ID, "searchInWindow", { scope: "client", config: false, type: Boolean, default: false });
    game.settings.register(MODULE_ID, "query", { scope: "client", config: false, type: String, default: "" });
    game.settings.register(MODULE_ID, "filters", { scope: "client", config: false, type: Object, default: {} });
    game.settings.register(MODULE_ID, "sorting", { scope: "client", config: false, type: Object, default: {} });
    game.settings.register(MODULE_ID, "browsePosition", { scope: "client", config: false, type: Object, default: {} });
    game.settings.register(MODULE_ID, "filterExpansion", { scope: "client", config: false, type: Object, default: {} });
    game.settings.register(MODULE_ID, "collapseDiagnostics", { scope: "client", config: false,
      type: Boolean, default: false,
      onChange: value => Hooks.callAll("slowInsertDiagnosticsChanged", value === true)
    });
  }
  game.keybindings?.register(MODULE_ID, "toggle", {
    name: "SLOWINSERT.Toggle",
    hint: "SLOWINSERT.ToggleHint",
    // Foundry maps Control to Command on macOS, including the controls UI.
    editable: [{ key: "KeyF", modifiers: [/** @type {foundry.helpers.interaction.KeyboardManager.MODIFIER_KEYS} */ ("Control")] }],
    repeat: true, // Consume held keys without repeatedly exchanging the layout.
    onDown: ctx => {
      const popout = /** @type {InstanceType<CONFIG.UI[typeof SIDEBAR_TAB]> | undefined} */ (ui.sidebar?.popouts?.[SIDEBAR_TAB]);
      return (popout?.rendered ? popout.panel : panel)?.openOrSwap(ctx?.event) ?? false;
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
});

Hooks.once("setup", () => {
  if (game.modules?.get("quick-insert")?.active) registerSidebar();
});

Hooks.once("ready", async () => {
  if (!game.modules?.get("quick-insert")?.active || typeof QuickInsert === "undefined" || !QuickInsert?.search) {
    ui.notifications?.warn(t("DependencyWarning"));
    return;
  }
  // Respect Quick Insert's GM-only setting, including its decision not to index.
  if (!game.user?.isGM && game.settings?.get("quick-insert", "gmOnly")) return;

  const sidebar = ui[SIDEBAR_TAB];
  if (!sidebar) return;
  await sidebar.render({ force: true });
  panel = sidebar.panel;
  const activePanel = panel;
  if (!activePanel) return;
  game.modules.get(MODULE_ID).api = Object.freeze(/** @type {import("../../types/foundry.d.ts").SlowInsertApi} */ ({
    open: () => activePanel.open(), close: () => activePanel.close(), toggle: () => activePanel.toggle(),
    registerPublications: (providerId, records) => activePanel.registerPublications(providerId, records),
    unregisterPublications: providerId => activePanel.unregisterPublications(providerId)
  }));
});
