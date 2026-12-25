// A simple player used by the tests. It signs up, sits down and plays at random.

import WebSocket from 'ws';

export class Bot {
  constructor(base, name) { this.base = base; this.name = name; this.states = []; this.leaks = []; this.errors = []; this.think = 5; this.passive = false; }

  async call(method, path, body) {
    const res = await fetch(`${this.base}/api${path}`, { method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...(this.cookie && { Cookie: this.cookie }) }, body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
    return data;
  }
  signup() { return this.call('POST', '/signup', { name: this.name, password: 'secret-pass' }).then((u) => (this.user = u)); }

  join(code) {
    this.ws = new WebSocket(this.base.replace('http', 'ws') + '/ws', { headers: { Cookie: this.cookie, Origin: this.base } });
    this.ws.on('message', (d) => this.on(JSON.parse(d)));
    return new Promise((resolve, reject) => {
      this.ws.on('open', () => { this.send({ t: 'join', code }); });
      this.ws.on('error', reject);
      this.first = resolve;
    });
  }
  send(msg) { this.ws.send(JSON.stringify(msg)); }

  on(msg) {
    if (msg.t === 'error') this.errors.push(msg.text);
    if (msg.t !== 'state') return;
    this.state = msg;
    this.first?.(); this.first = null;
    this.onstate?.(msg);
    // Nobody may ever receive another player's cards before they are shown.
    msg.seats.forEach((p, i) => { if (p?.cards && i !== msg.you.seat && ['betting'].includes(msg.hand.phase)) this.leaks.push(p); });
    const o = msg.you.options;
    if (!o || this.passive || msg.hand.turnId === this.played) return;
    this.played = msg.hand.turnId;
    setTimeout(() => {
      const r = Math.random(), bb = msg.room.bigBlind;
      let type = o.canCheck ? 'check' : 'call', amount;
      if (o.canRaise && r < 0.2) { type = 'raise'; amount = Math.min(o.maxTo, o.minTo + Math.floor(Math.random() * 3) * bb); }
      else if (r < (this.wild ?? 0.03)) type = 'allin';
      else if (!o.canCheck && r > (o.call > 10 * bb ? 0.6 : 0.8)) type = 'fold';
      if (this.ws.readyState === 1) this.send({ t: 'act', type, amount, turnId: msg.hand.turnId });
    }, this.think);
  }
}
