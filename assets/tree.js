// One illustrative five-bit puzzle. Each fork appends 0 (upper) or 1 (lower).
// Trying the leaves in order is one strategy, not a lower bound on search.
export const bits = 5;
const total = 2 ** bits;
const answer = 11;
export const pathTo = leaf => Array.from({ length: bits + 1 }, (_, level) => leaf >> (bits - level));

const W = 760, H = 474;
const teal = '#55f8de';
const colors = ['#4ff3dc', '#31e1f4', '#41c3ff', '#528eff', '#8175fa', '#b194ff'];
const tau = 2 * Math.PI;

function layout(level, index) {
  const t = (index + .5) / 2 ** level * 2 - 1;
  return {
    x: [64, 170, 300, 421, 553, 699][level] - 103 * t * t * level / bits,
    y: H / 2 + t * [0, 190, 208, 212, 215, 217][level]
  };
}
const nodes = colors.map((_, i) => Array.from({ length: 2 ** i }, (_, j) => layout(i, j)));

function randomSource() {
  let seed = 2077;
  return () => ((seed = seed * 16807 % 2147483647) / 2147483647);
}

function dot(c, { x, y }, radius, fill) {
  c.beginPath();
  c.arc(x, y, radius, 0, tau);
  c.fillStyle = fill;
  c.fill();
}
function halo(c, point, size, color, strength) {
  const g = c.createRadialGradient(point.x, point.y, 0, point.x, point.y, size);
  g.addColorStop(0, color + strength);
  g.addColorStop(1, color + '00');
  dot(c, point, size, g);
}

function branch(c, a, b, color, width, bend = 0) {
  const dx = (b.x - a.x) * .48;
  c.beginPath();
  c.moveTo(a.x, a.y);
  c.bezierCurveTo(a.x + dx, a.y + bend, b.x - dx, b.y - bend, b.x, b.y);
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}

// Render the detailed, stationary layer once per resolution change.
function drawField(c) {
  const random = randomSource();
  halo(c, { x: 230, y: 236 }, 220, '#008cb1', '24');
  halo(c, { x: 475, y: 220 }, 266, '#194ec8', '35');
  halo(c, { x: 610, y: 248 }, 218, '#723dfb', '23');
  for (let i = 0; i < 1350; ++i) {
    const x = random() * W, y = random() * H;
    const weight = Math.sin(Math.PI * x / W) * Math.sin(Math.PI * y / H);
    c.globalAlpha = weight * random() * .7;
    dot(c, { x, y }, random() ** 3 * 1.3 + .22, x < 385 ? '#73dcfe' : '#acbfff');
  }
  c.globalAlpha = 1;
  nodes.forEach((column, i) => {
    if (!i) return;
    const gradient = c.createLinearGradient(nodes[i - 1][0].x, 0, column[0].x, 0);
    gradient.addColorStop(0, colors[i - 1]);
    gradient.addColorStop(1, colors[i]);
    column.forEach((p, index) => {
      const start = nodes[i - 1][index >> 1];
      // Fine strands give each edge depth without introducing new edges.
      for (let n = 0; n < 15; n++) {
        c.globalAlpha = .1 * random();
        branch(c, start, p, gradient, .85, (random() - .5) * (88 - 12 * i));
      }
      c.globalAlpha = .15;
      branch(c, start, p, gradient, 4);
      c.globalAlpha = .76;
      branch(c, start, p, gradient, 1.45);
      c.globalAlpha = 1;
    });
  });
  nodes.forEach((column, i) => column.forEach(p => {
    const r = 7 - i * .74;
    halo(c, p, r * 5, colors[i], '75');
    dot(c, p, r, colors[i]);
    dot(c, p, r * .45, '#e0f5ff');
  }));
}

