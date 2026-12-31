// Plays the bots against simple opponents and against themselves, to measure them.
//   match <blueprint> <seats> <hands> <policy A> <policy B> [ms] [depth in bb]
// Policy A sits in one seat, B in the others. Each deal is played once from
// every seat with the same cards, which takes most of the luck out.
#include "tables.h"
#define BUCKET_TABLES
static void table_buckets(const uint8_t *board, int nb, uint16_t bk[4][HANDS]) {
  for (int s = 0; s < nb - 2; s++) {
    uint8_t b[5]; memcpy(b, board, 5); sortc(b, 3 + s); int r = comb(b, 3 + s); long at = ISO[s][r] * (long)HANDS; const uint16_t *hp = HP[ISOP[s][r]];
    for (int h = 0; h < HANDS; h++) bk[s + 1][h] = s == 0 ? BF[at + hp[h]] : s == 1 ? BT[at + hp[h]] : BR[at + hp[h]];
  }
}
#include "bot.h"
#include <time.h>
static double bot_clock(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec * 1e-6; }
static uint64_t R = 1234567; static double MS = 60; static long its, solves;
static uint8_t MAIN[64 << 20], OTHER[64 << 20];   // OTHER: a second strategy, played by B and S
static float equity(int h, const uint8_t *board, int nb, int opps, int trials) {
  float w = 0;
  for (int t = 0; t < trials; t++) {
    uint8_t b[5]; uint64_t u = 1ull << H1[h] | 1ull << H2[h]; for (int i = 0; i < nb; i++) { b[i] = board[i]; u |= 1ull << b[i]; }
    int od[18]; for (int i = nb; i < 5 + 2 * opps; i++) { int c; do c = rndi(&R, 52); while (u >> c & 1); u |= 1ull << c; if (i < 5) b[i] = c; else od[i - 5] = c; }
    unsigned me = eval_cards(b, h); int ties = 0, lose = 0;
    for (int i = 0; i < opps; i++) { unsigned x = eval_cards(b, hidx(od[2*i], od[2*i+1])); if (x > me) { lose = 1; break; } ties += x == me; }
    if (!lose) w += 1.f / (1 + ties);
  }
  return w / trials;
}
static int act(char pol, const Step *st, int n, const State *s, int h, const uint8_t *board, int *amt) {
  int p = s->toAct, to[NA], mask = actions(s, p, to), a; *amt = 0;
  if (pol == 'B' || pol == 'S') { bot_load(OTHER); GUARD = !getenv("NOGUARD"); pol += 32; a = bot_act(st, n, s, h, board, pol == 's' ? MS : 0, amt); bot_load(MAIN); GUARD = 1; return a; }
  if (pol == 'b' || pol == 's') { a = bot_act(st, n, s, h, board, pol == 's' ? MS : 0, amt); if (lastIts) { its += lastIts; solves++; } return a; }
  if (pol == 'c') return CALL;
  if (pol == 'r') { do a = rndi(&R, NA); while (!(mask >> a & 1)); *amt = to[a]; return a; }
  if (pol == 'm') { a = mask >> R2 & 1 ? R2 : mask >> ALLIN & 1 ? ALLIN : CALL; *amt = to[a]; return a; } // always raises
  if (strchr("jnkofvwxyzq", pol)) { // people trying to milk the bots, each with one simple plan
    int opp = 0; for (int i = 0; i < s->n; i++) opp += i != p && !s->folded[i];
    float e = equity(h, board, s->street ? s->street + 2 : 0, imin(opp, 4), 150), need = 1.f / (opp + 1); int owe = s->curBet > s->bet[p];
    #define GO(x) do { a = (mask >> (x) & 1) ? (x) : (mask >> ALLIN & 1) ? ALLIN : CALL; *amt = to[a]; return a; } while (0)
    int pass = owe ? FOLD : CALL;
    if (s->street == 0) {
      if (pol == 'j') { if (mask >> ALLIN & 1) GO(ALLIN); return CALL; }                    // shoves any two cards
      if (pol == 'x') { *amt = imin(s->bet[p] + s->stack[p], 800); if (s->curBet < *amt && (mask >> ALLIN & 1)) return *amt == s->bet[p] + s->stack[p] ? ALLIN : R3; return CALL; } // huge raise with any two
      if (pol == 'y' || pol == 'z' || pol == 'q') return CALL;                               // sees every flop
      if (pol == 'n') { if (e > need + .10f) { if (mask >> ALLIN & 1) GO(ALLIN); return CALL; } return pass; } // shoves good hands
      if (pol == 'k') { if (e > need + .22f) GO(R2); return e > need + .16f ? CALL : pass; } // only premium hands
      if (pol == 'o') { if (!s->raises) GO(R1); return e > need + .14f ? CALL : pass; }     // steals every pot
      if (s->raises < 2) return e > need - .06f ? CALL : pass;                              // sees flops cheaply
      return e > need + .12f ? CALL : pass;
    }
    if (pol == 'y') { if (mask >> ALLIN & 1) GO(ALLIN); return CALL; }                      // then shoves
    if (pol == 'z') { if (!owe) GO(R1); return e > need ? CALL : pass; }                    // or bets small every time
    if (pol == 'q') { if (!owe && s->acted[(p + s->n - 1) % s->n]) GO(R3); return e > need + .1f ? CALL : pass; } // or stabs when checked to
    if (pol == 'x' && !owe && (mask >> ALLIN & 1)) GO(ALLIN);
    if (pol == 'j' || pol == 'n' || pol == 'x') return e > need + .05f ? CALL : pass;
    if (pol == 'k' || pol == 'v') { if (e > need + .28f && s->raises < 2) GO(R3); return e > need + .16f ? CALL : pass; } // big bets with good hands only
    if (pol == 'w') { if (e > .84f) GO(ALLIN); return e > need + .12f ? CALL : pass; }      // shoves the best hands
    if (pol == 'o') { if (!owe && s->street == 1) GO(R2); if (e > need + .25f && s->raises < 2) GO(R2); return e > need + .12f ? CALL : pass; } // always bets the flop
    if (pol == 'f') { if (s->street < 3) return CALL; if (!owe && (e < need || e > need + .3f)) GO(R3); return e > need + .1f ? CALL : pass; } // calls down, then bluffs the river
  }
  // 't' tight and aggressive, 'l' loose: simulated equity against pot odds
  int opps = 0; for (int i = 0; i < s->n; i++) opps += i != p && !s->folded[i];
  float e = equity(h, board, s->street ? s->street + 2 : 0, imin(opps, 5), 120), fair = 1.f / (opps + 1), call = imin(s->curBet - s->bet[p], s->stack[p]), odds = call / (s->pot + call), m = pol == 't' ? .10f : .02f;
  if (e > fair * 1.45f + .06f && s->raises < 3 && (mask >> R2 & 1) && rndf(&R) < .8f) { *amt = to[R2]; return R2; }
  if (e > .8f && (mask >> ALLIN & 1) && s->raises >= 2) { *amt = to[ALLIN]; return ALLIN; }
  if (call == 0) { if (rndf(&R) < .12f && (mask >> R2 & 1)) { *amt = to[R2]; return R2; } return CALL; }
  return e > odds + m * (s->street ? 1 : .5f) ? CALL : FOLD;
}
static float hand(State s, const int *h, const uint8_t *board, const char *pol, int who) {
  static Step st[400]; int n = 0, status = advance(&s); unsigned sc[MAXP]; for (int i = 0; i < s.n; i++) sc[i] = eval_cards(board, h[i]);
  while (status >= 0) {
    if (status == 0) { if (s.street == 3) break; next_street(&s); status = advance(&s); continue; }
    int amt, p = s.toAct, a = act(pol[p], st, n, &s, h[p], board, &amt);
    if (n < 400) { st[n].s = s; st[n].action = a; st[n++].to = amt; }
    int to[NA]; for (int i = 0; i < NA; i++) to[i] = amt; apply(&s, a, to); status = advance(&s);
  }
  return payoff(&s, who, sc);
}
int main(int c, char **v) {
  FILE *f = fopen(v[1], "rb"); if (!fread(MAIN, 1, sizeof MAIN, f)) return 1; bot_init(); bot_load(MAIN);
  if (getenv("OTHER")) { f = fopen(getenv("OTHER"), "rb"); if (!f || !fread(OTHER, 1, sizeof OTHER, f)) return 1; } init_iso(); load_tables();
  int n = atoi(v[2]), hands = atoi(v[3]); char A = *v[4], Bp = *v[5]; if (c > 6) MS = atof(v[6]); int depth = c > 7 ? atoi(v[7]) : 100; if (c > 8) R ^= atol(v[8]) * 7919;
  double sum = 0, sq = 0, t0 = bot_clock();
  for (int k = 0; k < hands; k++) {
    uint8_t d[52]; for (int i = 0; i < 52; i++) d[i] = i; for (int i = 0; i < 5 + 2 * n; i++) { int j = i + rndi(&R, 52 - i); uint8_t t = d[i]; d[i] = d[j]; d[j] = t; }
    int h[MAXP], stk[MAXP]; for (int i = 0; i < n; i++) { h[i] = hidx(d[5 + 2 * i], d[6 + 2 * i]); stk[i] = depth * 100; }
    static int AS; if (!AS) AS = getenv("ASTACK") ? atoi(getenv("ASTACK")) * 100 : -1;
    uint64_t seed = rnd64(&R); double x = 0;
    for (int q = 0; q < n; q++) { State s; int sk[MAXP]; for (int i = 0; i < n; i++) sk[i] = i == q && AS > 0 ? AS : stk[i]; start_hand(&s, n, 0, 100, sk); char pol[MAXP]; for (int i = 0; i < n; i++) pol[i] = i == q ? A : Bp; BRNG = seed | 1; for (int i = 0; i < n; i++) JAM[i] = i == q && getenv("JAMRATE") ? atof(getenv("JAMRATE")) : 0; uint64_t keep = R; x += hand(s, h, d, pol, q) / 100; (void)keep; }
    x /= n; sum += x; sq += x * x;
  }
  double m = sum / hands, se = sqrt((sq / hands - m * m) / hands);
  printf("%d seats %dbb  %c vs %c: %+.1f bb/100 (+-%.1f)  %.1fs", n, depth, A, Bp, m * 100, se * 196, (bot_clock() - t0) / 1e3);
  if (solves) printf("  %ld solves, %.0f rounds each", solves, (double)its / solves);
  puts(""); return 0;
}
