import test from 'node:test';
import assert from 'node:assert/strict';
import {CatalogService} from '../../truesight/module/scripts/catalog/service.mjs';
import {connectCatalog} from '../../truesight/module/scripts/catalog/api.mjs';
import {loadGrouping, itemGroups} from '../../truesight/module/scripts/names/groups.mjs';
import {catalog, browseCatalog} from '../module/scripts/catalog-api.mjs';
import {groupSearchResults, normalizeGrouping} from '../module/scripts/grouping.mjs';
import {groupingFixture, spell} from './grouping-fixture.mjs';

test('both production consumers use the same public review, independent of search and preference state', async () => {
  const {rows,environment}=groupingFixture();
  const service=new CatalogService({index:()=>({status:'ready',results:rows}),environment:()=>environment,load:()=>null,save:async()=>{}});
  connectCatalog(service);
  await catalog.apply(catalog.preview({includeRisk:true}).id);
  const index=new Map([['fixture.spells',new Map(rows.map(({item})=>{
    const _id=item.uuid.split('.').at(-1);return [_id,{_id,name:item.name,type:'spell',system:item.system,originalName:item.originalName}];
  }))]]);
  const aliases=itemGroups(index,await loadGrouping());
  const browser=browseCatalog(rows);
  assert.equal(browser.revision,catalog.read().revision);
  for(const [key,members] of browser.groups) assert.deepEqual(members.map(e=>e.uuid).sort(),aliases.get(key).map(e=>e.source).sort());
  const before=[...aliases].map(([key,m])=>[key,m.map(e=>e.source)]);
  const key=browser.entries.get(rows[0].item.uuid).key;
  groupSearchResults(rows,browser,{query:'Example',preferences:normalizeGrouping({version:2,enabled:false,pins:{[key]:rows[1].item.uuid}}),accept:r=>r!==rows[0]});
  assert.deepEqual([...itemGroups(index,await loadGrouping())].map(([key,m])=>[key,m.map(e=>e.source)]),before);
  rows.push(spell('new'));
  assert.equal(browseCatalog(rows).entries.get(rows.at(-1).item.uuid).key,null);
  await catalog.undo();
  assert.equal(browseCatalog(rows).groups.size,0);
});

test('stale Quick Insert rows cannot resurrect permission-denied entries in browsing or filters', async () => {
  const {BrowseSession}=await import('../module/scripts/browse-session.mjs');
  const {normalizeFilters}=await import('../module/scripts/filters.mjs');
  const {normalizeSorting}=await import('../module/scripts/sorting.mjs');
  const {rows,environment}=groupingFixture();const permitted=rows.slice(1);
  connectCatalog(new CatalogService({index:()=>({status:'ready',results:permitted}),environment:()=>environment,load:()=>null,save:async()=>{}}));
  const index={identity:{},filterConfig:{},sourceEnvironment:()=>environment,search:(q,accept)=>rows.filter(accept)};
  const session=new BrowseSession(index);
  const result=session.search({query:'',filters:normalizeFilters(),sorting:normalizeSorting(),grouping:normalizeGrouping()});
  assert.ok(!session.catalog.dataCache.has(rows[0].item));
  assert.ok(!result.groups.flatMap(g=>g.members).some(e=>e.uuid===rows[0].item.uuid));
});

test('a virtual spell and a third-party pack without system list memberships can filter by the same verified table class',async()=>{
  const {BrowseSession}=await import('../module/scripts/browse-session.mjs');
  const {normalizeFilters,setScheme,setGroup}=await import('../module/scripts/filters.mjs');
  const {normalizeSorting}=await import('../module/scripts/sorting.mjs');
  const neverLoad=()=>assert.fail('classification must not load/import a document');
  const imported={item:{uuid:'@spell[Fireball|XPHB]',source:'XPHB',documentType:'Item',subType:'spell',
    name:'火球术',flags:{neptunium:{englishName:'Fireball'}},get:neverLoad}};
  // This UID and display are not English-original evidence.
  const noOriginal={item:{...imported.item,uuid:'@spell[Fire Bolt|XPHB]',name:'火焰箭',flags:{}}};
  const thirdParty={item:{uuid:'Compendium.partner.spells.Item.id',package:'partner.spells',documentType:'Item',
    subType:'spell',name:'伙伴法术',get:neverLoad}};
  const pack={visible:true,index:new Map([['id',{type:'spell',flags:{babele:{originalName:'Fireball'}},
    system:{source:{book:'PHB24'},level:3,school:'evo'}}]]),getDocument:neverLoad};
  const rows=[imported,noOriginal,thirdParty],environment={system:{id:'dnd5e'},packs:new Map([['partner.spells',pack]])};
  const service=new CatalogService({index:()=>({status:'ready',results:rows}),environment:()=>environment,load:()=>null});
  const read=service.read();
  assert.equal(read.entries.get(thirdParty.item.uuid).evidence.englishKey,'fireball');
  assert.equal(read.entries.get(noOriginal.item.uuid).evidence.englishKey,null);
  const session=new BrowseSession({identity:{},filterConfig:{},sourceEnvironment:()=>environment,search:(_,accept)=>rows.filter(accept)},
    {groupingCatalog:results=>browseCatalog(results,read)});
  const browse=values=>session.search({query:'',filters:setGroup(setScheme(normalizeFilters(),'spells'),'classes',values),
    sorting:normalizeSorting(),grouping:normalizeGrouping({version:2,enabled:false})});
  const wizards=browse(['wizard']);
  assert.deepEqual(new Set(wizards.groups.map(g=>g.representative.result.item)),new Set([thirdParty.item,imported.item]));
  assert.deepEqual([wizards.facetCounts.get('classes').get('wizard'),wizards.facetCounts.get('classes').get('unknown')],[2,1]);
  assert.deepEqual(browse(['unknown']).groups.map(g=>g.representative.result.item),[noOriginal.item]);
});
