// Enhance the published HTML. The articles, citations, limits and ledger remain
// readable with no script or if an animation fails to initialise.
const one = (selector, root = document) => root.querySelector(selector);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const quiet = matchMedia('(prefers-reduced-motion: reduce)');

function animateChapters(player, { diagram, checkSwitches }) {
  const chapters = all('.chapter');
  const controls = one('.filters');
  const drawing = one('.player-drawing', player);
  const text = one('.explanation', player);
  const rail = one('.step-rail', player);
  const play = one('.toggle-play', player);
  const next = one('[data-next]', player);
  const prev = one('[data-prev]', player);
  let chapter;
  let step = 0;
  let timer;
  let origin;
  const sequence = () => chapters.filter(c => !c.hidden);
  const following = () => sequence()[sequence().indexOf(chapter) + 1];

  for (const card of chapters) {
    const art = one('.drawing', card);
    art.innerHTML = diagram(art.dataset.picture);
  }

  const puzzle = document.createElement('div');
  puzzle.className = 'switch-puzzle';
  const settings = [false, false, false];
  const results = document.createElement('output');
  results.setAttribute('aria-live', 'polite');
  const switches = document.createElement('div');
  switches.setAttribute('role', 'group');
  switches.setAttribute('aria-label', 'Try a setting');
  for (const [i, name] of ['A', 'B', 'C'].entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', 'Switch ' + name);
    button.onclick = () => {
      animate(false);
      settings[i] = !settings[i];
      updatePuzzle();
    };
    switches.append(button);
  }
  function updatePuzzle() {
    [...switches.children].forEach((button, i) => {
      button.textContent = 'ABC'[i] + (settings[i] ? ' · On' : ' · Off');
      button.setAttribute('aria-pressed', String(settings[i]));
    });
    const [first, second] = checkSwitches(settings);
    results.replaceChildren(...[first, second].map((valid, i) => {
      const line = document.createElement('span');
      line.textContent = (i ? 'B ≠ C' : 'A or B') + (valid ? ': pass' : ': fail');
      line.dataset.valid = String(valid);
      return line;
    }));
  }
  puzzle.append(switches, results);

  function animate(run) {
    clearTimeout(timer);
    timer = undefined;
    play.textContent = run ? 'Pause' : step === 2 ? 'Replay' : 'Play';
    play.classList.toggle('running', run);
    // Hold the last step so a reader can inspect the limitation and citations.
    if (run) timer = setTimeout(() => show(step + 1, true), 10500);
  }

  function show(index, running = false) {
    step = index;
    puzzle.hidden = drawing.dataset.picture !== 'check' || index !== 0;
    drawing.dataset.frame = String(step + 1);
    rail.querySelectorAll('button').forEach((b, i) => {
      b.setAttribute('aria-current', i === step ? 'step' : 'false');
      b.classList.toggle('seen', i <= step);
    });
    one('.step-count', player).textContent = (step + 1) + ' / 3';
    const content = all('ol li', chapter)[step];
    text.replaceChildren(...[...content.children].map(child => child.cloneNode(true)),
      one('.sources', chapter).cloneNode(true));
    prev.disabled = step === 0 && sequence()[0] === chapter;
    next.textContent = step < 2 ? 'Next step →' : following() ? 'Next chapter →' : 'Finish guide';
    animate(running && step < 2);
    if (player.open && player.scrollTop) player.scrollTop = 0;
  }

  function view(card, index, autoplay) {
    chapter = card;
    const position = chapters.indexOf(card);
    one('[data-chapter]', player).textContent = '0' + (position + 1) + ' / ' + one('.chapter-tag', card).textContent;
    one('#lesson-title').textContent = one('strong', card).textContent;
    drawing.dataset.picture = one('.drawing', card).dataset.picture;
    settings.fill(false);
    updatePuzzle();
    drawing.replaceChildren(one('svg', card).cloneNode(true), puzzle);
    rail.replaceChildren(...all('ol h3', card).map((title, i) => {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.ariaLabel = 'Step ' + (i + 1) + ': ' + title.textContent;
      marker.addEventListener('click', () => show(i));
      return marker;
    }));
    show(index, autoplay && !quiet.matches);
    player.scrollTop = 0;
  }

  function open(event, card) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    origin = event.currentTarget;
    view(card, 0, true);
    player.showModal();
  }

  if (typeof player.showModal === 'function') {
    for (const card of chapters) {
      const trigger = one('summary', card);
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.addEventListener('click', event => open(event, card));
    }
    one('[data-start-guide]').addEventListener('click', event => {
      setFilter('all');
      open(event, chapters[0]);
    });
  }
  prev.addEventListener('click', () => {
    if (step > 0) show(step - 1);
    else view(sequence()[sequence().indexOf(chapter) - 1], 2, false);
  });
  next.addEventListener('click', () => {
    if (step < 2) show(step + 1);
    else if (following()) view(following(), 0, false);
    else player.close();
  });
  play.addEventListener('click', () => {
    if (timer) animate(false);
    else show(step === 2 ? 0 : step, true);
  });
  player.addEventListener('close', () => {
    animate(false);
    origin?.focus({ preventScroll: true });
  });
  one('.close-player', player).onclick = () => player.close();
  player.addEventListener('click', event => {
    if (event.target === player) {
      const r = player.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) player.close();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && player.open) animate(false);
  });
  quiet.addEventListener('change', () => animate(false));

  function setFilter(type) {
    all('[data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === type)));
    chapters.forEach(c => { c.hidden = type !== 'all' && c.dataset.type !== type; });
  }
  controls.hidden = false;
  for (const b of all('[data-filter]')) b.onclick = () => setFilter(b.dataset.filter);
  if (location.hash.startsWith('#chapter-')) {
    const card = document.getElementById(location.hash.slice(1));
    if (chapters.includes(card)) card.open = true;
  }
}

