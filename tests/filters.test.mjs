import test from "node:test";
import assert from "node:assert/strict";
import { SCHEMES, FILTER_INDEX_FIELDS, ACTOR_FILTER_INDEX_FIELDS, activeFilters, buildFilterOptions, filterItemData, isSupportedResult, matchesFilters, normalizeFilters, parseCR, resetProfile, setGroup, setScheme } from "../module/scripts/filters.mjs";
import { spellClasses } from "../module/scripts/reference.mjs";

const spell = (system = {}, extra = {}) => ({ documentType: "Item", subType: "spell", uuid: "Item.test", name: "Test", system, ...extra });
const monster = (system = {}) => ({ documentType: "Actor", subType: "npc", uuid: "Actor.test", name: "Test", system });
const state = (scheme, group, selected) => group ? setGroup(setScheme(normalizeFilters(), scheme), group, selected) : setScheme(normalizeFilters(), scheme);
const match = (item, filters) => matchesFilters(filterItemData(item), filters);

test("three schemes follow the local quick-reference group order", () => {
  assert.deepEqual(SCHEMES.spells.groups, ["casting", "level", "school", "classes", "source", "special", "mundane"]);
  assert.deepEqual(SCHEMES.magic.groups, ["rarity", "category", "attunement", "source"]);
  assert.deepEqual(SCHEMES.monsters.groups, ["cr", "legendary", "size", "creatureType", "source"]);
});
test("current filter schema sanitizes malformed input", () => {
  assert.deepEqual(normalizeFilters(null), normalizeFilters());
  const result = normalizeFilters({ version: 4, scheme: "__proto__", profiles: { spells: { level: ["0", "0", null] } } });
  assert.equal(result.scheme, "all");
  assert.deepEqual(result.profiles.spells.level, ["0"]);
});
test("normal groups default to all, while Clear means zero matches", () => {
  assert.equal(match(spell(), state("spells")), true);
  assert.equal(match(spell(), state("spells", "level", [])), false);
  assert.equal(match(spell({ level: 3 }), state("spells", "level", null)), true);
});
test("scheme changes preserve separate selections; reset only affects the current scheme", () => {
  const original = state("spells", "level", ["3"]);
  let next = setScheme(original, "magic");
  next = setGroup(next, "rarity", ["rare"]);
  next = resetProfile(next);
  assert.equal(next.profiles.magic.rarity, null);
  assert.deepEqual(setScheme(next, "spells").profiles.spells.level, ["3"]);
  assert.deepEqual(original.profiles.spells.level, ["3"]);
  assert.equal(activeFilters(original).length, 1);
});
test("checkbox choices OR within groups, AND across groups", () => {
  const filters = setGroup(state("spells", "level", ["0", "3"]), "school", ["evo"]);
  assert.equal(match(spell({ level: 0, school: "evo" }), filters), true);
  assert.equal(match(spell({ level: 3, school: "evo" }), filters), true);
  assert.equal(match(spell({ level: 3, school: "abj" }), filters), false);
  assert.equal(match(spell({ level: 2, school: "evo" }), filters), false);
});
test("missing level is unknown, not a cantrip", () => {
  for (const level of [undefined, null, "", "bad", -1, 10]) {
    assert.equal(match(spell({ level }), state("spells", "level", ["0"])), false);
    assert.equal(match(spell({ level }), state("spells", "level", ["unknown"])), true);
  }
  assert.equal(match(spell({ level: "0" }), state("spells", "level", ["0"])), true);
});
test("casting time follows action/bonus/reaction/other and preserves unknown", () => {
  assert.equal(match(spell({ activation: { type: "minute" } }), state("spells", "casting", ["other"])), true);
  assert.equal(match(spell({}), state("spells", "casting", ["other"])), false);
});
test("special and mundane requirements are explicit, including conflicting selections", () => {
  const data = spell({ properties: new Set(["ritual", "vocal"]) });
  let filters = state("spells", "special", ["ritual", "vocal"]);
  assert.equal(match(data, filters), true);
  filters = setGroup(filters, "mundane", ["concentration"]);
  assert.equal(match(data, filters), true);
  filters = setGroup(filters, "mundane", ["ritual"]);
  assert.equal(match(data, filters), false);
  assert.equal(match(spell(), state("spells", "mundane", ["concentration"])), false);
});
test("costly/consumed material uses known fields, not invented negatives", () => {
  const yes = state("spells", "special", ["costly"]);
  const no = state("spells", "mundane", ["costly"]);
  assert.equal(match(spell({ properties: ["material"], materials: { cost: 100, consumed: false } }), yes), true);
  assert.equal(match(spell({ properties: ["material"], materials: { cost: 0, consumed: true } }), yes), true);
  assert.equal(match(spell({ properties: ["material"], materials: { cost: 0, consumed: false } }), no), true);
  assert.equal(match(spell({ properties: ["material"] }), no), false);
  assert.equal(match(spell({ properties: [] }), no), true);
});
test("source filtering distinguishes editions and canonicalizes abbreviation aliases", () => {
  const filters = state("spells", "source", ["book:phb14"]);
  assert.equal(match(spell({ source: { book: "PHB", rules: "2014" } }), filters), true);
  assert.equal(match(spell({ source: { book: "PHB 2024" } }), filters), false);
});
test("system-list membership is keyed by the exact UUID even when the table cannot identify the spell", () => {
  const item = spell({ source: { book: "PHB 2024" }, identifier: "fireball" }, { name: "自制法术", uuid: "Compendium.system.spells.known" });
  const lists = [{metadata:{type:"class", identifier:"wizard"}}, {metadata:{type:"subclass",identifier:"fiend"}}];
  const registry = {forSpell: uuid => uuid === "Compendium.system.spells.Item.known" ? lists : []};
  const env = {spellClasses: uuid => spellClasses(uuid, registry)};
  assert.deepEqual(filterItemData(item, env).values.classes, ["wizard"]);
  assert.deepEqual(filterItemData({...item, uuid:"Item.homebrew"}, env).values.classes, ["unknown"]);
  assert.deepEqual(filterItemData(item).values.classes, ["unknown"]);
  assert.deepEqual(spellClasses(item.uuid, undefined), []);
  assert.deepEqual(spellClasses(item.uuid, {forSpell:()=>[{}, {metadata:{type:'class'}}]}), []);
});
test("magic-item categories and attunement respect actual metadata", () => {
  const wand = spell({ rarity: "rare", type: { value: "wand" }, attunement: "required" }, { subType: "equipment" });
  const filters = setGroup(state("magic", "category", ["wand"]), "attunement", ["yes"]);
  assert.equal(match(wand, filters), true);
  assert.equal(match({ ...wand, system: { ...wand.system, attunement: "optional" } }, state("magic", "attunement", ["special"])), true);
  assert.equal(match(spell({}, { subType: "weapon" }), state("magic")), false);
  assert.equal(match(spell({ rarity: "rare" }), state("magic")), false);
});
test("a Chinese display and matching identifier cannot supply absent magic item fields", () => {
  const system = { source: { book: "EGW" }, identifier:"acheron-blade", properties:["mgc"] };
  const item = spell(system, { subType:"equipment", name:"冥河之剑" });
  const data = filterItemData(item);
  for (const id of ["category","rarity","attunement"]) assert.deepEqual(data.values[id], ["unknown"]);
  assert.equal(matchesFilters(data, state("magic","category",["unknown"])), true);
  const known = {...item, system:{...system,type:{value:"wand"},rarity:"rare",attunement:"required"}};
  const {options} = buildFilterOptions([{item}, {item:known}]);
  for (const [id,value] of [["category","wand"],["rarity","rare"],["attunement","yes"]]) {
    assert.equal(options.magic[id].find(o=>o.value===value).count,1);
    assert.equal(options.magic[id].find(o=>o.value==="unknown").count,1);
  }
});
test("NPC-only monster scheme never includes player characters or items", () => {
  assert.equal(match(monster(), state("monsters")), true);
  assert.equal(match({ ...monster(), subType: "character" }, state("monsters")), false);
  assert.equal(match(spell(), state("monsters")), false);
  assert.equal(match(monster(), state("items")), false);
  assert.equal(isSupportedResult({ item: { ...monster(), subType: "character" } }), false);
});
test("an unset scheme includes Items and NPCs with missing fields; a saved Item-only view stays Item-only", () => {
  const initial = normalizeFilters();
  for (const row of [monster(),spell(),spell({}, {subType:undefined})]) assert.equal(match(row,initial),true);
  assert.equal(match({...monster(),subType:"character"},initial),false);
  const saved = normalizeFilters({version:4,scheme:"items"});
  assert.equal(saved.scheme,"items"); assert.equal(match(monster(),saved),false);
  const {options} = buildFilterOptions([monster(),spell(),spell({}, {subType:undefined})].map(item=>({item})));
  assert.deepEqual(new Map(options.all.type.map(o=>[o.value,o.count])),new Map([["npc",1],["spell",1],["unknown",1]]));
});
test("CR range compares fractions numerically and includes both boundaries", () => {
  const filters = state("monsters", "cr", { min: 0.125, max: 0.5 });
  assert.equal(parseCR("1/8"), 0.125);
  for (const cr of [0.125, "1/4", 0.5]) assert.equal(match(monster({ details: { cr } }), filters), true);
  for (const cr of [0, 1, null, undefined]) assert.equal(match(monster({ details: { cr } }), filters), false);
  assert.equal(match(monster(), state("monsters")), true);
  assert.deepEqual(state("monsters", "cr", { min: 10, max: 2 }).profiles.monsters.cr, { min: 2, max: 10 });
});
test("monster size, creature type and legendary actions combine correctly", () => {
  const dragon = monster({ details: { cr: 20, type: { value: "dragon" } }, traits: { size: "grg" }, resources: { legact: { max: 3 } } });
  let filters = state("monsters", "legendary", ["yes"]);
  filters = setGroup(filters, "size", ["grg"]);
  filters = setGroup(filters, "creatureType", ["dragon"]);
  assert.equal(match(dragon, filters), true);
  assert.equal(match(monster(), state("monsters", "legendary", ["no"])), false);
  assert.equal(match(monster({ resources: { legact: { max: 0 } } }), state("monsters", "legendary", ["no"])), true);
});
test("catalogs use the full permitted index and keep source lists scheme-specific", () => {
  const a = spell({ level: 0 }, { package: "a.spells", packageName: "Spells" });
  const b = spell({ level: 3, source: { book: "TCoE" } });
  const npc = monster({ source: { book: "MM 2025" } });
  const results = [...Array.from({ length: 120 }, () => ({ item: a })), { item: b }, { item: npc }];
  const { options, dataCache } = buildFilterOptions(results);
  assert.ok(options.spells.source.some(x => x.value === "book:tce"));
  assert.ok(!options.spells.source.some(x => x.value === "book:mm25"));
  assert.ok(options.monsters.source.some(x => x.value === "book:mm25"));
  assert.equal(options.spells.source.find(x => x.value === "review:unknown").count, 120);
  assert.equal(dataCache.get(npc).monster, true);
});
test("untrusted names and type labels remain text, never prototype properties", () => {
  const item = spell({ source: { book: '<img onerror="bad()">' } }, { subType: "constructor" });
  const { options } = buildFilterOptions([{ item }]);
  assert.equal(options.items.type[0].label, "constructor");
  assert.equal(options.items.source[0].value, "review:unknown");
  assert.ok(filterItemData(item).source.raw.some(entry => entry.value === '<img onerror="bad()">'));
});
test("index extensions are metadata only and include NPC fields", () => {
  assert.ok(FILTER_INDEX_FIELDS.includes("system.materials.cost"));
  assert.ok(ACTOR_FILTER_INDEX_FIELDS.includes("system.details.cr"));
  assert.ok([...FILTER_INDEX_FIELDS, ...ACTOR_FILTER_INDEX_FIELDS].every(field => !/description|items|activities/.test(field)));
});

