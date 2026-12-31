// How everything from the shop looks. The ids match server/shop.js. Plain cloths and
// name styles are in css/looks.css, table designs in tables.js, the rest is drawn here.

import { h, svg, CHIP_COLORS } from './ui.js';
import { drawTable } from './tables.js';

const IVORY = '#fbf3df';

// ----- avatars, drawn inside the middle of a chip (centre 32,32, radius 21) -----

const AVATARS = {
  cat: ['#4a5d8f', '<path d="M19 45V25l4-8 6 6h6l6-6 4 8v20q-13 8-26 0Z" fill="#2b2530"/><path d="M23.500 28.500q3.500-3 6 1-3.500 3-6-1ZM40.500 28.500q-3.500-3-6 1 3.500 3 6-1Z" fill="#ffd34d"/><path d="M30 34h4l-2 2.500Z" fill="#ff9aa8"/><path d="M21 35l7 1M21 39l7-1M43 35l-7 1M43 39l-7-1" stroke="#fbf3df" stroke-width=".9"/>'],
  owl: ['#27365c', '<path d="M18 19q6 4 14 1 8 3 14-1v18a14 13 0 0 1-28 0Z" fill="#8a5a34"/><path d="M24 38h16q-1 10-8 11-7-1-8-11Z" fill="#d9b382"/><circle cx="25.500" cy="28.500" r="6" fill="#fbf3df"/><circle cx="38.500" cy="28.500" r="6" fill="#fbf3df"/><circle cx="26.500" cy="28.500" r="2.800" fill="#21090f"/><circle cx="37.500" cy="28.500" r="2.800" fill="#21090f"/><path d="M30 32h4l-2 4.500Z" fill="#f0a02c"/>'],
  cactus: ['#e8b06a', '<path d="M27 47V21a5 5 0 0 1 10 0v26Z" fill="#2f8a4e"/><path d="M27 38h-4a5 5 0 0 1-5-5v-4a2.500 2.500 0 0 1 5 0v4h4ZM37 34h4v-6a2.500 2.500 0 0 1 5 0v6a5 5 0 0 1-5 5h-4Z" fill="#2f8a4e"/><path d="M32 19v26M29.500 22v20M34.500 22v20" stroke="#1d5f34" stroke-width=".9"/><path d="M22 45h20l-2 6H24Z" fill="#b5492c"/><circle cx="32" cy="15.500" r="2.600" fill="#e94f82"/>'],
  fox: ['#2f6b58', '<path d="M17 17l9 6h12l9-6-1 16-14 16-14-16Z" fill="#e2702a"/><path d="M18 33l10 1 4 15Zm28 0-10 1-4 15Z" fill="#fbf3df"/><path d="M19.500 20.500l5 3.500-4 4ZM44.500 20.500l-5 3.500 4 4Z" fill="#7a3110"/><circle cx="26" cy="31" r="1.900" fill="#21090f"/><circle cx="38" cy="31" r="1.900" fill="#21090f"/><path d="M29.500 44.500h5L32 49Z" fill="#21090f"/>'],
  dice: ['#5a1f6b', '<g transform="rotate(-14 26 35)"><rect x="17" y="26" width="18" height="18" rx="3.500" fill="#fbf3df"/><g fill="#c81e3a"><circle cx="21.500" cy="30.500" r="1.900"/><circle cx="30.500" cy="30.500" r="1.900"/><circle cx="26" cy="35" r="1.900"/><circle cx="21.500" cy="39.500" r="1.900"/><circle cx="30.500" cy="39.500" r="1.900"/></g></g><g transform="rotate(16 40 26)"><rect x="33" y="18" width="14" height="14" rx="3" fill="#c81e3a"/><g fill="#fbf3df"><circle cx="37" cy="22" r="1.600"/><circle cx="43" cy="28" r="1.600"/></g></g>'],
  rocket: ['#1c2550', '<g transform="rotate(38 32 32)"><path d="M32 12q8 8 8 19v7H24v-7q0-11 8-19Z" fill="#fbf3df"/><path d="M27.500 18Q32 12 32 12t4.500 6Z" fill="#c81e3a"/><circle cx="32" cy="26" r="3.600" fill="#3d8fd1"/><path d="M24 30l-5 9 5-1ZM40 30l5 9-5-1Z" fill="#c81e3a"/><path d="M27 39h10l-5 11Z" fill="#f5a524"/></g><g fill="#fbf3df"><circle cx="18" cy="24" r="1"/><circle cx="45" cy="44" r="1.200"/><circle cx="22" cy="17" r=".8"/></g>'],
  octopus: ['#0f6f86', '<path d="M20 31a12 13 0 0 1 24 0v6H20Z" fill="#e4577f"/><path d="M21 36q0 9-5 9M26 37q0 11-4 13M32 37v13M38 37q0 11 4 13M43 36q0 9 5 9" fill="none" stroke="#e4577f" stroke-width="4" stroke-linecap="round"/><circle cx="27.500" cy="30" r="3.200" fill="#fbf3df"/><circle cx="36.500" cy="30" r="3.200" fill="#fbf3df"/><circle cx="28" cy="30.500" r="1.500" fill="#21090f"/><circle cx="36" cy="30.500" r="1.500" fill="#21090f"/><path d="M29.500 35.500q2.500 2 5 0" stroke="#21090f" stroke-width="1.200" fill="none" stroke-linecap="round"/>'],
  moon: ['#171c3d', '<path d="M38 15a18 18 0 1 0 10 26A15.500 15.500 0 0 1 38 15Z" fill="#f5e3a1"/><g fill="#d9c071"><circle cx="24" cy="30" r="2.600"/><circle cx="30" cy="41" r="3.200"/><circle cx="22" cy="38" r="1.500"/></g><path d="m43 20 1.300 3.200 3.400.3-2.600 2.200.8 3.300-2.900-1.800-2.900 1.800.8-3.300-2.600-2.200 3.400-.3Z" fill="#fbf3df"/>'],
  tiger: ['#1d5b46', '<circle cx="20" cy="21" r="5" fill="#ef8e24"/><circle cx="44" cy="21" r="5" fill="#ef8e24"/><path d="M16 32a16 15 0 0 1 32 0q0 16-16 17-16-1-16-17Z" fill="#ef8e24"/><path d="M24 39q8-6 16 0-1 9-8 9.500-7-.5-8-9.500Z" fill="#fbf3df"/><path d="M32 17v7M27 18l1.500 5M37 18l-1.500 5M16.500 30l6 1.500M17 36l5.500-.5M47.500 30l-6 1.500M47 36l-5.500-.5" stroke="#21090f" stroke-width="2.200" stroke-linecap="round"/><path d="M22.500 30q4-3 6.500 1-4 2.500-6.500-1ZM41.500 30q-4-3-6.500 1 4 2.500 6.500-1Z" fill="#21090f"/><path d="M29.500 37h5L32 40Z" fill="#c81e3a"/><path d="M32 40v3m0 0q-2 2-4 .5M32 43q2 2 4 .5" stroke="#21090f" stroke-width="1.200" fill="none"/>'],
  phoenix: ['#3a0d2c', '<path d="M32 50q-7-6-5-14-9 3-13-8 6 2 9-1-6-3-6-10 8 7 15 8 7-1 15-8 0 7-6 10 3 3 9 1-4 11-13 8 2 8-5 14Z" fill="#f2622a"/><path d="M32 44q-4-5-2-11-5 0-8-4 5 1 10-1 5 2 10 1-3 4-8 4 2 6-2 11Z" fill="#ffc23d"/><circle cx="32" cy="21" r="4.200" fill="#ffc23d"/><path d="M32 17q-2-4 1-6 0 3 3 3-1 3-4 3ZM35.500 21l4 1-4 1.500Z" fill="#f2622a"/><circle cx="33" cy="20.500" r="1" fill="#21090f"/>'],
  crown: ['#6a0f24', '<path d="M17 41 14.500 23l9 7L32 16l8.500 14 9-7L47 41Z" fill="#f2c14e" stroke="#8f6420" stroke-width="1"/><path d="M17 42h30v5H17Z" fill="#e0ae4a" stroke="#8f6420" stroke-width="1"/><g stroke="#8f6420" stroke-width=".6"><circle cx="32" cy="36" r="3" fill="#c81e3a"/><circle cx="23.500" cy="37" r="2" fill="#3d8fd1"/><circle cx="40.500" cy="37" r="2" fill="#3d8fd1"/><circle cx="14.500" cy="22" r="2.200" fill="#fbf3df"/><circle cx="32" cy="15" r="2.400" fill="#fbf3df"/><circle cx="49.500" cy="22" r="2.200" fill="#fbf3df"/></g>'],
};