function lightPath(c, leaf, time) {
  const selected = pathTo(leaf).map((j, level) => nodes[level][j]);
  const hue = leaf === answer ? teal : '#ffbe74';
  c.lineCap = 'round';
  for (let i = 1; i < selected.length; i++) {
    const a = selected[i - 1], b = selected[i];
    branch(c, a, b, hue + '1b', 19);
    branch(c, a, b, hue + '33', 9);
    branch(c, a, b, hue, 3);
    branch(c, a, b, '#eaffff', 1.2);
    // Follow the same cubic as the edge, not the straight chord.
    const t = (time / 3200 * bits - i + 1 + bits) % bits;
    if (t < 1) {
      const u = 1 - t;
      const v = 3 * t ** 2 * u + t ** 3;
      const p = { x: a.x + (b.x - a.x) * (v + .48 * 3 * t * u * (u - t)), y: a.y + (b.y - a.y) * v };
      halo(c, p, 26, hue, 'bf');
      dot(c, p, 4, 'white');
    }
  }
  selected.forEach((p, i) => {
    if (i === bits) return;
    halo(c, p, 34, hue, '99');
    dot(c, p, 8.2, hue);
    dot(c, p, 5, '#dfffff');
  });
  const end = selected[bits];
  const pulse = (time % 2300) / 2300;
  c.beginPath();
  c.arc(end.x, end.y, 22 + pulse * 23, 0, tau);
  c.strokeStyle = hue;
  c.lineWidth = 1;
  c.globalAlpha = (1 - pulse) * .65;
  c.stroke();
  c.globalAlpha = 1;
  halo(c, end, 55, hue, '9c');
  dot(c, end, 19, hue);
  c.save();
  c.translate(end.x, end.y);
  c.strokeStyle = '#052127';
  c.lineWidth = 3;
  c.beginPath();
  if (leaf === answer) {
    c.moveTo(-8, 0);
    c.lineTo(-2, 6);
    c.lineTo(9, -6);
  } else {
    c.moveTo(-6, -6);
    c.lineTo(6, 6);
    c.moveTo(6, -6);
    c.lineTo(-6, 6);
  }
  c.stroke();
  c.restore();
}

export function illustrate(root, player, quiet) {
  const canvas = root.querySelector('canvas');
  const c = canvas.getContext('2d');
  if (!c) return;
  const field = document.createElement('canvas');
  const toggle = root.querySelector('[data-motion]');
  const caption = root.querySelector('.tree-caption');
  const modes = root.querySelectorAll('[data-mode]');
  let playing = !quiet.matches;
  let checking = true;
  let visible = true;
  let raf = null;
  let elapsed = 0;
  let last = 0;

  function resize() {
    const w = Math.min(1900, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
    if (w <= 0 || w === field.width && field.height !== 150) return;
    canvas.width = field.width = w;
    canvas.height = field.height = Math.round(w * H / W);
    for (const ctx of [c, field.getContext('2d')]) ctx.scale(w / W, w / W);
    drawField(field.getContext('2d'));
    render();
  }
  function render() {
    c.clearRect(0, 0, W, H);
    c.drawImage(field, 0, 0, W, H);
    // Stop at the first passing setting and hold it until replay.
    lightPath(c, checking ? answer : Math.min(answer, Math.floor(elapsed / 510)), elapsed);
    if (!checking && elapsed >= 510 * answer) {
      playing = false;
      caption.textContent = 'A match on try ' + (answer + 1) + ' of ' + total;
      motionLabel();
    }
  }
  function motionLabel() {
    const replay = !checking && elapsed >= 510 * answer;
    toggle.dataset.playing = String(playing);
    toggle.setAttribute('aria-label', (replay ? 'Replay' : playing ? 'Pause' : 'Play') + ' animation');
  }
  function frame(now) {
    if (now - last >= 32) {
      elapsed += last ? Math.min(100, now - last) : 0;
      last = now;
      render();
    }
    raf = playing ? requestAnimationFrame(frame) : null;
  }
  function schedule() {
    cancelAnimationFrame(raf);
    last = 0;
    motionLabel();
    if (visible && playing && !player.open && !document.hidden) raf = requestAnimationFrame(frame);
  }
  toggle.onclick = () => {
    if (!checking && elapsed >= 510 * answer) {
      elapsed = 0;
      caption.textContent = 'Trying 32 settings in order';
    }
    playing = !playing;
    schedule();
  };
  for (const mode of modes) mode.onclick = () => {
    checking = mode.dataset.mode === 'check';
    for (const b of modes) b.setAttribute('aria-pressed', String(b === mode));
    elapsed = 0;
    playing = !quiet.matches;
    caption.textContent = checking ? '5 switches · Check 1 of 32 settings' : 'Trying 32 settings in order';
    render();
    schedule();
  };
  root.querySelector('.tree-controls').hidden = false;
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    schedule();
  }).observe(canvas);
  new MutationObserver(schedule).observe(player, { attributes: true, attributeFilter: ['open'] });
  document.addEventListener('visibilitychange', schedule);
  quiet.addEventListener('change', () => { playing = false; schedule(); });
  resize();
  schedule();
}
