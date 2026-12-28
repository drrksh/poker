// Native tools only: bucket tables for every board, kept in files by the trainer.
#ifndef TABLES_H
#define TABLES_H
#include "core.h"
#include <stdio.h>
#define THREADS 2
static const char *DIR = "/tmp/train/";
static void rw(const char *name, void *p, size_t n, int write) {
  char f[200]; snprintf(f, 200, "%s%s", DIR, name); FILE *h = fopen(f, write ? "wb" : "rb"); if (!h) { perror(f); exit(1); }
  size_t k = write ? fwrite(p, 1, n, h) : fread(p, 1, n, h); if (k != n) { fprintf(stderr, "short file %s\n", f); exit(1); } fclose(h);
}

// ----- boards that differ only in suit names count as one -----
static uint8_t PERM[24][4]; static uint16_t HP[24][HANDS];
static int CH[53][6];
static int comb(const uint8_t *c, int k) { int r = 0; for (int i = 0; i < k; i++) r += CH[c[i]][i + 1]; return r; } // c ascending
static int NISO[3]; static uint8_t (*ISOB[3])[5];     // the boards themselves
static int32_t *ISO[3]; static uint8_t *ISOP[3];      // raw board number -> iso number and suit swap
static void sortc(uint8_t *c, int k) { for (int i = 1; i < k; i++) for (int j = i; j && c[j] < c[j-1]; j--) { uint8_t t = c[j]; c[j] = c[j-1]; c[j-1] = t; } }
static void init_iso(void) {
  for (int n = 0; n < 53; n++) { CH[n][0] = 1; for (int k = 1; k < 6; k++) CH[n][k] = n ? CH[n-1][k-1] + CH[n-1][k] : 0; }
  int np = 0; for (int a = 0; a < 4; a++) for (int b = 0; b < 4; b++) for (int c = 0; c < 4; c++) for (int d = 0; d < 4; d++)
    if (a != b && a != c && a != d && b != c && b != d && c != d) { uint8_t q[4] = { a, b, c, d }; memcpy(PERM[np++], q, 4); }
  for (int p = 0; p < 24; p++) for (int h = 0; h < HANDS; h++) HP[p][h] = hidx((H1[h] & ~3) | PERM[p][H1[h] & 3], (H2[h] & ~3) | PERM[p][H2[h] & 3]);
  for (int s = 0; s < 3; s++) {
    int k = 3 + s, raw = CH[52][k]; ISO[s] = malloc(raw * 4); ISOP[s] = malloc(raw); ISOB[s] = malloc(140000 * 5); NISO[s] = 0;
    uint8_t c[5]; for (int i = 0; i < k; i++) c[i] = i;
    for (int r = 0; r < raw; r++) {
      int best = 1 << 30, bp = 0; uint8_t d[5];
      for (int p = 0; p < 24; p++) { for (int i = 0; i < k; i++) d[i] = (c[i] & ~3) | PERM[p][c[i] & 3]; sortc(d, k); int x = comb(d, k); if (x < best) { best = x; bp = p; } }
      if (best == r) { memcpy(ISOB[s][NISO[s]], c, 5); ISO[s][r] = NISO[s]++; } else ISO[s][r] = ISO[s][best]; // best < r was seen already
      ISOP[s][r] = bp;
      int i = 0; while (i < k - 1 && c[i] + 1 == c[i + 1]) { c[i] = i; i++; } c[i]++;
    }
  }
}

static uint16_t *BF, *BT; static uint8_t *BR; static float CEN[2][400 * BINS];
static void alloc_tables(void) { BF = malloc(2l * NISO[0] * HANDS); BT = malloc(2l * NISO[1] * HANDS); BR = malloc(1l * NISO[2] * HANDS); }

static void load_tables(void) {
  alloc_tables(); char name[40];
  for (int s = 0; s < 2; s++) for (int p = 0; p < THREADS; p++) { long lo = (long)NISO[s] * p / THREADS, hi = (long)NISO[s] * (p + 1) / THREADS; snprintf(name, 40, "b%d.%d", s, p); rw(name, (s ? BT : BF) + lo * HANDS, 2 * (hi - lo) * HANDS, 0); }
  rw("cen0", CEN[0], sizeof CEN[0], 0); rw("cen1", CEN[1], sizeof CEN[1], 0);
  static Sorted so; static float hs[HANDS];
  for (int b = 0; b < NISO[2]; b++) { sort_board(ISOB[2][b], &so); strength(&so, hs); for (int i = 0; i < so.n; i++) BR[b * (long)HANDS + so.h[i]] = RIV_BKT[hs_i(hs[so.h[i]])]; }
}

#endif