// ----- chip styles: the edge of your own chip, and the colours of what you bet -----
// Colours run from the dearest chip down to the 1.

const SPOTS = 'M32 1v10M32 53v10M1 32h10M53 32h10M10.100 10.100l7 7M46.900 46.900l7 7M53.900 10.100l-7 7M17.100 46.900l-7 7';
const spots = (color, width = 8.5, extra = '') => `<path d="${SPOTS}" stroke="${color}" stroke-width="${width}" ${extra}/>`;
const CHIPS = {
  mono: { base: '#1c1a1e', edge: () => spots('#f4f1ec', 11), dots: '#f4f1ec', bets: ['#f4f1ec', '#1c1a1e', '#8d8a90', '#f4f1ec', '#1c1a1e', '#8d8a90', '#1c1a1e', '#f4f1ec', '#1c1a1e', '#8d8a90', '#f4f1ec'], mark: '#c9c5bd' },
  candy: { base: '#f27aa5', edge: () => spots('#fff', 5) + `<g transform="rotate(22.500 32 32)">${spots('#7fd3d0', 5)}</g>`, dots: '#fff', bets: ['#f27aa5', '#7fd3d0', '#ffd166', '#b79ced', '#ff9770', '#9bdeac', '#f27aa5', '#7fd3d0', '#ffd166', '#b79ced', '#fff1e6'], mark: '#fff' },
  glass: { base: '#2f8f8a', edge: () => spots('#bff0e6', 7, 'opacity=".75"') + '<circle cx="32" cy="32" r="29.500" fill="none" stroke="#e6fffa" stroke-width="1.200" opacity=".7"/>', dots: '#dcfff7', bets: ['#1f6f8b', '#2f8f8a', '#5bb6a0', '#8fd0a8', '#1f6f8b', '#4a9fb5', '#2f8f8a', '#6fc3b8', '#a5dcc9', '#5bb6a0', '#d5f2ea'], mark: '#e6fffa' },
  clay: { base: '#a5512f', edge: () => spots('#e6c9a0', 6) + '<circle cx="32" cy="32" r="26" fill="none" stroke="#5e2a17" stroke-width="1.500"/>', dots: '#e6c9a0', bets: ['#7a3018', '#a5512f', '#c77d4c', '#6d5a45', '#8a6b3f', '#4d4a3c', '#a5512f', '#5e4a63', '#6b7a4c', '#96402c', '#d8c3a0'], mark: '#f0dcbc' },
  holo: { base: '#7d6bd6', edge: (id) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ff0e2"/><stop offset=".35" stop-color="#8f7bff"/><stop offset=".65" stop-color="#ff7bd0"/><stop offset="1" stop-color="#ffe27a"/></linearGradient></defs><circle cx="32" cy="32" r="31" fill="url(#${id})"/>${spots('#fff', 4, 'opacity=".85"')}`, dots: '#fff', bets: ['#5ff0e2', '#8f7bff', '#ff7bd0', '#ffe27a', '#6fb8ff', '#c58bff', '#5ff0e2', '#ff9ec4', '#8f7bff', '#ffcf8a', '#e5dcff'], mark: '#fff' },
  diamond: { base: '#0f1b3d', edge: () => '<g fill="#e9f6ff" stroke="#8fc6ee" stroke-width=".7">' + Array.from({ length: 12 }, (_, i) => `<path transform="rotate(${i * 30} 32 32)" d="M32 1.500l4 4.500-4 5-4-5Z"/>`).join('') + '</g>', dots: '#bfe4ff', bets: ['#e9f6ff', '#0f1b3d', '#8fc6ee', '#2b4a8f', '#e9f6ff', '#5b9bd5', '#0f1b3d', '#8fc6ee', '#2b4a8f', '#5b9bd5', '#e9f6ff'], mark: '#cfeaff' },
};

let nextId = 0;

// A player's chip: { color, name, bot, look }.
export function face({ color, name = '', bot = false, look = {} }) {
  const style = CHIPS[look.chips?.slice(6)], avatar = !bot && AVATARS[look.avatar?.slice(7)];
  const base = style?.base ?? CHIP_COLORS[color] ?? CHIP_COLORS[0], middle = avatar ? avatar[0] : base;
  const words = name.trim().split(/[\s_.-]+/).filter(Boolean);
  const letters = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)).toUpperCase();
  const robot = `<g fill="${IVORY}"><path d="M31 17h2v5h-2z"/><circle cx="32" cy="16.500" r="2.400"/><rect x="20" y="22" width="24" height="18" rx="5"/><path d="M26 42h12v3H26z"/></g><g fill="${base}"><circle cx="27" cy="29.500" r="2.800"/><circle cx="37" cy="29.500" r="2.800"/><path d="M27 34.500h10v2H27z"/></g>`;
  const el = svg(`<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="31" fill="${base}"/>${style ? style.edge(`holo${++nextId}`) : spots(IVORY)}
    <circle cx="32" cy="32" r="21.500" fill="${middle}"/>
    ${bot ? robot : avatar ? avatar[1] : `<text x="32" y="39" text-anchor="middle" font-size="19" font-weight="700" fill="${IVORY}"></text>`}
    <circle cx="32" cy="32" r="21.500" fill="none" stroke="${style?.dots ?? IVORY}" stroke-width="1.400" stroke-dasharray="2.600 2.200"/></svg>`, 'chip-face');
  const text = el.querySelector('text');
  if (text) text.textContent = letters;
  return el;
}

