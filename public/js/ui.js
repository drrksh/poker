// Small building blocks shared by every page.

// h('button', { class: 'btn', onclick: fn }, 'Text', otherElement)
// Text always goes in as text, never as HTML, so names and chat are safe.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') el.style.cssText = value;
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

// For the few drawings we make ourselves. Never pass user text to this.
export function svg(markup, cls) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  const el = t.content.firstElementChild;
  if (cls) el.setAttribute('class', cls);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export const fmt = (n) => Number(n).toLocaleString('en-IN');
export const signed = (n) => (n > 0 ? '+' : n < 0 ? '\u2212' : '') + fmt(Math.abs(n));
export const signClass = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');

export async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    ...(method === 'POST' && { headers: { 'Content-Type': 'application/json' } }),
  }).catch(() => { throw new Error('The server cannot be reached. Check your connection.'); });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error ?? 'Something went wrong. Try again.'), { status: res.status });
  return data;
}

// ----- messages and dialogs -----

export function toast(text, bad = false) {
  let box = document.querySelector('.toasts');
  if (!box) document.body.append((box = h('div', { class: 'toasts', role: 'status' })));
  // A popover sits above open dialogs, which would otherwise cover it.
  if (box.showPopover) { box.popover = 'manual'; if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); }
  const el = h('div', { class: 'toast' + (bad ? ' bad' : '') }, text);
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), 4200);
}

export function dialog(title, content, { wide = false } = {}) {
  const el = h('dialog', { class: 'sheet' + (wide ? ' wide' : '') },
    h('div', { class: 'sheet-head' },
      h('h2', {}, title),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => el.close() }, svg('<svg viewBox="0 0 20 20"><path d="M4 4l12 12M16 4 4 16" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>'))),
    h('div', { class: 'sheet-body' }, content));
  el.addEventListener('click', (e) => { if (e.target === el) el.close(); });
  el.addEventListener('close', () => el.remove());
  document.body.append(el);
  el.showModal();
  return el;
}

export function confirmBox(title, text, yes) {
  return new Promise((resolve) => {
    let answer = false;
    const d = dialog(title, [
      h('p', {}, text),
      h('div', { class: 'row end' },
        h('button', { class: 'btn quiet', type: 'button', onclick: () => d.close() }, 'Cancel'),
        h('button', { class: 'btn danger', type: 'button', onclick: () => { answer = true; d.close(); } }, yes)),
    ]);
    d.addEventListener('close', () => resolve(answer));
  });
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* only works on https */ }
  const area = h('textarea', { style: 'position:fixed;opacity:0' });
  area.value = text;
  (document.querySelector('dialog[open]') ?? document.body).append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

// ----- playing cards -----

const SUITS = {
  s: '<path d="M16 2c5 7 13 11 13 18a7 7 0 0 1-11 5.6c.2 2 .9 3.4 2.6 4.9h-9.200c1.700-1.500 2.400-2.900 2.600-4.900A7 7 0 0 1 3 20C3 13 11 9 16 2Z"/>',
  h: '<path d="M16 30C10 23 2 18 2 10.500A7.200 7.200 0 0 1 16 8a7.200 7.200 0 0 1 14 2.500C30 18 22 23 16 30Z"/>',
  d: '<path d="M16 1c3 5.500 7 10.500 11 15-4 4.500-8 9.500-11 15-3-5.500-7-10.500-11-15 4-4.500 8-9.500 11-15Z"/>',
  c: '<path d="M16 2a6.700 6.700 0 0 1 5.600 10.400A6.700 6.700 0 1 1 18 24.300c.2 2.500.9 4.500 2.600 6.200h-9.200c1.700-1.700 2.400-3.700 2.600-6.200a6.700 6.700 0 1 1-3.600-11.900A6.700 6.700 0 0 1 16 2Z"/>',
};
const SUIT_NAMES = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
const RANK_NAMES = { T: '10', J: 'jack', Q: 'queen', K: 'king', A: 'ace' };
const suit = (s) => svg(`<svg viewBox="0 0 32 32" fill="currentColor">${SUITS[s]}</svg>`);

export function card(code) {
  if (!code) return h('div', { class: 'card back' });
  const [rank, s] = code;
  return h('div', { class: `card ${s === 'h' || s === 'd' ? 'red' : 'black'}`, role: 'img', 'aria-label': `${RANK_NAMES[rank] ?? rank} of ${SUIT_NAMES[s]}`, 'data-card': code },
    h('span', { class: 'rank' + (rank === 'T' ? ' ten' : '') }, rank === 'T' ? '10' : rank),
    suit(s), suit(s));
}
export const cardRow = (codes) => h('span', { class: 'card-row' }, codes.split(' ').filter(Boolean).map(card));

// ----- chips -----

export const CHIP_COLORS = ['#c81e3a', '#1f57b8', '#1c8a4d', '#26222b', '#6b2fa0', '#d9651a', '#d1488a', '#128a96', '#c99400', '#775440'];

