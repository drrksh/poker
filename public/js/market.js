// The market page: prices, charts, buying and selling, and the deposit. All
// numbers are worked out by the server; this page only asks and shows.

import { h, api, chips, dialog, fmt, signed, signClass, toast } from './ui.js';
import { header, refreshUser } from './app.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, props, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) el.setAttribute(k, v); el.append(...kids); return el; };
const money = (hundredths) => (hundredths / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = (now, then) => ((now - then) / then) * 100;
const pc = (n) => `${n >= 0 ? '+' : '\u2212'}${Math.abs(n).toFixed(1)}%`;
const change = (n) => h('span', { class: `move-by ${signClass(Math.round(n * 10))}` }, `${n > 0.05 ? '▲' : n < -0.05 ? '▼' : ''} ${pc(n)}`);
const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const RANGES = { day: 'Day', week: 'Week', month: 'Month', year: 'Year' };

export function marketView() {
  let m = null, open = null, range = 'day', points = [], timer = null, gone = false;
  const cards = h('div', { class: 'assets', role: 'tablist', 'aria-label': 'What you can buy' });
  const detail = h('section', { class: 'paper stock' });
  const mine = h('section', { class: 'paper' });
  const bank = h('section', { class: 'paper' });
  const news = h('section', { class: 'paper' });
  const trades = h('section', { class: 'paper' });
  const asset = () => m.assets.find((a) => a.id === open);

  async function load() {
    clearTimeout(timer);
    try {
      const next = await api('GET', '/market');
      if (gone) return;
      m = next;
      open ??= m.assets[0].id;
      await loadChart();
      paint();
    } catch (err) { toast(err.message, true); }
    if (!gone) timer = setTimeout(load, m?.nextIn ?? 15_000);
  }
  async function loadChart() {
    const ask = `${open}${range}`;
    const next = await api('GET', `/market/history?asset=${open}&range=${range}`);
    if (ask === `${open}${range}`) points = next;
  }
  // Takes the market as it is after an order.
  function took(next) { m = next; void refreshUser().catch(() => {}); paint(); }
  async function order(path, body, done, sheet) {
    try { const out = await api('POST', path, body); sheet?.close(); took(out); toast(done(out)); } catch (err) {
      toast(err.message, true);
      if (err.status === 409) { sheet?.close(); load(); }
    }
  }

  // ----- the line of small cards -----

  function spark(values) {
    const lo = Math.min(...values), hi = Math.max(...values), W = 120, H = 34;
    const at = (v, i) => `${((i / (values.length - 1 || 1)) * W).toFixed(1)} ${(H - 2 - ((v - lo) / (hi - lo || 1)) * (H - 4)).toFixed(1)}`;
    return s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'spark', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      s('path', { d: 'M' + values.map(at).join('L'), fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }));
  }
  const pick = async (id) => { open = id; paint(); try { await loadChart(); paintChart(); } catch (err) { toast(err.message, true); } };

  // ----- the chart: one line, so no legend. Move over it to read any point. -----

  const chart = h('div', { class: 'chart' });
  function paintChart() {
    const W = Math.max(280, chart.clientWidth || 640), H = W < 480 ? 220 : 280, left = 4, right = 62, top = 12, bottom = 26;
    if (points.length < 2) return void chart.replaceChildren(h('p', { class: 'hint' }, 'The chart fills up as time passes.'));
    const t0 = points[0][0], t1 = points.at(-1)[0], values = points.map((p) => p[1]);
    let lo = Math.min(...values), hi = Math.max(...values);
    const pad = Math.max((hi - lo) * 0.08, hi * 0.002); lo -= pad; hi += pad;
    const x = (t) => left + ((t - t0) / (t1 - t0 || 1)) * (W - left - right), y = (v) => top + ((hi - v) / (hi - lo)) * (H - top - bottom);
    // Round numbers for the grid.
    const rough = (hi - lo) / 4, ten = 10 ** Math.floor(Math.log10(rough)), gap = [1, 2, 5, 10].map((k) => k * ten).find((k) => k >= rough);
    const grid = [];
    for (let v = Math.ceil(lo / gap) * gap; v < hi; v += gap) grid.push(
      s('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: 'grid' }),
      s('text', { x: W - right + 8, y: y(v) + 4, class: 'tick' }, (v / 100).toLocaleString('en-IN', { maximumFractionDigits: gap < 100 ? 2 : 0 })));
    const label = range === 'day' ? time : day, marks = W < 480 ? 3 : 5;
    for (let i = 0; i < marks; i++) {
      const t = t0 + ((t1 - t0) * i) / (marks - 1);
      grid.push(s('text', { x: x(t), y: H - 6, class: 'tick', 'text-anchor': i === 0 ? 'start' : i === marks - 1 ? 'end' : 'middle' }, label.format(t)));
    }
    const line = s('path', { class: 'price-line', d: 'M' + points.map((p) => `${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('L') });
    const cross = s('line', { y1: top, y2: H - bottom, class: 'cross', visibility: 'hidden' }), dot = s('circle', { r: 5, class: 'dot', cx: x(t1), cy: y(values.at(-1)) });
    const tip = h('div', { class: 'tip', hidden: true });
    const first = values[0], last = values.at(-1);
    const el = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', tabindex: 0,
      'aria-label': `${asset().name}, price over the last ${range}. From ${money(first)} to ${money(last)}, lowest ${money(Math.min(...values))}, highest ${money(Math.max(...values))}. Use the arrow keys to read single points.` }, ...grid, line, cross, dot);
    let at = points.length - 1;
    const show = (i) => {
      at = Math.max(0, Math.min(points.length - 1, i));
      const [t, v] = points[at];
      for (const [k, val] of [['x1', x(t)], ['x2', x(t)]]) cross.setAttribute(k, val);
      cross.setAttribute('visibility', 'visible'); dot.setAttribute('cx', x(t)); dot.setAttribute('cy', y(v));
      tip.hidden = false;
      tip.replaceChildren(h('b', {}, money(v)), h('span', {}, full.format(t)));
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.max(half, Math.min(W - half, x(t)))}px`;
    };
    const hide = () => { at = points.length - 1; cross.setAttribute('visibility', 'hidden'); tip.hidden = true; dot.setAttribute('cx', x(t1)); dot.setAttribute('cy', y(last)); };
    const move = (e) => {
      const box = el.getBoundingClientRect(), t = t0 + (((e.clientX - box.left) * (W / box.width) - left) / (W - left - right)) * (t1 - t0);
      let a = 0, b = points.length - 1;
      while (b - a > 1) { const mid = (a + b) >> 1; if (points[mid][0] < t) a = mid; else b = mid; }
      show(t - points[a][0] < points[b][0] - t ? a : b);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerdown', move); el.addEventListener('pointerleave', hide); el.addEventListener('blur', hide);
    el.addEventListener('keydown', (e) => { const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[e.key]; if (by) { e.preventDefault(); show(at + by); } });
    chart.replaceChildren(el, tip);
  }
  const resizer = new ResizeObserver(() => { if (points.length && m) paintChart(); });
  resizer.observe(chart);

  // ----- buying and selling -----

  function askBuy() {
    const a = asset(), wallet = m.wallet;
    const box = h('input', { type: 'number', inputmode: 'numeric', min: String(m.limits.smallest), max: String(Math.min(wallet, m.limits.invest)), required: true, 'aria-label': 'Chips to spend' });
    const note = h('p', { class: 'hint' });
    const paintNote = () => {
      const n = Math.floor(Number(box.value)) || 0, fee = n ? Math.max(1, Math.ceil(n * m.fee)) : 0;
      note.textContent = n ? `${fmt(fee)} chips are the fee and ${fmt(Math.max(0, n - fee))} go into shares, about ${(Math.max(0, n - fee) / (a.price / 100)).toFixed(2)} of them. Selling costs ${m.fee * 100}% again, so the price has to rise about ${(m.fee * 201).toFixed(1)}% before you are ahead.` : `You have ${fmt(wallet)} chips in your wallet.`;
    };
    box.addEventListener('input', paintNote);
    const set = (n) => { box.value = Math.max(m.limits.smallest, Math.floor(n)); paintNote(); };
    set(Math.min(1000, wallet));
    const d = dialog(`Buy ${a.name}`, [
      h('p', {}, `One share costs ${money(a.price)} chips. How many chips do you want to put in?`),
      h('form', { class: 'amount', onsubmit: (e) => { e.preventDefault(); order('/market/buy', { asset: a.id, chips: Number(box.value), price: a.price }, () => `You put ${fmt(Number(box.value))} chips into ${a.name}.`, d); } },
        box, h('div', { class: 'quick' }, [['1,000', 1000], ['¼ of wallet', wallet / 4], ['½ of wallet', wallet / 2], ['Everything', wallet]].map(([t, n]) => h('button', { type: 'button', onclick: () => set(Math.min(n, wallet, m.limits.invest)) }, t))),
        note, h('div', { class: 'row end' }, h('button', { class: 'btn big', type: 'submit' }, 'Buy')))]);
  }
  function askSell() {
    const a = asset();
    const slider = h('input', { type: 'range', min: '1', max: '100', value: '100', 'aria-label': 'Percent to sell' }), note = h('p', {});
    const paintNote = () => {
      const part = Number(slider.value) / 100, gross = Math.floor(a.mine.value * part), net = Math.max(0, gross - Math.max(1, Math.ceil(gross * m.fee))), cost = Math.floor(a.mine.cost * part);
      note.replaceChildren(`Sell ${slider.value}% for about ${fmt(net)} chips after the fee. `, h('b', { class: signClass(net - cost) }, `${signed(net - cost)} against what you paid.`));
    };
    slider.addEventListener('input', paintNote); paintNote();
    const d = dialog(`Sell ${a.name}`, [h('form', { class: 'amount', onsubmit: (e) => { e.preventDefault(); order('/market/sell', { asset: a.id, part: Number(slider.value), price: a.price }, (o) => `Sold for ${fmt(o.done.chips)} chips, ${signed(o.done.gain)} against what you paid.`, d); } },
      slider, h('div', { class: 'quick' }, [25, 50, 75, 100].map((n) => h('button', { type: 'button', onclick: () => { slider.value = n; paintNote(); } }, n === 100 ? 'All' : `${n}%`))), note,
      h('div', { class: 'row end' }, h('button', { class: 'btn big', type: 'submit' }, 'Sell')))]);
  }
  function askBank(out) {
    const has = m.deposit.amount + m.deposit.interest, most = out ? has : Math.min(m.wallet, m.limits.deposit - has);
    if (most < 1) return toast(out ? 'There is nothing on deposit.' : m.wallet ? 'Your deposit is full.' : 'Your wallet is empty.', true);
    const box = h('input', { type: 'number', inputmode: 'numeric', min: '1', max: String(most), value: String(out ? most : Math.min(most, 1000)), required: true, 'aria-label': 'Chips' });
    const d = dialog(out ? 'Take chips out' : 'Put chips on deposit', [h('p', {}, `Up to ${fmt(most)} chips.`),
      h('form', { class: 'amount', onsubmit: (e) => { e.preventDefault(); const n = Number(box.value); order(out ? '/market/withdraw' : '/market/deposit', { chips: n }, () => (out ? `${fmt(n)} chips are back in your wallet.` : `${fmt(n)} chips are on deposit.`), d); } },
        box, h('div', { class: 'quick' }, [['¼', most / 4], ['½', most / 2], ['All', most]].map(([t, n]) => h('button', { type: 'button', onclick: () => { box.value = Math.max(1, Math.floor(n)); } }, t))),
        h('div', { class: 'row end' }, h('button', { class: 'btn big', type: 'submit' }, out ? 'Take out' : 'Deposit')))]);
  }

  // ----- the page -----

  function paint() {
    cards.replaceChildren(...m.assets.map((a) => h('button', { class: 'asset', type: 'button', role: 'tab', 'aria-selected': String(a.id === open), onclick: () => pick(a.id) },
      h('span', { class: 'line1' }, h('b', {}, a.name), h('small', {}, `${a.risk} risk`)), spark(a.spark), h('span', { class: 'line1' }, h('b', { class: 'price' }, money(a.price)), change(percent(a.price, a.dayAgo))))));

    const a = asset();
    detail.replaceChildren(
      h('div', { class: 'stock-head' }, h('div', {}, h('h2', {}, a.name), h('p', { class: 'hint' }, `${a.about} ${a.risk} risk.`)),
        h('div', { class: 'now' }, h('b', {}, money(a.price)), change(percent(a.price, a.dayAgo)), h('small', {}, 'since yesterday'))),
      h('div', { class: 'ranges', role: 'group', 'aria-label': 'How far back' }, Object.entries(RANGES).map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(id === range), onclick: async () => { range = id; paint(); try { await loadChart(); paintChart(); } catch (err) { toast(err.message, true); } } }, name))),
      chart,
      h('div', { class: 'row' }, h('button', { class: 'btn big', type: 'button', disabled: m.wallet < m.limits.smallest, onclick: askBuy }, 'Buy'), a.mine && h('button', { class: 'btn big quiet', type: 'button', onclick: askSell }, 'Sell'),
        h('span', { class: 'hint' }, a.mine ? `You own ${a.mine.units.toFixed(2)} shares worth ${fmt(a.mine.value)}.` : 'You own none of these.')));
    paintChart();

    const held = m.assets.filter((x) => x.mine), value = held.reduce((n, x) => n + x.mine.value, 0), cost = held.reduce((n, x) => n + x.mine.cost, 0), saved = m.deposit.amount + m.deposit.interest;
    const stat = (label, val, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, val));
    mine.replaceChildren(h('h2', {}, 'Your portfolio'),
      h('dl', { class: 'stats' }, stat('In shares', fmt(value)), stat('On deposit', fmt(saved)), stat('In your wallet', fmt(m.wallet)), stat('Shares, up or down', cost ? signed(value - cost) : '0', signClass(value - cost))),
      held.length ? h('div', { class: 'scroll' }, h('table', { class: 'ledger tight' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col', class: 'num' }, 'Paid'), h('th', { scope: 'col', class: 'num' }, 'Worth'), h('th', { scope: 'col', class: 'num' }, 'Change'))),
        h('tbody', {}, held.map((x) => h('tr', {}, h('th', { scope: 'row' }, h('button', { class: 'link plain', type: 'button', onclick: () => pick(x.id) }, x.name)), h('td', { class: 'num' }, fmt(x.mine.cost)), h('td', { class: 'num' }, fmt(x.mine.value)), h('td', { class: `num ${signClass(x.mine.value - x.mine.cost)}` }, `${signed(x.mine.value - x.mine.cost)} (${pc(percent(x.mine.value, x.mine.cost || 1))})`))))))
        : h('p', { class: 'hint' }, 'You have not bought anything yet. Prices change once a minute, day and night, also while you are away.'));

    bank.replaceChildren(h('h2', {}, 'Safe deposit'), h('p', {}, `Earns ${(m.deposit.rate * 100).toFixed(2)}% a day and can never lose. That is ${fmt(Math.round(100_000 * m.deposit.rate))} chips a day on 1,00,000.`),
      h('p', { class: 'big-sum' }, chips(saved)), h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => askBank(false) }, 'Deposit'), saved > 0 && h('button', { class: 'btn quiet', type: 'button', onclick: () => askBank(true) }, 'Take out')));

    news.replaceChildren(h('h2', {}, 'News'), m.news.length ? h('ul', { class: 'news' }, m.news.map((n) => h('li', {}, h('span', {}, n.text), h('small', {}, full.format(n.at))))) : h('p', { class: 'hint' }, 'All quiet.'));

    trades.replaceChildren(h('h2', {}, 'Your last orders'), m.trades.length ? h('div', { class: 'scroll' }, h('table', { class: 'ledger tight' }, h('thead', {}, h('tr', {}, ...['When', 'Order', 'Price', 'Chips', 'Fee', 'Result'].map((t, i) => h('th', { scope: 'col', class: i > 1 ? 'num' : '' }, t)))),
      h('tbody', {}, m.trades.map((t) => h('tr', {}, h('td', {}, full.format(t.at)), h('td', {}, `${t.side === 'buy' ? 'Bought' : 'Sold'} ${m.assets.find((x) => x.id === t.asset)?.name ?? t.asset}`), h('td', { class: 'num' }, money(t.price)), h('td', { class: 'num' }, fmt(t.chips)), h('td', { class: 'num' }, fmt(t.fee)), h('td', { class: `num ${signClass(t.gain ?? 0)}` }, t.gain == null ? '' : signed(t.gain))))))) : h('p', { class: 'hint' }, 'Orders you place are listed here.'));
  }

  load();
  return {
    el: h('div', {}, header(), h('main', { class: 'market' },
      h('div', { class: 'market-head' }, h('h1', {}, 'Market'), h('p', {}, 'Made-up companies, made-up prices, your chips. Over time most quick trading loses to the fee.')),
      cards, h('div', { class: 'market-grid' }, h('div', { class: 'col' }, detail, trades), h('div', { class: 'col' }, mine, bank, news)))),
    cleanup() { gone = true; clearTimeout(timer); resizer.disconnect(); },
  };
}
