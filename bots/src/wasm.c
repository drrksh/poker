// The part that runs on the server. Built with bots/build.sh into bots/brain.wasm.
#include "bot.h"
__attribute__((import_module("env"), import_name("now"))) extern double js_now(void);
static double bot_clock(void) { return js_now(); }
#define EXPORT(name) __attribute__((export_name(#name))) name

void *EXPORT(alloc)(int bytes) { return malloc(bytes); }
void EXPORT(load)(const uint8_t *blueprint, double seed) { bot_init(); bot_load(blueprint); BRNG ^= (uint64_t)(seed * 9007199254740992.0); for (int i = 0; i < 8; i++) rnd64(&BRNG); }

#define INTS 86   // numbers per state in the shared buffer, see server/bot-worker.js
static void read_state(const int *v, Step *o) {
  State *s = &o->s; memset(s, 0, sizeof *s);
  s->n = v[0]; s->street = v[1]; s->button = v[2]; s->sbs = v[3]; s->bbs = v[4]; s->bb = v[5]; s->pot = v[6]; s->curBet = v[7];
  s->minRaise = v[8]; s->raises = v[9]; s->preRaises = v[10]; s->aggr = v[11]; s->streetAggr = v[12]; s->toAct = v[13];
  for (int i = 0; i < s->n; i++) {
    const int *p = v + 14 + i * 7; s->stack[i] = p[0]; s->bet[i] = p[1]; s->total[i] = p[2];
    s->folded[i] = p[3]; s->allin[i] = p[4]; s->acted[i] = p[5]; s->vol[i] = p[6];
  }
  o->action = v[84]; o->to = v[85];
}
static int amount;
// buf holds n past actions and then the current state. Returns the action.
int EXPORT(decide)(const int *buf, int n, int c1, int c2, const uint8_t *board, double ms) {
  static Step st[201]; if (n > 200) { buf += (n - 200) * INTS; n = 200; }
  for (int i = 0; i <= n; i++) read_state(buf + i * INTS, &st[i]);
  return bot_act(st, n, &st[n].s, hidx(c1, c2), board, ms, &amount);
}
void EXPORT(set_shoves)(int seat, double share) { if (seat >= 0 && seat < MAXP) JAM[seat] = share; }
int EXPORT(raise_amount)(void) { return amount; }
int EXPORT(rounds)(void) { return lastIts; }
