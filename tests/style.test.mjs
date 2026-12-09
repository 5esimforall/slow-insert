import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../module/styles/slow-insert.css', import.meta.url), 'utf8');
const view = readFileSync(new URL('../module/scripts/results-view.mjs', import.meta.url), 'utf8');
test('surfaces consume the synced Bifrost theme without a duplicate palette', () => {
  assert.doesNotMatch(css, /--(?:si|ts|bf)-[\w-]+\s*:|--qi[\w-]+|--ts-/);
  assert.match(css, /\.slow-insert \{[^}]*background: var\(--bf-bg\);/);
  assert.doesNotMatch(css, /\.si-browse-window \{|\.si-browse-window \.window-header/, 'window chrome comes from the shared theme');
  assert.match(css, /\.si-browse-window \.slow-insert \{ background: transparent; \}/);
  const manifest = JSON.parse(readFileSync(new URL('../module/module.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.styles, ['styles/shared/theme.css', 'styles/slow-insert.css']);
  assert.match(readFileSync(new URL('../module/styles/shared/theme.css', import.meta.url), 'utf8'), /^\/\* Generated from bifrost\/src\/theme\.css\. /);
  const panel = readFileSync(new URL('../module/scripts/panel.mjs', import.meta.url), 'utf8');
  for (const content of ['si-search-content', 'si-browse-content']) {
    assert.ok(panel.includes(`slow-insert bifrost-theme ${content}`));
  }
  const frame = readFileSync(new URL('../module/scripts/browse-window.mjs', import.meta.url), 'utf8');
  assert.match(frame, /classes: \['si-browse-window', 'bifrost-theme'\]/);
});
test('selected hover colors apply to standalone, grouped and expanded rows', () => {
  assert.match(css, /\.si-result\[aria-selected="true"\]:hover \{ background: var\(--bf-selected-hover\); \}/);
  for (const row of ['si-member', 'si-group-heading']) {
    assert.ok(css.includes(`.${row}:has(> .si-result[aria-selected="true"]):hover { background: var(--bf-selected-hover); }`));
    assert.ok(css.includes(`.${row} > .si-result:hover {`));
  }
});
test('semantic statuses consume the shared theme tokens', () => {
  for (const token of ['warning', 'danger', 'preferred']) {
    assert.ok(css.includes(`color: var(--bf-${token});`));
  }
  assert.match(css, /\.si-filter-switch input \{[^}]*background: var\(--bf-line\);/);
});
test('compact rows keep source and disclosure separate and expose truncated details', () => {
  assert.match(css, /\.si-type \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
  assert.match(css, /\.si-group-heading:has\(> \.si-group-toggle\) > \.si-result > \.si-source \{ margin-bottom: 21px;/);
  assert.match(view, /typeLabel.title = detailText;/);
});

test('minimum window dimensions do not clamp native close or minimize transitions', () => {
  assert.match(css, /\.si-browse-window:not\(\.minimizing, \.minimized, \.maximizing\) \{ min-width: 300px; min-height: 320px; \}/);
  assert.doesNotMatch(css, /\.si-browse-window\s*\{[^}]*min-(height|width):/);
  const nativeWindow = readFileSync(new URL('../module/scripts/browse-window.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(nativeWindow, /(?:async\s+)?close\s*\(|_tearDown\s*\(|_removeElement\s*\(/);
});

test('variant count is not repeated in result subtitles', () => {
  assert.doesNotMatch(view, /t\("Grouping\.Family"\)/);
  assert.match(view, /"Grouping.FamilyHint"/);
  for (const lang of ['en', 'cn']) {
    const labels = JSON.parse(readFileSync(new URL(`../module/lang/${lang}.json`, import.meta.url), 'utf8'));
    assert.equal(labels['SLOWINSERT.Grouping.Family'], undefined);
  }
});

test('native selects inherit the shared inset chevron and reserve space for it', () => {
  const theme = readFileSync(new URL('../module/styles/shared/theme.css', import.meta.url), 'utf8');
  assert.match(theme, /\.bifrost-theme select:not\(\[multiple\], \[size\]:not\(\[size="1"\]\)\) \{\s*appearance: none;/);
  assert.match(theme, /\.bifrost-theme select:not\(\[multiple\], \[size\]:not\(\[size="1"\]\)\)::picker-icon \{\s*display: none;/);
  assert.match(theme, /:where\(\.bifrost-theme select:not\(\[multiple\], \[size\]:not\(\[size="1"\]\)\)\) \{[^}]*linear-gradient\(45deg,/s);
  assert.match(theme, /@media \(forced-colors: active\)/);
  assert.doesNotMatch(css, /data:image\/svg\+xml/);
  assert.match(css, /\.slow-insert \.si-scheme,\s*\.slow-insert \.si-cr-range select \{[^}]*padding: 3px 28px 3px 8px;[^}]*background-color: var\(--bf-field\);/s);
  assert.match(css, /\.slow-insert \.si-sort-select \{[^}]*padding: 2px 28px 2px 6px;[^}]*background-color: var\(--bf-field\);/);
  assert.match(css, /\.slow-insert :is\(select\.si-scheme, select\.si-sort-select, \.si-cr-range select\):hover:not\(:disabled\) \{\s*border-color: var\(--bf-accent\);\s*background-color: var\(--bf-hover\);/);
});

test('preferred-member star uses a compact hit target below the source', () => {
  const pin = css.match(/\.si-member > \.si-pin \{([^}]+)\}/)[1];
  assert.match(pin, /background: transparent;/);
  assert.match(pin, /width: 24px; height: 24px;/);
  assert.match(css, /\.si-member \.si-source \{[^}]*margin-bottom: 24px;/);
  assert.match(css, /\.si-pin:focus-visible \{ outline: 2px solid/);
});

test('all search surfaces inherit host geometry without the removed floating controls', () => {
  assert.doesNotMatch(css, /si-native|si-resize|slow-insert-toggle|position: fixed/);
  assert.match(css, /\.slow-insert \{[^}]*position: relative;/);
});

test('grouping management is a compact link without the retired review interface styles', () => {
  assert.match(css, /\.slow-insert \.si-grouping-link \{[^}]*width: auto;[^}]*background: transparent;/);
  assert.doesNotMatch(css, /si-grouping-controls|si-grouping-preview|si-grouping-window|si-grouping-pending/);
});
