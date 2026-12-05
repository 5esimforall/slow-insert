import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowseSession } from '../module/scripts/browse-session.mjs';
import { calculateGrouping, buildGroupingCatalog } from '../../truesight/module/scripts/catalog/identity.mjs';
import {normalizeGrouping} from '../module/scripts/grouping.mjs';
import { normalizeFilters, setGroup, setScheme } from '../module/scripts/filters.mjs';
import { normalizeSorting } from '../module/scripts/sorting.mjs';
import { spell, groupingFixture } from './grouping-fixture.mjs';

function fixture(rows = groupingFixture().rows) {
  const calls = [], catalogs = [];
  const index = {
    identity: {}, rows, filterConfig: {},
    sourceEnvironment: publicationProviders => ({ publicationProviders, lang: 'en' }),
    search(query, accept) {
      calls.push(query);
      return this.rows.filter(row => row.item.name.toLowerCase().includes(query.toLowerCase())).filter(accept);
    }
  };
  const options = { query: '', filters: setScheme(normalizeFilters(), 'spells'), sorting: normalizeSorting(),
    grouping: normalizeGrouping(), snapshot: calculateGrouping(rows, {}, normalizeGrouping(), { includeRisk: true }) };
  const session = new BrowseSession(index, {onCatalog: catalog => catalogs.push(catalog),
    groupingCatalog: current => buildGroupingCatalog(current, {}, options.snapshot)});
  return { session, index, calls, catalogs, options };
}

test('session filters members before representative selection and keeps the original payload', () => {
  const f = fixture();
  const preferred = f.index.rows[0].item;
  const key = f.options.snapshot.records[preferred.uuid].key;
  f.options.grouping.pins[key] = preferred.uuid;
  // Obtain the stable key from the same source catalog used by controls.
  const catalog = f.session.ensureCatalog();
  const sourceKey = catalog.dataCache.get(f.index.rows[1].item).values.source[0];
  f.options.filters = setGroup(f.options.filters, 'source', [sourceKey]);
  const page = f.session.search(f.options);
  assert.equal(page.groups.length, 1);
  assert.equal(page.rawCount, 1);
  assert.equal(page.groups[0].representative.result.item, f.index.rows[1].item);
  assert.notEqual(page.groups[0].representative.uuid, preferred.uuid);
  assert.deepEqual(page.groups[0].members.map(e => e.uuid), [f.index.rows[1].item.uuid]);
});

test('the removable rules condition counts distinct query / facet matches, including zero results, without rebuilding', () => {
  const f = fixture();
  f.options.filters.hideRevised = true;
  const full = f.session.ensureCatalog();
  const run = (changes={}) => f.session.search({...f.options, ...changes});
  let page = run();
  assert.ok(page.groups.every(group => group.rules !== '2024'));
  assert.equal(full.dataCache.has(f.index.rows[2].item),true);
  assert.deepEqual([page.rawCount,page.revisedExcluded],[4,2]);
  assert.equal(page.facetCounts.get("level").get("4"),4);
  assert.equal(run({query:'Conjure'}).revisedExcluded,0);
  const bySource = setGroup(f.options.filters,"source",["book:phb24"]);
  page = run({filters:bySource});
  assert.deepEqual([page.rawCount,page.revisedExcluded],[0,1]);
  page = run({filters:{...bySource,hideRevised:false}});
  assert.deepEqual([page.rawCount,page.revisedExcluded],[1,null]);
  assert.equal(page.groups[0].representative.result.item,f.index.rows[2].item);
  assert.equal(f.session.catalog,full);
  assert.equal(run({filters:{...f.options.filters,hideRevised:false}}).rawCount,6);
});
test('unknown and conflicting generations survive hiding 2024; counts exclude revoked and out-of-scope hits', () => {
  const rows=[spell('known',{system:{source:{book:"PHB 2024"}}}),spell('unknown',{system:{source:{}}}),
    spell('conflict',{system:{source:{book:"PHB 2014",rules:"2024"}}}),spell('private',{system:{source:{rules:"2024"}}}),
    spell('pc',{documentType:"Actor",subType:"character",system:{source:{rules:"2024"}}})];
  const f=fixture(rows);
  f.session.groupingCatalog=current=>buildGroupingCatalog(current.filter(r=>r!==rows[3]),{});
  const page=f.session.search({...f.options,filters:{...f.options.filters,hideRevised:true}});
  assert.deepEqual(page.groups.map(g=>g.representative.result.item.uuid).sort(),[rows[1].item.uuid,rows[2].item.uuid].sort());
  assert.equal(page.revisedExcluded,1);
});

