// The poker table: draws whatever the server says, animates what changed, and
// sends your moves back. The server decides everything, this file only shows it.

import { h, svg, api, card, chips, copyText, dialog, confirmBox, toast, fmt, signed, signClass, rankingList } from './ui.js';
import { chipStack, dressTable, face, frame, nameClass, portrait } from './looks.js';
import { app, go, refreshUser, askRefill } from './app.js';
import { blindsChoice } from './lobby.js';
import { play, isMuted, setMuted } from './sound.js';

const REACTIONS = ['👏', '😂', '😮', '😭', '🔥', '🤡'];
const RING = 2 * Math.PI * 29;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const ICONS = {
  sound: '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l6 5V4L7 9Z" fill="currentColor"/><path d="M16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>',
  muted: '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l6 5V4L7 9Z" fill="currentColor"/><path d="m16.500 9.500 5 5M21.500 9.500l-5 5" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 4h16a1.500 1.500 0 0 1 1.500 1.500v10A1.500 1.500 0 0 1 20 17h-8l-5.500 4.500V17H4a1.500 1.500 0 0 1-1.500-1.500v-10A1.500 1.500 0 0 1 4 4Z" fill="currentColor"/></svg>',
};

// Where the seats go, in table units. Everything is scaled to fit the screen.
const LAYOUTS = {
  wide: { W: 1000, H: 600, cx: 500, cy: 318, rx: 418, ry: 222, power: 2.3, rail: [40, 58, 920, 512], board: 283, pot: 212, bet: 0.36 },
  tall: { W: 430, H: 712, cx: 215, cy: 372, rx: 171, ry: 298, power: 2.9, rail: [22, 48, 386, 640], board: 356, pot: 296, bet: 0.36 },
};