const VALUES = [1_000_000, 500_000, 100_000, 25_000, 5000, 1000, 500, 100, 25, 5, 1];
const PLAIN = ['#e9e2f7', '#128a96', '#d1488a', '#1f57b8', '#d9651a', '#d6a01d', '#6b2fa0', '#26222b', '#1c8a4d', '#c81e3a', '#d8d0bd'];

// A stack of chips worth `amount`, seen from the side.
export function chipStack(amount, most = 7, look = {}) {
  const style = CHIPS[look?.chips?.slice(6)], colors = style?.bets ?? PLAIN, mark = style?.mark ?? IVORY;
  const pile = [];
  let left = amount;
  VALUES.forEach((value, i) => { while (left >= value && pile.length < most) { pile.push(colors[i]); left -= value; } });
  const step = 6.5, height = 20 + pile.length * step;
  const parts = pile.map((color, i) => {
    const y = height - 9 - i * step;
    return `<path d="M2 ${y - 5}v5a18 7 0 0 0 36 0v-5Z" fill="${color}"/><path d="M8 ${y - .5}v5M20 ${y + 2}v5M32 ${y - .5}v5" stroke="${mark}" stroke-width="4.500"/>
      <ellipse cx="20" cy="${y - 5}" rx="18" ry="7" fill="${color}" stroke="rgba(0,0,0,.35)" stroke-width=".8"/>`;
  });
  parts.push(`<ellipse cx="20" cy="${height - 14 - (pile.length - 1) * step}" rx="11.500" ry="4" fill="none" stroke="${mark}" stroke-width="1.300" stroke-dasharray="3 2"/>`);
  return svg(`<svg viewBox="0 0 40 ${height}">${parts.join('')}</svg>`, 'chip-stack');
}