test("external content can be excluded by source type, independent of display text", () => {
  const native = spell({source:{book:"PHB 2024"}}, {name:"外部 example"});
  const external = spell({}, {uuid:"@spell[Fireball|xphb]",source:"XPHB"});
  const on=normalizeFilters(),off=normalizeFilters({...on,includeExternal:false});
  assert.equal(on.includeExternal,true);
  assert.deepEqual(activeFilters(off).map(f=>f.group),["hideExternal"]);
  assert.equal(match(native,off),true);
  assert.equal(match(external,off),false);
  assert.equal(match(external,on),true);
  assert.equal(match(external,setGroup(on,"source",["book:phb14"])),false);
  assert.equal(match(external,setGroup(on,"source",["book:phb24"])),true);
});
test("external preference persists across schemes and profile resets without changing book selections", () => {
  const old=setGroup(normalizeFilters(),"source",["book:phb24"]);
  assert.equal(normalizeFilters(old).includeExternal,true);
  const on=normalizeFilters({...old,includeExternal:true});
  assert.deepEqual(on.profiles,old.profiles);
  assert.equal(normalizeFilters(JSON.parse(JSON.stringify(on))).includeExternal,true);
  assert.equal(setScheme(on,"monsters").includeExternal,true);
  assert.equal(resetProfile(on).includeExternal,true);
  assert.equal(normalizeFilters({...on,includeExternal:"true"}).includeExternal,true);
  assert.equal(normalizeFilters({...on,includeExternal:false}).includeExternal,false);
});