// Spreads `count` seats evenly along the edge of the table, starting at the
// bottom (that is always you) and going clockwise.
function seatSpots(layout, count) {
  const { cx, cy, rx, ry, power } = layout;
  const at = (a) => {
    const c = Math.cos(a), s = Math.sin(a);
    return [cx + rx * Math.sign(c) * Math.abs(c) ** (2 / power), cy + ry * Math.sign(s) * Math.abs(s) ** (2 / power)];
  };
  const steps = 1440, points = [], lengths = [0];
  for (let i = 0; i <= steps; i++) {
    points.push(at(Math.PI / 2 + (i / steps) * 2 * Math.PI));
    if (i) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return Array.from({ length: count }, (_, n) => {
    const target = (n / count) * lengths[steps];
    return points[lengths.findIndex((l) => l >= target)];
  });
}

export function tableView(code) {
  let state = null;
  let socket = null;
  let closed = false;
  let retry = 0;
  let layout = LAYOUTS.wide;
  let unit = 1;
  let spots = [];
  let seats = [];           // one entry per seat, holding its elements
  let ringTurn = -1;
  let preMove = false;      // "check or fold" ticked while waiting
  let raiseTurn = -1;
  let unread = 0;
  let tickTimer = null;
  document.body.className = 'at-table';

  // ----- the connection -----

  function connect() {
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    socket.onopen = () => { retry = 0; offline.hidden = true; send({ t: 'join', code }); refreshWallet(); startPing(); };
    socket.onmessage = (e) => receive(JSON.parse(e.data));
    socket.onclose = async () => {
      stopPing();
      if (closed) return;
      offline.hidden = false;
      try { if (!(await api('GET', '/me'))) { app.user = null; return go(location.pathname); } } catch { /* server away, keep trying */ }
      if (!closed) setTimeout(() => { if (!closed) connect(); }, Math.min(8000, 600 * 2 ** retry++));
    };
  }
  const refreshWallet = () => void refreshUser().then(() => state && !closed && controls()).catch(() => {});
  const send = (msg) => { if (socket?.readyState === 1) socket.send(JSON.stringify(msg)); else toast('Not connected. Trying to reach the table again.', true); };

  // ----- the connection meter -----
  // Sends a tiny message every two seconds and times how long the answer takes.

  let pingTimer = null, pingSeq = 0;
  let pingSent = new Map();  // number -> when it was sent
  let pings = [];            // the last 15 results, null for one that got lost
  const LOST_AFTER = 5000;

  function startPing() { stopPing(); pings = []; paintPing(); pingTimer = setInterval(sendPing, 2000); sendPing(); }
  function stopPing() { clearInterval(pingTimer); pingSent = new Map(); pings = []; paintPing(); }
  function sendPing() {
    if (socket?.readyState !== 1) return;
    const now = performance.now();
    for (const [n, at] of pingSent) if (now - at > LOST_AFTER) { pingSent.delete(n); addPing(null); }
    pingSent.set(++pingSeq, now);
    socket.send(JSON.stringify({ t: 'ping', n: pingSeq }));
  }
  function gotPong(n) {
    if (!pingSent.has(n)) return;
    addPing(performance.now() - pingSent.get(n));
    pingSent.delete(n);
  }
  function addPing(ms) { pings.push(ms); if (pings.length > 15) pings.shift(); paintPing(); }

  function paintPing() {
    const good = pings.filter((p) => p !== null);
    const lost = pings.length - good.length;
    const last = pings.at(-1);
    // Jitter is how much the ping jumps from one check to the next.
    const jitter = good.length > 1 ? good.slice(1).reduce((sum, p, i) => sum + Math.abs(p - good[i]), 0) / (good.length - 1) : 0;
    const average = good.length ? good.reduce((a, b) => a + b, 0) / good.length : 0;
    let bars = 0;
    if (good.length) bars = average < 90 && jitter < 40 ? 4 : average < 180 && jitter < 80 ? 3 : average < 350 ? 2 : 1;
    if (lost) bars = Math.min(bars, lost > 2 ? 1 : 2);
    if (last === null) bars = 0;
    const word = ['No answer', 'Poor connection', 'Shaky connection', 'Good connection', 'Stable connection'][bars];
    ping.dataset.bars = bars;
    pingText.textContent = last == null ? (pings.length ? 'Lost' : '...') : `${Math.max(1, Math.round(last))} ms`;
    const details = good.length ? `${word}. Average ${Math.round(average)} ms, varies by ${Math.round(jitter)} ms, ${lost} of the last ${pings.length} checks lost.` : 'Checking the connection.';
    ping.title = details;
    ping.setAttribute('aria-label', details);
  }

  function receive(msg) {
    switch (msg.t) {
      case 'pong': return gotPong(msg.n);
      case 'state': return show(msg);
      case 'history':
        chatList.replaceChildren(...msg.chat.map(chatLine));
        logList.replaceChildren(...msg.log.map(logLine));
        return scrollDown();
      case 'log': logList.append(logLine(msg.line)); if (logList.children.length > 120) logList.firstChild.remove(); return scrollDown();
      case 'chat':
        chatList.append(chatLine(msg.line));
        if (chatList.children.length > 120) chatList.firstChild.remove();
        typing({ ...msg.line, on: false });
        if (msg.line.userId !== app.user.id) { bubble(msg.line); if (!chatVisible()) { unread++; badge.textContent = unread; badge.hidden = false; } }
        return scrollDown();
      case 'typing': return typing(msg);
      case 'react': return react(msg);
      case 'wallet': return refreshWallet();
      case 'notice': return toast(msg.text);
      case 'error': raiseTurn = -1; if (state) controls(); return toast(msg.text, true);
      case 'closed': closed = true; toast(msg.message, true); return go('/');
    }
  }

  // ----- fixed parts of the page -----

  const live = h('p', { class: 'sr-only', 'aria-live': 'assertive' });
  const offline = h('p', { class: 'offline', hidden: true }, 'Connection lost. Your seat is held while we reconnect.');
  const title = h('div', { class: 'room-title' });
  const badge = h('span', { class: 'badge', hidden: true });
  const soundBtn = h('button', { class: 'icon', type: 'button', onclick: () => { setMuted(!isMuted()); paintSound(); } });
  const paintSound = () => { soundBtn.replaceChildren(svg(isMuted() ? ICONS.muted : ICONS.sound)); soundBtn.setAttribute('aria-label', isMuted() ? 'Turn sound on' : 'Turn sound off'); };
  paintSound();
  const hostBtn = h('button', { class: 'tool', type: 'button', hidden: true, onclick: openHost }, 'Host');
  const bar = h('header', { class: 'table-bar' },
    h('a', { class: 'wordmark', href: '/', 'data-go': true, title: 'Back to the lobby' }, 'Side Pot'), title,
    h('div', { class: 'tools' },
      h('button', { class: 'tool invite', type: 'button', onclick: openInvite }, h('span', {}, 'Invite'), h('b', {}, code)),
      hostBtn,
      h('button', { class: 'tool wide-only', type: 'button', onclick: () => dialog('Hand rankings', rankingList(), { wide: true }) }, 'Rankings'),
      soundBtn,
      h('button', { class: 'icon chat-toggle', type: 'button', 'aria-label': 'Chat and hand log', onclick: () => toggleSide() }, svg(ICONS.chat), badge),
      h('button', { class: 'tool', type: 'button', onclick: leaveTable }, 'Leave')));

  const board = h('div', { class: 'board' });
  const potBox = h('div', { class: 'pots' });
  const status = h('div', { class: 'status' });
  const disc = h('div', { class: 'disc', hidden: true, title: 'Dealer button' }, 'D');
  const print = h('div', { class: 'print', 'aria-hidden': 'true' });
  const rail = h('div', { class: 'rail' }, h('div', { class: 'felt' }, h('div', { class: 'line' })));
  const stage = h('main', { class: 'stage' });
  const pingText = h('span', {}, '...');
  const ping = h('button', { class: 'ping', type: 'button', 'data-bars': '0', onclick: () => toast(ping.title) },
    h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i')), pingText);
  const field = h('div', { class: 'field-area' }, rail, print, potBox, board, status, disc);
  stage.append(field, ping);
  const dock = h('footer', { class: 'dock' });

  const chatList = h('div', { class: 'lines', role: 'log', 'aria-label': 'Chat' });
  const logList = h('div', { class: 'lines', hidden: true, 'aria-label': 'Hand log' });
  const chatInput = h('input', { maxlength: '240', placeholder: 'Say something', 'aria-label': 'Chat message', autocomplete: 'off' });
  const typingLine = h('p', { class: 'typing-line', 'aria-hidden': 'true' });
  const chatForm = h('form', { class: 'say', onsubmit: (e) => { e.preventDefault(); if (chatInput.value.trim()) send({ t: 'chat', text: chatInput.value }); chatInput.value = ''; } },
    chatInput, h('button', { class: 'btn small', type: 'submit' }, 'Send'));
  const reactions = h('div', { class: 'reactions' }, REACTIONS.map((emoji) => h('button', { type: 'button', 'aria-label': `React with ${emoji}`, onclick: () => send({ t: 'react', emoji }) }, emoji)));
  const tabs = ['Chat', 'Hand log'].map((name, i) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(i === 0), onclick: () => pickTab(i) }, name));
  const side = h('aside', { class: 'side-panel' }, h('div', { class: 'tabs', role: 'tablist' }, tabs, h('button', { class: 'side-close', type: 'button', onclick: () => toggleSide(false) }, 'Close')), chatList, logList, typingLine, reactions, chatForm);

  function pickTab(i) {
    tabs.forEach((t, n) => t.setAttribute('aria-selected', String(n === i)));
    chatList.hidden = typingLine.hidden = i !== 0; logList.hidden = i !== 1; chatForm.hidden = reactions.hidden = i !== 0;
    if (i === 0) clearUnread();
    scrollDown(true);
  }
  const sideIsDrawer = () => getComputedStyle(side).position === 'fixed';
  const chatVisible = () => !chatList.hidden && (!sideIsDrawer() || side.classList.contains('open'));
  function clearUnread() { unread = 0; badge.hidden = true; }
  function toggleSide(open = !side.classList.contains('open')) { side.classList.toggle('open', open); if (chatVisible()) clearUnread(); scrollDown(true); }
  function scrollDown(force) {
    for (const list of [chatList, logList]) if (force || list.scrollHeight - list.scrollTop - list.clientHeight < 140) list.scrollTop = list.scrollHeight;
  }
  const chatLine = (l) => h('p', {}, h('b', { style: `color:${l.ink}` }, l.name), l.bot && h('small', { class: 'is-bot' }, 'bot'), ' ', l.text);

  // Who is typing right now: a line in the chat and three dots at the seat.
  const typers = new Map(); // user id -> { name, ink, timer }
  function typing({ userId, name, ink, on }) {
    clearTimeout(typers.get(userId)?.timer);
    typers.delete(userId);
    if (on) typers.set(userId, { name, ink, timer: setTimeout(() => typing({ userId, on: false }), 20_000) });
    const all = [...typers.values()];
    typingLine.replaceChildren(...all.slice(0, 2).flatMap((t, i) => [i ? ' and ' : '', h('b', { style: `color:${t.ink}` }, t.name)]), all.length ? (all.length > 1 ? ' are typing' : ' is typing') : '');
    seats.forEach((s, i) => { s.dots.hidden = !typers.has(state?.seats[i]?.id); });
  }
  function logLine(l) {
    const p = h('p', { class: l.kind });
    for (const part of l.text.split(/((?:10|[2-9JQKA])[♥♦])/)) p.append(/[♥♦]$/.test(part) ? h('span', { class: 'red' }, part + '\ufe0e') : part.replace(/([♠♣])/g, '$1\ufe0e'));
    return p;
  }

  // ----- drawing a new state -----

  function show(next) {
    const prev = state;
    state = next;
    const events = prev ? next.events : [];
    const has = (type) => events.find((e) => e.type === type);
    const mySeatChanged = prev && prev.you.seat !== next.you.seat;
    if (!seats.length) buildSeats();
    if (!prev || mySeatChanged) place();
    if (has('start') || next.hand.phase === 'over' || next.you.seat < 0) preMove = false;

    if ((has('collect') || has('result')) && !calm.matches) sweepBets();
    paintBar();
    dressTable(rail, next.room.look, layout === LAYOUTS.tall);
    rail.classList.toggle('playing', next.hand.phase !== 'idle');
    next.seats.forEach((p, i) => paintSeat(i, p, prev?.seats[i]));
    paintBoard(prev, has('street'));
    paintPots();
    paintStatus();
    paintDisc();
    paintRing();
    if (has('deal')) dealCards(has('deal').order);
    if (has('result')) payWinners(!!has('collect') || !!prev?.seats.some((p) => p?.bet));
    sounds(events);
    runPreMove();
    controls();
  }

  function paintBar() {
    const { room } = state;
    title.replaceChildren(h('b', {}, room.name), h('span', {}, `Blinds ${fmt(room.smallBlind)}/${fmt(room.bigBlind)}${room.watching.length ? `, ${room.watching.length} watching` : ''}`));
    title.title = room.watching.length ? `Watching: ${room.watching.join(', ')}` : '';
    hostBtn.hidden = room.hostId !== app.user.id;
    print.replaceChildren(h('b', {}, 'Side Pot'), h('span', {}, 'No-limit Texas Hold’em'));
  }

  function buildSeats() {
    seats = state.seats.map((_, i) => {
      const ring = svg(`<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="none" stroke="currentColor" stroke-width="5" stroke-dasharray="${RING}" transform="rotate(-90 32 32)"/></svg>`, 'ring');
      const s = {
        ring,
        dots: h('span', { class: 'dots', hidden: true, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
        avatar: h('div', { class: 'avatar' }), name: h('b'), stack: h('span', { class: 'stack' }), tag: h('span', { class: 'tag', hidden: true }),
        hole: h('div', { class: 'hole' }), bet: h('div', { class: 'bet', hidden: true }), faceKey: '', holeKey: '', betKey: '',
      };
      s.plate = h('button', { class: 'plate', type: 'button', onclick: () => openPlayer(i) }, s.avatar, h('span', { class: 'label' }, s.name, s.stack));
      s.pod = h('div', { class: 'pod', hidden: true }, s.hole, s.plate, s.tag, s.dots);
      s.empty = h('button', { class: 'empty-seat', type: 'button', onclick: () => (state.you.seat >= 0 ? send({ t: 'addbot', seat: i }) : openSit(i)) }, h('span', {}, 'Sit here'));
      s.el = h('div', { class: 'seat' }, s.empty, s.pod);
      field.append(s.el, s.bet);
      return s;
    });
  }

  // Works out the scale and puts every seat in its place, with you at the bottom.
  function place() {
    if (!state) return;
    const w = stage.clientWidth, ht = stage.clientHeight;
    layout = w / ht < 0.95 ? LAYOUTS.tall : LAYOUTS.wide;
    unit = Math.min(w / layout.W, ht / layout.H);
    field.classList.toggle('tall', layout === LAYOUTS.tall);
    if (rail.dataset.look) { const on = rail.classList.contains('playing'); dressTable(rail, state.room.look, layout === LAYOUTS.tall); rail.classList.toggle('playing', on); }
    field.style.setProperty('--u', `${unit}px`);
    field.style.width = `${layout.W * unit}px`;
    field.style.height = `${layout.H * unit}px`;
    const put = (el, x, y) => { el.style.left = `${x * unit}px`; el.style.top = `${y * unit}px`; };
    const [rx, ry, rw, rh] = layout.rail;
    put(rail, rx, ry);
    rail.style.width = `${rw * unit}px`; rail.style.height = `${rh * unit}px`;
    put(board, layout.cx, layout.board);
    put(potBox, layout.cx, layout.pot);
    const tall = layout === LAYOUTS.tall;
    put(status, layout.cx, layout.board + (tall ? 50 : 62));
    put(print, layout.cx, layout.board);

    const count = state.room.maxSeats;
    spots = seatSpots(layout, count);
    const first = Math.max(0, state.you.seat);
    seats.forEach((s, i) => {
      const n = (i - first + count) % count;
      const [x, y] = spots[n];
      s.at = [x, y];
      s.el.classList.toggle('me', i === state.you.seat);
      put(s.el, x, y);
      let bx = x + (layout.cx - x) * layout.bet, by = y + (layout.cy - y) * layout.bet;
      if (n === 0) { bx = tall ? layout.cx : layout.cx - 122; by = y - (tall ? 144 : 78); }
      else if (!tall && y < layout.cy - 150) by = y + 62;
      else if (tall) {
        bx = x + (layout.cx - x) * 0.42; by = y + (y < layout.cy - 60 ? 52 : y > layout.cy + 90 ? -92 : 50);
        if (Math.abs(x - layout.cx) < 20) by = y + 62;
        if (Math.abs(by - layout.board) < 58) by = layout.board + (y < layout.board ? -60 : 62);
      } else if (Math.abs(by - layout.board) < 40) bx = x + Math.sign(layout.cx - x) * 122;
      s.betAt = [bx, by];
      put(s.bet, bx, by);
      const side = x < layout.cx - 5 ? 1 : -1;
      s.discAt = n === 0 ? [layout.cx + (tall ? 100 : 112), y - (tall ? 60 : 62)]
        : tall ? [x + side * 52, Math.abs(y + 20 - layout.board) < 46 ? layout.board + (y < layout.board ? -46 : 46) : y + 20] : [x + side * 92, y + (y < layout.cy - 100 ? 22 : -14)];
    });
    paintDisc();
  }
  const resizer = new ResizeObserver(place);
  resizer.observe(stage);

  function paintSeat(i, p, old) {
    const s = seats[i];
    const mine = i === state.you.seat;
    s.pod.hidden = !p;
    s.empty.hidden = !!p;
    const seated = state.you.seat >= 0, host = state.room.hostId === app.user.id;
    s.empty.disabled = seated && !host;
    s.empty.firstChild.textContent = !seated ? 'Sit here' : host ? 'Add bot' : 'Open';
    if (!p) { s.bet.hidden = true; s.hole.replaceChildren(); s.holeKey = s.betKey = s.faceKey = ''; return; }

    const over = state.hand.phase === 'over';
    const wins = over ? state.hand.result.pots.flatMap((pot) => pot.winners).filter((w) => w.seat === i).reduce((sum, w) => sum + w.share, 0) : 0;
    const running = state.hand.phase !== 'idle';
    s.pod.classList.toggle('acting', state.hand.toAct === i);
    s.pod.classList.toggle('folded', p.folded || (running && !p.inHand));
    s.pod.classList.toggle('away', !p.online);
    s.pod.classList.toggle('won', wins > 0);

    const faceKey = `${p.color}|${p.name}|${p.bot}|${JSON.stringify(p.look)}`;
    if (faceKey !== s.faceKey) { s.faceKey = faceKey; s.avatar.replaceChildren(...[frame(p.look), face(p), s.ring].filter(Boolean)); s.name.replaceChildren(h('span', { class: nameClass(p.look) }, p.name), p.bot ? h('small', {}, 'bot') : ''); s.betKey = ''; }
    s.plate.setAttribute('aria-label', `${p.name}${p.bot ? ', a bot' : ''}${p.title ? `, ${p.title}` : ''}, ${fmt(p.stack)} chips`);
    s.stack.textContent = p.stack === 0 && !p.allIn ? 'No chips' : fmt(p.stack);

    // The small label: what the player just did, or why they are not playing.
    const label = wins ? `+${fmt(wins)}` : p.equity != null ? `${p.equity}%` : over && p.handName && !p.folded ? p.handName.split(',')[0]
      : p.leaving ? 'Leaving' : !p.online ? 'Offline' : p.sittingOut && !p.inHand ? 'Sitting out'
        : state.hand.toAct === i ? null : p.action;
    const asTitle = !label && p.title && state.hand.toAct !== i;
    s.tag.hidden = !label && !asTitle;
    s.tag.textContent = label ?? (asTitle ? p.title : '');
    s.tag.className = 'tag' + (asTitle ? ' title' : wins ? ' win' : p.equity != null ? ' odds' : /^(Bet|Raise|All in)$/.test(label ?? '') ? ' hot' : '');

    // Cards: your own are always face up for you.
    const cards = mine && p.inHand ? state.you.cards : p.cards ?? Array(p.hidden).fill(null);
    const lit = over && state.hand.result.showdown ? new Set(state.hand.result.pots[0].cards) : null;
    const holeKey = `${cards.join()}|${cards.length}`;
    if (holeKey !== s.holeKey) {
      const turning = old && s.holeKey.startsWith(',') && cards[0];
      s.holeKey = holeKey;
      s.hole.replaceChildren(...cards.map(card));
      if (turning && !calm.matches) for (const c of s.hole.children) c.animate([{ transform: 'rotateY(90deg)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
    }
    s.hole.classList.toggle('faceup', !!cards[0]);
    const winsMain = over && state.hand.result.pots[0].winners.some((w) => w.seat === i);
    for (const c of s.hole.children) c.classList.toggle('lit', !!(winsMain && lit?.has(c.dataset.card)));

    const betKey = String(p.bet);
    if (betKey !== s.betKey) {
      s.betKey = betKey;
      s.bet.hidden = !p.bet;
      if (p.bet) {
        s.bet.replaceChildren(chipStack(p.bet, 7, p.look), h('b', {}, fmt(p.bet)));
        if (old && old.bet !== p.bet && !calm.matches) slide(s.bet, s.at, s.betAt, 220);
      }
    }
  }

  function paintBoard(prev, street) {
    const now = state.hand.board;
    const same = prev && board.children.length <= now.length && [...board.children].every((c, i) => c.dataset.card === now[i]);
    if (!same) board.replaceChildren();
    const from = board.children.length;
    now.slice(from).forEach((code, i) => {
      const c = card(code);
      board.append(c);
      if (street && !calm.matches) c.animate([
        { transform: `translate(${(2 - from - i) * 40 * unit}px, ${-190 * unit}px) rotateY(90deg)`, opacity: 0 },
        { transform: 'translate(0, 0) rotateY(90deg)', opacity: 1, offset: 0.55 },
        { transform: 'none', opacity: 1 }], { duration: 420, delay: i * 130, fill: 'backwards', easing: 'ease-out' });
    });
    const res = state.hand.phase === 'over' && state.hand.result.showdown ? new Set(state.hand.result.pots[0].cards) : null;
    for (const c of board.children) { c.classList.toggle('dim', !!res && !res.has(c.dataset.card)); c.classList.toggle('lit', !!res?.has(c.dataset.card)); }
    print.classList.toggle('faded', now.length > 0 || state.hand.phase !== 'idle');
  }

  function paintPots() {
    const pots = state.hand.pots.filter((p) => p.amount > 0);
    if (state.hand.phase === 'over') return void potBox.replaceChildren();
    potBox.replaceChildren(...pots.map((p, i) => h('div', { class: 'pot' }, chipStack(p.amount, 5),
      h('span', {}, pots.length === 1 ? 'Pot ' : i === 0 ? 'Main ' : `Side${pots.length > 2 ? ` ${i}` : ''} `, h('b', {}, fmt(p.amount))))));
  }

  function paintStatus() {
    const { hand, room, you } = state;
    const out = [];
    if (hand.phase === 'over') {
      const totals = new Map();
      for (const pot of hand.result.pots) for (const w of pot.winners) {
        const t = totals.get(w.seat) ?? { sum: 0, hand: pot.contested ? pot.hand : null };
        t.sum += w.share; t.hand ??= pot.contested ? pot.hand : null;
        totals.set(w.seat, t);
      }
      for (const [seat, t] of [...totals].slice(0, 3)) {
        const name = seat === you.seat ? 'You win' : `${state.seats[seat]?.name ?? 'The winner'} wins`;
        out.push(h('p', { class: 'winner' }, h('b', {}, `${name} ${fmt(t.sum)}`), t.hand && h('span', {}, t.hand)));
      }
    } else if (hand.phase === 'idle') {
      const playing = state.seats.filter((p) => p && !p.sittingOut && p.stack > 0);
      const ready = playing.some((p) => !p.bot) ? playing.length : 0; // bots do not play among themselves
      const isHost = room.hostId === app.user.id;
      if (!room.started) {
        if (ready < 2) out.push(h('p', {}, ready ? 'One more player and you can start.' : 'Take a seat to get going.'),
          h('div', { class: 'row' }, h('button', { class: 'btn ivory', type: 'button', onclick: openInvite }, 'Invite friends'),
            isHost && you.seat >= 0 && h('button', { class: 'btn', type: 'button', onclick: () => send({ t: 'addbot' }) }, 'Fill with bots')));
        else if (isHost || (!room.hostOnline && you.seat >= 0)) out.push(h('button', { class: 'btn big', type: 'button', onclick: () => send({ t: 'start' }) }, 'Start game'));
        else out.push(h('p', {}, `Waiting for ${room.hostName} to start.`));
      } else out.push(h('p', {}, ready < 2 ? 'Waiting for another player.' : 'Shuffling.'));
    }
    status.replaceChildren(...out);
  }

  function paintDisc() {
    const b = state?.hand.button;
    const show = state && state.hand.phase !== 'idle' && seats[b];
    disc.hidden = !show;
    if (show) { disc.style.left = `${seats[b].discAt[0] * unit}px`; disc.style.top = `${seats[b].discAt[1] * unit}px`; }
  }

  // The ring around a chip empties while the clock runs.
  function paintRing() {
    const { hand, you } = state;
    if (hand.turnId === ringTurn) return;
    ringTurn = hand.turnId;
    clearInterval(tickTimer);
    for (const s of seats) for (const a of s.ring.firstChild.getAnimations()) a.cancel();
    if (hand.toAct < 0) { document.title = state.room.name; return; }
    const full = state.room.turnTime * 1000;
    const left = Math.min(hand.timeLeft, full);
    seats[hand.toAct].ring.firstChild.animate([{ strokeDashoffset: -RING * (1 - left / full) }, { strokeDashoffset: -RING }], { duration: hand.timeLeft, fill: 'forwards' });
    const mine = hand.toAct === you.seat;
    document.title = mine ? 'Your turn!' : state.room.name;
    const end = Date.now() + hand.timeLeft;
    const pod = seats[hand.toAct].pod;
    pod.classList.remove('hurry');
    tickTimer = setInterval(() => {
      if (end - Date.now() < 6000) { pod.classList.add('hurry'); if (mine && end > Date.now()) play('tick'); }
    }, 1000);
  }

  // ----- movement -----

  // Moves an element from one spot to another. Spots are in table units.
  function slide(el, from, to, ms, delay = 0) {
    const dx = (from[0] - to[0]) * unit, dy = (from[1] - to[1]) * unit;
    return el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: ms, delay, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'backwards' });
  }
  function ghost(node, from, to, ms, delay = 0) {
    const g = node.cloneNode(true);
    g.hidden = false;
    g.classList.add('bet', 'ghost');
    g.style.left = `${to[0] * unit}px`; g.style.top = `${to[1] * unit}px`;
    field.append(g);
    const a = g.animate([
      { translate: `${(from[0] - to[0]) * unit}px ${(from[1] - to[1]) * unit}px`, opacity: 1 },
      { translate: '0 0', opacity: 1, offset: 0.9 }, { translate: '0 0', opacity: 0 }],
    { duration: ms, delay, easing: 'cubic-bezier(.4,.1,.3,1)', fill: 'both' });
    a.onfinish = a.oncancel = () => g.remove();
  }
  const potSpot = () => [layout.cx, layout.pot];
  function sweepBets() { for (const s of seats) if (!s.bet.hidden) ghost(s.bet, s.betAt, potSpot(), 420); }
  function payWinners(afterSweep) {
    if (calm.matches) return;
    const totals = new Map();
    for (const pot of state.hand.result.pots) for (const w of pot.winners) totals.set(w.seat, (totals.get(w.seat) ?? 0) + w.share);
    for (const [seat, sum] of totals) ghost(h('div', {}, chipStack(sum)), potSpot(), seats[seat].at, 700, afterSweep ? 420 : 250);
  }
  function dealCards(order) {
    if (calm.matches) return;
    order.forEach((seat, i) => {
      const s = seats[seat];
      [...s.hole.children].forEach((c, round) => {
        const delay = (round * order.length + i) * 110;
        c.animate([{ translate: `${(layout.cx - s.at[0]) * unit}px ${(layout.pot - s.at[1] + 60) * unit}px`, rotate: '-140deg', scale: 0.7, opacity: 0 }, { opacity: 1, offset: 0.2 }, { translate: '0 0', rotate: '0deg', scale: 1, opacity: 1 }],
          { duration: 330, delay, fill: 'backwards', easing: 'cubic-bezier(.2,.7,.3,1)' });
        play('card', delay / 1000);
      });
    });
  }

  function sounds(events) {
    for (const e of events) {
      if (e.type === 'action') play({ fold: 'fold', check: 'check' }[e.kind] ?? 'chip');
      else if (e.type === 'street') e.cards.forEach((_, i) => play('card', i * 0.13));
      else if (e.type === 'collect') play('chip');
      else if (e.type === 'result') {
        const iWon = state.hand.result.pots.some((pot) => pot.winners.some((w) => w.seat === state.you.seat));
        play(iWon ? 'win' : 'chip', 0.4);
      }
    }
  }

  function react({ seat, emoji }) {
    const s = seats[seat];
    if (!s) return;
    const el = h('span', { class: 'emoji' }, emoji);
    s.el.append(el);
    setTimeout(() => el.remove(), 2200);
  }
  function bubble(line) {
    const i = state?.seats.findIndex((p) => p?.id === line.userId) ?? -1;
    if (i < 0) return;
    seats[i].el.querySelector('.bubble')?.remove();
    const el = h('span', { class: 'bubble' }, line.text.length > 60 ? line.text.slice(0, 58) + '…' : line.text);
    if (seats[i].at[1] < 170) el.classList.add('below'); // no room above the top row
    seats[i].el.append(el);
    // Keep it on the screen when the seat is near an edge.
    const box = el.getBoundingClientRect(), area = stage.getBoundingClientRect();
    const nudge = Math.max(0, area.left + 8 - box.left) - Math.max(0, box.right - area.right + 8);
    if (nudge) el.style.marginLeft = `${nudge}px`;
    setTimeout(() => el.remove(), 4500);
  }

  // ----- your buttons -----

  const act = (type, amount) => { send({ t: 'act', type, amount, turnId: state.hand.turnId }); for (const b of dock.querySelectorAll('button')) b.disabled = true; };

  function runPreMove() {
    const o = state.you.options;
    if (!o || !preMove) return;
    preMove = false;
    act(o.canCheck ? 'check' : 'fold');
  }

  function controls() {
    const { you, hand, room } = state;
    const me = state.seats[you.seat];
    const o = you.options;
    if (o && raiseTurn === hand.turnId) return; // already on screen, keep the slider where it is
    raiseTurn = o ? hand.turnId : -1;
    dock.classList.toggle('my-turn', !!o);

    if (!me) {
      dock.replaceChildren(h('p', { class: 'dock-text' }, room.maxSeats === state.seats.filter(Boolean).length ? 'You are watching. All seats are taken right now.' : 'You are watching. Pick an empty seat to play.'), h('span', { class: 'spacer' }), chips(app.user.wallet));
      return;
    }
    if (o) {
      live.textContent = o.canCheck ? 'Your turn. You can check.' : `Your turn. ${o.call} to call.`;
      play('turn');
      dock.replaceChildren(h('div', { class: 'moves' }, ...moveButtons(o, me)));
      return;
    }

    const hint = me.inHand && !me.folded && you.handName ? you.handName : '';
    const row = [];
    if (hint) row.push(h('p', { class: 'dock-text strong' }, hint));
    if (you.topUp) row.push(h('p', { class: 'dock-text' }, `${fmt(you.topUp)} more after this hand`));
    row.push(h('span', { class: 'spacer' }));
    if (you.canShow) row.push(h('button', { class: 'btn', type: 'button', onclick: () => send({ t: 'show' }) }, 'Show my cards'));
    if (hand.phase === 'betting' && me.inHand && !me.folded && !me.allIn) {
      row.push(h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: preMove, onchange: (e) => { preMove = e.target.checked; } }), 'Check or fold'));
    }
    if (me.stack === 0 && !me.allIn && !you.topUp) {
      row.unshift(h('p', { class: 'dock-text strong' }, 'You are out of chips.'));
      row.push(h('button', { class: 'btn', type: 'button', onclick: openTopUp }, 'Add chips'));
    } else {
      if (me.sittingOut) row.push(h('button', { class: 'btn', type: 'button', onclick: () => send({ t: 'sitout', on: false }) }, 'I’m back'));
      else row.push(h('button', { class: 'btn quiet', type: 'button', onclick: () => send({ t: 'sitout', on: true }) }, 'Sit out'));
      if (me.stack + you.topUp < room.max) row.push(h('button', { class: 'btn quiet', type: 'button', onclick: openTopUp }, 'Add chips'));
    }
    dock.replaceChildren(...row);
  }

  function moveButtons(o, me) {
    const { hand, room, you } = state;
    const out = [];
    const foldBtn = h('button', { class: 'move fold', type: 'button', onclick: () => act('fold') }, 'Fold');
    const callAll = o.call >= me.stack;
    const callBtn = o.canCheck ? h('button', { class: 'move check', type: 'button', onclick: () => act('check') }, 'Check')
      : h('button', { class: 'move check', type: 'button', onclick: () => act('call') }, callAll ? 'All in ' : 'Call ', h('b', {}, fmt(o.call)));
    const buttons = h('div', { class: 'move-row' }, foldBtn, callBtn);

    if (o.canRaise) {
      const inPlay = state.seats.reduce((sum, p) => sum + (p?.bet ?? 0), 0) + hand.pots.reduce((sum, p) => sum + p.amount, 0);
      const current = me.bet + o.call;
      const clamp = (n) => Math.max(o.minTo, Math.min(o.maxTo, Math.round(n)));
      const slider = h('input', { type: 'range', min: String(o.minTo), max: String(o.maxTo), step: '1', value: String(o.minTo), 'aria-label': 'Bet size' });
      const box = h('input', { type: 'number', inputmode: 'numeric', min: String(o.minTo), max: String(o.maxTo), value: String(o.minTo), 'aria-label': 'Bet size in chips' });
      const word = h('span'), sum = h('b');
      const raiseBtn = h('button', { class: 'move raise', type: 'button', onclick: () => act('raise', clamp(Number(box.value) || o.minTo)) }, word, sum);
      const label = (n) => { word.textContent = n >= o.maxTo ? 'All in ' : o.isBet ? 'Bet ' : 'Raise to '; sum.textContent = fmt(n); };
      const set = (n) => { n = clamp(n); slider.value = n; box.value = n; label(n); };
      slider.addEventListener('input', () => {
        const v = Number(slider.value);
        const step = room.smallBlind; // land on round numbers while dragging
        set(v >= o.maxTo - step ? o.maxTo : v <= o.minTo + step / 2 ? o.minTo : Math.round(v / step) * step);
      });
      box.addEventListener('input', () => { const n = clamp(Number(box.value) || 0); slider.value = n; label(n); });
      box.addEventListener('change', () => set(Number(box.value) || 0));
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); raiseBtn.click(); } });
      const quick = hand.street === 'preflop' && current <= room.bigBlind
        ? [['3x', room.bigBlind * 3], ['4x', room.bigBlind * 4]]
        : [['½ pot', current + (inPlay + o.call) / 2], ['⅔ pot', current + ((inPlay + o.call) * 2) / 3]];
      quick.push(['Pot', current + inPlay + o.call], ['All in', o.maxTo]);
      set(o.minTo);
      out.push(h('div', { class: 'sizer' },
        h('div', { class: 'quick' }, quick.map(([name, n]) => h('button', { type: 'button', onclick: () => set(n) }, name))),
        h('div', { class: 'slide' }, slider, box)));
      buttons.append(raiseBtn);
    }
    out.unshift(h('p', { class: 'dock-text strong hand-name' }, you.handName));
    out.push(buttons);
    return out;
  }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || e.target.closest?.('input:not([type=range],[type=checkbox]), textarea')) return;
    const which = { f: '.move.fold', c: '.move.check', r: '.move.raise' }[e.key.toLowerCase()];
    if (!which) return;
    if (e.key.toLowerCase() === 'r') return void dock.querySelector('.slide input[type=number]')?.select();
    dock.querySelector(which)?.click();
  }
  addEventListener('keydown', onKey);

  // ----- dialogs -----

  function amountPicker({ min, max, start, button, onpick }) {
    const slider = h('input', { type: 'range', min: String(min), max: String(max), step: '1', 'aria-label': 'Chips' });
    const box = h('input', { type: 'number', inputmode: 'numeric', min: String(min), max: String(max), required: true, 'aria-label': 'Chips' });
    const bb = state.room.bigBlind;
    const note = h('p', { class: 'hint' });
    const set = (n) => { slider.value = n; box.value = n; paint(); };
    const paint = () => {
      const share = Math.round((Number(box.value) / app.user.wallet) * 100);
      note.replaceChildren(`${fmt(Math.round(Number(box.value) / bb))} big blinds. You have ${fmt(app.user.wallet)} in your wallet.`,
        share > 50 && h('b', { class: 'careful' }, ` That is ${share}% of it, and the house only helps out once a day.`) || '');
    };
    slider.addEventListener('input', () => { const v = Number(slider.value); set(v >= max - bb / 2 ? max : v <= min + bb / 2 ? min : Math.round(v / bb) * bb); });
    box.addEventListener('input', () => { slider.value = box.value; paint(); });
    set(Math.max(min, Math.min(max, start)));
    return h('form', { class: 'amount', onsubmit: (e) => { e.preventDefault(); onpick(Number(box.value)); } }, box, slider, note, h('div', { class: 'row end' }, h('button', { class: 'btn big', type: 'submit' }, button)));
  }

  const refillButton = (then) => app.user.canRefill && h('button', { class: 'btn', type: 'button', onclick: async () => { if (await askRefill()) then(); } }, `Refill to ${fmt(app.options.refillTo)}`);

  async function openSit(seat) {
    if (state.you.seat >= 0) return;
    await refreshUser().catch(() => {});
    const { min, max, bigBlind } = state.room;
    if (app.user.wallet < min) {
      const d = dialog('Not enough chips', [h('p', {}, `This table needs at least ${fmt(min)} chips and you have ${fmt(app.user.wallet)}.`,
        app.user.canRefill ? '' : app.user.refillTomorrow ? ' You had today’s refill, the next one is ready tomorrow.' : ' Look for a table with smaller blinds.'), refillButton(() => { d.close(); openSit(seat); })]);
      return;
    }
    const d = dialog('Take a seat', [h('p', {}, `How many chips do you want to bring? This table takes ${fmt(min)} to ${fmt(max)}.`),
      amountPicker({ min, max: Math.min(max, app.user.wallet), start: bigBlind * 100, button: 'Sit down', onpick: (amount) => { send({ t: 'sit', seat, amount }); d.close(); } })]);
  }

  async function openTopUp() {
    await refreshUser().catch(() => {});
    const me = state.seats[state.you.seat];
    if (!me) return;
    const { max, bigBlind } = state.room;
    const room = Math.min(max - me.stack - state.you.topUp, app.user.wallet);
    if (room < 1) {
      const d = dialog('Add chips', [h('p', {}, app.user.wallet ? 'You already have the most this table allows.' : `Your wallet is empty.${app.user.refillTomorrow ? ' You had today’s refill, the next one is ready tomorrow.' : ''}`), refillButton(() => { d.close(); openTopUp(); })]);
      return;
    }
    const d = dialog('Add chips', [amountPicker({ min: Math.min(bigBlind, room), max: room, start: bigBlind * 100 - me.stack, button: 'Add chips', onpick: (amount) => { send({ t: 'topup', amount }); d.close(); } }), refillButton(() => { d.close(); openTopUp(); })]);
  }

  // A player's card: who they are and how they have done.
  async function openPlayer(i) {
    const p = state.seats[i];
    if (!p) return;
    try {
      const who = await api('GET', `/player?id=${p.id}`);
      const stat = (label, value, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, value));
      dialog(p.name, [
        h('div', { class: 'player-card' }, portrait(p), h('div', {}, h('b', { class: nameClass(p.look) }, p.name), h('span', {}, p.bot ? (p.title ? `${p.title} (bot)` : 'One of the house’s bots') : p.title ?? 'No title yet'))),
        h('dl', { class: 'stats' }, stat('Won or lost', signed(who.winnings), signClass(who.winnings)), stat('Hands won', `${fmt(who.handsWon)} of ${fmt(who.hands)}`),
          !p.bot && stat('Biggest pot', fmt(who.biggestPot)), stat('At this table', fmt(p.stack)))]);
    } catch (err) { toast(err.message, true); }
  }

  function openInvite() {
    const link = `${location.origin}/r/${code}`;
    const copy = h('button', { class: 'btn', type: 'button', onclick: async () => { copy.textContent = (await copyText(link)) ? 'Copied' : 'Select the link and copy it'; } }, 'Copy link');
    dialog('Invite friends', [
      h('p', {}, 'Send this link. Your friends make an account and land right at this table.'),
      h('input', { readonly: true, value: link, 'aria-label': 'Invite link', onfocus: (e) => e.target.select() }),
      h('p', {}, 'They can also type this code in the lobby:'),
      h('p', { class: 'big-code' }, code),
      h('div', { class: 'row end' },
        navigator.share && h('button', { class: 'btn quiet', type: 'button', onclick: () => navigator.share({ title: 'Poker at Side Pot', url: link }).catch(() => {}) }, 'Share'),
        h('a', { class: 'btn quiet', target: '_blank', rel: 'noopener', href: `https://wa.me/?text=${encodeURIComponent(`Poker? Come sit at my table: ${link}`)}` }, 'WhatsApp'), copy),
    ]);
  }

  function openHost() {
    const { room, seats: list } = state;
    const pick = (name, options, selected) => h('div', { class: 'choice' }, options.map(([v, text]) => h('label', {}, h('input', { type: 'radio', name, value: String(v), checked: v === selected }), h('span', {}, text))));
    const others = list.filter((p) => p && p.id !== app.user.id);
    const bots = others.filter((p) => p.bot).length, free = list.filter((p) => !p).length;
    const form = h('form', {
      class: 'amount', onsubmit: (e) => {
        e.preventDefault();
        const f = new FormData(form);
        send({ t: 'settings', blinds: Number(f.get('blinds')), turnTime: Number(f.get('time')) });
        d.close();
        toast('Saved. New blinds start with the next hand.');
      },
    },
    h('fieldset', {}, h('legend', {}, 'Blinds'), blindsChoice(app.options.blinds, app.options.highStakes, app.options.blinds.findIndex(([, b]) => b === room.bigBlind))),
    h('fieldset', {}, h('legend', {}, 'Seconds per turn'), pick('time', app.options.turnTimes.map((t) => [t, String(t)]), room.turnTime)),
    h('div', { class: 'row end' },
      h('button', { class: 'btn quiet', type: 'button', onclick: () => { send({ t: room.started ? 'pause' : 'start' }); d.close(); } }, room.started ? 'Pause after this hand' : 'Start game'),
      h('button', { class: 'btn', type: 'submit' }, 'Save')));
    const d = dialog('Host', [form, h('div', { class: 'kick' }, h('h3', {}, 'Bots'),
      h('p', { class: 'hint' }, `The house pays for their chips. ${bots ? `${bots} at the table now.` : 'They play when at least one person is in the game.'}`),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', disabled: !free || bots >= 9, onclick: () => { send({ t: 'addbot' }); d.close(); } }, 'Fill empty seats'),
        bots > 0 && h('button', { class: 'btn quiet small', type: 'button', onclick: () => { send({ t: 'clearbots' }); d.close(); } }, 'Remove all bots'),
        bots > 0 && room.botChat !== null && h('button', { class: 'btn quiet small', type: 'button', onclick: () => { send({ t: 'botchat', on: !room.botChat }); d.close(); } }, room.botChat ? 'Stop their chat' : 'Let them chat'))),
    others.length > 0 && h('div', { class: 'kick' }, h('h3', {}, 'Players'), others.map((p) => h('div', { class: 'row' }, h('span', {}, p.name),
      h('button', {
        class: 'btn quiet small', type: 'button', onclick: async () => {
          if (p.bot) { send({ t: 'kick', userId: p.id }); d.close(); return; }
          if (await confirmBox(`Move ${p.name} off the table?`, 'Their chips go back to their wallet. They can still watch and sit down again.', 'Move off')) { send({ t: 'kick', userId: p.id }); d.close(); }
        },
      }, 'Move off'))))]);
  }

  async function leaveTable() {
    const me = state?.seats[state.you.seat];
    if (me) {
      const inHand = me.inHand && !me.folded && !['idle', 'over'].includes(state.hand.phase);
      if (!(await confirmBox('Leave the table?', inHand ? 'You are in a hand. Chips you already bet stay in the pot, and the rest go back to your wallet.' : `Your ${fmt(me.stack)} chips go back to your wallet.`, 'Leave table'))) return;
      send({ t: 'stand' });
    }
    go('/');
  }

  connect();
  return {
    el: h('div', { class: 'table-page' }, bar, offline, stage, dock, side, live),
    cleanup() {
      closed = true;
      stopPing();
      for (const t of typers.values()) clearTimeout(t.timer);
      clearInterval(tickTimer);
      resizer.disconnect();
      removeEventListener('keydown', onKey);
      setTimeout(() => socket?.close(), 50); // let a last "stand up" message go out first
    },
  };
}
