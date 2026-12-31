// What a bot does when it is its turn: look the situation up in the trained
// strategy, or solve it live when two players are left on the turn or river.
#ifndef BOT_H
#define BOT_H
#include "core.h"
#include "solve.h"

typedef struct { State s; int action, to; } Step;   // the table before an action (s.toAct acts), and what was done

static const uint8_t *BP[4]; static float CENB[2][400 * BINS];
static void bot_load(const uint8_t *f) {
  static int once; const uint16_t *c = (const uint16_t *)f;
  if (!once++) for (int s = 0; s < 2; s++) for (int i = 0; i < 400 * BINS; i++) CENB[s][i] = *c++ / 65535.f;
  f += 2 * 2 * 400 * BINS; for (int s = 0; s < 4; s++) { BP[s] = f; f += (long)NS[s] * NB[s] * 3; }
}

// Buckets of all hands on the current board, kept until the board changes.
static uint16_t BK[4][HANDS]; static uint8_t bkBoard[5] = { 255, 255, 255, 255, 255 }; static int bkHave;
static void board_buckets(const uint8_t *board, int nb) {
#ifdef BUCKET_TABLES
  if (nb == bkHave && !memcmp(board, bkBoard, nb)) return;
  memcpy(bkBoard, board, nb); bkHave = nb; table_buckets(board, nb, BK); return;
#endif
  int same = 0; while (same < nb && bkBoard[same] == board[same]) same++;
  if (same < bkHave) bkHave = same < 3 ? 0 : same;
  static float cdf[HANDS * BINS], hs[HANDS]; static uint16_t cnt[HANDS]; static Sorted so;
  for (int k = 3; k <= nb; k++) {
    if (bkHave >= k) continue;
    if (k < 5) { features(board, k, cdf, cnt); for (int h = 0; h < HANDS; h++) BK[k - 2][h] = cnt[h] ? nearest(CENB[k - 3], 400, cdf + h * BINS) : 0xffff; }
    else { sort_board(board, &so); memset(BK[3], 0xff, 2 * HANDS); strength(&so, hs); for (int i = 0; i < so.n; i++) BK[3][so.h[i]] = RIV_BKT[hs_i(hs[so.h[i]])]; }
    bkHave = k;
  }
  memcpy(bkBoard, board, nb);
}
static void bot_init(void) { init_cards(); init_buckets(); for (int h = 0; h < HANDS; h++) BK[0][h] = preflop_class(h); }

static int row(int st, int sit, int b, int mask, float *o) {
  const uint8_t *r = BP[st] + ((long)sit * NB[st] + b) * 3; float sum = 0;
  for (int a = 0; a < NA; a++) { int v = a & 1 ? r[a >> 1] >> 4 : r[a >> 1] & 15; o[a] = mask >> a & 1 ? v : 0; sum += o[a]; }
  if (sum <= 0) return 0;
  for (int a = 0; a < NA; a++) o[a] /= sum;
  return 1;
}
// The trained strategy for one bucket. Falls back to the nearest stack depth
// when training never reached this exact spot.
static int policy(int st, int sit, int b, int mask, float *o) {
  if (row(st, sit, b, mask, o)) return 1;
  int block = st ? DPOST + 3 * ZPOST : ZPRE, at = sit % block, lo = 0, hi = block;
  if (st) { if (at < DPOST) hi = DPOST; else { lo = DPOST + (at - DPOST) / ZPOST * ZPOST; hi = lo + ZPOST; } }
  for (int d = 1; d < 12; d++) for (int k = -1; k <= 1; k += 2) { int x = at + k * d; if (x >= lo && x < hi && row(st, sit + k * d, b, mask, o)) return 1; }
  return 0;
}

// The trained action that a real bet looks most like.
static int closest(const State *s, int p, int mask, const int to[NA], int amount) {
  if (amount >= s->bet[p] + s->stack[p]) return ALLIN;
  int best = CALL; float bd = 1e9f, x = logf(amount - s->curBet + 1.f);
  for (int a = R1; a < NA; a++) if (mask >> a & 1) { float d = fabsf(logf(to[a] - s->curBet + 1.f) - x); if (d < bd) { bd = d; best = a; } }
  return best;
}

