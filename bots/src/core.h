// Shared by the trainer (native) and the bots on the server (WebAssembly):
// cards, hand strength, hand buckets, and the abstract view of a betting
// situation. Methods follow Eric Jackson's slumbot2019 (MIT): external-sampling
// CFR over hand buckets with a re-entrant betting tree. This is a new and much
// smaller implementation, not a copy of that code.
#ifndef CORE_H
#define CORE_H
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#define MAXP 10
#define HANDS 1326
#define NA 6            // fold, call or check, three raise sizes, all in
enum { FOLD, CALL, R1, R2, R3, ALLIN };

#define BPRE 169
#define BFLOP 400
#define BTURN 400
#define BRIVER 200
static const int NB[4] = { BPRE, BFLOP, BTURN, BRIVER };

// ----- cards: rank = c >> 2, suit = c & 3, as in server/cards.js -----

static uint8_t H1[HANDS], H2[HANDS];           // H1 < H2
static inline int hidx(int a, int b) { if (a > b) { int t = a; a = b; b = t; } return b * (b - 1) / 2 + a; }
static uint8_t STR_TOP[8192];                  // top of the best straight, 0 if none, else rank + 1

static void init_cards(void) {
  for (int b = 1; b < 52; b++) for (int a = 0; a < b; a++) { int h = hidx(a, b); H1[h] = a; H2[h] = b; }
  for (int m = 0; m < 8192; m++) {
    STR_TOP[m] = 0;
    for (int t = 12; t >= 4; t--) if (((m >> (t - 4)) & 31) == 31) { STR_TOP[m] = t + 1; break; }
    if (!STR_TOP[m] && (m & 0x100f) == 0x100f) STR_TOP[m] = 4;
  }
}
static inline int preflop_class(int h) {       // 0..168: pairs, suited, offsuit
  int r1 = H1[h] >> 2, r2 = H2[h] >> 2;        // r1 <= r2
  if (r1 == r2) return r1;
  int k = r2 * (r2 - 1) / 2 + r1;
  return ((H1[h] & 3) == (H2[h] & 3) ? 13 : 91) + k;
}

static inline int top(unsigned m) { return 31 - __builtin_clz(m); }
static inline unsigned topn(unsigned m, int n) { // the n highest ranks packed in nibbles
  unsigned out = 0;
  for (int i = 0; i < n; i++) { int t = top(m); out = out << 4 | t; m ^= 1u << t; }
  return out;
}
// s[] holds one 13-bit rank mask per suit. Higher is better. Always 7 cards.
static inline unsigned eval7(const unsigned s[4]) {
  for (int i = 0; i < 4; i++) if (__builtin_popcount(s[i]) >= 5) {
    if (STR_TOP[s[i]]) return 8u << 20 | STR_TOP[s[i]];
    // seven cards with a flush can not hold quads or a full house
    return 5u << 20 | topn(s[i], 5);
  }
  unsigned a = s[0] & s[1], b = s[2] & s[3], c = s[0] | s[1], d = s[2] | s[3];
  unsigned any = c | d, two = a | b | (c & d), three = (a & d) | (b & c), four = a & b;
  if (four) { int q = top(four); return 7u << 20 | q << 4 | top(any ^ (1u << q)); }
  if (three) {
    int t = top(three); unsigned rest = two ^ (1u << t);
    if (rest) return 6u << 20 | t << 4 | top(rest);
  }
  if (STR_TOP[any]) return 4u << 20 | STR_TOP[any];
  if (three) { int t = top(three); return 3u << 20 | t << 8 | topn(any ^ (1u << t), 2); }
  if (two) {
    int p = top(two); unsigned rest = two ^ (1u << p);
    if (rest) { int q = top(rest); return 2u << 20 | p << 8 | q << 4 | top(any ^ (1u << p) ^ (1u << q)); }
    return 1u << 20 | p << 12 | topn(any ^ (1u << p), 3);
  }
  return topn(any, 5);
}
static unsigned eval_cards(const uint8_t *board, int h) {
  unsigned s[4] = { 0 };
  for (int i = 0; i < 5; i++) s[board[i] & 3] |= 1u << (board[i] >> 2);
  s[H1[h] & 3] |= 1u << (H1[h] >> 2); s[H2[h] & 3] |= 1u << (H2[h] >> 2);
  return eval7(s);
}

