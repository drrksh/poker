// Trains the bots' base strategy ("blueprint") by self-play.
//   train tables            builds hand buckets (about 3 minutes)
//   train run <minutes>     runs external-sampling MCCFR, saving as it goes
//   train pack out.bin      writes the compact file that the server loads
#include "tables.h"
#include <time.h>
#include <pthread.h>
#include <unistd.h>
#include <sys/mman.h>
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec * 1e-9; }
static void kmeans(float *pts, int n, int k, float *cen, uint64_t *rng) {
  int *as = malloc(n * 4); float *sum = malloc(k * BINS * 4); int *cnt = malloc(k * 4);
  float *d2 = malloc(n * 4); for (int i = 0; i < n; i++) d2[i] = 1e30f;
  memcpy(cen, pts + rndi(rng, n) * BINS, BINS * 4); // k-means++ start
  for (int c = 1; c < k; c++) {
    double tot = 0; const float *m = cen + (c - 1) * BINS;
    for (int i = 0; i < n; i++) { float d = 0; for (int j = 0; j < BINS; j++) { float e = m[j] - pts[i * BINS + j]; d += e * e; } if (d < d2[i]) d2[i] = d; tot += d2[i]; }
    double r = rndf(rng) * tot; int i = 0; while (i < n - 1 && (r -= d2[i]) > 0) i++;
    memcpy(cen + c * BINS, pts + i * BINS, BINS * 4);
  }
  for (int it = 0; it < 25; it++) {
    memset(sum, 0, k * BINS * 4); memset(cnt, 0, k * 4);
    #pragma omp parallel for num_threads(THREADS)
    for (int i = 0; i < n; i++) as[i] = nearest(cen, k, pts + i * BINS);
    for (int i = 0; i < n; i++) { cnt[as[i]]++; for (int j = 0; j < BINS; j++) sum[as[i] * BINS + j] += pts[i * BINS + j]; }
    for (int c = 0; c < k; c++) if (cnt[c]) for (int j = 0; j < BINS; j++) cen[c * BINS + j] = sum[c * BINS + j] / cnt[c];
  }
  free(as); free(sum); free(cnt); free(d2);
}
// features() uses static scratch, so each street is built in its own process.
static void build_street(int s, int part) {
  static float cdf[HANDS * BINS]; static uint16_t cnt[HANDS];
  int k = s ? BTURN : BFLOP; char name[40]; uint64_t rng = 99 + s;
  snprintf(name, 40, "cen%d", s);
  if (part < 0) { // learn the centroids from a sample
    int n = 0, max = 160000; float *pts = malloc(max * BINS * 4l);
    int boards = s ? 1600 : 500;
    for (int b = 0; b < boards; b++) { features(ISOB[s][rndi(&rng, NISO[s])], 3 + s, cdf, cnt); for (int j = 0; j < max / boards;) { int h = rndi(&rng, HANDS); if (cnt[h]) { memcpy(pts + BINS * (long)n++, cdf + h * BINS, BINS * 4); j++; } } }
    kmeans(pts, n, k, CEN[s], &rng); rw(name, CEN[s], sizeof CEN[s], 1); return;
  }
  rw(name, CEN[s], sizeof CEN[s], 0);
  int lo = (long)NISO[s] * part / THREADS, hi = (long)NISO[s] * (part + 1) / THREADS; uint16_t *out = calloc((hi - lo) * (long)HANDS, 2);
  for (int b = lo; b < hi; b++) { features(ISOB[s][b], 3 + s, cdf, cnt); for (int h = 0; h < HANDS; h++) if (cnt[h]) out[(b - lo) * (long)HANDS + h] = nearest(CEN[s], k, cdf + h * BINS); }
  snprintf(name, 40, "b%d.%d", s, part); rw(name, out, 2l * (hi - lo) * HANDS, 1);
}
// ----- the solver -----
static float *REG[4], *AVG[4];
static void *big(size_t n) { void *p = 0; if (posix_memalign(&p, 2 << 20, n)) exit(1); madvise(p, n, MADV_HUGEPAGE); memset(p, 0, n); return p; } // large pages, faster lookups
static size_t cells(int s) { return (size_t)NS[s] * NB[s] * NA; }

