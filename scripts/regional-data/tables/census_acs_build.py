"""Common driver: turn the raw Census files into one reviewed table per dataset slug (standard library only)."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import census_acs_lib as L

TABLES_DIR = os.path.dirname(os.path.abspath(__file__))


def same_lines(raw, shells, table, span):
    """Reviewed comparable lines, including the Census B08301 public transit subtotal."""
    old = L.seq_line_labels(raw, span, table)
    # D340. Census permits comparison of this subtotal. Taxi remains a separate row.
    if (table == 'B08301' and span in ('1', '5')
            and old.get(10) == 'Public transportation (excluding taxicab):'
            and shells[table]['lines'][10][2] == 'Public transportation:'
            and all(old.get(i) == shells[table]['lines'][i][2] for i in range(11, 16))
            and old.get(16) == 'Taxicab'
            and shells[table]['lines'][16][2] == 'Taxi or ride-hailing services'):
        old[10] = 'Public transportation:'
    ok, bad = [], []
    for n, (_, _, leaf) in shells[table]['lines'].items():
        (ok if old.get(n, '').strip().lower() == leaf.strip().lower() else bad).append(n)
    return sorted(ok), sorted(bad)


def build(slug, tables, argv, older=False, oneyear=False, levels=('county', 'tract', 'municipality', 'state', 'nation'),
          lines=None, race_of=None, period5='2020-2024'):
    """tables: table ids. levels: geo types kept for the 2020-2024 file. older: add 2015-2019 five-year (county,
    tract-2010, state, nation) and, with oneyear, one-year figures (2019, 2021-2024) for counties, states, nation and
    the towns the Census Bureau publishes one-year figures for."""
    raw = os.path.abspath(argv[1])
    out = os.path.abspath(argv[2]) if len(argv) > 2 else os.path.join(TABLES_DIR, slug + '.csv.gz')
    shells = L.load_shells(raw)
    geos = L.tb_geos(raw)
    rows, notes = [], []
    for t in tables:
        race = (race_of or {}).get(t, '')
        use = (lines or {}).get(t)
        data = L.read_tb(raw, 'tb5', '2020-2024', t)
        g5 = {k: v for k, v in geos.items() if v[0] in levels}
        rows += L.rows_for(t, shells, period5, g5, data, lines=use, race=race)
        if older:
            span_ok, span_bad = same_lines(raw, shells, t, '5')
            if span_bad:
                notes.append(f'{t}: 2015-2019 lines not comparable and left out: {span_bad}')
            use5 = [n for n in (use or span_ok) if n in span_ok]
            for st in ('pa', 'nj', 'us'):
                sg = L.seq_geos(raw, '5', st)
                sg = {k: v for k, v in sg.items() if v[0] in ('county', 'tract-2010', 'state', 'nation') and v[0] in
                      tuple('tract-2010' if x == 'tract' else x for x in levels if x != 'municipality')}
                rows += L.rows_for(t, shells, '2015-2019', sg, L.read_seq(raw, '5', st, t), lines=use5, race=race)
            if oneyear:
                one_ok, one_bad = same_lines(raw, shells, t, '1')
                use1 = [n for n in (use or one_ok) if n in one_ok]
                for y in (2021, 2022, 2023, 2024):
                    g1 = {k: v for k, v in geos.items() if v[0] in ('county', 'municipality', 'state', 'nation')}
                    rows += L.rows_for(t, shells, str(y), g1, L.read_tb(raw, 'tb1', str(y), t), lines=use, race=race)
                for st in ('pa', 'nj', 'us'):
                    sg = {k: v for k, v in L.seq_geos(raw, '1', st).items() if v[0] in ('county', 'municipality', 'state', 'nation')}
                    rows += L.rows_for(t, shells, '2019', sg, L.read_seq(raw, '1', st, t), lines=use1, race=race)
    n, size = L.write_table(out, rows)
    print(f'{slug}: {n} rows, {size} bytes uncompressed -> {out}')
    for x in notes:
        print('  note:', x)
    return rows
