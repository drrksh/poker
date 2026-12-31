// The shop. Prices, stock and what you own come from the server.

import { h, api, coin, confirmBox, fmt, toast } from './ui.js';
import { face, chipStack, miniTable, nameClass, portrait } from './looks.js';
import { app, header, setUser } from './app.js';

const NOTES = {
  cloth: 'Your cloth is on every table you host, for everyone to see.', rail: 'A whole table for the games you host. If you also use a cloth, the cloth covers the felt.',
  chips: 'The edge of your own chip, and the chips you bet with.', avatar: 'Sits in the middle of your chip instead of your initials.',
  frame: 'Goes around your chip at the table.', name: 'How your name is written at the table and on the Winnings page. Chat keeps its own colours.',
  title: 'Shown under your name between moves, and on your player card.',
};
let slot = 'cloth';

export function shopView() {
  let shop = null;
  const tabs = h('div', { class: 'shop-tabs', role: 'tablist', 'aria-label': 'What the shop sells' });
  const note = h('p', { class: 'hint' });
  const grid = h('div', { class: 'goods' });
  const me = h('div', { class: 'mirror' });

  const wearing = (item) => shop.look[item.slot] === item.id;
  const picture = (item) => {
    const u = app.user, only = { [item.slot]: item.id };
    if (item.slot === 'cloth' || item.slot === 'rail') return miniTable({ cloth: shop.look.cloth, rail: shop.look.rail, ...only });
    if (item.slot === 'chips') return h('div', { class: 'pair' }, face({ ...u, look: only }), chipStack(6_131, 6, only));
    if (item.slot === 'avatar') return h('div', { class: 'big-chip' }, face({ ...u, look: { ...shop.look, ...only } }));
    if (item.slot === 'frame') return h('div', { class: 'big-chip framed' }, portrait({ ...u, look: { ...shop.look, ...only } }));
    if (item.slot === 'name') return h('b', { class: 'sample ' + nameClass(only) }, u.name);
    return h('b', { class: 'sample as-title' }, item.name);
  };

  async function change(path, body, done) {
    try {
      const out = await api('POST', path, body);
      shop = out.shop;
      setUser(out.user);
      toast(done);
    } catch (err) {
      toast(err.message, true);
      shop = await api('GET', '/shop').catch(() => shop);
    }
    paint();
  }
  async function buy(item) {
    const share = Math.round((item.price / app.user.wallet) * 100);
    const ok = await confirmBox(`Buy ${item.name}?`, [
      h('p', {}, `It costs ${fmt(item.price)} chips. You will have ${fmt(app.user.wallet - item.price)} left in your wallet.`),
      share >= 50 && h('p', {}, h('b', {}, `That is ${share}% of your wallet.`), ' Nothing in the shop can be sold back.'),
      share < 50 && h('p', { class: 'hint' }, 'It is yours to keep and cannot be sold back.')], 'Buy', { danger: false });
    if (ok) change('/shop/buy', { id: item.id }, `${item.name} is yours, and you are wearing it.`);
  }

  function button(item) {
    if (wearing(item)) return h('button', { class: 'btn quiet small', type: 'button', onclick: () => change('/shop/wear', { slot: item.slot, id: null }, 'Taken off.') }, 'Take off');
    if (item.owned) return h('button', { class: 'btn ivory small', type: 'button', onclick: () => change('/shop/wear', { slot: item.slot, id: item.id }, `You are using ${item.name}.`) }, 'Use');
    if (item.left === 0) return h('button', { class: 'btn small', type: 'button', disabled: true }, 'Sold out');
    const short = item.price - app.user.wallet;
    if (short > 0) return h('span', { class: 'short' }, `${fmt(short)} chips to go`);
    return h('button', { class: 'btn small', type: 'button', onclick: () => buy(item), 'aria-label': `Buy ${item.name} for ${fmt(item.price)} chips` }, 'Buy');
  }

  function paint() {
    const u = app.user, look = shop.look, title = shop.items.find((i) => i.id === look.title)?.name;
    me.replaceChildren(portrait({ ...u, look }), h('div', {}, h('b', { class: nameClass(look) }, u.name), h('span', {}, title ?? 'No title yet')));
    tabs.replaceChildren(...Object.entries(shop.slots).map(([id, name]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(id === slot), onclick: () => { slot = id; paint(); },
    }, name)));
    tabs.querySelector('[aria-selected=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    note.textContent = NOTES[slot];
    grid.replaceChildren(...shop.items.filter((i) => i.slot === slot).map((item) => h('article', { class: `good ${item.rarity.toLowerCase()}${wearing(item) ? ' worn' : ''}` },
      h('div', { class: 'show' }, picture(item)),
      h('h3', {}, item.name),
      h('p', { class: 'rarity' }, item.rarity, item.stock !== null && `, ${item.left} of ${item.stock} left`),
      h('div', { class: 'deal' }, item.owned ? h('span', { class: 'yours' }, wearing(item) ? 'In use' : 'Yours') : h('span', { class: 'chips' }, coin(), fmt(item.price)), button(item)))));
  }

  api('GET', '/shop').then((s) => { shop = s; paint(); }).catch((err) => toast(err.message, true));

  return {
    el: h('div', {}, header(), h('main', { class: 'shop' },
      h('div', { class: 'shop-head' }, h('div', {}, h('h1', {}, 'Shop'), h('p', {}, 'Everything here changes how you look. Nothing changes how you play.')), me),
      tabs, note, grid)),
  };
}
