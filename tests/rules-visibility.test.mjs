import test from "node:test";
import assert from "node:assert/strict";
import { initialHideRevised, registerRulesDisplay } from "../module/scripts/rules-visibility.mjs";
import { normalizeFilters, activeFilters } from "../module/scripts/filters.mjs";

const id = "slow-insert";
function gameFor(mode, rules, system = "dnd5e") {
  return { system: { id: system }, settings: { get(namespace, key) {
    if (namespace === id && key === "rulesDisplay") return mode;
    if (namespace === "dnd5e" && key === "rulesVersion") return rules;
    assert.fail(key);
  } } };
}
test("rules display registers a client preference on dnd5e and leaves other systems alone", () => {
  const calls = [];
  for (const system of ["dnd5e", "other"])
    registerRulesDisplay({system:{id:system}, settings:{register:(...args)=>calls.push(args)}}, id);
  assert.equal(calls.length, 1);
  const [namespace,key,config] = calls[0];
  assert.deepEqual([namespace,key,config.scope,config.config,config.default],[id,"rulesDisplay","client",true,"5r"]);
  assert.deepEqual(Object.keys(config.choices),["system","5e","5r"]);
});
test("world legacy and modern resolve independently of explicit overrides", () => {
  for (const world of ["legacy","modern"]) for (const mode of ["system","5e","5r"])
    assert.equal(initialHideRevised(gameFor(mode, world),id),mode === "5e" || (mode === "system" && world === "legacy"));
  assert.equal(initialHideRevised(gameFor("5e","legacy","other"),id),false);
});
test("settings seed the visible condition but never override a saved removal", () => {
  const seed = initialHideRevised(gameFor("system","legacy"),id);
  const initial = normalizeFilters({},seed);
  assert.deepEqual(activeFilters(initial).map(c => c.group), ["hideRevised"]);
  assert.deepEqual(activeFilters(normalizeFilters({...initial,hideRevised:false},seed)), []);
  assert.deepEqual(activeFilters(normalizeFilters({},initialHideRevised(gameFor("5r","legacy"),id))), []);
});
