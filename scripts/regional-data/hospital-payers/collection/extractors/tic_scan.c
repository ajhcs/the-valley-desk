/* tic_scan: provider scan of one Transparency in Coverage in-network JSON text (MEMBERSHIP.md).

   Usage: tic_scan TARGETS < file.json > lines.jsonl
   TARGETS holds lines "ein NNNNNNNNN" and "npi NNNNNNNNNN".

   The whole input is validated (RFC 8259 grammar, UTF-8, one value, nothing after it). Only provider data is
   read: groups under /provider_references/i/provider_groups/j and inline groups under
   /in_network/i/negotiated_rates/j/provider_groups/k, the reference IDs defined and used, and four root strings.
   Every group is compared with the targets. Prices are parsed for the grammar check only, never stored or written.

   Output lines (JSON):
     {"k":"root","key":K,"value":V}                  root reporting_entity_name/type, last_updated_on, version
     {"k":"group","ptr":P,"pr":I|null,"tin_type":T,"tin":V,"npi_total":N,"npis":[...],"name":S|null}
         for groups whose tax ID is a target (npis: all of them) or that list a target NPI (npis: the targets)
     {"k":"pr","pr":I,"pgid":G|null,"networks":[...],"networks_truncated":B}   provider_references entries with a match
     {"k":"summary",...}                             counts and anomalies; always last on success
     {"k":"error","reason":R,"offset":O}             invalid input; exit status 2
*/
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_DEPTH 128
#define CAP_ROOT 4096
#define CAP_SMALL 1024
#define MAX_NETS 256

/* ---------- input ---------- */
static unsigned char inbuf[1 << 20];
static size_t in_len = 0, in_pos = 0;
static uint64_t offset = 0;
static int at_eof = 0;

static void die(const char *reason) {
    printf("{\"k\":\"error\",\"reason\":\"%s\",\"offset\":%llu}\n", reason, (unsigned long long)offset);
    fflush(stdout);
    exit(2);
}

static int peekc(void) {
    if (in_pos == in_len) {
        if (at_eof) return -1;
        in_len = fread(inbuf, 1, sizeof inbuf, stdin);
        in_pos = 0;
        if (in_len == 0) { at_eof = 1; if (ferror(stdin)) die("read_error"); return -1; }
    }
    return inbuf[in_pos];
}

static int nextc(void) {
    int c = peekc();
    if (c >= 0) { in_pos++; offset++; }
    return c;
}

static void skip_ws(void) {
    for (;;) {
        int c = peekc();
        if (c == ' ' || c == '\t' || c == '\n' || c == '\r') nextc(); else return;
    }
}

static void expect(int want, const char *reason) { if (nextc() != want) die(reason); }

/* ---------- small growable buffers ---------- */
typedef struct { char *p; size_t n, cap; int over; size_t limit; } Str;

static void str_reset(Str *s, size_t limit) { s->n = 0; s->over = 0; s->limit = limit; }
static void str_put(Str *s, unsigned char c) {
    if (s->n >= s->limit) { s->over = 1; return; }
    if (s->n + 1 > s->cap) { s->cap = s->cap ? s->cap * 2 : 64; s->p = realloc(s->p, s->cap); if (!s->p) die("oom"); }
    s->p[s->n++] = (char)c;
}

typedef struct { uint64_t *v; size_t n, cap; } U64s;
static void u64_push(U64s *a, uint64_t x) {
    if (a->n == a->cap) { a->cap = a->cap ? a->cap * 2 : 64; a->v = realloc(a->v, a->cap * sizeof *a->v); if (!a->v) die("oom"); }
    a->v[a->n++] = x;
}

