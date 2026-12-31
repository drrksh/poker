// The welcome page for visitors and the lobby for players.

import { h, api, card, confirmBox, fmt, toast } from './ui.js';
import { chipStack, face } from './looks.js';
import { app, go, header, setUser, refreshUser, askRefill } from './app.js';

const fan = () => h('div', { class: 'fan', 'aria-hidden': 'true' }, ['Ts', 'Js', 'Qs', 'Ks', 'As'].map(card));

// ----- sign in and sign up -----

export function landingView(code) {
  let mode = 'signup';
  const error = h('p', { class: 'error', role: 'alert' });
  const name = h('input', { id: 'name', name: 'name', autocomplete: 'username', maxlength: '16', required: true, autocapitalize: 'none', spellcheck: 'false' });
  const password = h('input', { id: 'password', name: 'password', type: 'password', minlength: '6', maxlength: '200', required: true });
  const submit = h('button', { class: 'btn big', type: 'submit' });
  const hint = h('p', { class: 'hint' });
  const title = h('h2', {});
  const swap = h('button', { class: 'link', type: 'button', onclick: () => { mode = mode === 'signup' ? 'login' : 'signup'; paint(); name.focus(); } });

  function paint() {
    const isNew = mode === 'signup';
    title.textContent = code ? 'You are invited' : isNew ? 'Get your chips' : 'Welcome back';
    submit.textContent = isNew ? `Take ${fmt(app.options.startingChips)} chips` : 'Sign in';
    hint.textContent = isNew ? 'There is no password reset by email, so pick one you will remember.' : '';
    swap.textContent = isNew ? 'I already have an account' : 'I need an account';
    password.setAttribute('autocomplete', isNew ? 'new-password' : 'current-password');
    error.textContent = '';
  }

  const form = h('form', {
    class: 'paper signin',
    onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      error.textContent = '';
      try {
        setUser(await api('POST', mode === 'signup' ? '/signup' : '/login', { name: name.value, password: password.value }));
        go(code ? `/r/${code}` : '/', true);
      } catch (err) { error.textContent = err.message; submit.disabled = false; }
    },
  }, title, code && h('p', {}, 'Sign in to join table ', h('b', {}, code), '.'),
  h('label', { for: 'name' }, 'Name'), name,
  h('label', { for: 'password' }, 'Password'), password,
  hint, error, submit, swap);
  paint();

  return {
    el: h('div', {}, header(), h('main', { class: 'landing' },
      h('section', { class: 'pitch' },
        h('h1', {}, 'Poker night, wherever your friends are'),
        h('p', {}, 'Open a private table, send the link, and the house deals. No-limit Texas Hold’em for 2 to 10 players, with chips that cost nothing.'),
        fan()),
      form)),
  };
}

// ----- lobby -----

// The blinds to choose from, with the high-stakes ones in a group of their own.
export function blindsChoice(blinds, highStakes, selected) {
  const all = blinds.map(([s, b], i) => [i, `${fmt(s)}/${fmt(b)}`]), isHigh = ([i]) => blinds[i][1] >= highStakes;
  return [choice('blinds', all.filter((o) => !isHigh(o)), selected), h('p', { class: 'group' }, 'High stakes'), choice('blinds', all.filter(isHigh), selected)];
}

function choice(name, options, selected) {
  return h('div', { class: 'choice' }, options.map(([value, label]) => h('label', {},
    h('input', { type: 'radio', name, value: String(value), checked: value === selected }), h('span', {}, label))));
}