typedef struct { uint64_t rng; uint8_t board[5]; int hand[MAXP]; int bk[MAXP][4]; unsigned score[MAXP]; int scored; long its, nodes; float w; int me, leaky; } Ctx;

static void deal(Ctx *c, int n) {
  uint8_t d[52]; for (int i = 0; i < 52; i++) d[i] = i;
  for (int i = 0; i < 5 + 2 * n; i++) { int j = i + rndi(&c->rng, 52 - i); uint8_t t = d[i]; d[i] = d[j]; d[j] = t; }
  memcpy(c->board, d, 5);
  int iso[3], pm[3]; for (int s = 0; s < 3; s++) { uint8_t b[5]; memcpy(b, d, 5); sortc(b, 3 + s); int r = comb(b, 3 + s); iso[s] = ISO[s][r]; pm[s] = ISOP[s][r]; }
  for (int p = 0; p < n; p++) {
    int h = c->hand[p] = hidx(d[5 + 2 * p], d[6 + 2 * p]);
    c->bk[p][0] = preflop_class(h);
    c->bk[p][1] = BF[iso[0] * (long)HANDS + HP[pm[0]][h]]; c->bk[p][2] = BT[iso[1] * (long)HANDS + HP[pm[1]][h]]; c->bk[p][3] = BR[iso[2] * (long)HANDS + HP[pm[2]][h]];
    c->score[p] = eval_cards(c->board, h);
  }
}
static inline void strategy(const float *r, int mask, float *o) {
  float sum = 0; int n = 0;
  for (int a = 0; a < NA; a++) { o[a] = (mask >> a & 1) && r[a] > 0 ? r[a] : 0; sum += o[a]; n += mask >> a & 1; }
  if (sum > 0) { sum = 1 / sum; for (int a = 0; a < NA; a++) o[a] *= sum; } else for (int a = 0; a < NA; a++) o[a] = (mask >> a & 1) ? 1.0f / n : 0;
}
// The hand is over. When the money went in early, the result is averaged over
// several ways the rest of the board could have come, which removes a lot of luck.
static float finish(Ctx *c, const State *s) {
  int me = c->me; if (s->folded[me]) return -s->total[me];
  int live = 0; for (int i = 0; i < s->n; i++) live += !s->folded[i];
  if (live == 1 || s->street == 3) return payoff(s, me, c->score);
  static const int TRY[3] = { 12, 8, 6 }; int nb = s->street ? s->street + 2 : 0, k = TRY[s->street];
  uint64_t dealt = 0; for (int i = 0; i < s->n; i++) dealt |= 1ull << H1[c->hand[i]] | 1ull << H2[c->hand[i]];
  unsigned base[4] = { 0 }; for (int i = 0; i < nb; i++) { base[c->board[i] & 3] |= 1u << (c->board[i] >> 2); dealt |= 1ull << c->board[i]; }
  float sum = payoff(s, me, c->score); unsigned sc[MAXP];
  for (int t = 1; t < k; t++) {
    uint64_t u = dealt; unsigned b[4] = { base[0], base[1], base[2], base[3] };
    for (int i = nb; i < 5; i++) { int x; do x = rndi(&c->rng, 52); while (u >> x & 1); u |= 1ull << x; b[x & 3] |= 1u << (x >> 2); }
    for (int i = 0; i < s->n; i++) if (!s->folded[i]) { unsigned q[4] = { b[0], b[1], b[2], b[3] }; int h = c->hand[i]; q[H1[h] & 3] |= 1u << (H1[h] >> 2); q[H2[h] & 3] |= 1u << (H2[h] >> 2); sc[i] = eval7(q); }
    sum += payoff(s, me, sc);
  }
  return sum / k;
}
static float walk(Ctx *c, State *s, int status) {
  while (status == 0) { if (s->street == 3) return payoff(s, c->me, c->score); next_street(s); status = advance(s); }
  if (status < 0) return finish(c, s);
  if (s->folded[c->me]) return -s->total[c->me];
  c->nodes++;
  int p = s->toAct, to[NA], mask = actions(s, p, to), st = s->street;
  size_t ix = ((size_t)situation(s, p) * NB[st] + c->bk[p][st]) * NA;
  float *r = REG[st] + ix, sg[NA]; strategy(r, mask, sg);
  if (p == c->me) {
    float v[NA], ev = 0;
    for (int a = 0; a < NA; a++) if (mask >> a & 1) { State t = *s; apply(&t, a, to); v[a] = walk(c, &t, advance(&t)); ev += sg[a] * v[a]; }
    for (int a = 0; a < NA; a++) if (mask >> a & 1) { float x = r[a] + c->w * (v[a] - ev); r[a] = x < -2e7f ? -2e7f : x; }
    return ev;
  }
  // In some deals the others call too much after the flop, the way people do. It
  // makes the bots bluff a little less and bet their good hands a little more.
  if (c->leaky && st && rndf(&c->rng) < .35f) { for (int a = 0; a < NA; a++) AVG[st][ix + a] += c->w * sg[a]; apply(s, CALL, to); return walk(c, s, advance(s)); }
  float *av = AVG[st] + ix; for (int a = 0; a < NA; a++) av[a] += c->w * sg[a];
  // A little exploring, so that the bots also learn to answer strange play. The
  // result is scaled by how likely the move really was, so that nobody learns to
  // count on opponents making random mistakes. What is learned after a forced
  // odd shove counts for very little, unless nothing better is known about the spot.
  const float EPS = 0.06f; float x = rndf(&c->rng), q = 1; int a = -1, n = __builtin_popcount(mask);
  for (int i = 0; i < NA; i++) if (mask >> i & 1) { q = (1 - EPS) * sg[i] + EPS / n; a = i; if ((x -= q) <= 0) break; }
  float scale = sg[a] / ((1 - EPS) * sg[a] + EPS / n);
  float w = c->w, least = a == ALLIN ? (st ? .1f : .02f) : st ? 1 : .25f; c->w = w * (scale < least ? least : scale);
  apply(s, a, to); float v = scale * walk(c, s, advance(s));
  c->w = w; return v;
}
static void setup_game(uint64_t *rng, State *s) {
  static const uint8_t N[32] = { 2,2,2,2,2,2,2,2,2,2, 3,3,3,3,3, 4,4,4,4, 5,5,5, 6,6,6,6, 7, 8,8, 9, 10,10 };
  int n = N[rndi(rng, 32)], st[MAXP], bb = 100;
  float base = 10 * powf(25, rndf(rng)); int even = rndf(rng) < .5f; // 10 to 250 big blinds
  for (int i = 0; i < n; i++) st[i] = imax(bb, (int)(bb * (even ? base : base * powf(4, rndf(rng) * 2 - 1))));
  start_hand(s, n, rndi(rng, n), bb, st);
}
static volatile int stop, hold, held; static volatile float WEIGHT = 1;
static void *worker(void *arg) {
  Ctx *c = arg;
  while (!stop) {
    if (hold) { __sync_fetch_and_add(&held, 1); while (hold && !stop) usleep(200); __sync_fetch_and_sub(&held, 1); }
    c->w = WEIGHT;
    for (int k = 0; k < 200; k++) {
      State s; setup_game(&c->rng, &s); deal(c, s.n);
      int me = rndi(&c->rng, s.n); c->leaky = rndf(&c->rng) < .1f;
      for (int q = 0; q < 2; q++) { State t = s; c->me = (me + q) % s.n; c->its++; walk(c, &t, advance(&t)); }
    }
  }
  return 0;
}
static void save(double done) { for (int s = 0; s < 4; s++) { char n[20]; snprintf(n, 20, "reg%d", s); rw(n, REG[s], cells(s) * 4, 1); snprintf(n, 20, "avg%d", s); rw(n, AVG[s], cells(s) * 4, 1); } rw("time", &done, 8, 1); }

