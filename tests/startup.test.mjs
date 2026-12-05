import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { dictionaries, language } from "./localization.mjs";

const truesightRequests = new Int32Array(new SharedArrayBuffer(4));
register("./truesight-import-probe.mjs", import.meta.url, { data: truesightRequests });
let client = 0;
const compatible = { apiVersion: 1, catalog: { apiVersion: 1 } };

// A fresh entry module per client. Foundry dispatches lifecycle listeners
// synchronously; it does not wait for an import in init or setup.
async function loadClient(t, truesight) {
  const listeners = new Map();
  const settings = [], bindings = [], warnings = [];
  const modules = new Map([["quick-insert", { active: true }], ["slow-insert", {}]]);
  if (truesight) modules.set("truesight", truesight);
  const globals = {
    Hooks: { once(name, fn) { listeners.set(name, [...(listeners.get(name) ?? []), fn]); } },
    game: { modules, system: { id: "dnd5e" }, world: { id: "world" }, userId: "user",
      settings: { register: (...args) => settings.push(args), get: () => false },
      keybindings: { register: (...args) => bindings.push(args) } },
    CONFIG: { ui: { sidebar: { TABS: { chat: {}, settings: {} } } },
      Item: { compendiumIndexFields: [] }, Actor: { compendiumIndexFields: [] } },
    CONST: { KEYBINDING_PRECEDENCE: { NORMAL: 1 } },
    foundry: { applications: { sidebar: { AbstractSidebarTab: class {} } } },
    QuickInsert: { search() {} }, ui: {}
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  t.after(() => Object.assign(globalThis, previous));
  await import(`../module/scripts/main.mjs?client=${++client}`);
  assert.deepEqual([...listeners.keys()], ["init"]);
  return {
    listeners, settings, bindings, warnings,
    fire(name) {
      const callbacks = listeners.get(name) ?? [];
      listeners.delete(name);
      return callbacks.map(fn => fn());
    },
    login(lang, isGM) {
      game.user = { id: game.userId, isGM };
      game.i18n = language(lang);
      ui.notifications = { warn: text => warnings.push(text) };
    }
  };
}

for (const [scenario, truesight, reason] of [
  ["not installed", undefined, "Missing"],
  ["installed but inactive", { active: false, api: compatible }, "Inactive"],
  ["incompatible public API", { active: true, api: { ...compatible, apiVersion: 2 } }, "Incompatible"],
  ["incompatible catalog API", { active: true, api: { ...compatible, catalog: { apiVersion: 2 } } }, "Incompatible"],
  ["no published API after init", { active: true }, "Incompatible"]
]) {
  for (const [lang, role] of [["cn", "GM"], ["cn", "Player"], ["en", "GM"], ["en", "Player"]]) {
    test(`Truesight ${scenario}: no runtime and one localized notice (${lang}, ${role})`, async t => {
      const host = await loadClient(t, truesight);
      host.fire("init");
      host.fire("i18nInit");
      assert.deepEqual([...host.listeners.keys()], ["ready"]);
      host.fire("setup");
      host.login(lang, role === "GM");
      await Promise.all(host.fire("ready"));
      for (const hook of ["init", "i18nInit", "setup", "ready"]) host.fire(hook);

      const expected = dictionaries[lang][`SLOWINSERT.Truesight.${reason}.${role}`];
      assert.ok(expected?.includes("Slow Insert") && expected.includes("Truesight"));
      assert.equal(/模块管理|Manage Modules/.test(expected), role === "GM");
      assert.deepEqual(host.warnings, [expected]);
      assert.equal(Atomics.load(truesightRequests, 0), 0, "must not request Truesight files");
      assert.deepEqual(Object.keys(CONFIG.ui.sidebar.TABS), ["chat", "settings"]);
      assert.equal(CONFIG.ui.slowinsert, undefined);
      assert.equal(game.modules.get("slow-insert").api, undefined);
      assert.deepEqual(host.bindings, []);
      assert.deepEqual(host.settings, []);
      assert.deepEqual(CONFIG.Item.compendiumIndexFields, []);
      assert.deepEqual(CONFIG.Actor.compendiumIndexFields, []);
    });
  }
}

for (const publishesLater of [false, true]) {
  test(`compatible Truesight registers the sidebar synchronously (publishes ${publishesLater ? "after" : "before"} Slow Insert's init)`, async t => {
    const truesight = { active: true, api: publishesLater ? undefined : compatible };
    const host = await loadClient(t, truesight);
    host.fire("init");
    truesight.api = compatible;
    host.fire("i18nInit");
    assert.ok(host.settings.some(([, key]) => key === "rulesDisplay"));
    assert.deepEqual(host.bindings.map(([id, key]) => [id, key]), [["slow-insert", "toggle"]]);
    assert.ok(CONFIG.Item.compendiumIndexFields.includes("system.level"));
    assert.ok(CONFIG.Actor.compendiumIndexFields.includes("system.details.cr"));

    host.fire("setup");
    assert.deepEqual(Object.keys(CONFIG.ui.sidebar.TABS), ["chat", "slowinsert", "settings"]);
    assert.equal(CONFIG.ui.slowinsert.tabName, "slowinsert");
    host.login("en", true);
    let renders = 0;
    ui.slowinsert = { render() { renders++; }, panel: {} };
    await Promise.all(host.fire("ready"));
    assert.equal(renders, 1);
    assert.equal(typeof game.modules.get("slow-insert").api.open, "function");
    assert.deepEqual(host.warnings, []);
  });
}

test("index fields skip paths an earlier registration covers and keep the rest", async t => {
  const host = await loadClient(t, { active: true, api: compatible });
  CONFIG.Item.compendiumIndexFields.push("system.source", "system.type", "system.level");
  CONFIG.Actor.compendiumIndexFields.push("system.source.book");
  host.fire("init");
  const item = CONFIG.Item.compendiumIndexFields, actor = CONFIG.Actor.compendiumIndexFields;
  for (const fields of [item, actor]) assert.deepEqual(fields.filter(field => fields.some(other => field.startsWith(`${other}.`))), []);
  assert.deepEqual(item.slice(0, 3), ["system.source", "system.type", "system.level"]);
  assert.equal(item.filter(field => field === "system.level").length, 1);
  assert.ok(item.includes("system.attunement"));
  assert.deepEqual(actor.filter(field => field.startsWith("system.source.")),
    ["system.source.book", "system.source.rules", "system.source.custom", "system.source.page"]);
  assert.ok(actor.includes("system.details.cr"));
});