// A player's own chip, with their initials on it.
export function chipFace(color, name = '', bot = false) {
  const words = name.trim().split(/[\s_.-]+/).filter(Boolean);
  const letters = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)).toUpperCase();
  const el = svg(`<svg viewBox="0 0 64 64">
    <circle cx="32" cy="32" r="31" fill="${CHIP_COLORS[color] ?? CHIP_COLORS[0]}"/>
    <path d="M32 1v10M32 53v10M1 32h10M53 32h10M10.100 10.100l7 7M46.900 46.900l7 7M53.900 10.100l-7 7M17.100 46.900l-7 7" stroke="#fbf3df" stroke-width="8.500"/>
    <circle cx="32" cy="32" r="21.500" fill="${CHIP_COLORS[color] ?? CHIP_COLORS[0]}"/>
    <circle cx="32" cy="32" r="21.500" fill="none" stroke="#fbf3df" stroke-width="1.400" stroke-dasharray="2.600 2.200"/>
    <text x="32" y="39" text-anchor="middle" font-size="19" font-weight="700" fill="#fbf3df"></text></svg>`, 'chip-face');
  if (bot) { // a small robot instead of initials
    el.querySelector('text').remove();
    el.insertAdjacentHTML('beforeend', `<g fill="#fbf3df"><path d="M31 17h2v5h-2z"/><circle cx="32" cy="16.500" r="2.400"/><rect x="20" y="22" width="24" height="18" rx="5"/><path d="M26 42h12v3H26z"/></g><g fill="${CHIP_COLORS[color] ?? CHIP_COLORS[0]}"><circle cx="27" cy="29.500" r="2.800"/><circle cx="37" cy="29.500" r="2.800"/><path d="M27 34.500h10v2H27z"/></g>`);
  } else el.querySelector('text').textContent = letters;
  return el;
}

const VALUES = [[5000, '#d9651a'], [1000, '#d6a01d'], [500, '#6b2fa0'], [100, '#26222b'], [25, '#1c8a4d'], [5, '#c81e3a'], [1, '#d8d0bd']];

// A stack of chips worth `amount`, seen from the side.
export function chipStack(amount, most = 7) {
  const chips = [];
  let left = amount;
  for (const [value, color] of VALUES) {
    while (left >= value && chips.length < most) { chips.push(color); left -= value; }
  }
  const top = 13, step = 6.500;
  const height = top + 7 + chips.length * step;
  const parts = chips.map((color, i) => {
    const y = height - 9 - (i + 1) * step + step;
    return `<path d="M2 ${y - 5}v5a18 7 0 0 0 36 0v-5Z" fill="${color}"/><path d="M8 ${y - .5}v5M20 ${y + 2}v5M32 ${y - .5}v5" stroke="#fbf3df" stroke-width="4.500"/>
      <ellipse cx="20" cy="${y - 5}" rx="18" ry="7" fill="${color}" stroke="rgba(0,0,0,.35)" stroke-width=".8"/>`;
  });
  const topY = height - 9 - (chips.length - 1) * step - 5;
  parts.push(`<ellipse cx="20" cy="${topY}" rx="11.500" ry="4" fill="none" stroke="#fbf3df" stroke-width="1.300" stroke-dasharray="3 2"/>`);
  return svg(`<svg viewBox="0 0 40 ${height}" style="--h:${height}">${parts.join('')}</svg>`, 'chip-stack');
}

export const coin = () => svg('<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11.500" fill="#e0ae4a"/><path d="M12 .5v4M12 19.500v4M.5 12h4M19.500 12h4M3.900 3.900l2.800 2.800M17.300 17.300l2.800 2.800M20.100 3.900l-2.800 2.800M6.700 17.300l-2.800 2.800" stroke="#21090f" stroke-width="3"/><circle cx="12" cy="12" r="6.500" fill="none" stroke="#21090f" stroke-width="1.200"/></svg>', 'coin');
export const chips = (n) => h('span', { class: 'chips' }, coin(), fmt(n));

// The ten hands, best first. Used by the guide and the table.
export const HANDS = [
  ['Royal flush', 'As Ks Qs Js Ts', 'Ten to ace, all in one suit.'],
  ['Straight flush', '9h 8h 7h 6h 5h', 'Five in a row, all in one suit.'],
  ['Four of a kind', 'Qs Qh Qd Qc 4d', 'All four cards of one rank.'],
  ['Full house', 'Ks Kh Kd 7c 7s', 'Three of one rank and two of another.'],
  ['Flush', 'Ad Jd 8d 5d 3d', 'Any five cards in one suit.'],
  ['Straight', 'Tc 9d 8s 7h 6c', 'Five in a row, mixed suits. An ace can be high or low.'],
  ['Three of a kind', '8c 8d 8h Ks 2d', 'Three cards of one rank.'],
  ['Two pair', 'Js Jd 4c 4h Ad', 'Two cards of one rank and two of another.'],
  ['One pair', 'Ah Ac Td 7s 3c', 'Two cards of one rank.'],
  ['High card', 'Ks Jh 8c 5d 2s', 'Nothing matches, so your highest card plays.'],
];
export const rankingList = () => h('ol', { class: 'rankings' }, HANDS.map(([name, cards, text]) =>
  h('li', {}, cardRow(cards), h('div', {}, h('strong', {}, name), h('span', {}, text)))));