// ----- frames, drawn around a chip. The box is 84 wide with the chip in the middle. -----

const around = (count, draw) => Array.from({ length: count }, (_, i) => `<g transform="rotate(${(360 / count) * i} 42 42)">${draw(i)}</g>`).join('');
const FRAMES = {
  brass: () => '<circle cx="42" cy="42" r="35" fill="none" stroke="#8f6420" stroke-width="5"/><circle cx="42" cy="42" r="35.300" fill="none" stroke="#f0c566" stroke-width="3"/>',
  rope: () => '<circle cx="42" cy="42" r="35.500" fill="none" stroke="#8a5f33" stroke-width="6"/>' + around(30, () => '<path d="M39.500 9.500q3 1 4 -5.500" stroke="#e3bd84" stroke-width="2.600" fill="none"/>'),
  petals: () => around(14, (i) => `<ellipse cx="42" cy="6.800" rx="6" ry="5.800" fill="${i % 2 ? '#f6a5c0' : '#ec6a95'}"/>`) + '<circle cx="42" cy="42" r="33" fill="none" stroke="#fbd5e2" stroke-width="2"/>',
  sparks: () => '<circle cx="42" cy="42" r="34" fill="none" stroke="#5fd4ff" stroke-width="1.500"/>' + around(10, (i) => `<path d="M42 ${i % 2 ? 9 : 10.500}l${i % 2 ? '2.500-7.500-2.500-1.500-2.500 1.500' : '1.800-5-1.800-1-1.800 1'}Z" fill="${i % 2 ? '#fff3a6' : '#5fd4ff'}"/>`),
  flame: () => around(12, (i) => `<path d="M36 11q-1-6 4-${i % 2 ? 10 : 8}-1 4 2 4 3-1 2-3 5 4 3 9Z" fill="#e8421e"/><path d="M39 11q0-4 2.500-5 0 2 2 2 2 1 1.500 3Z" fill="#ffc23d"/>`) + '<circle cx="42" cy="42" r="32.500" fill="none" stroke="#8e1f10" stroke-width="2.500"/>',
  orbit: () => '<circle cx="42" cy="42" r="33" fill="none" stroke="#2a2f66" stroke-width="3"/><g fill="none" stroke="#9db4ff" stroke-width="1.400"><ellipse cx="42" cy="42" rx="40" ry="33" transform="rotate(28 42 42)"/><ellipse cx="42" cy="42" rx="40" ry="33" transform="rotate(-42 42 42)"/></g><circle cx="76" cy="61" r="4.500" fill="#ffb454"/><circle cx="12.500" cy="17" r="3.400" fill="#7fe3d4"/><circle cx="68" cy="13" r="2.300" fill="#fbf3df"/>',
  eclipse: () => around(24, (i) => `<path d="M40.500 9 42 ${i % 2 ? 0.5 : 4.500} 43.500 9Z" fill="#ffd98a"/>`) + '<circle cx="42" cy="42" r="34" fill="none" stroke="#ffb02e" stroke-width="4"/><circle cx="42" cy="42" r="32.500" fill="none" stroke="#120509" stroke-width="3"/><circle cx="66.500" cy="17.500" r="4" fill="#fff8df"/>',
};
export function frame(look) {
  const draw = FRAMES[look?.frame?.slice(6)];
  return draw ? svg(`<svg viewBox="0 0 84 84">${draw()}</svg>`, 'frame') : null;
}
// Chip and frame together, for lists and previews.
export const portrait = (p) => h('span', { class: 'portrait' }, frame(p.look), face(p));

