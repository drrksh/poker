// The table designs from the shop, and Gold brocade, drawn as SVG.
//
// Every design is drawn lying down around the middle of the table (0,0): L is half
// its length and S half its width, in the same units as the rest of the table. On an
// upright phone the same drawing gets other measures and a quarter turn, so nothing
// is ever stretched. A design has these parts:
//   outer   its outline                     body    everything on the rail
//   inner   the opening the felt lies in    art     quiet shapes at the ends of the felt
//   trim    the line inside the felt        emblem  the middle, always upright
// Bright colours stay on the rail. What lies on the felt is a shade of the felt, so
// that bets, the pot and the cards are easy to read. css/looks.css has the felts.

const f1 = (n) => Math.round(n * 10) / 10;
const TAU = Math.PI * 2;

// ----- outlines, as lists of points -----

// An oval that gets squarer as `n` grows. `out` pushes the edge in or out along the way.
function oval(a, b, n, out = null, count = 240) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const t = (i / count) * TAU, c = Math.cos(t), s = Math.sin(t);
    pts.push([a * Math.sign(c) * Math.abs(c) ** (2 / n), b * Math.sign(s) * Math.abs(s) ** (2 / n)]);
  }
  if (!out) return pts;
  const even = spread(pts, count * 2), normals = even.map((_, i) => normal(even, i));
  return even.map(([x, y], i) => { const d = out(i / even.length); return [x + normals[i][0] * d, y + normals[i][1] * d]; });
}
// Straight edges between corners [x, y, radius], with every corner rounded off.
function corners(list) {
  const pts = [];
  list.forEach(([x, y, r], i) => {
    const [px, py] = list.at(i - 1), [nx, ny] = list[(i + 1) % list.length];
    const la = Math.hypot(px - x, py - y), lb = Math.hypot(nx - x, ny - y), d = Math.min(r, la * 0.49, lb * 0.49);
    const ax = x + ((px - x) / la) * d, ay = y + ((py - y) / la) * d, bx = x + ((nx - x) / lb) * d, by = y + ((ny - y) / lb) * d;
    for (let k = 0; k <= 14; k++) { const t = k / 14, u = 1 - t; pts.push([u * u * ax + 2 * u * t * x + t * t * bx, u * u * ay + 2 * u * t * y + t * t * by]); }
  });
  return pts;
}
// The same quarter mirrored to all four sides, clockwise from the right.
const mirrored = (quarter) => {
  const q = quarter, back = [...q].reverse();
  const all = [...q, ...back.map(([x, y, r]) => [-x, y, r]), ...q.map(([x, y, r]) => [-x, -y, r]), ...back.map(([x, y, r]) => [x, -y, r])];
  return corners(all.filter(([x, y], i) => { const [px, py] = all.at(i - 1); return Math.hypot(x - px, y - py) > 1; }));
};
function spread(pts, count) { // the same outline with points at even distances
  const at = [0];
  for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; at.push(at[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const out = [];
  for (let i = 0, k = 0; i < count; i++) {
    const want = (i / count) * at.at(-1);
    while (at[k + 1] < want) k++;
    const t = (want - at[k]) / (at[k + 1] - at[k] || 1), a = pts[k], b = pts[(k + 1) % pts.length];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}
function normal(pts, i) { // points outwards
  const a = pts.at(i - 1), b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [dy / l, -dx / l];
}
const inset = (pts, d) => { const even = spread(pts, 240); return even.map(([x, y], i) => { const [nx, ny] = normal(even, i); return [x - nx * d, y - ny * d]; }); };
// The gap that lets a row of dots meet its own start, close to the one asked for.
const gap = (pts, want) => { const all = pts.reduce((sum, [x, y], i) => sum + Math.hypot(x - pts.at(i - 1)[0], y - pts.at(i - 1)[1]), 0); return Math.round((all / Math.round(all / want)) * 1000) / 1000; };
const line = (pts) => 'M' + pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L') + 'Z';

// ----- shapes of the time -----

// An atomic starburst: long and short tapering rays.
function burst(x, y, R, { rays = 8, short = 0.5, waist = 0.1, turn = 0 } = {}) {
  const pts = [];
  for (let i = 0; i < rays * 2; i++) {
    const a = turn + (i / (rays * 2)) * TAU - Math.PI / 2, r = i % 2 ? R * waist : R * ((i / 2) % 2 ? short : 1);
    pts.push(`${f1(x + Math.cos(a) * r)} ${f1(y + Math.sin(a) * r)}`);
  }
  return `M${pts.join('L')}Z`;
}
// A boomerang, about 100 wide, standing like a caret.
const BOOMERANG = 'M-50 22C-32-14-16-27 0-27S32-14 50 22C52 28 46 31 42 26C27 7 13-3 0-3S-27 7-42 26C-46 31-52 28-50 22Z';
const boomerang = (x, y, size, turn = 0, attrs = '') => `<path d="${BOOMERANG}" transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(turn)}) scale(${f1(size) / 100})" ${attrs}/>`;
const ball = (x, y, r, color) => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${r}" fill="${color}"/><circle cx="${f1(x - r * 0.3)}" cy="${f1(y - r * 0.35)}" r="${f1(r * 0.35)}" fill="#fff" opacity=".85"/>`;
const ends = (markup) => markup + `<g transform="scale(-1 1)">${markup}</g>`;
const quarters = (markup) => ends(markup + `<g transform="scale(1 -1)">${markup}</g>`);

// Sprinkles that are the same every time, all along the rail and up to `deep` inside it.
function sprinkle(count, seed, outer, deep) {
  let n = seed;
  const rnd = () => { n = (n * 48271) % 2147483647; return n / 2147483647; };
  const edge = spread(outer, count);
  return edge.map(([x, y], i) => { const [nx, ny] = normal(edge, i), d = rnd() * deep, a = (rnd() - 0.5) * 12; return [x - nx * d - ny * a, y - ny * d + nx * a, rnd(), rnd()]; });
}
const specks = (list) => list.map(([x, y]) => `M${f1(x)} ${f1(y)}h.1`).join('');

const METALS = {
  chrome: ['#ffffff', '#8fa3ad', '#eef6f8', '#61757f', '#dbe7eb', '#8c9fa8', '#ffffff'],
  gold: ['#fff7dc', '#c9a052', '#fdeebc', '#94702c', '#f3dba0', '#b98d3e', '#fff3cd'],
  copper: ['#ffd9bd', '#b5602f', '#f3a775', '#7c3715', '#e08a55', '#99491f', '#ffd2b0'],
};
const metal = (id, name, L, S) => `<linearGradient id="${id}-${name}" gradientUnits="userSpaceOnUse" x1="${-L}" y1="${-S}" x2="${L}" y2="${S}">${METALS[name].map((c, i, all) => `<stop offset="${f1((i / (all.length - 1)) * 100)}%" stop-color="${c}"/>`).join('')}</linearGradient>`;
const across = (id, S, ...stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${-S}" x2="0" y2="${S}">${stops.map((c, i) => `<stop offset="${f1((i / (stops.length - 1)) * 100)}%" stop-color="${c}"/>`).join('')}</linearGradient>`;

// ----- the designs -----

const DESIGNS = {
  // Butterfly roof: both long sides dip in the middle and sweep up to the ends, with
  // cream wedges let into the walnut like the eaves of a drive-in.
  walnut: {
    outer: ({ L, S, k }) => mirrored([[L + 8, S * 0.42, 90 * k], [L - 128 * k, S + 14 * k, 60 * k], [0, S - 24 * k, 240 * k]]),
    inner: ({ L, S, k }) => mirrored([[L - 28, S * 0.36, 90 * k], [L - 142 * k, S - 24, 60 * k], [0, S - 24 * k - 27, 240 * k]]),
    trim: ({ inner }) => `<path d="${line(inset(inner, 15))}" stroke="#7fe0d6" stroke-width="2.500" opacity=".75"/>`,
    body: ({ id, L, S, k, outer }) => `<defs>${across(`${id}-wood`, S, '#a86a3a', '#6f3f1d', '#8d5529', '#6a3b1b', '#a4673a')}${metal(id, 'chrome', L, S)}</defs>
      <path d="${line(outer)}" fill="url(#${id}-wood)"/>
      <g fill="none" stroke="#3f2210" stroke-width="1.300" opacity=".45">${[7, 12, 16, 22].map((d, n) => `<path d="${line(spread(outer, 200).map(([x, y], i, all) => { const [nx, ny] = normal(all, i), w = d + 2.2 * Math.sin(i / (5 + n * 2) + n); return [x - nx * w, y - ny * w]; }))}"/>`).join('')}</g>
      <path d="${line(outer)}" fill="none" stroke="url(#${id}-chrome)" stroke-width="4"/>
      ${quarters(`<path d="M${f1(26 * k)} ${f1(S - 26 * k)}L${f1(L - 122 * k)} ${f1(S + 14 * k)}L${f1(L - 104 * k)} ${f1(S - 10)}Z" fill="#fff3d9"/><path d="M${f1(120 * k)} ${f1(S - 22 * k)}L${f1(L - 111 * k)} ${f1(S + 2 * k)}L${f1(L - 104 * k)} ${f1(S - 11)}Z" fill="#ff7a62"/>`)}
`,
    lip: '#fff3d9', lip2: '#1aa39c',
    art: ({ L, S, k }) => ends(`<g fill="#bff5ec"><path d="M${L - 50} ${f1(-S * 0.5)}L${f1(L - 260 * k)} ${f1(-6 * k)}L${L - 50} ${f1(-S * 0.1)}Z" opacity=".10"/><path d="M${L - 50} ${f1(S * 0.5)}L${f1(L - 260 * k)} ${f1(6 * k)}L${L - 50} ${f1(S * 0.1)}Z" opacity=".10"/></g>`),
    emblem: () => `<path d="M-128-22L-10 26L-10 44L-122 2Z" fill="#fff3d9"/><path d="M128-22L10 26L10 44L122 2Z" fill="#fff3d9"/><path d="M-92 24L-10 56V66Z" fill="#ff7a62"/><path d="M92 24L10 56V66Z" fill="#ff7a62"/><path d="M-4 0H4V84H-4Z" fill="#ffe08a"/><path d="${burst(0, -38, 50, { rays: 8, short: 0.45 })}" fill="#ffe08a"/><circle cy="-38" r="7" fill="#ff7a62"/>`,
  },

  // A diner booth: puffed cream vinyl all round, chrome buttons in the seams, and
  // parabolic arches on cherry.
  ivory: {
    outer: ({ L, S, k }) => oval(L - 2, S - 2, 3.3, (t) => 13 * k * Math.abs(Math.sin(t * 22 * Math.PI)) ** 0.7 - 2),
    inner: ({ L, S }) => oval(L - 36, S - 36, 3.1),
    trim: ({ inner }) => `<path d="${line(inset(inner, 14))}" stroke="#ffe08a" stroke-width="2.500" opacity=".7"/>`,
    body: ({ id, L, S, outer, inner }) => {
      const seams = Array.from({ length: 22 }, (_, i) => { const e = spread(oval(L - 4, S - 4, 3.3), 440), a = e[i * 20], n = normal(e, i * 20); return [a, [a[0] - n[0] * 34, a[1] - n[1] * 34]]; });
      const seam = (dx) => seams.map(([a, b]) => `M${f1(a[0] + dx)} ${f1(a[1] + dx)}L${f1(b[0] + dx)} ${f1(b[1] + dx)}`).join('');
      return `<defs>${across(`${id}-vinyl`, S, '#fffaf0', '#f2e2c2', '#fff6e4', '#ecd8b2', '#fdf0d8')}${metal(id, 'chrome', L, S)}</defs>
      <path d="${line(outer)}" fill="url(#${id}-vinyl)"/>
      <path d="${line(inset(oval(L, S, 3.3), 12))}" fill="none" stroke="#fff" stroke-width="7" opacity=".7"/>
      <path d="${line(inset(inner, -6))}" fill="none" stroke="#b99a63" stroke-width="10" opacity=".45"/>
      <path d="${seam(1.6)}" stroke="#fff" stroke-width="2"/><path d="${seam(0)}" stroke="#a98a55" stroke-width="2.200"/>
      ${seams.map(([a, b]) => ball((a[0] * 0.62 + b[0] * 0.38), (a[1] * 0.62 + b[1] * 0.38), 4, `url(#${id}-chrome)`)).join('')}
      <path class="edge" d="${line(outer)}" fill="none" stroke="#d4213d" stroke-width="4"/>`;
    },
    lip: 'chrome', lip2: '#7a0f22',
    art: ({ L, S, k }) => ends(`<g fill="none" stroke="#ffd9c4" opacity=".11">${[[0.62, 230, 13], [0.42, 168, 10], [0.22, 104, 8]].map(([h, w, s]) => `<path d="M${L - 44} ${f1(-S * h)}Q${f1(L - 44 - 2 * w * k)} 0 ${L - 44} ${f1(S * h)}" stroke-width="${f1(s * k)}"/>`).join('')}</g>`),
    emblem: () => `<g fill="none"><path d="M-104 84Q0-168 104 84" stroke="#fff3d9" stroke-width="9"/><path d="M-78 84Q0-118 78 84" stroke="#a9e5cf" stroke-width="7"/><path d="M-52 84Q0-62 52 84" stroke="#ffe08a" stroke-width="7"/></g><path d="M-132 82H132L116 92H-116Z" fill="#fff3d9"/><path d="${burst(0, -84, 48, { rays: 8, short: 0.5, waist: 0.12 })}" fill="#ffe08a"/>${boomerang(0, 50, 44, 0, 'fill="#ff7a62"')}`,
  },

  // The atom: a true oval in beaten copper with two orbits swinging out past the edge.
  copper: {
    outer: ({ L, S }) => oval(L + 2, S + 6, 2.35),
    inner: ({ L, S }) => oval(L - 27, S - 22, 2.4),
    trim: ({ inner, L, S }) => `<path d="${line(inset(inner, 13))}" stroke="#f0a06c" stroke-width="2.500" opacity=".85"/><path d="${line(oval(L - 47, S - 42, 2.4))}" stroke="#a9e5cf" stroke-width="3" stroke-linecap="round" stroke-dasharray="0 17" opacity=".45"/>`,
    body: ({ id, L, S, k, tall, outer }) => {
      const rx = L + (tall ? 16 : 36), ry = S * 0.86, orbit = (turn) => `<ellipse rx="${rx}" ry="${f1(ry)}" transform="rotate(${turn})"/>`;
      const on = (turn, t) => { const a = (turn * Math.PI) / 180, x = rx * Math.cos(t), y = ry * Math.sin(t); return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
      const dents = sprinkle(tall ? 170 : 230, 77, outer, 27);
      return `<defs>${metal(id, 'copper', L, S)}<clipPath id="${id}-in"><path d="${line(outer)}"/></clipPath></defs>
      <path d="${line(outer)}" fill="url(#${id}-copper)"/>
      <g clip-path="url(#${id}-in)" fill="none" stroke-linecap="round"><path d="${specks(dents)}" stroke="#5a240b" stroke-width="12" opacity=".3"/><path d="${specks(dents.map(([x, y]) => [x - 1.8, y - 2]))}" stroke="#ffe3cc" stroke-width="8.5" opacity=".34"/></g>
      <path class="edge" d="${line(outer)}" fill="none" stroke="#ffd9bd" stroke-width="2.500"/>
      <g fill="none"><g stroke="#062b31" stroke-width="9" opacity=".55">${orbit(13)}${orbit(-13)}</g><g stroke="#8be8dc" stroke-width="4.500">${orbit(13)}</g><g stroke="#ffe08a" stroke-width="4.500">${orbit(-13)}</g></g>
      ${[[13, 0.2, '#ff7a62'], [13, 0.2 + Math.PI, '#ff7a62'], [-13, -0.2, '#1fb8ae'], [-13, Math.PI - 0.2, '#1fb8ae']].map(([turn, t, c]) => ball(...on(turn, t), f1(12 * k + 1), c)).join('')}`;
    },
    lip: '#5a240b', lip2: '#ffc79f',
    art: ({ L, S, k }) => ends(`<g fill="none" stroke="#bff5ec" stroke-width="${f1(5 * k)}" opacity=".10"><ellipse cx="${f1(L - 130 * k)}" rx="${f1(112 * k)}" ry="${f1(40 * k)}" transform="rotate(32 ${f1(L - 130 * k)} 0)"/><ellipse cx="${f1(L - 130 * k)}" rx="${f1(112 * k)}" ry="${f1(40 * k)}" transform="rotate(-32 ${f1(L - 130 * k)} 0)"/></g>`),
    emblem: () => `<g fill="none" stroke-width="6"><ellipse rx="122" ry="40" stroke="#f0a06c"/><ellipse rx="122" ry="40" transform="rotate(52)" stroke="#a9e5cf"/><ellipse rx="122" ry="40" transform="rotate(-52)" stroke="#ffe08a"/></g>${ball(122, 0, 9, '#ff7a62')}${ball(-75, -96, 9, '#ff7a62')}${ball(-75, 96, 9, '#ff7a62')}<circle r="20" fill="#f0a06c"/><path d="${burst(0, 0, 17, { rays: 8, short: 0.6, waist: 0.3 })}" fill="#fff3d9"/>`,
  },

  // A bank lobby in 1957: black terrazzo with coloured marble chips and brass strips,
  // cut as a long diamond, and a sunburst clock on the wall.
  marble: {
    outer: ({ L, S, k }) => mirrored([[L + 30 * k, 0, 80 * k], [L - 128 * k, S + 6, 110 * k]]),
    inner: ({ L, S, k }) => mirrored([[L - 12 * k, 0, 80 * k], [L - 152 * k, S - 25, 110 * k]]),
    trim: ({ inner }) => `<path d="${line(inset(inner, 13))}" stroke="#f3dba0" stroke-width="2.500" opacity=".8"/>`,
    body: ({ id, L, S, k, tall, outer }) => {
      const chips = sprinkle(tall ? 330 : 460, 4242, outer, 32), colors = ['#fff3d9', '#ff7a62', '#a9e5cf', '#ffe08a', '#2bb6b0'];
      const chip = ([x, y, a, b]) => { const r = 2.6 + a * 5, t = b * TAU; return `M${[0, 1.4, 2.9, 4.5].map((o, i) => `${f1(x + Math.cos(t + o) * r * (i % 2 ? 0.7 : 1))} ${f1(y + Math.sin(t + o) * r * (i % 2 ? 1 : 0.75))}`).join('L')}Z`; };
      const strips = [0.32, 0.62, 1].map((q) => [q * (L - 140 * k), S]);
      return `<defs>${metal(id, 'gold', L, S)}<clipPath id="${id}-in"><path d="${line(outer)}"/></clipPath></defs>
      <path d="${line(outer)}" fill="#17161b"/>
      <g clip-path="url(#${id}-in)">${colors.map((c, i) => `<path d="${chips.filter((_, n) => n % 7 === i || (i === 0 && n % 7 > 4)).map(chip).join('')}" fill="${c}" opacity="${i ? 0.9 : 0.75}"/>`).join('')}
      <path d="M0 ${-S - 9}V${S + 9}M${-L - 40} 0H${L + 40}${strips.map(([x, y]) => `M${f1(x)} ${y + 20}L${f1(x * 0.86)} ${f1(y * 0.7)}M${f1(-x)} ${y + 20}L${f1(-x * 0.86)} ${f1(y * 0.7)}M${f1(x)} ${-y - 20}L${f1(x * 0.86)} ${f1(-y * 0.7)}M${f1(-x)} ${-y - 20}L${f1(-x * 0.86)} ${f1(-y * 0.7)}`).join('')}" stroke="url(#${id}-gold)" stroke-width="3.500"/></g>
      <path class="edge" d="${line(outer)}" fill="none" stroke="url(#${id}-gold)" stroke-width="6"/>`;
    },
    lip: 'gold', lip2: '#17161b',
    art: ({ L, k }) => ends(`<g fill="#ffe3b8" opacity=".12">${[-66, -48, -32, -16, 0, 16, 32, 48, 66].map((deg, i) => { const r = (i % 2 ? 120 : 205) * k; return `<path d="M-30 ${f1(-5 * k)}L${f1(-r)} 0L-30 ${f1(5 * k)}Z" transform="translate(${f1(L - 42 * k)} 0) rotate(${deg})"/>`; }).join('')}</g>`),
    emblem: () => `<g fill="#f3dba0">${Array.from({ length: 12 }, (_, i) => `<g transform="rotate(${i * 30})"><path d="M-3.500-44L0${i % 2 ? '-92' : '-116'}L3.500-44Z"/>${i % 2 ? '<circle cy="-96" r="6" fill="#a9e5cf"/>' : '<path d="M0-126l7 11-7 11-7-11Z"/>'}</g>`).join('')}<circle r="46"/></g><circle r="38" fill="#17161b"/><path d="M-3 4L0-30 3 4ZM-3-3L20 14 3 3Z" fill="#fff3d9"/><circle r="4.500" fill="#ff7a62"/>`,
  },

  // A motel sign at night: the whole table leans forward, with a fin at two corners, a
  // row of bulbs and two neon tubes.
  neon: {
    outer: ({ L, S, k, tall }) => { const e = tall ? 16 : 34; return corners([[L - 22 * k, S * 0.3, 90 * k], [L - 84 * k, S, 120 * k], [-L - e, S + 4, 34 * k], [-L + 22 * k, -S * 0.3, 90 * k], [-L + 84 * k, -S, 120 * k], [L + e, -S - 4, 34 * k]]); },
    inner: ({ L, S, k }) => corners([[L - 50 * k, S * 0.3, 90 * k], [L - 110 * k, S - 30, 110 * k], [-L + 42 * k, S - 30, 110 * k], [-L + 50 * k, -S * 0.3, 90 * k], [-L + 110 * k, -S + 30, 110 * k], [L - 42 * k, -S + 30, 110 * k]]),
    trim: ({ inner }) => `<path d="${line(inset(inner, 16))}" stroke="#57e0d6" stroke-width="2.500" opacity=".55"/>`,
    body: ({ id, L, S, outer, inner }) => { const row = inset(inner, -13), bulbs = line(row), dots = `stroke-dasharray="0 ${gap(row, 27)}"`; return `<defs>${across(`${id}-tin`, S, '#24485a', '#0e2230', '#173546', '#0b1c28', '#1f4051')}${metal(id, 'chrome', L, S)}</defs>
      <path d="${line(outer)}" fill="url(#${id}-tin)"/>
      <path class="edge" d="${line(outer)}" fill="none" stroke="url(#${id}-chrome)" stroke-width="5"/>
      <g fill="none" stroke-linecap="round"><path d="${bulbs}" stroke="#ffb347" stroke-width="17" ${dots} opacity=".28"/><path d="${bulbs}" stroke="#ffe08a" stroke-width="9" ${dots}/><path d="${bulbs}" stroke="#fffbe8" stroke-width="4" ${dots}/></g>`; },
    glow: ({ inner }) => { const d = line(inner); return `<g fill="none" stroke="#ff6a52"><path d="${d}" stroke-width="20" opacity=".16"/><path d="${d}" stroke-width="12" opacity=".3"/><path d="${d}" stroke-width="5.500" stroke="#ff8a76"/><path d="${d}" stroke-width="2" stroke="#fff0ea"/></g>`; },
    art: ({ L, S, k }) => `<g fill="#7ff0e6" opacity=".09">${[0, 1, 2].map((i) => { const x = L - (92 + i * 58) * k, w = 22 * k, h = S * (0.5 - i * 0.12); return `<path d="M${f1(x - 40 * k)} ${f1(-h)}H${f1(x - 40 * k + w)}L${f1(x + w)} 0L${f1(x - 40 * k + w)} ${f1(h)}H${f1(x - 40 * k)}L${f1(x)} 0Z"/>`; }).map((p) => p + `<g transform="rotate(180)">${p}</g>`).join('')}</g>`,
    emblem: () => { const sign = 'M-122 58C-78-28-40-58 0-58S78-28 122 58C126 70 112 78 102 66C66 18 32-4 0-4S-66 18-102 66C-112 78-126 70-122 58Z', star = burst(0, -72, 60, { rays: 8, short: 0.45, waist: 0.14 }); return `<g fill="none" stroke-linejoin="round"><path d="${sign}" stroke="#ff6a52" stroke-width="13" opacity=".28"/><path d="${sign}" stroke="#ff8a76" stroke-width="5"/><path d="${star}" stroke="#2bd6ca" stroke-width="12" opacity=".28"/><path d="${star}" stroke="#7ff0e6" stroke-width="4.500"/></g>${boomerang(0, 44, 104, 0, 'fill="none" stroke="#ffe08a" stroke-width="4.5" stroke-linejoin="round"')}`; },
  },

  // Tail fins: turquoise metal-flake with chrome spears, a fin and a tail light at each
  // corner, and a peacock's tail fanned out at both ends.
  peacock: {
    outer: ({ L, S, k, tall }) => mirrored([[L - 2, 0, 60 * k], [L - 6 * k, S * 0.5, 70 * k], [L + (tall ? 18 : 32), S + (tall ? 5 : 10), 16 * k], [L * 0.52, S - 6, 160 * k]]),
    inner: ({ L, S }) => oval(L - 34, S - 32, 2.9),
    trim: ({ inner }) => `<path d="${line(inset(inner, 13))}" stroke="#f3dba0" stroke-width="2.500" opacity=".85"/><path d="${line(inset(inner, 20))}" stroke="#8be8dc" stroke-width="1.500" opacity=".6"/>`,
    body: ({ id, L, S, k, tall, outer }) => {
      const flakes = sprinkle(tall ? 420 : 620, 31337, outer, 74), tip = [L + (tall ? 18 : 32), S + (tall ? 5 : 10)];
      return `<defs>${across(`${id}-paint`, S, '#36bdb4', '#118f8b', '#0a6168', '#118f8b', '#2fb3aa')}${metal(id, 'chrome', L, S)}<clipPath id="${id}-in"><path d="${line(outer)}"/></clipPath></defs>
      <path d="${line(outer)}" fill="url(#${id}-paint)"/>
      <g clip-path="url(#${id}-in)" stroke-linecap="round" fill="none"><path d="${specks(flakes.filter((_, i) => i % 3))}" stroke="#eafffb" stroke-width="2.200" opacity=".75"/><path d="${specks(flakes.filter((_, i) => !(i % 3)))}" stroke="#ffe08a" stroke-width="2.600" opacity=".8"/></g>
      ${quarters(`<path d="M0 ${f1(S - 15)}L${f1(L - 150 * k)} ${f1(S - 13)}L${f1(tip[0] - 26 * k)} ${f1(tip[1] - 13 * k)}L${f1(L - 150 * k)} ${f1(S - 6)}L0 ${f1(S - 11)}Z" fill="url(#${id}-chrome)"/>`)}
      <path class="edge" d="${line(outer)}" fill="none" stroke="url(#${id}-chrome)" stroke-width="5"/>
      ${quarters(`<g transform="translate(${f1(tip[0] - 15 * k)} ${f1(tip[1] - 13 * k)}) rotate(38)"><path d="M${f1(-17 * k)} ${f1(-9 * k)}H${f1(6 * k)}L${f1(20 * k)} 0L${f1(6 * k)} ${f1(9 * k)}H${f1(-17 * k)}Z" fill="#d4213d" stroke="url(#${id}-chrome)" stroke-width="3"/><path d="M${f1(-10 * k)} ${f1(-4 * k)}H${f1(6 * k)}" stroke="#ffb3a6" stroke-width="2.500" stroke-linecap="round"/></g>`)}`;
    },
    lip: 'chrome', lip2: '#f3dba0',
    art: ({ L, k }) => ends(`<g transform="translate(${f1(L - 40)} 0) scale(${f1(k * 10) / 10})">${[-60, -40, -20, 0, 20, 40, 60].map((deg, i) => { const r = i % 2 ? 158 : 196; return `<g transform="rotate(${deg})"><path d="M0 0Q${-r * 0.72} -44 ${-r} 0Q${-r * 0.72} 44 0 0Z" fill="#8be8dc" opacity=".07"/><circle cx="${-r + 36}" r="12" fill="none" stroke="#f3dba0" stroke-width="4" opacity=".16"/></g>`; }).join('')}</g>`),
    emblem: () => Array.from({ length: 9 }, (_, i) => { const deg = -80 + i * 20, r = i % 2 ? 108 : 128; return `<g transform="translate(0 62) rotate(${deg})"><path d="M0 0Q-24 ${-r * 0.7} 0 ${-r}Q24 ${-r * 0.7} 0 0Z" fill="${i % 2 ? '#1fb8ae' : '#0f8f93'}" stroke="#f3dba0" stroke-width="2.500"/><circle cy="${-r + 30}" r="9.500" fill="#ffe08a"/><circle cy="${-r + 30}" r="5" fill="${i % 2 ? '#d4213d' : '#ff7a62'}"/></g>`; }).join('') + '<path d="M-22 62A22 22 0 0 1 22 62L0 84Z" fill="#f3dba0"/>',
  },

  // Gold brocade, the showpiece: garnet lacquer between four layers of metal, a boss on
  // every corner, starbursts and boomerangs in champagne gold, and a great medallion.
  brocade: {
    outer: ({ L, S }) => oval(L + 2, S, 3.6),
    inner: ({ L, S }) => oval(L - 44, S - 42, 3.3),
    trim: () => '',
    body: ({ id, L, S, k, tall, outer, inner }) => {
      const beads = inset(inner, -8), mid = spread(inset(outer, 19), tall ? 44 : 60), boss = [L - 74 * k, S - 34 * k], R = f1(44 * k + (tall ? 2 : 0));
      const near = ([x, y]) => Math.hypot(Math.abs(x) - boss[0], Math.abs(y) - boss[1]) < R + 13;
      return `<defs>${across(`${id}-lacquer`, S, '#a3203c', '#5b0a1c', '#7d1229', '#4c0817', '#981b36')}${metal(id, 'gold', L, S)}${metal(id, 'chrome', L, S)}</defs>
      ${quarters(`<circle cx="${f1(boss[0])}" cy="${f1(boss[1])}" r="${f1(R + 5)}" fill="#6b4c17"/><circle cx="${f1(boss[0])}" cy="${f1(boss[1])}" r="${f1(R + 3)}" fill="url(#${id}-gold)"/>`)}
      <path d="${line(outer)}" fill="url(#${id}-lacquer)"/>
      <path class="edge" d="${line(outer)}" fill="none" stroke="#6b4c17" stroke-width="13"/><path d="${line(outer)}" fill="none" stroke="url(#${id}-gold)" stroke-width="9"/>
      <path d="${line(inset(outer, 8))}" fill="none" stroke="url(#${id}-chrome)" stroke-width="1.800"/>
      <path d="${line(beads)}" fill="none" stroke="#6b4c17" stroke-width="10"/><path d="${line(beads)}" fill="none" stroke="url(#${id}-gold)" stroke-width="7"/>
      <path d="${line(beads)}" fill="none" stroke="#fffaf0" stroke-width="3.600" stroke-linecap="round" stroke-dasharray="0 ${gap(beads, 11)}"/>
      <g fill="#f3dba0">${mid.map((p, i) => { if (near(p)) return ''; const [nx, ny] = normal(mid, i); return i % 2 ? `<path d="${burst(p[0], p[1], 11, { rays: 8, short: 0.55, waist: 0.2 })}"/>` : boomerang(p[0], p[1], 27, (Math.atan2(ny, nx) * 180) / Math.PI + 90); }).join('')}</g>
      ${quarters(`<g transform="translate(${f1(boss[0])} ${f1(boss[1])})"><circle r="${R}" fill="#6b4c17"/><circle r="${f1(R - 2)}" fill="url(#${id}-gold)"/><circle r="${f1(R - 8 * k)}" fill="#5b0a1c"/><circle r="${f1(R - 11 * k)}" fill="none" stroke="#fffaf0" stroke-width="2.200" stroke-linecap="round" stroke-dasharray="0 6.500"/><path d="${burst(0, 0, R - 12 * k, { rays: 16, short: 0.6, waist: 0.24 })}" fill="#fdeebc"/><circle r="${f1(5 * k)}" fill="#d4213d"/></g>`)}`;
    },
    lip: 'chrome', lip2: '#3b0612',
    emblem: () => `<g fill="none"><circle r="122" stroke="#6b4c17" stroke-width="9"/><circle r="122" stroke="#f3dba0" stroke-width="5.500"/><circle r="112" stroke="#fffaf0" stroke-width="3.500" stroke-linecap="round" stroke-dasharray="0 10.050"/><circle r="102" stroke="#c9a052" stroke-width="2.500"/></g>
      <path d="${burst(0, 0, 97, { rays: 16, short: 0.7, waist: 0.3 })}" fill="#94702c"/><path d="${burst(0, 0, 92, { rays: 16, short: 0.56, waist: 0.2 })}" fill="#fdeebc"/>
      ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<g transform="rotate(${i * 45 + 22.5})">${boomerang(0, -76, 44, 0, 'fill="#5b0a1c" stroke="#5b0a1c" stroke-width="16"')}${boomerang(0, -76, 44, 0, 'fill="#e6c277"')}</g>`).join('')}
      <circle r="21" fill="#94702c"/><circle r="18" fill="#7d1229"/><path d="${burst(0, 0, 16, { rays: 8, short: 0.55, waist: 0.22 })}" fill="#fffaf0"/>`,
  },
};

// Brocade's felt, which also goes into the opening of any other table design.
const brocadeArt = ({ L, S, k, inner }) => {
  const thin = (d, color, w, extra = '') => `<path d="${line(inset(inner, d))}" fill="none" stroke="${color}" stroke-width="${w}" ${extra}/>`;
  return `<g opacity=".2">${quarters(`<path d="${burst(L * 0.54, S * 0.5, 88 * k, { rays: 16, short: 0.55, waist: 0.14 })}" fill="#e8c884"/>`)}</g>
    <g fill="#e8c884" opacity=".16">${ends(boomerang(L - 100 * k, 0, 190 * k, 90) + boomerang(L - 146 * k, 0, 116 * k, 90))}</g>
    ${thin(10, '#94702c', 6)}${thin(10, '#f3dba0', 3.5)}${thin(17, '#dbe7eb', 1.3, 'opacity=".8"')}${thin(23, '#f3dba0', 3.2, `stroke-linecap="round" stroke-dasharray="0 ${gap(inset(inner, 23), 12)}" opacity=".8"`)}`;
};

// ----- putting a table together -----

let made = 0;
const known = (name) => (Object.hasOwn(DESIGNS, name ?? '') && name !== 'brocade' ? name : null);

// Returns { design, behind, inlay, emblem, clip } for what a host is wearing, or null
// when it is a plain cloth on the house table.
export function drawTable({ cloth, rail }, tall = false) {
  const brocade = cloth === 'cloth-brocade', name = known(rail?.slice(5)) ?? (brocade ? 'brocade' : null);
  if (!name) return null;
  const d = DESIGNS[name], id = `t${++made}`;
  const g = tall ? { L: 320, S: 193 } : { L: 460, S: 256 };
  Object.assign(g, { id, tall, k: g.S / 256 });
  g.outer = d.outer(g); g.inner = d.inner(g);
  const lying = (markup) => (tall ? `<g transform="rotate(90)">${markup}</g>` : markup);
  const box = tall ? [386, 640] : [920, 512], view = `viewBox="${-box[0] / 2} ${-box[1] / 2} ${box[0]} ${box[1]}"`;
  const opening = line(g.inner), paint = (c) => (METALS[c] ? `url(#${id}-${c}2)` : c);
  const lip = d.glow ? '' : `<path d="${opening}" fill="none" stroke="${paint(d.lip2)}" stroke-width="9"/><path d="${opening}" fill="none" stroke="${paint(d.lip)}" stroke-width="5"/>`;
  // The shade under the table and inside the opening is made of a few flat layers. A
  // blur would look the same and cost far more on a phone.
  const shade = [[0, 6, 6, 0.3], [0, 12, 18, 0.2], [0, 18, 34, 0.14]].map(([x, y, w, o]) => `<path d="${line(g.outer)}" transform="translate(${tall ? y : x} ${tall ? 0 : y})" stroke="#000" stroke-width="${w}" opacity="${o}"/>`).join('');
  const inside = [[64, 0.1], [40, 0.12], [20, 0.16]].map(([w, o]) => `<path d="${opening}" stroke-width="${w}" opacity="${o}"/>`).join('');
  const metals = [d.lip, d.lip2].filter((c) => METALS[c]).map((c) => metal(id, c, g.L, g.S).replace(`${id}-${c}`, `${id}-${c}2`)).join('');
  return {
    design: name,
    behind: `<svg ${view}>${lying(shade + d.body(g))}</svg>`,
    inlay: `<svg ${view}><defs>${metals}<clipPath id="${id}-felt"><path d="${opening}"/></clipPath></defs>${lying(`<g clip-path="url(#${id}-felt)"><g fill="none" stroke="#000">${inside}</g>${brocade ? brocadeArt(g) : cloth ? '' : d.art(g)}</g>${brocade ? '' : `<g fill="none">${d.trim(g)}</g>`}${lip}`)}</svg>`,
    glow: d.glow ? `<svg ${view}>${lying(d.glow(g))}</svg>` : null,
    emblem: `<svg viewBox="-140 -140 280 280">${(brocade ? DESIGNS.brocade : d).emblem()}</svg>`,
    // The felt is cut to the opening. In percent, so it follows every size.
    clip: `polygon(${(tall ? g.inner.map(([x, y]) => [-y, x]) : g.inner).map(([x, y]) => `${f1((x / box[0] + 0.5) * 1000) / 10}% ${f1((y / box[1] + 0.5) * 1000) / 10}%`).join(',')})`,
  };
}