// The status verifier can replace the server-rendered cards, so reindex on
// child-list changes rather than binding search results to obsolete elements.
function enableSearch(list, label, filters) {
  const form = document.createElement('form');
  form.className = 'find-records';
  form.setAttribute('role', 'search');
  form.innerHTML = '<input type="search" autocomplete="off"><select aria-label="Filter by type"></select>'
    + '<button type="reset" class="btn secondary">Clear</button><output aria-live="polite"></output>';
  const input = one('input', form);
  const select = one('select', form);
  input.setAttribute('aria-label', label);
  input.placeholder = label;
  select.hidden = !filters;
  for (const [name, selector] of Object.entries(filters || {})) select.add(new Option(name, selector));
  let rows;
  function filter() {
    const words = input.value.trim().toLowerCase().split(/\s+/);
    let count = 0;
    for (const { row, terms } of rows) {
      row.hidden = (select.value && !row.matches(select.value)) || !words.every(w => terms.includes(w));
      if (!row.hidden) count++;
    }
    one('output', form).textContent = count ? count + ' of ' + rows.length + ' shown' : 'No matches. Try fewer words or clear the filters.';
  }
  function index() {
    rows = [...list.children].map(row => ({
      row, terms: [row.id, row.dataset.milestoneId, row.textContent].join(' ').toLowerCase()
    }));
    filter();
  }
  function reset() {
    input.value = '';
    select.selectedIndex = 0;
    filter();
  }
  form.onsubmit = e => e.preventDefault();
  form.oninput = filter;
  form.onreset = () => { reset(); input.focus(); };
  window.addEventListener('hashchange', () => {
    const target = document.getElementById(location.hash.slice(1));
    if (target && list.contains(target)) {
      reset();
      target.scrollIntoView({ block: 'start' });
    }
  });
  index();
  list.before(form);
  new MutationObserver(index).observe(list, { childList: true });
}

const journal = one('#history .faq-list');
if (journal) enableSearch(journal, 'Search updates and corrections', {
  'All entries': '*', 'Milestones': '[data-milestone-id]', 'Corrections': '[data-update-kind="correction"]'
});
const ledger = one('[data-formal-milestones]');
if (ledger) enableSearch(ledger, 'Search milestones and theorems', {
  'All records': '*', 'Earned': '[data-earned="true"]', 'Open': '[data-earned="false"]'
});
const faq = one('.faq-list > details')?.parentElement;
if (faq && !journal) enableSearch(faq, 'Search questions and answers');

const player = one('.player');
if (player) {
  import('./diagrams.js').then(module => animateChapters(player, module));
  import('./tree.js').then(({ illustrate }) => illustrate(one('.tree'), player, quiet));
}

const menu = one('[data-menu]');
const nav = one('[data-nav]');
if (menu && nav) {
  function collapse() {
    nav.classList.remove('open');
    menu.setAttribute('aria-expanded', 'false');
  }
  nav.addEventListener('click', collapse);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav.classList.contains('open')) {
      collapse();
      menu.focus();
    }
  });
  document.addEventListener('click', e => {
    if (!nav.contains(e.target) && !menu.contains(e.target)) collapse();
  });
}
