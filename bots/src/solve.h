// Solves the rest of a heads-up hand on the turn or river while the game waits.
// Both players' full ranges are kept (every possible pair of hole cards), and
// CFR+ runs on a betting tree built around the real pot and the real stacks.
#ifndef SOLVE_H
#define SOLVE_H
#include "core.h"

#define MAXN 6000
enum { N_ACT, N_FOLD, N_SHOW, N_RUN, N_RIVER };   // N_RUN: all in on the turn, N_RIVER: deal the river
typedef struct { uint8_t type, player, na, river; int child[5]; int d[2]; int to[5]; int kind[5]; int slot; } Node;
typedef struct { int bet[2], stack[2], d[2], cur, minRaise, raises, pl, street, checked; } B;

typedef struct {
  Node nd[MAXN]; int nn; int pot, bb, street0, slots, rslots, full;
  int N, hand[1128]; uint8_t c1[1128], c2[1128]; int loc[HANDS];
  int nr; uint8_t rc[48]; Sorted *so;                 // one ordering per river card (just one on the river)
  float *reg, *rreg, *avg, *eq;                       // regrets on this street, on the river, average play, all-in equity
  long regCap, rregCap; int rootActs;
  uint64_t rng; float wt;
} Solver;

static int new_node(Solver *S, int type) { if (S->nn >= MAXN) return -1; Node *n = &S->nd[S->nn]; memset(n, 0, sizeof *n); n->type = type; return S->nn++; }

static int build(Solver *S, B b);
static int closed(Solver *S, B b) {
  int allin = b.stack[0] == 0 || b.stack[1] == 0;
  int id = new_node(S, b.street == 3 ? N_SHOW : allin ? N_RUN : N_RIVER); if (id < 0) return id;
  S->nd[id].d[0] = b.d[0]; S->nd[id].d[1] = b.d[1]; S->nd[id].river = b.street == 3 && S->street0 == 2;
  if (S->nd[id].type == N_RIVER) { b.bet[0] = b.bet[1] = b.cur = b.raises = b.checked = 0; b.minRaise = S->bb; b.street = 3; b.pl = S->full; int c = build(S, b); if (c < 0) return c; S->nd[id].child[0] = c; }
  return id;
}
static int build(Solver *S, B b) {
  int id = new_node(S, N_ACT); if (id < 0) return id;
  int p = b.pl, o = 1 - p, river = b.street == 3 && S->street0 == 2;
  S->nd[id].player = p; S->nd[id].river = river;
  int na = 0, ch[5], to[5], kd[5], call = imin(imax(0, b.cur - b.bet[p]), b.stack[p]);
  if (call > 0) { int f = new_node(S, N_FOLD); if (f < 0) return f; S->nd[f].player = p; S->nd[f].d[0] = b.d[0]; S->nd[f].d[1] = b.d[1]; kd[na] = FOLD; to[na] = 0; ch[na++] = f; }
  { B c = b; c.stack[p] -= call; c.bet[p] += call; c.d[p] += call; int r;
    if (call > 0 || b.checked || b.raises) r = closed(S, c); else { c.checked = 1; c.pl = o; r = build(S, c); }
    if (r < 0) return r; kd[na] = CALL; to[na] = 0; ch[na++] = r; }
  int maxTo = imin(b.bet[p] + b.stack[p], b.bet[o] + b.stack[o]);   // never more than the other can match
  if (maxTo > b.cur && b.stack[o] > 0) {
    int pot = S->pot + b.d[0] + b.d[1] + call, last = 0;
    static const float RB[4] = { .33f, .75f, 1.3f, 0 }, RR[4] = { .6f, 1.1f, 0, 0 }, TB[4] = { .5f, 1.f, 0, 0 }, TR[4] = { .8f, 0, 0, 0 }, XB[4] = { .7f, 0, 0, 0 }, ZZ[4] = { 0 };
    const float *sz = river ? (b.raises ? ZZ : XB) : b.street == 3 ? (b.raises == 0 ? RB : b.raises < 3 ? RR : ZZ) : (b.raises == 0 ? TB : b.raises < 2 ? TR : ZZ);
    for (int k = 0; k < 4; k++) {
      int t = sz[k] > 0 ? imax(b.cur + (int)(sz[k] * pot + .5f), b.cur + b.minRaise) : 0;
      if (k == 3) t = maxTo; else if (!t || t - b.bet[p] > 0.72f * (maxTo - b.bet[p]) || t <= last) continue;
      last = t; B c = b; int put = t - c.bet[p]; c.stack[p] -= put; c.bet[p] = t; c.d[p] += put;
      if (t - c.cur > c.minRaise) c.minRaise = t - c.cur; c.cur = t; c.raises++; c.pl = o;
      int r = build(S, c); if (r < 0) return r; kd[na] = k == 3 ? ALLIN : R1 + k; to[na] = t; ch[na++] = r;
    }
  }
  Node *n = &S->nd[id]; n->na = na; for (int i = 0; i < na; i++) { n->child[i] = ch[i]; n->to[i] = to[i]; n->kind[i] = kd[i]; }
  if (river) { n->slot = S->rslots; S->rslots += na; } else { n->slot = S->slots; S->slots += na; }
  return id;
}