export function lobbyView() {
  const { blinds, turnTimes, highStakes, minBuyIn, maxBuyIn } = app.options;
  const list = h('div', { class: 'placards' });

  // Open a table
  const seats = h('input', { type: 'range', id: 'seats', name: 'seats', min: '2', max: '10', value: '8' });
  const seatsOut = h('output', { for: 'seats' }, '8');
  seats.addEventListener('input', () => { seatsOut.textContent = seats.value; });
  const buyInText = h('p', { class: 'hint' });
  const create = h('form', {
    class: 'create',
    onsubmit: async (e) => {
      e.preventDefault();
      const f = new FormData(create);
      try {
        const room = await api('POST', '/rooms', { name: f.get('name'), blinds: Number(f.get('blinds')), turnTime: Number(f.get('time')), maxSeats: Number(f.get('seats')) });
        go(`/r/${room.code}`);
      } catch (err) { toast(err.message, true); }
    },
  },
  h('h1', {}, 'Open a table'),
  h('div', { class: 'field' }, h('label', { for: 'rname' }, 'Table name'), h('input', { id: 'rname', name: 'name', maxlength: '30', placeholder: `${app.user.name}'s table`, autocomplete: 'off' })),
  h('fieldset', { class: 'field' }, h('legend', {}, 'Blinds'), blindsChoice(blinds, highStakes, 1), buyInText),
  h('div', { class: 'two' },
    h('div', { class: 'field' }, h('label', { for: 'seats' }, 'Seats ', seatsOut), seats),
    h('fieldset', { class: 'field' }, h('legend', {}, 'Seconds per turn'), choice('time', turnTimes.map((t) => [t, String(t)]), 30))),
  h('button', { class: 'btn big', type: 'submit' }, 'Open table'));
  const showBuyIn = () => {
    const bb = blinds[Number(new FormData(create).get('blinds'))][1];
    const short = bb * minBuyIn - app.user.wallet;
    buyInText.textContent = `Players buy in with ${fmt(bb * minBuyIn)} to ${fmt(bb * maxBuyIn)} chips.${short > 0 ? ` You need ${fmt(short)} more in your wallet to sit down yourself.` : ''}`;
  };
  create.addEventListener('change', showBuyIn);
  showBuyIn();

  // Join with a code
  const code = h('input', { id: 'code', name: 'code', maxlength: '6', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', required: true });
  code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  code.addEventListener('paste', (e) => { // a full invite link works as well
    const text = e.clipboardData.getData('text');
    const found = /\/r\/([A-Za-z0-9]{6})/.exec(text);
    if (found) { e.preventDefault(); code.value = found[1].toUpperCase(); }
  });
  const join = h('form', {
    class: 'join',
    onsubmit: async (e) => {
      e.preventDefault();
      try { go(`/r/${(await api('GET', `/room?code=${encodeURIComponent(code.value)}`)).code}`); } catch (err) { toast(err.message, true); code.select(); }
    },
  }, h('h2', {}, 'Join a friend'),
  h('label', { for: 'code' }, 'Table code'),
  h('div', { class: 'code-input' }, code, h('div', { class: 'slots', 'aria-hidden': 'true' }, Array.from({ length: 6 }, () => h('i')))),
  h('button', { class: 'btn big ivory', type: 'submit' }, 'Go to table'));

  const wallet = h('div', { class: 'wallet' });
  function paintWallet() {
    const u = app.user;
    showBuyIn();
    wallet.replaceChildren(chipStack(Math.max(u.wallet, 1), 9), h('div', {},
      h('span', {}, 'In your wallet'), h('b', {}, fmt(u.wallet)),
      u.onTables > 0 && h('span', {}, `and ${fmt(u.onTables)} on tables`),
      u.invested > 0 && h('span', {}, `and ${fmt(u.invested)} in the market`),
      u.refillTomorrow && h('span', {}, 'You had today’s refill. The next one is ready tomorrow.'),
      u.canRefill && h('button', { class: 'btn small', type: 'button', onclick: async () => { if (await askRefill()) paintWallet(); } }, `Refill to ${fmt(app.options.refillTo)}`)));
  }
  paintWallet();

  async function load() {
    let rooms;
    try { [rooms] = await Promise.all([api('GET', '/rooms'), refreshUser()]); paintWallet(); } catch (err) { toast(err.message, true); return; }
    if (!rooms.length) {
      list.replaceChildren(h('p', { class: 'empty' }, 'Tables you open or join will wait for you here. The link to a table keeps working, so you can use the same one every week.'));
      return;
    }
    list.replaceChildren(...rooms.map((r) => h('article', { class: 'placard' },
      h('h3', {}, r.name),
      h('p', { class: 'limits' }, `${fmt(r.smallBlind)}/${fmt(r.bigBlind)}`),
      h('p', { class: 'by' }, r.mine ? 'You host this one' : `Hosted by ${r.host}`),
      app.user.wallet < r.bigBlind * minBuyIn && h('p', { class: 'by' }, `You need ${fmt(r.bigBlind * minBuyIn)} chips to sit here`),
      h('div', { class: 'seated' }, r.seated.length
        ? [r.seated.slice(0, 5).map((p) => h('span', { title: p.name }, face(p))), h('span', {}, `${r.seated.length} of ${r.maxSeats} seated`)]
        : h('span', {}, `${r.maxSeats} seats, all empty`)),
      h('div', { class: 'row' },
        h('a', { class: 'btn', href: `/r/${r.code}`, 'data-go': true }, 'Go to table'),
        h('button', {
          class: 'btn quiet', type: 'button', onclick: async () => {
            if (r.mine && !(await confirmBox('Close this table?', 'The link stops working and everyone seated gets their chips back.', 'Close table'))) return;
            try { await api('POST', '/rooms/close', { code: r.code }); load(); } catch (err) { toast(err.message, true); }
          },
        }, r.mine ? 'Close' : 'Remove')))));
  }
  load();

  return {
    el: h('div', {}, header(), h('main', { class: 'lobby' },
      h('section', { class: 'bigtable' }, create, h('div', { class: 'side' }, join, wallet)),
      h('section', { class: 'mine' }, h('h2', {}, 'Your tables'), list))),
  };
}