int main(int argc, char **argv) {
  setvbuf(stdout, 0, _IOLBF, 0);
  init_cards(); init_buckets(); double t0 = now(); init_iso(); printf("boards %d %d %d (%.1fs)\n", NISO[0], NISO[1], NISO[2], now() - t0);
  if (argc > 2 && !strcmp(argv[1], "street")) { build_street(atoi(argv[2]), atoi(argv[3])); printf("done %.0fs\n", now() - t0); return 0; }
  for (int s = 0; s < 4; s++) { REG[s] = big(cells(s) * 4); AVG[s] = big(cells(s) * 4); }
  if (!strcmp(argv[1], "run")) {
    load_tables(); printf("tables loaded %.1fs\n", now() - t0);
    double limit = atof(argv[2]) * 60, done = 0;
    if (argc > 3) { for (int s = 0; s < 4; s++) { char n[20]; snprintf(n, 20, "reg%d", s); rw(n, REG[s], cells(s) * 4, 0); snprintf(n, 20, "avg%d", s); rw(n, AVG[s], cells(s) * 4, 0); } rw("time", &done, 8, 0);
      if (argc > 4) { double f = atof(argv[4]); done *= f; for (int s = 0; s < 4; s++) for (size_t i = 0; i < cells(s); i++) { REG[s][i] *= f; AVG[s][i] = 0; } } } // start again, keeping a little of what was learned
    pthread_t th[THREADS]; static Ctx cx[THREADS];
    for (int i = 0; i < THREADS; i++) { cx[i].rng = 0x9E3779B97F4A7C15ull * (i + 1) ^ (uint64_t)time(0) << 20; pthread_create(&th[i], 0, worker, &cx[i]); }
    double start = now(), lastSave = start, lastD = start; long prev = 0; double pt = start;
    while (now() - start < limit) {
      sleep(1); double t = now();
      if (t - lastD > 20) { // linear CFR: old regrets count for less and less
        double el = done + t - start; float f = (el - 20) / el; if (f < 0.3f) f = 0.3f;
        hold = 1; while (held < THREADS) usleep(100);
        for (int s = 0; s < 4; s++) { size_t n = cells(s); for (size_t i = 0; i < n; i++) { REG[s][i] *= f; AVG[s][i] *= f; } }
        hold = 0; lastD = t;
        long it = cx[0].its + cx[1].its; if (t - pt > 100) { printf("%.0fs its %ldM  %.0fk/s  nodes/it %.0f\n", el, it / 1000000, (it - prev) / (t - pt) / 1000, (double)(cx[0].nodes + cx[1].nodes) / it); prev = it; pt = t; }
      }
      if (t - lastSave > 600) { hold = 1; while (held < THREADS) usleep(100); save(done + t - start); hold = 0; lastSave = now(); }
    }
    stop = 1; for (int i = 0; i < THREADS; i++) pthread_join(th[i], 0);
    save(done + limit); printf("finished\n"); return 0;
  }
  if (!strcmp(argv[1], "pack")) {
    // Two actions share a byte, 0 to 15 each. Rows that were never reached stay 0.
    for (int s = 0; s < 4; s++) { char n[20]; snprintf(n, 20, "avg%d", s); rw(n, AVG[s], cells(s) * 4, 0); }
    rw("cen0", CEN[0], sizeof CEN[0], 0); rw("cen1", CEN[1], sizeof CEN[1], 0);
    FILE *f = fopen(argv[2], "wb");
    for (int s = 0; s < 2; s++) for (int i = 0; i < 400 * BINS; i++) { uint16_t q = (uint16_t)(CEN[s][i] * 65535 + .5f); fwrite(&q, 2, 1, f); }
    for (int s = 0; s < 4; s++) {
      size_t rows = cells(s) / NA, used = 0;
      for (size_t i = 0; i < rows; i++) {
        float *a = AVG[s] + i * NA, sum = 0; uint8_t q[NA] = { 0 }; for (int k = 0; k < NA; k++) sum += a[k];
        if (sum > 0) { used++; float mx = 0; for (int k = 0; k < NA; k++) if (a[k] > mx) mx = a[k]; for (int k = 0; k < NA; k++) { float v = a[k] / mx * 15; q[k] = v < .9f ? 0 : (int)(v + .5f); } }
        uint8_t o[3] = { q[0] | q[1] << 4, q[2] | q[3] << 4, q[4] | q[5] << 4 }; fwrite(o, 1, 3, f);
      }
      printf("street %d: %zu of %zu rows used\n", s, used, rows);
    }
    fclose(f); return 0;
  }
  return 1;
}
