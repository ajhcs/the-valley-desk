import unittest

from commons_wave_data import valid_text


class WaveTextTests(unittest.TestCase):
    def test_text_contract_including_control_characters_outside_trimmed_text(self):
        for code in [*range(32), 127]:
            for template in ("{}id", "i{}d", "id{}"):
                self.assertFalse(valid_text(template.format(chr(code))), (code, template))
        self.assertTrue(valid_text("   甲 é  ", 3))
        self.assertTrue(valid_text(" " + "ñ" * 300))
        for invalid in (None, 0, False, "", "  ", "ñ" * 301):
            self.assertFalse(valid_text(invalid))
