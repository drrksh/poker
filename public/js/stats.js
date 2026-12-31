// Everyone's winnings, and the hands you played last.

import { h, api, cardRow, fmt, signed, signClass, toast } from './ui.js';
import { nameClass, portrait } from './looks.js';
import { app, header } from './app.js';

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function statsView() {
  const board = h('div', { class: 'scroll' });
  const hands = h('div', { class: 'hands' });

  Promise.all([api('GET', '/leaderboard'), api('GET', '/hands')]).then(([players, recent]) => {
    board.replaceChildren(players.length ? h('table', { class: 'ledger' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { scope: 'col' }, 'Player'), h('th', { scope: 'col', class: 'num' }, 'Won or lost'),
        h('th', { scope: 'col', class: 'num' }, 'Hands won'), h('th', { scope: 'col', class: 'num' }, 'Biggest pot'), h('th', { scope: 'col', class: 'num' }, 'Refills'))),
      h('tbody', {}, players.map((p, i) => h('tr', { class: p.id === app.user.id ? 'me' : '' },
        h('td', { class: 'num' }, String(i + 1)),
        h('th', { scope: 'row' }, h('span', { class: 'name' }, portrait(p), h('span', {}, h('b', { class: nameClass(p.look) }, p.name), p.title && h('small', {}, p.title)))),
        h('td', { class: `num strong ${signClass(p.winnings)}` }, signed(p.winnings)),
        h('td', { class: 'num' }, `${fmt(p.handsWon)} of ${fmt(p.hands)}`),
        h('td', { class: 'num' }, fmt(p.biggestPot)),
        h('td', { class: 'num' }, fmt(p.refills))))))
      : h('p', {}, 'Nobody has played a hand yet. The first result shows up here as soon as a hand ends.'));

    hands.replaceChildren(...(recent.length ? recent.map((r) => h('div', { class: 'hand' },
      h('div', { class: 'cards' }, cardRow(r.cards), r.board ? cardRow(r.board) : h('span', { class: 'hint' }, 'No flop')),
      h('div', { class: 'what' }, h('span', {}, r.hand ?? (r.won ? 'Everyone else folded' : 'Folded')), h('span', { class: 'hint' }, `${r.room}, hand ${fmt(r.handNo)}, ${when.format(r.at)}`)),
      h('b', { class: signClass(r.net) }, signed(r.net))))
      : [h('p', { class: 'hint' }, 'Your last 30 hands will be listed here.')]));
  }).catch((err) => toast(err.message, true));

  return {
    el: h('div', {}, header(), h('main', { class: 'page' },
      h('section', { class: 'paper' }, h('h1', {}, 'Winnings'), h('p', { class: 'hint' }, 'Counts what each player won or lost in hands. Free chips from the house are left out.'), board),
      h('section', { class: 'paper' }, h('h2', {}, 'Your last hands'), hands))),
  };
}