// ----- names and tables -----

export const nameClass = (look) => (/^name-[a-z]+$/.test(look?.name ?? '') ? look.name : '');

// Puts a cloth and a table design on `rail`, which holds .felt. Does nothing when the
// table is already dressed that way, so it can be called for every move.
export function dressTable(rail, { cloth, rail: edge }, tall = false) {
  const key = `${cloth}|${edge}|${tall}`;
  if (rail.dataset.look === key) return;
  rail.dataset.look = key;
  const felt = rail.querySelector('.felt'), art = drawTable({ cloth, rail: edge }, tall);
  rail.className = ['rail', cloth, art && `designed on-${art.design}`].filter((c) => c && /^[a-z -]+$/.test(c)).join(' ');
  felt.style.clipPath = art?.clip ?? '';
  rail.replaceChildren(...(art ? [svg(art.behind, 'art'), felt, svg(art.inlay, 'art'), art.glow && svg(art.glow, 'art glow'), svg(art.emblem, 'emblem')].filter(Boolean) : [felt]));
}
export const miniTable = (look) => {
  const el = h('div', {}, h('div', { class: 'felt' }, h('div', { class: 'line' })));
  dressTable(el, look);
  return h('div', { class: 'mini-table', 'aria-hidden': 'true' }, el);
};