/* open-addressing set of int64 reference IDs */
typedef struct { int64_t *k; unsigned char *used; size_t cap, n; } Set;
static uint64_t mix(uint64_t x) { x ^= x >> 33; x *= 0xff51afd7ed558ccdULL; x ^= x >> 33; x *= 0xc4ceb9fe1a85ec53ULL; x ^= x >> 33; return x; }
static int set_has(const Set *s, int64_t key) {
    if (!s->cap) return 0;
    for (size_t i = mix((uint64_t)key) & (s->cap - 1);; i = (i + 1) & (s->cap - 1)) {
        if (!s->used[i]) return 0;
        if (s->k[i] == key) return 1;
    }
}
static void set_add(Set *s, int64_t key);
static void set_grow(Set *s) {
    Set t = {0}; t.cap = s->cap ? s->cap * 2 : 1024;
    t.k = calloc(t.cap, sizeof *t.k); t.used = calloc(t.cap, 1);
    if (!t.k || !t.used) die("oom");
    for (size_t i = 0; i < s->cap; i++) if (s->used[i]) set_add(&t, s->k[i]);
    free(s->k); free(s->used); *s = t;
}
static void set_add(Set *s, int64_t key) {
    if ((s->n + 1) * 2 > s->cap) set_grow(s);
    for (size_t i = mix((uint64_t)key) & (s->cap - 1);; i = (i + 1) & (s->cap - 1)) {
        if (!s->used[i]) { s->used[i] = 1; s->k[i] = key; s->n++; return; }
        if (s->k[i] == key) return;
    }
}

/* ---------- targets ---------- */
static char target_ein[64][10]; static int n_ein = 0;
static uint64_t target_npi[256]; static int n_npi = 0;

static int all_digits(const char *p, size_t n) {
    for (size_t i = 0; i < n; i++) if (p[i] < '0' || p[i] > '9') return 0;
    return 1;
}

static int is_target_ein(const char *nine) {
    for (int i = 0; i < n_ein; i++) if (memcmp(target_ein[i], nine, 9) == 0) return 1;
    return 0;
}
static int is_target_npi(uint64_t npi) {
    for (int i = 0; i < n_npi; i++) if (target_npi[i] == npi) return 1;
    return 0;
}

/* ---------- counters ---------- */
static struct {
    uint64_t pr_entries, pr_with_groups, groups_pr, groups_inline, in_network_items, negotiated_rates;
    uint64_t refs_total, matched_groups;
    uint64_t unexpected_provider_key, unexpected_group_key, duplicate_key, bad_type, unreadable_npi, unreadable_tin, unreadable_ref_id;
    uint64_t external_location, group_missing_tin, group_missing_npi, root_value_too_long;
} C;
static Set defined_ids, referenced_ids;
static int saw_in_network = 0, saw_provider_references = 0;

/* ---------- JSON output ---------- */
static void out_json_string(const char *p, size_t n) {
    putchar('"');
    for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)p[i];
        if (c == '"' || c == '\\') { putchar('\\'); putchar(c); }
        else if (c < 0x20) printf("\\u%04x", c);
        else putchar(c);
    }
    putchar('"');
}

