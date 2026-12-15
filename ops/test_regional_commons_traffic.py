import datetime as dt
import unittest
from commons_traffic import query, summarize


class Traffic(unittest.TestCase):
    def test_aggregate_only(self):
        day = dt.date(2026, 12, 31)
        sql = query('a' * 32, day)
        self.assertEqual(sql.count('datetime_lt:"2027-01-01T00:00:00Z"'), 6)
        self.assertEqual(sql.count('userAgent_like:"%bot%"'), 3)
        self.assertNotIn('dimensions', sql)
        self.assertNotIn('clientIP', sql)
        counts = {'site': [{'count': 30}], 'siteBot': [{'count': 10}], 'commons': [{'count': 4}],
                  'commonsBot': [], 'api': [], 'apiBot': []}
        data = {'data': {'viewer': {'zones': [counts]}}}
        self.assertEqual(summarize(data, day)['paths']['commons'], {'requests': 4, 'bot_label': 0})
        with self.assertRaises(ValueError):
            summarize(dict(data, errors=['not permitted']), day)