test('session invalidation rebuilds metadata without silently recalculating applied membership', () => {
  const f = fixture();
  f.session.search(f.options);
  const first = f.session.catalog;
  f.session.search({ ...f.options, query: 'Example' });
  assert.equal(f.session.catalog, first);
  assert.equal(f.catalogs.length, 1);
  const added = spell('added');
  f.index.rows = [...f.index.rows, added];
  f.index.identity = {};
  let page = f.session.search(f.options);
  assert.equal(f.catalogs.length, 2);
  assert.equal(f.session.catalog.grouping.entries.get(added.item.uuid).key, null);
  assert.ok(page.groups.some(group => group.key === added.item.uuid));
  f.session.invalidate();
  page = f.session.search(f.options);
  assert.equal(f.catalogs.length, 3);
  assert.equal(page.rawCount, 7);
});

test('pinning a translated member changes only its own group representative, not cross-group relevance', () => {
  const english = spell('a', { name: 'First Spell', system: { identifier: 'first-spell' } });
  const original = spell('b');
  const translated = spell('c', { name: '示例法术 Example Spell' });
  const standalone = spell('d', { name: '其他法术 Other Spell', system: { identifier: 'other-spell' } });
  const f = fixture([english, original, standalone, translated]);
  const key = f.options.snapshot.records[translated.item.uuid].key;
  const unpinned = f.session.search({ ...f.options, query: 'Spell' });
  assert.deepEqual(unpinned.groups.map(g => g.representative.result.item), [english.item, original.item, standalone.item]);
  const grouped = f.session.search({
    ...f.options,
    query: 'Spell',
    grouping: normalizeGrouping({ version: 2, pins: { [key]: translated.item.uuid } }),
  });
  assert.deepEqual(grouped.groups.map(g => g.representative.result.item), [english.item, translated.item, standalone.item]);
  assert.equal(grouped.rawCount, 4);
  const copies = f.session.search({ ...f.options, query: 'Spell', grouping: { ...f.options.grouping, enabled: false } });
  assert.deepEqual(copies.groups.map(g => g.representative.result.item), [english.item, original.item, standalone.item, translated.item]);
});

test('session sorts the complete result set before batching and preserves or resets page size explicitly', () => {
  const rows = Array.from({ length: 245 }, (_, n) => spell(String(n), { name: `Spell ${244 - n}`,
    system: { identifier: `spell-${n}`, level: n % 10 } }));
  const f = fixture(rows);
  f.options.sorting.profiles.spells = { mode: 'manual', keys: [{ field: 'level', direction: 'desc' }], nameOrder: 'local' };
  let page = f.session.search(f.options);
  assert.equal(page.groups.length, 245);
  assert.equal(page.shown, 100);
  assert.equal(page.groups[0].representative.result.item.system.level, 9);
  assert.equal(page.groups.at(-1).representative.result.item.system.level, 0);
  assert.equal(f.session.nextPage({ visible: true, query: '', scheme: 'spells' }).groups.length, 100);
  page = f.session.search({ ...f.options, preservePage: true });
  assert.equal(page.shown, 200);
  page = f.session.search(f.options);
  assert.equal(page.shown, 100);
  f.session.clear();
  assert.equal(f.session.page, null);
  assert.ok(f.session.catalog);
});

test('alias completion and all-copies presentation keep the same eligible members without document reads', () => {
  const f = fixture();
  for (const { item } of f.index.rows) item.show = () => assert.fail('search must not open a document');
  f.options.query = '例示';
  const grouped = f.session.search(f.options);
  assert.equal(grouped.groups.length, 1);
  const members = grouped.groups[0].members.map(e => e.uuid).sort();
  const copies = f.session.search({ ...f.options, grouping: { ...f.options.grouping, enabled: false } });
  assert.equal(copies.groups.length, 2);
  assert.deepEqual(copies.groups.map(g => g.representative.uuid).sort(), members);
  const empty = f.session.search({ ...f.options, filters: setGroup(f.options.filters, 'level', []) });
  assert.equal(empty.groups.length, 0);
  assert.equal(empty.shown, 0);
  assert.equal(empty.rawCount, 0);
});