static void showdown(const Solver *S, const Sorted *so, float W, float T, float L, const float *r, float *out) {
  float pc[52] = { 0 }, all[52] = { 0 }, sum = 0, pre = 0; int n = so->n; const int *loc = S->loc;
  for (int i = 0; i < n; i++) { int l = loc[so->h[i]]; float x = r[l]; sum += x; all[S->c1[l]] += x; all[S->c2[l]] += x; }
  for (int i = 0; i < n;) {
    int j = so->end[i]; float g = 0;
    if (j == i + 1) {
      int l = loc[so->h[i]], a = S->c1[l], b = S->c2[l]; float x = r[l];
      float w = pre - pc[a] - pc[b], tot = sum - all[a] - all[b] + x; out[l] += (W - L) * w + L * tot;
      pre += x; pc[a] += x; pc[b] += x; i = j; continue;
    }
    float gc[52] = { 0 };
    for (int k = i; k < j; k++) { int l = loc[so->h[k]]; float x = r[l]; g += x; gc[S->c1[l]] += x; gc[S->c2[l]] += x; }
    for (int k = i; k < j; k++) {
      int l = loc[so->h[k]], a = S->c1[l], b = S->c2[l]; float w = pre - pc[a] - pc[b], t = g - gc[a] - gc[b] + r[l], tot = sum - all[a] - all[b] + r[l];
      out[l] += (W - L) * w + (T - L) * t + L * tot;
    }
    pre += g; for (int c = 0; c < 52; c++) pc[c] += gc[c]; i = j;
  }
}

// Value of every hand of player `me` at node `id`, given how often the opponent
// gets here with each hand. ri is the river card in use, -1 on the turn itself.
static void cfr(Solver *S, int id, int me, const float *opp, float *out, int ri) {
  const Node *n = &S->nd[id]; int N = S->N, he = 1 - me;
  if (n->type == N_FOLD) {
    float v = n->player == me ? -n->d[me] : S->pot + n->d[he], sum = 0, c[52] = { 0 };
    for (int i = 0; i < N; i++) { sum += opp[i]; c[S->c1[i]] += opp[i]; c[S->c2[i]] += opp[i]; }
    for (int i = 0; i < N; i++) out[i] = v * (sum - c[S->c1[i]] - c[S->c2[i]] + opp[i]);
    return;
  }
  float W = S->pot + n->d[he], L = -n->d[me], T = (S->pot + n->d[0] + n->d[1]) * .5f - n->d[me];
  if (n->type == N_SHOW) { memset(out, 0, N * 4); showdown(S, &S->so[ri < 0 ? 0 : ri], W, T, L, opp, out); return; }
  if (n->type == N_RUN) { // eq holds the share of the pot for each pair of hands, -1 when they share a card
    float P = W - L;
    for (int i = 0; i < N; i++) { const float *e = S->eq + (long)i * N; float a = 0, b = 0; for (int j = 0; j < N; j++) { a += e[j] * opp[j]; } (void)b; out[i] = P * a; }
    float sum = 0, c[52] = { 0 };
    for (int i = 0; i < N; i++) { sum += opp[i]; c[S->c1[i]] += opp[i]; c[S->c2[i]] += opp[i]; }
    for (int i = 0; i < N; i++) out[i] += L * (sum - c[S->c1[i]] - c[S->c2[i]] + opp[i]);
    return;
  }
  if (n->type == N_RIVER) {
    // Looks at a few river cards each time instead of all of them.
    float o2[1128], v[1128]; memset(out, 0, N * 4); int k = 10; float w = (float)S->nr / k / 44;
    int at = rndi(&S->rng, S->nr);
    for (int q = 0; q < k; q++) {
      int x = (at + q * S->nr / k) % S->nr, card = S->rc[x];
      for (int i = 0; i < N; i++) o2[i] = S->c1[i] == card || S->c2[i] == card ? 0 : opp[i];
      cfr(S, n->child[0], me, o2, v, x);
      for (int i = 0; i < N; i++) if (S->c1[i] != card && S->c2[i] != card) out[i] += w * v[i];
    }
    return;
  }
  int na = n->na; float *R = n->river ? S->rreg + ((long)ri * S->rslots + n->slot) * N : S->reg + (long)n->slot * N;
  float sg[5][1128], sum[1128]; memset(sum, 0, N * 4);
  for (int a = 0; a < na; a++) { const float *r = R + (long)a * N; for (int i = 0; i < N; i++) sum[i] += r[i]; } // CFR+ keeps regrets at zero or more
  for (int a = 0; a < na; a++) { const float *r = R + (long)a * N; for (int i = 0; i < N; i++) sg[a][i] = sum[i] > 1e-9f ? r[i] / sum[i] : 1.0f / na; }
  if (n->player == me) {
    float v[5][1128]; memset(out, 0, N * 4);
    for (int a = 0; a < na; a++) { cfr(S, n->child[a], me, opp, v[a], ri); for (int i = 0; i < N; i++) out[i] += sg[a][i] * v[a][i]; }
    for (int a = 0; a < na; a++) { float *r = R + (long)a * N; for (int i = 0; i < N; i++) { float x = r[i] + v[a][i] - out[i]; r[i] = x > 0 ? x : 0; } }
    if (S->avg && (id == 0)) for (int a = 0; a < na; a++) { float *q = S->avg + (long)a * N; for (int i = 0; i < N; i++) q[i] += S->wt * sg[a][i]; }
  } else {
    float o2[1128], v[1128]; memset(out, 0, N * 4);
    for (int a = 0; a < na; a++) { for (int i = 0; i < N; i++) o2[i] = opp[i] * sg[a][i]; cfr(S, n->child[a], me, o2, v, ri); for (int i = 0; i < N; i++) out[i] += v[i]; }
  }
}