static float RNG[MAXP][HANDS];
// Works out how likely each player is to hold each hand, from their actions.
// Uses only what everybody at the table can see.
static void ranges(const Step *st, int n, const State *cur, const uint8_t *board, int nb) {
  uint64_t used = 0; for (int i = 0; i < nb; i++) used |= 1ull << board[i];
  for (int p = 0; p < cur->n; p++) for (int h = 0; h < HANDS; h++) RNG[p][h] = (used >> H1[h] & 1) || (used >> H2[h] & 1) ? 0 : 1;
  static float like[BFLOP];
  for (int i = 0; i < n; i++) {
    const State *s = &st[i].s; int p = s->toAct; if (cur->folded[p] || st[i].action == FOLD) continue;
    int to[NA], mask = actions(s, p, to), sit = situation(s, p), a = st[i].action == CALL ? CALL : closest(s, p, mask, to, st[i].to);
    for (int b = 0; b < NB[s->street]; b++) {
      float o[NA]; if (!policy(s->street, sit, b, mask, o)) { like[b] = .3f; continue; }
      // People do not play exactly like the trained strategy, so no hand is ever ruled out.
      float l = o[a]; if (a >= R1) { float any = o[R1] + o[R2] + o[R3] + o[ALLIN]; l = .7f * l + .3f * any; }
      like[b] = .95f * l + .02f;
    }
    for (int h = 0; h < HANDS; h++) if (RNG[p][h] > 0) RNG[p][h] *= like[BK[s->street][h]];
  }
}

static uint64_t BRNG = 88172645463325252ull;
static int pick(float *o, int n) { // drops very rare actions, then draws one
  float sum = 0, mx = 0; for (int a = 0; a < n; a++) if (o[a] > mx) mx = o[a];
  for (int a = 0; a < n; a++) { if (o[a] < .08f && o[a] < mx) o[a] = 0; sum += o[a]; }
  float x = rndf(&BRNG) * sum; int last = 0;
  for (int a = 0; a < n; a++) if (o[a] > 0) { last = a; if ((x -= o[a]) <= 0) return a; }
  return last;
}

static int GUARD = 1;
static int deepest(const State *s, int p) { int m = 0; for (int i = 0; i < s->n; i++) if (i != p && !s->folded[i]) m = imax(m, s->stack[i] + s->bet[i]); return m; }
// ----- players who shove or raise huge far too often -----
// The trained strategy assumes that a shove means a strong hand. Against somebody
// who shoves all the time that folds too much, so the server passes along how often
// each player has shoved lately, and the bot calls by its real chances.
static float JAM[MAXP];                 // share of hands this seat shoved or opened huge, 0 when unknown
static uint8_t ORDER[169]; static float UPTO[169]; static int orderReady; // classes, best first
static uint64_t MCR = 0x1234567887654321ull;
static int fresh(uint64_t *u) { int c; do c = rndi(&MCR, 52); while (*u >> c & 1); *u |= 1ull << c; return c; }
// Chance to win against one random hand out of the best `share` of all hands.
static float versus(int hand, float share, int trials) {
  static uint8_t in[169]; if (share < 1) for (int i = 0; i < 169; i++) in[ORDER[i]] = i == 0 || UPTO[i - 1] < share;
  float w = 0; int n = 0;
  while (n < trials) {
    uint64_t u = 1ull << H1[hand] | 1ull << H2[hand]; int a = fresh(&u), b = fresh(&u), o = hidx(a, b);
    if (share < 1 && !in[preflop_class(o)]) continue;
    uint8_t bd[5]; for (int i = 0; i < 5; i++) bd[i] = fresh(&u);
    unsigned x = eval_cards(bd, hand), y = eval_cards(bd, o); w += x > y ? 1 : x == y ? .5f : 0; n++;
  }
  return w / trials;
}
static void order_hands(void) {
  float e[169] = { 0 }; int cnt[169] = { 0 }, rep[169]; for (int h = 0; h < HANDS; h++) { int c = preflop_class(h); cnt[c]++; rep[c] = h; }
  for (int c = 0; c < 169; c++) { e[c] = versus(rep[c], 1, 1500); ORDER[c] = c; }
  for (int i = 1; i < 169; i++) for (int j = i; j && e[ORDER[j]] > e[ORDER[j - 1]]; j--) { int t = ORDER[j]; ORDER[j] = ORDER[j - 1]; ORDER[j - 1] = t; }
  float sum = 0; for (int i = 0; i < 169; i++) UPTO[i] = sum += cnt[ORDER[i]] / 1326.f;
  orderReady = 1;
}
// CALL, FOLD or ALLIN, or -1 when this is not a case for the rule.
static int answer_shove(const State *s, int p, int hand) {
  int a = s->streetAggr; if (s->street || a < 0 || JAM[a] < .12f || (!s->allin[a] && (s->raises != 1 || s->curBet < 4.5f * s->bb))) return -1;
  int owe = imin(s->curBet - s->bet[p], s->stack[p]), behind = 0, callers = 0;
  for (int i = 0; i < s->n; i++) if (i != p && i != a && !s->folded[i]) { if (s->vol[i] && s->bet[i] >= s->curBet) callers++; else if (!s->allin[i]) behind++; }
  if (callers) return -1;
  if (!orderReady) order_hands();
  float share = JAM[a] > .95f ? .95f : JAM[a];
  if (!s->allin[a]) { // a huge raise with money behind: with short stacks, all in or nothing
    int eff = imin(s->total[p] + s->stack[p], s->total[a] + s->stack[a]), rest = 0;
    if (eff > 45 * s->bb) return -1;
    for (int i = 0; i < s->n; i++) if (i != p && i != a) rest += s->total[i];
    return versus(hand, share, 1500) > (eff - s->total[p]) / (float)(2 * eff + rest) + .02f + .03f * behind ? ALLIN : FOLD;
  }
  int dead = 0; for (int i = 0; i < s->n; i++) if (i != p) dead += imin(s->total[i], s->total[p] + owe); // what can really be won
  float need = owe / (float)(dead + s->total[p] + owe) + .02f + .03f * behind;
  return versus(hand, share, 1500) > need ? CALL : FOLD;
}

