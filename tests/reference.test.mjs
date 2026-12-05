import test from 'node:test';
import assert from 'node:assert/strict';
import {filterItemData, matchesFilters, normalizeFilters, setGroup, setScheme} from '../module/scripts/filters.mjs';
import {makeReferenceLookup} from '../module/scripts/reference.mjs';
import {PublicationCatalog} from '../module/scripts/publications.mjs';

const item = (name, book, subType='spell', fields={}) => ({
  uuid:'Item.example', documentType:'Item', subType, name, system:{source:{book}, ...fields}
});
const classified = (subject, member, env) => filterItemData(subject, env, member);
const unknown = ['unknown'];
const fireball = ['sorcerer','wizard']; // shipped PHB24 row
const classes = (subject, member, env) => classified(subject,member,env).values.classes;
const fields = ({values}) => [values.rarity[0],values.category[0],values.attunement[0]];

test('reference lookup uses one complete English original, never a translated display, fragment, identifier or unmatched override',()=>{
  const cn=item('火球术','PHB24','spell',{identifier:'fireball'});
  for(const member of [{evidence:{englishKey:'fireball'}},{names:['火球术','Fireball']}]) {
    assert.deepEqual(classes(cn,member),fireball);
  }
  assert.deepEqual(classes({...cn,flags:{babele:{originalName:'Fireball'}}}),fireball);
  assert.deepEqual(classes({...cn,name:'  FIREBALL  '}),fireball);
  for(const name of ['火球术','火球术 Fireball','Fireball（火球术）','Fire-ball','Fire ball','Fireball (Legacy)','Firebal']) {
    assert.deepEqual(classes({...cn,name}),unknown,name);
  }
  const renamed=item('Shield','PHB24');
  assert.deepEqual(classes(renamed,{evidence:{englishKey:'not the spell in this book'}}),unknown);
  assert.deepEqual(classes({...renamed,flags:{babele:{originalName:'Not in this book'}}}),unknown);
  assert.deepEqual(classes(cn,{names:['火球术','Fireball'],evidence:{englishKey:null,englishNameConflict:true}}),unknown);
  assert.deepEqual(classes({...cn,flags:{babele:{originalName:'Shield'}}},{evidence:{englishKey:'fireball'}}),unknown);
});

test('a confirmed publication of the correct edition is required, independently of system UUID membership',()=>{
  const subject=item('Fireball','PHB24');
  for(const book of [undefined,'PHB','Unrecognized folio','PHB24 / TCE','PHB24 / Unrecognized folio','EGW']) {
    assert.deepEqual(classes(item('Fireball',book)),unknown,String(book));
  }
  assert.deepEqual(classes(subject,{warning:'edition'}),unknown);
  assert.deepEqual(classes(item('Fireball','PHB'),undefined,{spellClasses:()=>['bard']}),['bard']);
  // This actual spell is in PHB24 and TCE, not PHB14.
  assert.deepEqual(classes(item('Mind Sliver','PHB14')),unknown);
  assert.deepEqual(classes(item('Mind Sliver','PHB24')),['sorcerer','wizard','warlock']);
});

test('candidate uniqueness counts records, not classification signatures, names within a row, or load order',()=>{
  const row={kind:'spell',book:'TCE',names:['名称','Two Words',' TWO  WORDS '],classes:['bard']};
  const other={...row,kind:'magic',category:'ring'};
  const source={status:'confirmed',referenceIds:['tce']};
  const subject=item('Two Words','TCE');
  const lookup=makeReferenceLookup([row,other]);
  assert.equal(lookup(subject,source),row);
  assert.equal(lookup({...subject,subType:'equipment'},source),other);
  for(const rows of [[row,{...row}], [row,{...row,classes:['wizard']}], [{...row,classes:['wizard']},row]]) {
    assert.equal(makeReferenceLookup(rows)(subject,source),null);
  }
  assert.equal(lookup({...subject,subType:'feat'},source),null);
  assert.equal(lookup({...subject,subType:undefined},source),null);
  assert.equal(lookup({...subject,documentType:'Actor'},source),null);
  assert.equal(lookup(subject,source,{type:'equipment'}),null);
  for(const status of ['unknown','partial','ambiguous','edition-unknown','edition-conflict','source-conflict',undefined]) {
    assert.equal(lookup(subject,{...source,status}),null);
  }
  for(const ids of [[], ['tce','phb14']]) assert.equal(lookup(subject,{...source,referenceIds:ids}),null);
  // If multiple shipped rows resolve to one registered book, the filter must
  // surface unknown even when both rows happen to list exactly the same classes.
  const sourceCatalog=new PublicationCatalog([{id:'test',label:'Test book',title:'Test book',aliases:['PHB14','PHB24']}]);
  const duplicate=item('Fireball','Test book');
  const data=classified(duplicate,undefined,{sourceCatalog});
  assert.equal(data.source.status,'confirmed'); assert.deepEqual(data.values.classes,unknown);
  assert.equal(matchesFilters(data,setGroup(setScheme(normalizeFilters(),'spells'),'classes',unknown)),true);
});