static double bot_clock(void); // milliseconds
static Solver SV;
#define REGCAP (14l << 20)     // floats, all solver memory comes from here
static float *POOL;

// Seat 0 and 1 are the two players, `first` acts first on later streets.
// Returns the number of iterations, or 0 when the spot does not fit in memory.
static int solve(const uint8_t *board, int nb, int pot, int bb, B root, int first, const float *range[2], double ms, uint64_t seed) {
  Solver *S = &SV; S->nn = S->slots = S->rslots = 0; S->pot = pot; S->bb = bb; S->street0 = nb - 2; S->full = first; S->rng = seed | 1;
  if (build(S, root) < 0) return 0;
  uint64_t used = 0; for (int i = 0; i < nb; i++) used |= 1ull << board[i];
  int N = 0; for (int h = 0; h < HANDS; h++) { S->loc[h] = -1; if ((used >> H1[h] & 1) || (used >> H2[h] & 1)) continue; S->loc[h] = N; S->hand[N] = h; S->c1[N] = H1[h]; S->c2[N++] = H2[h]; }
  S->N = N; static Sorted so[48]; S->so = so; uint8_t b[5]; memcpy(b, board, nb);
  S->nr = 0; if (nb == 5) sort_board(b, &so[0]); else for (int c = 0; c < 52; c++) if (!(used >> c & 1)) { b[4] = c; S->rc[S->nr] = c; sort_board(b, &so[S->nr++]); }
  long need = (long)(S->slots + S->nd[0].na) * N, nr = (long)S->rslots * S->nr * N, ne = nb == 4 ? (long)N * N : 0;
  if (!POOL) POOL = malloc(REGCAP * 4);
  if (!POOL || need + nr + ne > REGCAP) return 0;
  memset(POOL, 0, (need + nr + ne) * 4); S->reg = POOL; S->avg = POOL + (long)S->slots * N; S->rreg = POOL + need; S->eq = POOL + need + nr;
  if (nb == 4) for (int r = 0; r < S->nr; r++) {
    static uint16_t pos[1128], end[1128]; memset(pos, 0xff, sizeof pos);
    for (int i = 0; i < so[r].n; i++) { int l = S->loc[so[r].h[i]]; end[l] = so[r].end[i]; pos[l] = i; }
    for (int i = 0; i < N; i++) if (pos[i] != 0xffff) { float *e = S->eq + (long)i * N; int ei = end[i]; for (int j = 0; j < N; j++) e[j] += pos[j] == 0xffff ? 0 : end[j] == ei ? .5f / 44 : end[j] < ei ? 1.f / 44 : 0; }
  }
  if (nb == 4) for (int i = 0; i < N; i++) for (int j = 0; j < N; j++) if (S->c1[i] == S->c1[j] || S->c1[i] == S->c2[j] || S->c2[i] == S->c1[j] || S->c2[i] == S->c2[j]) S->eq[(long)i * N + j] = 0;
  static float rr[2][1128], out[1128]; double t0 = bot_clock();
  for (int p = 0; p < 2; p++) { float s = 0; for (int i = 0; i < N; i++) s += rr[p][i] = range[p][S->hand[i]]; if (s <= 0) return 0; for (int i = 0; i < N; i++) rr[p][i] /= s; }
  int it = 0;
  while (it < 2000) {
    it++; S->wt = it; // later rounds count for more
    for (int p = 0; p < 2; p++) cfr(S, 0, p, rr[1 - p], out, -1);
    if (bot_clock() - t0 > ms) break;
  }
  return it;
}
#endif
