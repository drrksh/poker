// Starts the site, keeps track of who is signed in, and picks the right view.

import { h, svg, api, chipFace, chips, dialog, toast, fmt, signed, signClass, CHIP_COLORS } from './ui.js';
import { landingView, lobbyView } from './lobby.js';
import { tableView } from './table.js';
import { statsView } from './stats.js';

export const app = { user: null, options: null };
const root = document.getElementById('app');
let cleanup = null;

export function go(path, replace = false) {
  if (location.pathname !== path) history[replace ? 'replaceState' : 'pushState'](null, '', path);
  render();
}
addEventListener('popstate', render);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-go]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});

export async function refreshUser() {
  app.user = await api('GET', '/me');
  updateHeader();
}
export function setUser(user) { app.user = user; updateHeader(); }

// ----- header -----

let headerWallet = null;
function updateHeader() {
  if (headerWallet?.isConnected && app.user) headerWallet.replaceWith((headerWallet = profileButton()));
}
function profileButton() {
  return h('button', { class: 'profile', type: 'button', onclick: openProfile, 'aria-label': `${app.user.name}, ${fmt(app.user.wallet)} chips. Open your profile.` },
    chipFace(app.user.color, app.user.name), h('span', { class: 'who' }, h('b', {}, app.user.name), h('span', {}, fmt(app.user.wallet))));
}
export function header() {
  const at = (path) => (location.pathname === path ? { 'aria-current': 'page' } : {});
  return h('header', { class: 'top' },
    h('a', { class: 'wordmark', href: '/', 'data-go': true }, 'Side Pot'),
    h('nav', {},
      app.user && h('a', { href: '/leaderboard', 'data-go': true, ...at('/leaderboard') }, 'Winnings'),
      h('a', { href: '/guide' }, 'Play guide')),
    app.user && (headerWallet = profileButton()));
}

function openProfile() {
  const u = app.user;
  const stat = (label, value, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, value));
  const d = dialog(u.name, [
    h('dl', { class: 'stats' },
      stat('Wallet', fmt(u.wallet)), stat('On tables', fmt(u.onTables)),
      stat('Won or lost', signed(u.winnings), signClass(u.winnings)), stat('Hands won', `${fmt(u.handsWon)} of ${fmt(u.hands)}`)),
    h('fieldset', { class: 'chip-picker' }, h('legend', {}, 'Your chip'),
      CHIP_COLORS.map((_, i) => h('button', {
        type: 'button', 'aria-label': `Chip colour ${i + 1}`, 'aria-pressed': String(i === u.color),
        onclick: async (e) => {
          for (const b of e.currentTarget.parentNode.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
          e.currentTarget.setAttribute('aria-pressed', 'true');
          try { setUser(await api('POST', '/color', { color: i })); } catch (err) { toast(err.message, true); }
        },
      }, chipFace(i, u.name)))),
    h('p', { class: 'hint' }, 'A new colour shows at a table the next time you sit down.'),
    h('div', { class: 'row end' }, h('button', {
      class: 'btn quiet', type: 'button', onclick: async () => { await api('POST', '/logout').catch(() => {}); d.close(); app.user = null; go('/'); },
    }, 'Sign out')),
  ]);
}

export async function askRefill() {
  try {
    const before = app.user.wallet;
    setUser(await api('POST', '/refill'));
    toast(`The house staked you ${fmt(app.user.wallet - before)} chips.`);
    return true;
  } catch (err) { toast(err.message, true); return false; }
}

// ----- views -----

function render() {
  cleanup?.();
  cleanup = null;
  for (const d of document.querySelectorAll('dialog')) d.close();
  document.title = 'Side Pot';
  document.body.className = '';
  const path = location.pathname;
  const code = /^\/r\/([A-Za-z0-9]+)/.exec(path)?.[1]?.toUpperCase();
  let view;
  if (!app.user) view = landingView(code);
  else if (code) view = tableView(code);
  else if (path === '/leaderboard') view = statsView();
  else view = lobbyView();
  cleanup = view.cleanup;
  root.replaceChildren(view.el);
  scrollTo(0, 0);
}

try {
  [app.options, app.user] = await Promise.all([api('GET', '/options'), api('GET', '/me')]);
  render();
} catch (err) {
  root.replaceChildren(h('main', { class: 'page' }, h('div', { class: 'paper narrow' }, h('h1', {}, 'The room is closed'),
    h('p', {}, err.message), h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Try again'))));
}
