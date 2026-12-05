// @ts-check

const setting = "rulesDisplay";

/** @param {any} game @param {string} moduleId */
export function registerRulesDisplay(game, moduleId) {
  if (game.system.id !== "dnd5e") return;
  game.settings.register(moduleId, setting, {
    name: "SLOWINSERT.Rules.Name", hint: "SLOWINSERT.Rules.Hint",
    scope: "client", config: true, type: String, default: "5r",
    choices: { system: "SLOWINSERT.Rules.System", "5e": "SLOWINSERT.Rules.Legacy", "5r": "SLOWINSERT.Rules.Revised" }
  });
}

/** Seed a new filter state only. Never restrict the index or reset a saved choice.
 * @param {any} game @param {string} moduleId */
export function initialHideRevised(game, moduleId) {
  if (game.system.id !== "dnd5e") return false;
  const mode = game.settings.get(moduleId, setting);
  return mode === "5e" || (mode === "system" && game.settings.get("dnd5e", "rulesVersion") === "legacy");
}
