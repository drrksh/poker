// Talks to the language model that writes the bots' lines. Both services speak
// the same dialect, so one small client does for both. Whatever goes wrong here
// ends in `null`, which means the bot says nothing.

const env = process.env;
const list = (text, fallback) => (text || fallback).split(',').map((s) => s.trim()).filter(Boolean);

const SERVICES = [
  {
    name: 'Groq', key: env.GROQ_API_KEY, url: 'https://api.groq.com/openai/v1/chat/completions',
    // Every model has its own free daily allowance, so they take turns.
    models: list(env.GROQ_MODELS, 'openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b'),
    perMinute: 8, perDay: Number(env.GROQ_DAILY || 95),
    extra: (model) => (model.startsWith('qwen') ? { reasoning_effort: 'none' } : { reasoning_effort: 'low', include_reasoning: false }),
  },
  {
    name: 'Gemini', key: env.GEMINI_API_KEY, url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    models: list(env.GEMINI_MODELS, 'gemini-3.5-flash-lite,gemini-3.1-flash-lite'),
    perMinute: 8, perDay: Number(env.GEMINI_DAILY || 450),
    extra: () => ({ reasoning_effort: 'minimal' }),
    // Google may use what is sent to its free service, and people there may read it.
    // Players' own words only go there when the person running the server allows it.
    guarded: env.GEMINI_PLAYER_CHAT !== '1',
  },
];

export class Writer {
  constructor(services = SERVICES, { fetcher = fetch, clock = Date.now } = {}) {
    this.fetcher = fetcher; this.clock = clock; this.turn = 0;
    this.lanes = services.filter((s) => s.key).flatMap((s) => s.models.map((model) => ({ ...s, model, until: 0, fails: 0, day: '', used: 0, recent: [] })));
  }
  get on() { return this.lanes.length > 0; }

  // Lanes that may be used right now.
  open(hasPlayerText) {
    const now = this.clock(), day = new Date(now).toISOString().slice(0, 10);
    return this.lanes.filter((l) => {
      if (l.day !== day) { l.day = day; l.used = 0; }
      l.recent = l.recent.filter((t) => now - t < 60_000);
      return now >= l.until && l.used < l.perDay && l.recent.length < l.perMinute && !(hasPlayerText && l.guarded);
    });
  }
  // How much of today's allowance is left, 0 to 1.
  left() { this.open(false); const all = this.lanes.reduce((s, l) => s + l.perDay, 0); return all ? this.lanes.reduce((s, l) => s + Math.max(0, l.perDay - l.used), 0) / all : 0; }

  async write(system, user, { hasPlayerText = false } = {}) {
    const open = this.open(hasPlayerText);
    if (!open.length) return null;
    const first = open.filter((l) => l.name === open[0].name);
    const lane = first[this.turn++ % first.length];
    lane.used++; lane.recent.push(this.clock());
    let res;
    try {
      res = await this.fetcher(lane.url, {
        method: 'POST', signal: AbortSignal.timeout(9000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lane.key}` },
        body: JSON.stringify({
          model: lane.model, temperature: 1, top_p: 0.95, max_completion_tokens: 400, ...lane.extra(lane.model),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
      });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const text = (await res.json()).choices?.[0]?.message?.content;
      lane.fails = 0;
      return typeof text === 'string' ? text : null;
    } catch (err) {
      // Waits longer after each failure in a row, up to half an hour.
      lane.fails++;
      const asked = Number(res?.headers?.get?.('retry-after')) * 1000;
      const wait = res && (res.status === 401 || res.status === 403) ? 6 * 3600_000 : Math.min(1800_000, Math.max(asked || 0, 15_000 * 2 ** Math.min(7, lane.fails - 1)));
      lane.until = this.clock() + wait;
      if (lane.fails === 1) console.error(`Bot chat: ${lane.name} ${lane.model} ${err.message}. Trying again in ${Math.round(wait / 1000)} s.`);
      return null;
    }
  }
}

export const writer = new Writer();