test('diagnostic disclosure partitions after filtering and sorting without losing or changing entries', () => {
  const rows = Array.from({ length: 302 }, (_, n) => spell(String(n), {
    name: `${n % 2 ? 'Diagnostic' : 'Clean'} ${n}`, system: { identifier: n % 2 ? '' : `spell-${n}`, level: n % 10 }
  }));
  const f = fixture(rows);
  f.options.sorting.profiles.spells = { mode: 'manual', keys: [{ field: 'level', direction: 'desc' }], nameOrder: 'local' };
  const baseline = f.session.search(f.options);
  const expectedDiagnostic = baseline.groups.filter(group => group.members.some(entry => entry.warning));
  const expectedRegular = baseline.groups.filter(group => !group.members.some(entry => entry.warning));
  assert.equal(expectedDiagnostic.length, 151);
  assert.equal(expectedRegular.length, 151);
  const keys = groups => groups.map(group => group.key);
  let page = f.session.search({ ...f.options, collapseDiagnostics: true });
  assert.deepEqual(keys(page.groups), keys(expectedRegular));
  assert.deepEqual(keys(page.diagnosticGroups), keys(expectedDiagnostic));
  assert.equal(page.rawCount, baseline.rawCount);
  assert.equal(page.shown, 100);
  assert.equal(page.diagnosticPageSize, 100);
  assert.equal(page.diagnosticsExpanded, false);
  const next = { visible: true, query: '', scheme: 'spells' };
  assert.equal(f.session.nextPage(next).groups.length, 51);
  assert.equal(f.session.nextPage(next), null, 'collapsed rows must not be loaded by scrolling');
  page = f.session.search({ ...f.options, collapseDiagnostics: true, diagnosticsExpanded: true, preservePage: true });
  assert.equal(page.shown, 151);
  const diagnosticPage = f.session.nextPage(next);
  assert.equal(diagnosticPage.diagnostic, true);
  assert.deepEqual(keys(diagnosticPage.groups), keys(expectedDiagnostic.slice(100)));
  assert.equal(f.session.nextPage(next), null);
  page = f.session.search({ ...f.options, collapseDiagnostics: true, query: 'Diagnostic' });
  assert.equal(page.groups.length, 0);
  assert.equal(page.diagnosticGroups.length, 151);
  assert.equal(page.rawCount, 151);
  assert.equal(page.diagnosticsExpanded, false);
  page = f.session.search({ ...f.options, collapseDiagnostics: true, query: 'absent' });
  assert.equal(page.groups.length + page.diagnosticGroups.length, 0);
  page = f.session.search(f.options);
  assert.deepEqual(keys(page.groups), keys(baseline.groups), 'disabling restores the exact original order');
  assert.equal(page.diagnosticGroups.length, 0);
  for (const group of page.groups) assert.ok(rows.some(row => row.item === group.representative.result.item));
});

test('diagnostics keep a mixed group intact while a risk marker alone stays in the regular list', () => {
  const f = fixture();
  const source = f.session.groupingCatalog;
  f.session.groupingCatalog = rows => {
    const catalog = source(rows);
    catalog.entries.get(rows[1].item.uuid).warning = 'excluded';
    return catalog;
  };
  const page = f.session.search({ ...f.options, collapseDiagnostics: true });
  assert.equal(page.diagnosticGroups.length, 1);
  assert.equal(page.diagnosticGroups[0].members.length, 2);
  assert.equal(page.diagnosticGroups[0].representative.result.item, f.index.rows[0].item);
  assert.ok(page.groups.some(group => group.members.some(entry => entry.risk)));
  const copies = f.session.search({ ...f.options, collapseDiagnostics: true, grouping: { ...f.options.grouping, enabled: false } });
  assert.equal(copies.diagnosticGroups.length, 1);
  assert.deepEqual(copies.diagnosticGroups[0].members.map(entry => entry.uuid), [f.index.rows[1].item.uuid]);
  assert.equal(copies.rawCount, page.rawCount);
});

test('monsters without compendiumSource stay out of collapsed diagnostics while genuine source conflicts collapse', () => {
  const npc = (uuid, name, patch = {}) => ({
    item: {
      uuid, package: uuid.startsWith('Compendium.') ? uuid.split('.').slice(1, 3).join('.') : '',
      documentType: 'Actor', subType: 'npc', name,
      system: { details: { cr: 1, type: { value: 'humanoid' } }, traits: { size: 'med' }, source: { rules: '2014' }, ...patch.system },
      _stats: patch._stats ?? {}
    }
  });
  const source = 'Compendium.dnd5e.monsters.Actor.goblin';
  const rows = [
    npc(source, 'Goblin'),
    npc('Compendium.custom.monsters.Actor.goblinCopy', '哥布林 Goblin', { _stats: { compendiumSource: source } }),
    npc('Compendium.dnd5e.monsters.Actor.ogre', 'Ogre'),
    npc('Actor.worldNpc', 'World Bandit'),
    npc('Compendium.dnd5e_classpack.monsterspack.Actor.conflict', 'Broken NPC', {
      system: { source: { rules: '2014', book: 'PHB 2024' } }
    })
  ];
  const env = { system: { id: 'dnd5e' }, packs: new Map(), modules: new Map() };
  const snapshot = calculateGrouping(rows, env);
  const f = fixture(rows);
  f.options.filters = setScheme(normalizeFilters(), 'monsters');
  f.session.groupingCatalog = current => buildGroupingCatalog(current, env, snapshot);
  const page = f.session.search({ ...f.options, collapseDiagnostics: true });
  assert.equal(page.groups.length, 3);
  assert.equal(page.diagnosticGroups.length, 1);
  assert.equal(page.diagnosticGroups[0].members[0].uuid, 'Compendium.dnd5e_classpack.monsterspack.Actor.conflict');
});