test('partner book tags use current Truesight declarations; unknown and ambiguous tags cannot assign a row',()=>{
  const row={kind:'spell',book:'合作书',names:['Local Light'],classes:['cleric']};
  const lookup=makeReferenceLookup([row]);
  const source={status:'confirmed',referenceIds:['partner']};
  const catalog=new PublicationCatalog([]), subject=item('Local Light','Partner');
  assert.equal(lookup(subject,source,undefined,catalog),null);
  catalog.add({id:'partner',label:'P1',title:'Partner',aliases:['合作书']});
  assert.equal(lookup(subject,source,undefined,catalog),row);
  catalog.add({id:'partner2',label:'P2',title:'Other partner',aliases:['合作书']});
  assert.equal(lookup(subject,source,undefined,catalog),null);
});

test('system and reference class lists form a de-duplicated union; only an explicit classless row gives none',()=>{
  const subject={...item('火球术','PHB24'),uuid:'Compendium.partner.rules.hero',flags:{babele:{originalName:'Fireball'}}};
  const env={spellClasses:uuid=>uuid==='Compendium.partner.rules.Item.hero'?['cleric','wizard']:[]};
  assert.deepEqual(classes(subject,undefined,env),['cleric','wizard','sorcerer']);
  assert.deepEqual(classes({...subject,uuid:'Item.other'},undefined,env),fireball);
  assert.deepEqual(classes(item('Dark Star','EGW')),['none']);
  assert.deepEqual(classes(item('Dark Star','EGW'),undefined,{spellClasses:()=>['wizard']}),['wizard']);
  assert.deepEqual(classes(item('Unlisted','EGW')),unknown);
});

test('a unique magic item row fills only absent fields and never establishes spell or feat classification',()=>{
  const blade=item('Acheron Blade','EGW','equipment');
  assert.deepEqual(fields(classified(blade)),['rare','weapon','yes']);
  assert.equal(classified(blade).magic,true);
  assert.deepEqual(fields(classified(item('Acheron Blade','EGW','equipment',{attunement:0}))),['rare','weapon','no']);
  const native=item('Acheron Blade','EGW','equipment',{rarity:'common',type:{value:'wand'},attunement:''});
  assert.deepEqual(fields(classified(native)),['common','wand','no']);
  assert.deepEqual(fields(classified(item('Acheron Blade','EGW','equipment',{type:{value:'unmapped'},attunement:'unmapped'}))),
    ['rare','unknown','unknown']);
  for(const subType of ['feat','spell','unknown',undefined]) {
    assert.deepEqual(fields(classified({...blade,subType})),['unknown','unknown','unknown']);
  }
  const missing=classified(item('冥河之剑','EGW','equipment',{properties:['mgc']}));
  assert.equal(missing.magic,true);assert.deepEqual(fields(missing),['unknown','unknown','unknown']);
  assert.deepEqual(fields(classified(blade,undefined,{system:{id:'other'}})),['unknown','unknown','unknown']);
});

test('a unique row can supply some fields without inventing the ones missing from the source table',()=>{
  const env={publications:[{id:'au',label:'AU',title:'AU'},{id:'partner',label:'人人死',title:'人人死'}]};
  assert.deepEqual(fields(classified(item("Queen Ehlissa's Marvelous Nightingale",'AU','equipment'),undefined,env)),
    ['common','unknown','no']);
  assert.deepEqual(fields(classified(item('Amulet of Arcane Blade','人人死','equipment'),undefined,env)),
    ['unknown','wondrous','no']);
});

test('display category mappings read native dnd5e types only, and never imply a mundane item is magical',()=>{
  for(const [subType,value,expected] of [['equipment','trinket','wondrous'],['equipment','clothing','wondrous'],
    ['consumable','trinket','wondrous'],['consumable','ammo','weapon']]) {
    const direct=item('Example',undefined,subType,{type:{value}});
    assert.deepEqual(classified(direct).values.category,[expected]);assert.equal(classified(direct).magic,false);
    assert.deepEqual(classified(direct,undefined,{system:{id:'other'}}).values.category,unknown);
    assert.deepEqual(classified(item(value,undefined,subType)).values.category,unknown);
  }
});