// ----- all hands on one complete board, weakest first -----

typedef struct { int n; uint16_t h[1081]; uint16_t end[1081]; } Sorted; // end: where the tie group ends

static void sort_board(const uint8_t *board, Sorted *o) {
  unsigned bs[4] = { 0 }; uint64_t used = 0;
  for (int i = 0; i < 5; i++) { bs[board[i] & 3] |= 1u << (board[i] >> 2); used |= 1ull << board[i]; }
  uint32_t key[1081], tk[1081]; uint16_t th[1081]; int n = 0;
  for (int b = 1; b < 52; b++) {
    if (used >> b & 1) continue;
    unsigned s[4] = { bs[0], bs[1], bs[2], bs[3] }; s[b & 3] |= 1u << (b >> 2);
    for (int a = 0; a < b; a++) {
      if (used >> a & 1) continue;
      unsigned old = s[a & 3]; s[a & 3] |= 1u << (a >> 2);
      key[n] = eval7(s); o->h[n++] = b * (b - 1) / 2 + a;
      s[a & 3] = old;
    }
  }
  for (int shift = 0; shift < 24; shift += 8) {
    int cnt[257] = { 0 };
    for (int i = 0; i < n; i++) cnt[(key[i] >> shift & 255) + 1]++;
    for (int i = 0; i < 256; i++) cnt[i + 1] += cnt[i];
    for (int i = 0; i < n; i++) { int p = cnt[key[i] >> shift & 255]++; tk[p] = key[i]; th[p] = o->h[i]; }
    memcpy(key, tk, n * 4); memcpy(o->h, th, n * 2);
  }
  o->n = n;
  for (int i = 0; i < n;) { int j = i; while (j < n && key[j] == key[i]) j++; for (int k = i; k < j; k++) o->end[k] = j; i = j; }
}

// Chance to beat one random hand, for every hand that fits the board.
static void strength(const Sorted *o, float *hs) {
  int card[52] = { 0 };
  for (int i = 0; i < o->n;) {
    int j = o->end[i], g[52] = { 0 };
    for (int k = i; k < j; k++) { g[H1[o->h[k]]]++; g[H2[o->h[k]]]++; }
    for (int k = i; k < j; k++) {
      int h = o->h[k], a = H1[h], b = H2[h];
      int lower = i - card[a] - card[b], ties = (j - i) - (g[a] + g[b] - 1);
      hs[h] = (lower + ties * 0.5f) * (1.0f / 990);
    }
    for (int c = 0; c < 52; c++) card[c] += g[c];
    i = j;
  }
}

// ----- buckets -----
// Strength is stretched so that the top end, where the money goes in, gets finer bins.

#define BINS 32
#define LUT 1981
static uint8_t RIV_BKT[LUT]; static float HBIN[LUT]; // index = strength * 1980
static void init_buckets(void) {
  for (int i = 0; i < LUT; i++) {
    double u = 1 - pow(1 - i / 1980.0, 0.6);
    int b = (int)(u * BRIVER); RIV_BKT[i] = b > BRIVER - 1 ? BRIVER - 1 : b;
    HBIN[i] = u * BINS;
  }
}
static inline int hs_i(float hs) { return (int)(hs * 1980 + 0.5f); }

