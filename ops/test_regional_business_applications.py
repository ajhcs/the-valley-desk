"""Business Formation Statistics. The count of reports and the number of weeks can differ."""
import csv
import gzip
import importlib.util
import json
import tempfile
import unittest
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from unittest.mock import patch

REGIONAL = Path(__file__).resolve().parents[1] / 'scripts' / 'regional-data'
WAVE = REGIONAL / 'waves' / 'business-economy'
spec = importlib.util.spec_from_file_location('bfs_calendar', WAVE / 'trends_source.py')
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


class ReportingYears(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.raw = Path(tmp.name)
        (self.raw / 'bfs').mkdir()
        series = patch.object(source, 'YEARS', (2019, 2020, 2025))
        series.start()
        self.addCleanup(series.stop)
        self.calendar, self.nation = [], []
        for year, start, n in [(2019, '2018-12-30', 52), (2020, '2019-12-29', 52), (2025, '2024-12-29', 53)]:
            for index in range(n):
                day = date.fromisoformat(start) + timedelta(weeks=index)
                combined = (year, index) == (2020, 51)
                end = day + timedelta(days=13 if combined else 6)
                self.calendar.append([year, index + 1, day.strftime('%m/%d/%Y'), end.strftime('%m/%d/%Y')])
                self.nation.append([year, index + 1, 50 if combined else 10])
        self.states = [row + [state] for state in ('PA', 'NJ') for row in self.nation]
        self.write_calendar(self.calendar)

    def write(self, file, fields, rows):
        with (self.raw / 'bfs' / file).open('w', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(fields)
            writer.writerows(rows)

    def write_calendar(self, rows):
        self.write('date_table.csv', ['Year', 'Week', 'Start date', 'End date'], rows)

    def totals(self, states, nation):
        self.write('bfs_state_apps_weekly_nsa.csv', ['Year', 'Week', 'BA_NSA', 'State'], states)
        self.write('bfs_us_apps_weekly_nsa.csv', ['Year', 'Week', 'BA_NSA'], nation)
        return source.read_bfs_weekly(self.raw, source.bfs_weeks(self.raw))

    def test_report_intervals_are_distinct_from_covered_weeks(self):
        self.write_calendar(reversed(self.calendar))
        years = source.bfs_weeks(self.raw)
        self.assertEqual(years[2019], ('2018-12-30', '2019-12-28', 52, 52))
        self.assertEqual(years[2020], ('2019-12-29', '2021-01-02', 53, 52))
        self.assertEqual(years[2025], ('2024-12-29', '2026-01-03', 53, 53))
        self.assertEqual(self.totals(self.states, self.nation),
                         {k: {2019: 520, 2020: 560, 2025: 530} for k in ('US', 'PA', 'NJ')})

    def test_gaps_overlaps_wrong_lengths_and_unexpected_labels_stop_a_build(self):
        rows = self.calendar
        for changed in (rows[1:], rows[:-1], rows[:60] + rows[61:], rows + [rows[0]],
                        rows[:52] + rows[104:],
                        rows[:103] + [[2020, 52, '12/20/2020', '12/26/2020']] + rows[104:],
                        rows[:103] + [[2020, 53, '12/20/2020', '01/02/2021']] + rows[104:],
                        [[2019, 1, '12/30/2018', '01/06/2019']] + rows[1:]):
            with self.subTest(size=len(changed)), self.assertRaises(ValueError):
                self.write_calendar(changed)
                source.bfs_weeks(self.raw)

    def test_equal_length_but_different_publication_keys_do_not_cancel_out(self):
        for name in ('state', 'nation'):
            for fix in ('repeat', 'extra', 'missing', 'blank', 'negative'):
                with self.subTest(name=name, fix=fix), self.assertRaises(ValueError):
                    states, nation = self.states[:], self.nation[:]
                    data = states if name == 'state' else nation
                    data[103] = data[103][:]
                    if fix == 'missing':
                        data.pop(103)
                    elif fix in ('repeat', 'extra'):
                        data[103][1] = 51 if fix == 'repeat' else 53
                    else:
                        data[103][2] = '' if fix == 'blank' else -1
                    self.totals(states, nation)


class ReviewedProjections(unittest.TestCase):
    def test_all_132_annual_totals_have_the_right_divisor_and_99_county_records_agree(self):
        values = {}
        with gzip.open(REGIONAL / 'tables' / 'economy-trends.csv.gz', 'rt', encoding='utf-8') as f:
            for row in csv.DictReader(f):
                if row['measure'].startswith('bfs-'):
                    key = (row['geo_code'], row['period'], row['measure'])
                    self.assertNotIn(key, values)
                    self.assertEqual(row['status'], 'reported')
                    values[key] = Decimal(row['value'])
        self.assertEqual(len(values), 396)
        records = {}
        for line in (WAVE / 'records.jsonl').read_text(encoding='utf-8').splitlines():
            record = json.loads(line)
            if record['source_id'] == 'census-bfs-county-applications':
                key = record['county_fips'], record['period_start'] + '/' + record['period_end']
                self.assertNotIn(key, records)
                records[key] = record['fields']
        self.assertEqual(len(records), 99)
        for year in source.YEARS:
            window = source.BFS_CALENDAR[str(year)]
            period = window['start'] + '/' + window['end']
            weeks = 53 if year in (2020, 2025) else 52
            for area in (*source.COUNTIES, '42', '34', 'US'):
                total = values[area, period, 'bfs-applications']
                self.assertEqual(values[area, period, 'bfs-weeks'], weeks)
                rate = (total / weeks).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
                self.assertEqual(values[area, period, 'bfs-applications-per-week'], rate)
                if area in source.COUNTIES:
                    fields = records[area, period]
                    self.assertEqual(fields['weeks_in_period'], weeks)
                    self.assertEqual(fields['business_applications']['value'], total)
                    weekly = fields['applications_per_week']
                    self.assertEqual(weekly['numerator'], total)
                    self.assertEqual(weekly['denominator_weeks'], weeks)
                    self.assertEqual(Decimal(str(weekly['value'])), rate)
                    if year == 2020:
                        self.assertIn('combined weeks 52 and 53', fields['period_note'])
        # Census workbook cell U2310 and sums of the non-seasonally-adjusted weekly observations.
        for area, amount in [('42101', 34830), ('34', 134570), ('42', 127560), ('US', 4368510)]:
            self.assertEqual(values[area, '2019-12-29/2021-01-02', 'bfs-applications'], amount)
