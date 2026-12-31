// Starts the site, keeps track of who is signed in, and picks the right view.

import { h, api, dialog, toast, fmt, signed, signClass, CHIP_COLORS } from './ui.js';
import { face, nameClass, portrait } from './looks.js';
import { landingView, lobbyView } from './lobby.js';
import { tableView } from './table.js';
import { statsView } from './stats.js';
import { shopView } from './shop.js';
import { marketView } from './market.js';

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
    portrait(app.user), h('span', { class: 'who' }, h('b', { class: nameClass(app.user.look) }, app.user.name), h('span', {}, fmt(app.user.wallet))));
}
export function header() {
  const at = (path) => (location.pathname === path ? { 'aria-current': 'page' } : {});
  const page = (path, name) => app.user && h('a', { href: path, 'data-go': true, ...at(path) }, name);
  return h('header', { class: 'top' + (app.user ? ' full' : '') },
    h('a', { class: 'wordmark', href: '/', 'data-go': true }, 'Side Pot'),
    h('nav', {}, page('/', 'Tables'), page('/market', 'Market'), page('/shop', 'Shop'), page('/leaderboard', 'Winnings'),
      h('a', { href: '/guide' }, 'Play guide')),
    app.user && (headerWallet = profileButton()));
}

function openProfile() {
  const u = app.user;
  const stat = (label, value, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, value));
  const d = dialog(u.name, [
    h('dl', { class: 'stats' },
      stat('Wallet', fmt(u.wallet)), stat('On tables', fmt(u.onTables)), stat('In the market', fmt(u.invested)), stat('Everything you own', fmt(u.wallet + u.onTables + u.invested)),
      stat('Won or lost', signed(u.winnings), signClass(u.winnings)), stat('Hands won', `${fmt(u.handsWon)} of ${fmt(u.hands)}`)),
    h('fieldset', { class: 'chip-picker' }, h('legend', {}, 'Your chip'),
      CHIP_COLORS.map((_, i) => h('button', {
        type: 'button', 'aria-label': `Chip colour ${i + 1}`, 'aria-pressed': String(i === u.color),
        onclick: async (e) => {
          for (const b of e.currentTarget.parentNode.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
          e.currentTarget.setAttribute('aria-pressed', 'true');
          try { setUser(await api('POST', '/color', { color: i })); } catch (err) { toast(err.message, true); }
        },
      }, face({ color: i, name: u.name })))),
    h('p', { class: 'hint' }, 'A new colour shows at a table the next time you sit down. ', h('a', { href: '/shop', 'data-go': true }, 'More looks are in the shop.')),
    h('div', { class: 'row end' }, h('button', {
      class: 'btn quiet', type: 'button', onclick: async () => { await api('POST', '/logout').catch(() => {}); d.close(); app.user = null; go('/'); },
    }, 'Sign out')),
  ]);
}

export async function askRefill() {
  try {
    const before = app.user.wallet;
    setUser(await api('POST', '/refill'));
    toast(`The house gave you ${fmt(app.user.wallet - before)} chips. The next refill is tomorrow.`);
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
  else if (path === '/shop') view = shopView();
  else if (path === '/market') view = marketView();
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
