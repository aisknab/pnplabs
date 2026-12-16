import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { checkSwitches, diagram } from '../../assets/diagrams.js';
import { bits, pathTo } from '../../assets/tree.js';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const home = read('index.html');
const progress = JSON.parse(read('public/pnp-proof-progress.json'));

test('the switch example checks both rules independently, including the worked answer', () => {
  const expected = [
    [false, false], [false, true], [true, true], [true, false],
    [true, false], [true, true], [true, true], [true, false],
  ];
  for (let n = 0; n < 8; n++) {
    const setting = [4, 2, 1].map(bit => Boolean(n & bit));
    assert.deepEqual(checkSwitches(setting), expected[n], setting.join(', '));
  }
  assert.match(home, /A on, B off, C on/u);
});

test('the tree shows exactly one route for each setting, not a search lower bound', () => {
  const count = 2 ** bits;
  assert.ok(home.includes(bits + ' switches · Check 1 of ' + count + ' settings'));
  assert.match(home, /does not rule out a faster search/u);
  for (let n = 0; n < count; n++) {
    const path = pathTo(n);
    assert.equal(path.length, bits + 1);
    assert.equal(path[0], 0);
    assert.equal(path.at(-1), n);
    for (let i = 1; i < path.length; i++) assert.equal(Math.floor(path[i] / 2), path[i - 1]);
  }
});

test('each chapter has static explanations, distinct illustrations and real evidence anchors', () => {
  const updates = read('updates.html');
  const chapters = [...home.matchAll(/<details class="chapter" id="chapter-([^"]+)" data-type="([^"]+)">([\s\S]+?)<\/details>/gu)];
  assert.deepEqual(chapters.map(([, id]) => id), ['check', 'translate', 'share', 'limit', 'replay', 'signals']);
  const pictures = new Set();
  for (const [, id, type, chapter] of chapters) {
    assert.ok(chapter.includes('data-picture="' + id + '"'));
    assert.ok(home.includes('data-filter="' + type + '"'));
    assert.equal((chapter.match(/<li><h3>.+?<\/h3><p>.+?<\/p><\/li>/gu) ?? []).length, 3, id);
    const links = [...chapter.matchAll(/href="updates\.html#([^"]+)"/gu)];
    assert.ok(links.length, id);
    for (const [, anchor] of links) assert.ok(updates.includes('id="' + anchor + '"'), anchor);
    if (id === 'signals') {
      assert.equal(type, 'research');
      assert.match(chapter, /not a general solver or a new formal proof/u);
    }
    if (id === 'limit') {
      assert.equal(type, 'limit');
      assert.match(chapter, /not all possible shortcuts/u);
    }
    if (id === 'replay') assert.match(chapter, /does not include finding that solution/u);
    const svg = diagram(id);
    assert.doesNotMatch(svg, /undefined|NaN|<script|<foreignObject|href=|\son\w+=/iu);
    assert.deepEqual([...svg.matchAll(/class="frame f(\d)">(?=<)/gu)].map(m => m[1]), ['0', '1', '2', '3'], id);
    pictures.add(svg);
  }
  assert.equal(pictures.size, chapters.length);
});

test('the reader boundary describes every tracked gate without claiming a proof', () => {
  assert.deepEqual([...home.matchAll(/<li data-gate="([^"]+)">/gu)].map(m => m[1]),
    progress.globalGates.map(gate => gate.id));
  if (!progress.publicationGate.passed) assert.match(home, /Current result: P = NP is not established\./u);
  assert.match(home, /would not prove P ≠ NP/u);
});

test('opening the technical disclosure requests validation once; live status pages still verify on load', () => {
  const source = read('assets/main.js');
  const code = source.slice(source.indexOf('const boundaryDisclosure ='), source.indexOf('globalThis.PNPFormalPublication ='));
  function simulate({ open = false, ledger = false, homePage = true } = {}) {
    const panel = new EventTarget();
    panel.open = open;
    let loads = 0;
    vm.runInNewContext(code, {
      document: {
        querySelector: s => s === 'details[data-formal-status-root]' ? (homePage ? panel : null) : ledger,
      },
      loadFormalPublication: () => { loads++; },
    });
    const toggle = () => {
      panel.open = !panel.open;
      panel.dispatchEvent(new Event('toggle'));
      return loads;
    };
    return [loads, toggle(), toggle(), toggle()];
  }
  assert.deepEqual(simulate(), [0, 1, 1, 1]);
  for (const options of [{ open: true }, { ledger: true }, { homePage: false }]) {
    assert.deepEqual(simulate(options), [1, 1, 1, 1]);
  }
});