/* ---------- strings ---------- */
static int hexval(int c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
static unsigned read_hex4(void) {
    unsigned v = 0;
    for (int i = 0; i < 4; i++) { int h = hexval(nextc()); if (h < 0) die("bad_escape"); v = v * 16 + (unsigned)h; }
    return v;
}
static void put_utf8(Str *s, unsigned cp) {
    if (!s) return;
    if (cp < 0x80) str_put(s, (unsigned char)cp);
    else if (cp < 0x800) { str_put(s, 0xC0 | (cp >> 6)); str_put(s, 0x80 | (cp & 0x3F)); }
    else if (cp < 0x10000) { str_put(s, 0xE0 | (cp >> 12)); str_put(s, 0x80 | ((cp >> 6) & 0x3F)); str_put(s, 0x80 | (cp & 0x3F)); }
    else { str_put(s, 0xF0 | (cp >> 18)); str_put(s, 0x80 | ((cp >> 12) & 0x3F)); str_put(s, 0x80 | ((cp >> 6) & 0x3F)); str_put(s, 0x80 | (cp & 0x3F)); }
}

/* Reads a string after its opening quote; decodes it into out (if given), validating escapes and UTF-8. */
static void read_string(Str *out) {
    for (;;) {
        int c = nextc();
        if (c < 0) die("eof_in_string");
        if (c == '"') return;
        if (c < 0x20) die("control_char_in_string");
        if (c == '\\') {
            int e = nextc();
            switch (e) {
            case '"': case '\\': case '/': if (out) str_put(out, (unsigned char)e); break;
            case 'b': if (out) str_put(out, '\b'); break;
            case 'f': if (out) str_put(out, '\f'); break;
            case 'n': if (out) str_put(out, '\n'); break;
            case 'r': if (out) str_put(out, '\r'); break;
            case 't': if (out) str_put(out, '\t'); break;
            case 'u': {
                unsigned cp = read_hex4();
                if (cp >= 0xD800 && cp <= 0xDBFF) {
                    if (nextc() != '\\' || nextc() != 'u') die("lone_surrogate");
                    unsigned lo = read_hex4();
                    if (lo < 0xDC00 || lo > 0xDFFF) die("lone_surrogate");
                    cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                } else if (cp >= 0xDC00 && cp <= 0xDFFF) die("lone_surrogate");
                put_utf8(out, cp);
                break;
            }
            default: die("bad_escape");
            }
            continue;
        }
        if (c < 0x80) { if (out) str_put(out, (unsigned char)c); continue; }
        /* UTF-8: reject overlong forms, surrogates and code points above U+10FFFF */
        int need; unsigned cp, min;
        if (c >= 0xC2 && c <= 0xDF) { need = 1; cp = c & 0x1F; min = 0x80; }
        else if (c >= 0xE0 && c <= 0xEF) { need = 2; cp = c & 0x0F; min = 0x800; }
        else if (c >= 0xF0 && c <= 0xF4) { need = 3; cp = c & 0x07; min = 0x10000; }
        else die("bad_utf8");
        if (out) str_put(out, (unsigned char)c);
        for (int i = 0; i < need; i++) {
            int d = nextc();
            if (d < 0x80 || d > 0xBF) die("bad_utf8");
            cp = (cp << 6) | (unsigned)(d & 0x3F);
            if (out) str_put(out, (unsigned char)d);
        }
        if (cp < min || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) die("bad_utf8");
    }
}

/* ---------- numbers ---------- */
/* Validates a number; if digits is given, also reports whether it is a plain non-negative integer and its digits. */
static void read_number(int first, Str *digits, int *is_int) {
    int c = first, integer = 1;
    if (digits) str_reset(digits, 32);
    if (c == '-') { integer = 0; c = nextc(); }
    if (c == '0') { if (digits) str_put(digits, '0'); }
    else if (c >= '1' && c <= '9') {
        if (digits) str_put(digits, (unsigned char)c);
        while (peekc() >= '0' && peekc() <= '9') { int d = nextc(); if (digits) str_put(digits, (unsigned char)d); }
    } else die("bad_number");
    if (peekc() == '.') {
        nextc(); integer = 0;
        if (!(peekc() >= '0' && peekc() <= '9')) die("bad_number");
        while (peekc() >= '0' && peekc() <= '9') nextc();
    }
    if (peekc() == 'e' || peekc() == 'E') {
        nextc(); integer = 0;
        if (peekc() == '+' || peekc() == '-') nextc();
        if (!(peekc() >= '0' && peekc() <= '9')) die("bad_number");
        while (peekc() >= '0' && peekc() <= '9') nextc();
    }
    if (is_int) *is_int = integer && (!digits || !digits->over);
}

static void read_literal(int first) {
    const char *w = first == 't' ? "rue" : first == 'f' ? "alse" : first == 'n' ? "ull" : NULL;
    if (!w) die("bad_value");
    for (; *w; w++) if (nextc() != *w) die("bad_literal");
}

/* ---------- semantic contexts ---------- */
enum Ctx {
    X_OTHER, X_ROOT, X_ROOT_STR, X_PR_ARRAY, X_PR_ENTRY, X_PR_GID, X_PR_LOCATION, X_NETS, X_GROUPS, X_GROUP,
    X_NPIS, X_TIN, X_TIN_TYPE, X_TIN_VALUE, X_TIN_NAME, X_IN_ARRAY, X_IN_ITEM, X_NR_ARRAY, X_NR_ITEM, X_REFS
};

static int depth = 0;
static int is_provider_key(const Str *k) {   /* ASCII case-insensitive: "NPI" is provider data in the wrong place */
    static const char *keys[] = {"provider_groups", "provider_references", "npi", "tin"};
    for (int i = 0; i < 4; i++) {
        size_t n = strlen(keys[i]);
        if (k->n != n) continue;
        size_t j = 0;
        for (; j < n; j++) { char c = k->p[j]; if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a'); if (c != keys[i][j]) break; }
        if (j == n) return 1;
    }
    return 0;
}
static int key_is(const Str *k, const char *s) { return k->n == strlen(s) && memcmp(k->p, s, k->n) == 0; }

/* group and entry state (groups never nest) */
static struct {
    int in_pr; uint64_t pr_index, a, b, c; /* pointer indices */
    int tin_seen, npi_seen, tin_type; /* 0 none, 1 ein, 2 npi, 3 other */
    Str tin_type_s, tin_value, name; U64s npis; int npi_bad;
} G;
static struct {
    uint64_t index; int has_gid, gid_ok, has_groups; int64_t gid; int matched;
    Str nets[MAX_NETS]; int n_nets, nets_truncated;
} E;
static Str root_cap, key_buf, num_buf;

static void parse_value(enum Ctx ctx);

static void finish_group(void) {
    /* classify the tax ID */
    char tin9[10] = {0}; int tin_ok = 0; uint64_t tin_npi = 0; int tin_target = 0;
    const char *tv = G.tin_value.p; size_t tn = G.tin_value.over ? 99 : G.tin_value.n;
    if (!G.tin_seen) C.group_missing_tin++;
    else if (G.tin_type == 1) {
        if (tn == 9 && all_digits(tv, 9)) { memcpy(tin9, tv, 9); tin_ok = 1; }
        else if (tn == 10 && tv[2] == '-' && all_digits(tv, 2) && all_digits(tv + 3, 7)) {
            memcpy(tin9, tv, 2); memcpy(tin9 + 2, tv + 3, 7); tin_ok = 1;
        }
        if (tin_ok) tin_target = is_target_ein(tin9); else C.unreadable_tin++;
    } else if (G.tin_type == 2) {
        if (tn == 10 && all_digits(tv, 10)) { for (int i = 0; i < 10; i++) tin_npi = tin_npi * 10 + (uint64_t)(tv[i] - '0'); tin_ok = 1; tin_target = is_target_npi(tin_npi); }
        else C.unreadable_tin++;
    } else C.unreadable_tin++;
    if (!G.npi_seen) C.group_missing_npi++;
    int npi_hits = 0;
    for (size_t i = 0; i < G.npis.n; i++) if (is_target_npi(G.npis.v[i])) npi_hits++;
    if (!(tin_target || npi_hits)) return;
    C.matched_groups++;
    if (G.in_pr) E.matched = 1;
    if (G.in_pr) printf("{\"k\":\"group\",\"ptr\":\"/provider_references/%llu/provider_groups/%llu\",\"pr\":%llu,",
                        (unsigned long long)G.pr_index, (unsigned long long)G.c, (unsigned long long)G.pr_index);
    else printf("{\"k\":\"group\",\"ptr\":\"/in_network/%llu/negotiated_rates/%llu/provider_groups/%llu\",\"pr\":null,",
                (unsigned long long)G.a, (unsigned long long)G.b, (unsigned long long)G.c);
    /* a target NPI can sit in a group whose tax ID is unreadable; the file's scan is then incomplete anyway */
    if (!tin_ok) printf("\"tin_type\":\"unreadable\",\"tin\":\"\"");
    else if (G.tin_type == 1) { printf("\"tin_type\":\"ein\",\"tin\":"); out_json_string(tin9, 9); }
    else printf("\"tin_type\":\"npi\",\"tin\":\"%010llu\"", (unsigned long long)tin_npi);
    printf(",\"npi_total\":%llu,\"npis\":[", (unsigned long long)G.npis.n);
    int first = 1;
    for (size_t i = 0; i < G.npis.n; i++)
        if (tin_target || is_target_npi(G.npis.v[i])) { printf("%s\"%010llu\"", first ? "" : ",", (unsigned long long)G.npis.v[i]); first = 0; }
    printf("],\"name\":");
    if (G.name.n && !G.name.over) out_json_string(G.name.p, G.name.n); else printf("null");
    printf("}\n");
}

static void parse_object(enum Ctx ctx) {
    if (++depth > MAX_DEPTH) die("too_deep");
    /* keys of interest seen in this object, for duplicate detection */
    unsigned seen = 0;
    skip_ws();
    if (peekc() == '}') { nextc(); depth--; return; }
    for (;;) {
        skip_ws();
        expect('"', "expected_key");
        str_reset(&key_buf, 64);
        read_string(&key_buf);
        if (key_buf.over) key_buf.n = 0; /* long keys are never keys of interest */
        skip_ws(); expect(':', "expected_colon"); skip_ws();

        enum Ctx child = X_OTHER; int bit = -1;
        switch (ctx) {
        case X_ROOT:
            if (key_is(&key_buf, "reporting_entity_name")) { bit = 0; child = X_ROOT_STR; }
            else if (key_is(&key_buf, "reporting_entity_type")) { bit = 1; child = X_ROOT_STR; }
            else if (key_is(&key_buf, "last_updated_on")) { bit = 2; child = X_ROOT_STR; }
            else if (key_is(&key_buf, "version")) { bit = 3; child = X_ROOT_STR; }
            else if (key_is(&key_buf, "provider_references")) { bit = 4; child = X_PR_ARRAY; saw_provider_references = 1; }
            else if (key_is(&key_buf, "in_network")) { bit = 5; child = X_IN_ARRAY; saw_in_network = 1; }
            else if (is_provider_key(&key_buf)) C.unexpected_provider_key++;
            break;
        case X_PR_ENTRY:
            if (key_is(&key_buf, "provider_group_id")) { bit = 0; child = X_PR_GID; }
            else if (key_is(&key_buf, "network_name")) { bit = 1; child = X_NETS; }
            else if (key_is(&key_buf, "provider_groups")) { bit = 2; child = X_GROUPS; G.in_pr = 1; E.has_groups = 1; }
            else if (key_is(&key_buf, "location")) { bit = 3; child = X_PR_LOCATION; }
            else if (is_provider_key(&key_buf)) C.unexpected_provider_key++;
            break;
        case X_GROUP:
            if (key_is(&key_buf, "npi")) { bit = 0; child = X_NPIS; G.npi_seen = 1; }
            else if (key_is(&key_buf, "tin")) { bit = 1; child = X_TIN; G.tin_seen = 1; }
            else C.unexpected_group_key++;   /* a group holds only npi and tin; anything else may hide provider data */
            break;
        case X_TIN:
            if (key_is(&key_buf, "type")) { bit = 0; child = X_TIN_TYPE; }
            else if (key_is(&key_buf, "value")) { bit = 1; child = X_TIN_VALUE; }
            else if (key_is(&key_buf, "business_name")) { bit = 2; child = X_TIN_NAME; }
            else if (is_provider_key(&key_buf)) C.unexpected_provider_key++;
            break;
        case X_IN_ITEM:
            if (key_is(&key_buf, "negotiated_rates")) { bit = 0; child = X_NR_ARRAY; }
            else if (is_provider_key(&key_buf)) C.unexpected_provider_key++;
            break;
        case X_NR_ITEM:
            if (key_is(&key_buf, "provider_references")) { bit = 0; child = X_REFS; }
            else if (key_is(&key_buf, "provider_groups")) { bit = 1; child = X_GROUPS; G.in_pr = 0; }
            else if (is_provider_key(&key_buf)) C.unexpected_provider_key++;
            break;
        default:
            if (is_provider_key(&key_buf)) C.unexpected_provider_key++;
        }
        if (bit >= 0) { if (seen & (1u << bit)) C.duplicate_key++; seen |= 1u << bit; }
        if (child == X_ROOT_STR) {
            /* capture the root string under its key name (key_buf is reused by nested values, so copy it) */
            char name[64]; size_t name_n = key_buf.n;
            memcpy(name, key_buf.p, name_n);
            int c = nextc();
            if (c < 0) die("unexpected_eof");
            if (c == '"') {
                str_reset(&root_cap, CAP_ROOT); read_string(&root_cap);
                if (root_cap.over) C.root_value_too_long++;
                else { printf("{\"k\":\"root\",\"key\":"); out_json_string(name, name_n); printf(",\"value\":"); out_json_string(root_cap.p, root_cap.n); printf("}\n"); }
            } else { C.bad_type++; in_pos--; offset--; parse_value(X_OTHER); }
        } else parse_value(child);
        skip_ws();
        int c = nextc();
        if (c == ',') continue;
        if (c == '}') break;
        die("expected_comma_or_brace");
    }
    depth--;
}

/* array elements; idx counts them for pointers */
static void parse_array(enum Ctx ctx) {
    if (++depth > MAX_DEPTH) die("too_deep");
    skip_ws();
    if (peekc() == ']') { nextc(); depth--; return; }
    uint64_t idx = 0;
    for (;;) {
        skip_ws();
        enum Ctx child = X_OTHER;
        switch (ctx) {
        case X_PR_ARRAY: child = X_PR_ENTRY; break;
        case X_NETS: child = X_NETS; break;        /* element handled in parse_value as a network name */
        case X_GROUPS: child = X_GROUP; break;
        case X_NPIS: child = X_NPIS; break;
        case X_IN_ARRAY: child = X_IN_ITEM; break;
        case X_NR_ARRAY: child = X_NR_ITEM; break;
        case X_REFS: child = X_REFS; break;
        default: child = X_OTHER;
        }
        if (ctx == X_PR_ARRAY) { E.index = idx; E.has_gid = E.gid_ok = E.has_groups = E.matched = 0; E.n_nets = 0; E.nets_truncated = 0; }
        if (ctx == X_GROUPS) {
            G.c = idx; G.tin_seen = G.npi_seen = 0; G.tin_type = 0; G.npis.n = 0; G.npi_bad = 0;
            str_reset(&G.tin_value, 32); str_reset(&G.tin_type_s, 16); str_reset(&G.name, CAP_SMALL);
            if (G.in_pr) G.pr_index = E.index;
        }
        if (ctx == X_IN_ARRAY) G.a = idx;
        if (ctx == X_NR_ARRAY) G.b = idx;
        int c = nextc();
        if (c < 0) die("unexpected_eof");
        if (ctx == X_NETS || ctx == X_NPIS || ctx == X_REFS) {
            /* scalar elements */
            if (ctx == X_NETS) {
                if (c == '"') {
                    if (E.n_nets < MAX_NETS) { str_reset(&E.nets[E.n_nets], CAP_SMALL); read_string(&E.nets[E.n_nets]); if (E.nets[E.n_nets].over) E.nets_truncated = 1; E.n_nets++; }
                    else { read_string(NULL); E.nets_truncated = 1; }
                } else { C.bad_type++; in_pos--; offset--; parse_value(X_OTHER); }
            } else if (ctx == X_NPIS) {
                int is_int = 0; uint64_t v = 0; int ok = 0;
                if (c == '"') { str_reset(&num_buf, 32); read_string(&num_buf); ok = !num_buf.over && num_buf.n == 10 && all_digits(num_buf.p, 10); }
                else if (c == '-' || (c >= '0' && c <= '9')) { read_number(c, &num_buf, &is_int); ok = is_int && num_buf.n == 10; }
                else { in_pos--; offset--; parse_value(X_OTHER); }
                if (ok) { for (int i = 0; i < 10; i++) v = v * 10 + (uint64_t)(num_buf.p[i] - '0'); u64_push(&G.npis, v); }
                else C.unreadable_npi++;
            } else { /* X_REFS */
                int is_int = 0;
                C.refs_total++;
                if (c == '-' || (c >= '0' && c <= '9')) {
                    read_number(c, &num_buf, &is_int);
                    if (is_int && num_buf.n <= 18) { int64_t v = 0; for (size_t i = 0; i < num_buf.n; i++) v = v * 10 + (num_buf.p[i] - '0'); set_add(&referenced_ids, v); }
                    else C.unreadable_ref_id++;
                } else { C.unreadable_ref_id++; in_pos--; offset--; parse_value(X_OTHER); }
            }
        } else {
            in_pos--; offset--;   /* give the first byte back to parse_value */
            parse_value(child);
        }
        idx++;
        skip_ws();
        c = nextc();
        if (c == ',') continue;
        if (c == ']') break;
        die("expected_comma_or_bracket");
    }
    depth--;
}

/* Parses one value whose first byte is next in the input. Context decides what is read from it. */
static void parse_value(enum Ctx ctx) {
    skip_ws();
    int c = nextc();
    if (c < 0) die("unexpected_eof");
    /* an object or array where a provider scalar belongs is never read silently: it could hold a location,
       an ID or a tax ID the scan would otherwise skip (array elements are checked in parse_array) */
    if ((c == '{' || c == '[') &&
        (ctx == X_PR_GID || ctx == X_PR_LOCATION || ctx == X_TIN_TYPE || ctx == X_TIN_VALUE || ctx == X_TIN_NAME)) {
        C.bad_type++;
        ctx = X_OTHER;
    }
    /* contexts that require a particular shape */
    int want_obj = ctx == X_ROOT || ctx == X_PR_ENTRY || ctx == X_GROUP || ctx == X_TIN || ctx == X_IN_ITEM || ctx == X_NR_ITEM;
    int want_arr = ctx == X_PR_ARRAY || ctx == X_NETS || ctx == X_GROUPS || ctx == X_NPIS || ctx == X_IN_ARRAY || ctx == X_NR_ARRAY || ctx == X_REFS;
    if (want_obj && c != '{') { if (ctx == X_ROOT) die("root_not_object"); C.bad_type++; ctx = X_OTHER; }
    if (want_arr && c != '[') { C.bad_type++; ctx = X_OTHER; }

    if (c == '{') {
        if (ctx == X_PR_ENTRY) C.pr_entries++;
        if (ctx == X_IN_ITEM) C.in_network_items++;
        if (ctx == X_NR_ITEM) C.negotiated_rates++;
        if (ctx == X_GROUP) { if (G.in_pr) C.groups_pr++; else C.groups_inline++; }
        parse_object(ctx);
        if (ctx == X_GROUP) finish_group();
        if (ctx == X_TIN) {
            if (G.tin_type_s.n == 3 && memcmp(G.tin_type_s.p, "ein", 3) == 0) G.tin_type = 1;
            else if (G.tin_type_s.n == 3 && memcmp(G.tin_type_s.p, "npi", 3) == 0) G.tin_type = 2;
            else G.tin_type = 3;
        }
        if (ctx == X_PR_ENTRY) {
            /* an entry defines its ID only when it carries groups (location entries are external) */
            if (E.has_groups) { C.pr_with_groups++; if (E.has_gid && E.gid_ok) set_add(&defined_ids, E.gid); }
            if (E.matched) {
                printf("{\"k\":\"pr\",\"pr\":%llu,\"pgid\":", (unsigned long long)E.index);
                if (E.has_gid && E.gid_ok) printf("%lld", (long long)E.gid); else printf("null");
                printf(",\"networks\":[");
                for (int i = 0; i < E.n_nets; i++) { if (i) putchar(','); if (E.nets[i].over) printf("null"); else out_json_string(E.nets[i].p, E.nets[i].n); }
                printf("],\"networks_truncated\":%s}\n", E.nets_truncated ? "true" : "false");
            }
        }
        return;
    }
    if (c == '[') { parse_array(ctx); return; }
    if (c == '"') {
        if (ctx == X_TIN_TYPE) read_string(&G.tin_type_s);
        else if (ctx == X_TIN_VALUE) read_string(&G.tin_value);
        else if (ctx == X_TIN_NAME) read_string(&G.name);
        else if (ctx == X_PR_LOCATION) { read_string(NULL); C.external_location++; }
        else if (ctx == X_PR_GID) { read_string(NULL); C.unreadable_ref_id++; E.has_gid = 1; E.gid_ok = 0; }
        else read_string(NULL);
        return;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
        if (ctx == X_PR_GID) {
            int is_int = 0;
            read_number(c, &num_buf, &is_int);
            E.has_gid = 1;
            if (is_int && num_buf.n <= 18) { int64_t v = 0; for (size_t i = 0; i < num_buf.n; i++) v = v * 10 + (num_buf.p[i] - '0'); E.gid = v; E.gid_ok = 1; }
            else { E.gid_ok = 0; C.unreadable_ref_id++; }
        } else {
            if (ctx == X_TIN_TYPE || ctx == X_TIN_VALUE || ctx == X_PR_LOCATION) C.bad_type++;
            read_number(c, NULL, NULL);
        }
        return;
    }
    if (ctx == X_TIN_TYPE || ctx == X_TIN_VALUE || ctx == X_PR_GID || ctx == X_PR_LOCATION) C.bad_type++;
    read_literal(c);
}

int main(int argc, char **argv) {
    if (argc != 2) { fprintf(stderr, "usage: tic_scan TARGETS < json\n"); return 64; }
    FILE *t = fopen(argv[1], "r");
    if (!t) { fprintf(stderr, "cannot open targets\n"); return 64; }
    char kind[8], val[32];
    while (fscanf(t, "%7s %31s", kind, val) == 2) {
        if (strcmp(kind, "ein") == 0 && strlen(val) == 9 && all_digits(val, 9) && n_ein < 64) memcpy(target_ein[n_ein++], val, 9);
        else if (strcmp(kind, "npi") == 0 && strlen(val) == 10 && all_digits(val, 10) && n_npi < 256) target_npi[n_npi++] = strtoull(val, NULL, 10);
        else { fprintf(stderr, "bad target line\n"); return 64; }
    }
    fclose(t);
    skip_ws();
    if (peekc() < 0) die("empty_input");
    parse_value(X_ROOT);
    skip_ws();
    if (peekc() >= 0) die("trailing_data");
    /* referenced IDs that no entry defines with groups */
    uint64_t undefined = 0;
    for (size_t i = 0; i < referenced_ids.cap; i++)
        if (referenced_ids.used[i] && !set_has(&defined_ids, referenced_ids.k[i])) undefined++;
    printf("{\"k\":\"summary\",\"bytes\":%llu,\"targets\":{\"ein\":%d,\"npi\":%d},\"in_network_present\":%s,\"provider_references_present\":%s,",
           (unsigned long long)offset, n_ein, n_npi, saw_in_network ? "true" : "false", saw_provider_references ? "true" : "false");
    printf("\"pr_entries\":%llu,\"pr_with_groups\":%llu,\"defined_ids\":%llu,\"groups_pr\":%llu,\"groups_inline\":%llu,\"in_network_items\":%llu,\"negotiated_rates\":%llu,"
           "\"refs_total\":%llu,\"refs_distinct\":%llu,\"refs_undefined\":%llu,\"matched_groups\":%llu,",
           (unsigned long long)C.pr_entries, (unsigned long long)C.pr_with_groups, (unsigned long long)defined_ids.n,
           (unsigned long long)C.groups_pr, (unsigned long long)C.groups_inline,
           (unsigned long long)C.in_network_items, (unsigned long long)C.negotiated_rates, (unsigned long long)C.refs_total,
           (unsigned long long)referenced_ids.n, (unsigned long long)undefined, (unsigned long long)C.matched_groups);
    printf("\"anomalies\":{\"unexpected_provider_key\":%llu,\"unexpected_group_key\":%llu,\"duplicate_key\":%llu,\"bad_type\":%llu,\"unreadable_npi\":%llu,"
           "\"unreadable_tin\":%llu,\"unreadable_ref_id\":%llu,\"external_location\":%llu,\"group_missing_tin\":%llu,"
           "\"group_missing_npi\":%llu,\"root_value_too_long\":%llu}}\n",
           (unsigned long long)C.unexpected_provider_key, (unsigned long long)C.unexpected_group_key, (unsigned long long)C.duplicate_key, (unsigned long long)C.bad_type,
           (unsigned long long)C.unreadable_npi, (unsigned long long)C.unreadable_tin, (unsigned long long)C.unreadable_ref_id,
           (unsigned long long)C.external_location, (unsigned long long)C.group_missing_tin, (unsigned long long)C.group_missing_npi,
           (unsigned long long)C.root_value_too_long);
    fflush(stdout);
    return ferror(stdout) ? 3 : 0;
}