// Fills cdf[h*BINS..] with the distribution of river strength for each hand on a
// flop (nb = 3) or turn (nb = 4). Hands that hit the board get n = 0.
static void features(const uint8_t *board, int nb, float *cdf, uint16_t *cnt) {
  static Sorted so; static float hs[HANDS];
  memset(cdf, 0, sizeof(float) * HANDS * BINS); memset(cnt, 0, 2 * HANDS);
  uint8_t b[5]; memcpy(b, board, nb); uint64_t used = 0;
  for (int i = 0; i < nb; i++) used |= 1ull << b[i];
  for (int x = 0; x < 52; x++) {
    if (used >> x & 1) continue;
    b[nb] = x;
    for (int y = nb == 3 ? x + 1 : 51; y < 52; y++) {
      if (nb == 3) { if (used >> y & 1) continue; b[4] = y; }
      sort_board(b, &so); strength(&so, hs);
      for (int i = 0; i < so.n; i++) { int h = so.h[i]; int k = (int)HBIN[hs_i(hs[h])]; cdf[h * BINS + (k > BINS - 1 ? BINS - 1 : k)]++; cnt[h]++; }
    }
  }
  for (int h = 0; h < HANDS; h++) if (cnt[h]) {
    float s = 0, inv = 1.0f / cnt[h]; float *f = cdf + h * BINS;
    for (int k = 0; k < BINS; k++) { s += f[k]; f[k] = s * inv; }
  }
}
static int nearest(const float *cen, int k, const float *f) {
  int best = 0; float bd = 1e30f;
  for (int c = 0; c < k; c++) {
    const float *m = cen + c * BINS; float d = 0;
    for (int i = 0; i < BINS; i++) { float e = m[i] - f[i]; d += e * e; }
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// ----- the table, as everybody can see it -----

typedef struct {
  int n, street, button, sbs, bbs, bb;
  int stack[MAXP], bet[MAXP], total[MAXP];
  uint8_t folded[MAXP], allin[MAXP], acted[MAXP], vol[MAXP]; // vol: 0 nothing, 1 called, 2 raised (this street)
  int pot;          // everything in the middle, bets included
  int curBet, minRaise, raises, preRaises;
  int aggr;         // who raised last on an earlier street, -1 if nobody
  int streetAggr;   // who made the current bet, -1 if nobody
  int toAct;
} State;

static inline int imin(int a, int b) { return a < b ? a : b; }
static inline int imax(int a, int b) { return a > b ? a : b; }

// Price of a call and stack depth are looked at together: 4 ordinary prices with
// every depth, then the big overbets, where the exact price matters more.
#define DPRE 9
#define ZPRE (4 * DPRE + 7 * 3)
#define DPOST 8
#define ZPOST (4 * DPOST + 4 * 3)
#define SPRE (6 * 5 * 3 * 5 * 2 * ZPRE)
#define SPOST (3 * 3 * 6 * (DPOST + 3 * ZPOST))
static const int NS[4] = { SPRE, SPOST, SPOST, SPOST };

static inline int step(float x, const float *t, int n) { int i = 0; while (i < n && x > t[i]) i++; return i; }

// Turns the situation of the player to act into a small number. Different
// histories that lead to the same picture share a number: the tree is re-entrant.
static int situation(const State *s, int p) {
  int toCall = imin(imax(0, s->curBet - s->bet[p]), s->stack[p]);
  int oppRem = 0, live = 0, behind = 0, callers = 0;
  for (int i = 0; i < s->n; i++) if (i != p && !s->folded[i]) {
    live++;
    if (!s->allin[i]) { oppRem = imax(oppRem, s->stack[i] - imax(0, s->curBet - s->bet[i])); if (!s->acted[i]) behind++; }
    if (s->vol[i] == 1 && s->bet[i] == s->curBet) callers++;
  }
  float potAfter = s->pot + toCall;
  float spr = imin(s->stack[p] - toCall, oppRem) / potAfter;
  float q = toCall / (float)imax(1, s->pot);
  int after = 0, can = 0; // who will act after us on the later streets
  for (int i = 1, j = p; i < s->n; i++) { j = (j + 1) % s->n; if (!s->folded[j] && !s->allin[j]) can++; }
  for (int j = p; j != s->button;) { j = (j + 1) % s->n; if (!s->folded[j] && !s->allin[j]) after++; }
  if (s->street == 0) {
    static const uint8_t BH[10] = { 0, 1, 2, 3, 4, 4, 5, 5, 5, 5 };
    static const float QT[3] = { .43f, 1, 1.8f }, QB[6] = { 5, 10, 20, 35, 60, 110 }, SB[2] = { .35f, 2 }, ST[DPRE - 1] = { .35f, 1, 2, 4, 8, 16, 32, 64 };
    int st = s->vol[p] ? 2 + s->vol[p] : p == s->sbs ? 1 : p == s->bbs ? 2 : 0;
    int r = imin(s->raises, 4);
    // Before the flop the price is measured against the pot without the raise, so
    // that a shove for 100 big blinds never looks like a shove for 20.
    q = toCall / (float)imax(1, s->pot - toCall);
    int z = !r ? step(spr, ST, DPRE - 1) : q <= 3 ? step(q, QT, 3) * DPRE + step(spr, ST, DPRE - 1) : 4 * DPRE + step(q, QB, 6) * 3 + step(spr, SB, 2);
    return ((((BH[behind] * 5 + r) * 3 + imin(callers, 2)) * 5 + st) * 2 + (after > 0)) * ZPRE + z;
  }
  static const float QT[3] = { .2f, .34f, .48f }, QB[3] = { .76f, .88f, .94f }, SB[2] = { .25f, 1.2f }, ST[DPOST - 1] = { .25f, .6f, 1.2f, 2.5f, 5, 10, 20 };
  int pos = after == 0 ? 0 : after == can ? 2 : 1;
  int z = q <= .6f ? step(q, QT, 3) * DPOST + step(spr, ST, DPOST - 1) : 4 * DPOST + step(q, QB, 3) * 3 + step(spr, SB, 2);
  int f = s->raises == 0 ? step(spr, ST, DPOST - 1) : DPOST + (imin(s->raises, 3) - 1) * ZPOST + z;
  int ini = s->vol[p] == 2 ? 1 : s->raises && s->vol[p] == 1 ? 0 : s->aggr < 0 ? 0 : s->aggr == p ? 1 : 2;
  return (((imin(live, 3) - 1) * 3 + pos) * 6 + ini * 2 + (s->preRaises >= 2)) * (DPOST + 3 * ZPOST) + f;
}

static const float SIZE_PRE[3] = { .5f, 1.f, 0 }, SIZE_BET[3] = { .33f, .75f, 1.25f }, SIZE_RAISE[3] = { 0, .8f, 0 };

// Fills to[] with the total bet for each raise and returns a mask of allowed actions.
static int actions(const State *s, int p, int to[NA]) {
  int toCall = imin(imax(0, s->curBet - s->bet[p]), s->stack[p]);
  int mask = 1 << CALL; if (toCall > 0) mask |= 1 << FOLD;
  int maxTo = s->bet[p] + s->stack[p];
  if (s->stack[p] <= toCall || maxTo <= s->curBet) return mask;
  int other = 0; for (int i = 0; i < s->n; i++) if (i != p && !s->folded[i] && !s->allin[i]) other = 1;
  if (!other) return mask;
  mask |= 1 << ALLIN; to[ALLIN] = maxTo;
  if (s->raises >= (s->street ? 3 : 4)) return mask;
  const float *sz = s->street == 0 ? SIZE_PRE : s->raises == 0 ? SIZE_BET : SIZE_RAISE;
  int last = 0;
  for (int k = 0; k < 3; k++) if (sz[k] > 0) {
    int t = s->curBet + (int)(sz[k] * (s->pot + toCall) + .5f);
    t = imax(t, s->curBet + s->minRaise);
    if (t - s->bet[p] > s->stack[p] * 0.7f || t == last) continue;
    mask |= 1 << (R1 + k); to[R1 + k] = last = t;
  }
  return mask;
}

static void pay(State *s, int p, int amount) { s->stack[p] -= amount; s->bet[p] += amount; s->total[p] += amount; s->pot += amount; if (s->stack[p] == 0) s->allin[p] = 1; }

static void raise_to(State *s, int p, int to) {
  int by = to - s->curBet;
  pay(s, p, to - s->bet[p]);
  if (by >= s->minRaise) s->minRaise = by;
  s->curBet = to; s->raises++; s->streetAggr = p;
  if (s->street == 0) s->preRaises++;
  for (int i = 0; i < s->n; i++) s->acted[i] = 0;
  s->acted[p] = 1; s->vol[p] = 2;
}
static void apply(State *s, int a, const int to[NA]) {
  int p = s->toAct;
  if (a == FOLD) { s->folded[p] = 1; s->acted[p] = 1; }
  else if (a == CALL) { int c = imin(imax(0, s->curBet - s->bet[p]), s->stack[p]); pay(s, p, c); s->acted[p] = 1; if (c || s->street == 0) s->vol[p] = imax(1, s->vol[p] == 2 ? 1 : s->vol[p]); }
  else raise_to(s, p, to[a]);
}
// Finds who acts next. Returns 1 when somebody has to, 0 when the street is
// finished, -1 when the hand is over (one player left, or nobody can bet).
static int advance(State *s) {
  int live = 0, able = 0, maxOther = 0, one = -1;
  for (int i = 0; i < s->n; i++) if (!s->folded[i]) { live++; if (!s->allin[i]) { able++; one = i; } }
  if (live == 1) return -1;
  if (able == 1) { for (int i = 0; i < s->n; i++) if (i != one && !s->folded[i]) maxOther = imax(maxOther, s->bet[i]); }
  if (able == 0 || (able == 1 && s->bet[one] >= maxOther)) return -1;
  for (int i = 1, j = s->toAct; i <= s->n; i++) { j = (j + 1) % s->n; if (!s->folded[j] && !s->allin[j] && !s->acted[j]) { s->toAct = j; return 1; } }
  return able == 1 ? -1 : 0;
}
static void next_street(State *s) {
  s->street++;
  if (s->streetAggr >= 0) s->aggr = s->streetAggr;
  s->streetAggr = -1; s->curBet = 0; s->minRaise = s->bb; s->raises = 0; s->toAct = s->button;
  for (int i = 0; i < s->n; i++) { s->bet[i] = 0; s->acted[i] = 0; s->vol[i] = 0; }
}
static void start_hand(State *s, int n, int button, int bb, const int *stacks) {
  memset(s, 0, sizeof *s);
  s->n = n; s->button = button; s->bb = bb; s->aggr = s->streetAggr = -1;
  for (int i = 0; i < n; i++) s->stack[i] = stacks[i];
  s->sbs = n == 2 ? button : (button + 1) % n; s->bbs = (s->sbs + 1) % n;
  pay(s, s->sbs, imin(bb / 2, s->stack[s->sbs])); pay(s, s->bbs, imin(bb, s->stack[s->bbs]));
  s->curBet = s->minRaise = bb; s->toAct = s->bbs;
}
// Net chips for player p at the end. score[] is only read for live players.
static float payoff(const State *s, int p, const unsigned *score) {
  if (s->folded[p]) return -s->total[p];
  float won = 0; int from = 0;
  // Pots are built level by level from what the live players put in.
  for (;;) {
    int level = 1 << 30;
    for (int i = 0; i < s->n; i++) if (!s->folded[i] && s->total[i] > from) level = imin(level, s->total[i]);
    if (level == 1 << 30) break;
    int next = 0; for (int i = 0; i < s->n; i++) if (!s->folded[i] && s->total[i] > level) next = 1;
    if (s->total[p] < level) break;
    int pot = 0, ties = 0, best = 1;
    for (int i = 0; i < s->n; i++) {
      pot += imin(next ? level : 1 << 30, s->total[i]) - imin(from, s->total[i]);
      if (i != p && !s->folded[i] && s->total[i] >= level) { if (score[i] > score[p]) best = 0; else if (score[i] == score[p]) ties++; }
    }
    if (best) won += pot / (float)(ties + 1);
    from = level;
  }
  return won - s->total[p];
}

static inline uint64_t rnd64(uint64_t *x) { *x ^= *x << 13; *x ^= *x >> 7; *x ^= *x << 17; return *x * 0x2545F4914F6CDD1Dull; }
static inline float rndf(uint64_t *x) { return (rnd64(x) >> 40) * (1.0f / 16777216); }
static inline int rndi(uint64_t *x, int n) { return (int)((rnd64(x) >> 32) * (uint64_t)n >> 32); }
#endif