static int lastIts; // for tests: how many rounds the live solver managed
// Chooses for the player to act in *cur, who holds `hand`. ms = 0 turns the live solver off.
static int bot_act(const Step *st, int n, const State *cur, int hand, const uint8_t *board, double ms, int *amount) {
  int p = cur->toAct, nb = cur->street ? cur->street + 2 : 0, live = 0, o = -1; lastIts = 0; *amount = 0;
  if (nb) board_buckets(board, nb);
  for (int i = 0; i < cur->n; i++) if (!cur->folded[i]) { live++; if (i != p) o = i; }
  int to[NA], mask = actions(cur, p, to);
  if (live == 2 && cur->street >= 2 && ms > 0) {
    ranges(st, n, cur, board, nb);
    B b = { { cur->bet[p], cur->bet[o] }, { cur->stack[p], cur->stack[o] }, { 0, 0 }, cur->curBet, cur->minRaise, cur->raises, 0, cur->street, cur->acted[o] && !cur->raises };
    if (!(mask >> ALLIN & 1)) b.stack[1] = 0;     // the other player is all in, or we may only call
    int first = 1; for (int i = 1, j = cur->button; i <= cur->n; i++) { j = (j + 1) % cur->n; if (j == p) { first = 0; break; } if (j == o) break; }
    const float *r[2] = { RNG[p], RNG[o] }; RNG[p][hand] = fmaxf(RNG[p][hand], 1e-6f);
    lastIts = solve(board, nb, cur->pot, cur->bb, b, first, r, ms, rnd64(&BRNG));
    if (lastIts >= 8) {
      int l = SV.loc[hand], na = SV.nd[0].na; float q[5], sum = 0;
      for (int a = 0; a < na; a++) sum += q[a] = SV.avg[(long)a * SV.N + l];
      if (sum > 0) { for (int a = 0; a < na; a++) q[a] /= sum; int a = pick(q, na), k = SV.nd[0].kind[a]; *amount = SV.nd[0].to[a]; if (k == ALLIN && *amount < cur->bet[p] + cur->stack[p]) return R2; return k; }
    }
  }
  int fixed = answer_shove(cur, p, hand); if (fixed == ALLIN && !(mask >> ALLIN & 1)) fixed = CALL; if (fixed == ALLIN) *amount = to[ALLIN]; if (fixed >= 0) return fixed;
  float q[NA]; int b = BK[cur->street][hand]; if (!(mask >> ALLIN & 1)) to[ALLIN] = 0;
  if (!policy(cur->street, situation(cur, p), b, mask, q)) {
    // Never trained and nothing close: call with a decent hand at a fair price.
    float good = cur->street == 3 ? b / 200.f : .5f, price = (cur->curBet - cur->bet[p]) / (float)(cur->pot + 1);
    return !(mask >> FOLD & 1) || good > .45f + price * .4f ? CALL : FOLD;
  }
  // Opening with a deep all in is the training's least reliable habit, so those
  // chances go to the biggest ordinary raise.
  if (GUARD && cur->street == 0 && cur->raises < 2 && imin(to[ALLIN], deepest(cur, p)) > cur->bb * (cur->raises ? 50 : 30) && (mask >> R2 & 1)) { q[R2] += q[ALLIN]; q[ALLIN] = 0; }
  int a = pick(q, NA); if (a >= R1) *amount = to[a]; return a;
}
#endif
