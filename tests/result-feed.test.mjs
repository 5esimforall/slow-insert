import test from 'node:test';
import assert from 'node:assert/strict';
import { SlowInsertPanel } from '../module/scripts/panel.mjs';
import { BrowseSession } from '../module/scripts/browse-session.mjs';
import { normalizeSorting } from '../module/scripts/sorting.mjs';
import { createScrollFeed } from '../module/scripts/shared/scroll-feed.mjs';

/** Groups named by section so assertions can tell regular from diagnostic rows. */
const groups = (prefix, length) => Array.from({ length }, (_, i) => ({ key: `${prefix}${i}` }));

/**
 * A panel whose result feed and view record what each batch renders. The list has no layout, so only explicit
 * requests load batches beyond the first.
 */
function fixture(t, { regular = 245, diagnostic = 0, expanded = false } = {}) {
  const before = globalThis.CONFIG; t.after(() => { globalThis.CONFIG = before; });
  globalThis.CONFIG = {};
  const session = new BrowseSession({});
  session.page = { groups: groups('r', regular), diagnosticGroups: groups('d', diagnostic), diagnosticsExpanded: expanded,
    environment: {}, rawCount: regular + diagnostic, query: 'fire', scheme: 'items', facetCounts: new Map(), revisedExcluded: null };
  const calls = [];
  const view = {
    context: undefined, diagnosticSection: null, results: [], selected: 0,
    render(items, context, append = false) {
      this.context = context;
      if (!append) { this.results = []; this.diagnosticSection = null; }
      this.results.push(...items);
      calls.push({ kind: append ? 'append' : 'replace', keys: items.map(g => g.key) });
    },
    renderDiagnostics(items, { count, expanded }) {
      if (!count) return;
      this.diagnosticSection = {};
      calls.push({ kind: 'disclosure', count, expanded });
      if (expanded) this.appendDiagnostics(items);
    },
    appendDiagnostics(items) { this.results.push(...items); calls.push({ kind: 'diagnostic', keys: items.map(g => g.key) }); },
    select(index) { this.selected = index; },
  };
  const panel = Object.assign(Object.create(SlowInsertPanel.prototype), {
    session, view, grouping: { pins: {} }, sorting: normalizeSorting(), input: { value: 'fire' }, renderedQuery: 'fire',
  });
  panel.resultFeed = createScrollFeed({ scroller: { clientHeight: 0 }, batchSize: 100,
    load: (start, count) => session.displayBatch(start, count), render: batch => panel.renderResultBatch(batch) });
  return { panel, calls };
}

test('result feed appends regular batches and shows the diagnostic disclosure after the last regular group', async t => {
  const { panel, calls } = fixture(t, { regular: 245, diagnostic: 30 });
  await panel.resultFeed.reset();
  assert.deepEqual(calls.map(call => call.kind), ['replace']);
  assert.equal(calls[0].keys.length, 100);
  await panel.resultFeed.ensureLoaded(244);
  assert.deepEqual(calls.map(call => [call.kind, call.keys?.length ?? call.count]),
    [['replace', 100], ['append', 145], ['disclosure', 30]]);
  assert.equal(calls[1].keys[0], 'r100');
  assert.equal(panel.resultFeed.total, 245, 'collapsed diagnostic groups are never loaded');
  assert.equal(await panel.resultFeed.ensureLoaded(245), false);
});

test('expanded diagnostics continue the result sequence across a batch boundary', async t => {
  const { panel, calls } = fixture(t, { regular: 150, diagnostic: 120, expanded: true });
  await panel.resultFeed.reset();
  await panel.resultFeed.ensureLoaded(150);
  assert.deepEqual(calls.slice(1), [
    { kind: 'append', keys: groups('r', 150).slice(100).map(g => g.key) },
    { kind: 'disclosure', count: 120, expanded: true },
    { kind: 'diagnostic', keys: groups('d', 50).map(g => g.key) },
  ]);
  await panel.resultFeed.ensureLoaded(269);
  assert.deepEqual(calls.at(-1), { kind: 'diagnostic', keys: groups('d', 120).slice(50).map(g => g.key) });
  assert.equal(panel.view.results.length, 270);
});

test('a sequence without regular groups starts with the diagnostic disclosure', async t => {
  const { panel, calls } = fixture(t, { regular: 0, diagnostic: 12 });
  await panel.resultFeed.reset();
  assert.deepEqual(calls, [{ kind: 'replace', keys: [] }, { kind: 'disclosure', count: 12, expanded: false }]);
});

test('arrowing past the last loaded row loads the next batch instead of wrapping', async t => {
  const { panel } = fixture(t, { regular: 245 });
  await panel.resultFeed.reset();
  panel.view.selected = 99;
  const event = { key: 'ArrowDown', target: panel.input, defaultPrevented: false, isComposing: false,
    preventDefault() {}, stopPropagation() {} };
  panel.onKeydown(event);
  assert.equal(panel.view.selected, 100);
  assert.equal(panel.resultFeed.loadedCount, 200);
  panel.view.selected = 244;
  await panel.resultFeed.ensureLoaded(244);
  panel.onKeydown(event);
  assert.equal(panel.view.selected, 0, 'the fully loaded list wraps to the top');
});