test("unknown CR can be selected alone or with a numeric range and is counted independently", () => {
  const rows = [monster(), monster({details:{cr:0}}), monster({details:{cr:"1/2"}})].map(item => ({item}));
  const options = buildFilterOptions(rows).options.monsters.cr;
  assert.deepEqual(options.map(o=>[o.value,o.count]), [["unknown",1],["0",1],["0.5",1]]);
  const matching = range => rows.filter(r => match(r.item,state("monsters","cr",range))).map(r=>r.item.system.details?.cr);
  assert.deepEqual(matching({unknown:true}),[undefined]);
  assert.deepEqual(matching({min:0,max:0}),[0]);
  assert.deepEqual(matching({min:0,max:0,unknown:true}),[undefined,0]);
  assert.equal(activeFilters(state("monsters","cr",{unknown:true}))[0].group,"cr");
});
test("missing spell fields have counted options and are not negative property evidence", () => {
  const empty=spell(), full=spell({level:0,school:"abj",properties:[]});
  const {options}=buildFilterOptions([{item:empty},{item:full}]);
  for(const group of ["level","school","special","mundane"]) {
    assert.equal(options.spells[group].find(o=>o.value==="unknown").count,1);
    assert.equal(match(empty,state("spells",group,["unknown"])),true);
    assert.equal(match(full,state("spells",group,["unknown"])),false);
  }
});
test("sparse QI results reuse catalog evidence for the same member, but conflicts never become a known generation", () => {
  const item = spell(), known = spell({level:0,school:"abj",source:{rules:"2024",book:"PHB 2024"}});
  const source = filterItemData(known).source;
  const member={rules:"2024",warning:null,evidence:{source,level:0,school:"abj"}};
  const data=filterItemData(item,{},member);
  assert.deepEqual([data.values.level,data.values.school,data.sourceKey],[["0"],["abj"],"book:phb24"]);
  const filters={...state("spells"),hideRevised:true};
  assert.equal(matchesFilters(data,filters),false);
  assert.equal(matchesFilters(filterItemData(item,{}, {...member,warning:"edition"}),filters),true);
  assert.equal(matchesFilters(filterItemData(item,{}, {...member,warning:"excluded",evidence:{...member.evidence,identityWarning:"edition"}}),filters),true);
  assert.deepEqual(filterItemData(item).values.level,["unknown"]);
});
