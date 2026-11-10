"""The installed Chinese sans face must preserve a product during local engraving."""
import unittest
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

from app.composition import BandZone, CompositionError, FontSource, PlateZone, engrave_band, engrave_plate


class ChineseLetteringTests(unittest.TestCase):
    def setUp(self):
        font = Path(__file__).resolve().parents[1] / 'app/composition/fonts/SmileySans-Oblique.ttf'
        self.face = FontSource('smiley-sans', str(font))
        self.photo = Image.new('RGB', (800, 800), (230, 231, 233))
        ImageDraw.Draw(self.photo).ellipse((160, 230, 640, 630), outline=(155, 157, 160), width=50)
        self.zone = BandZone(option='外侧', side='outer', center_x=400, center_y=430,
            radius_x=240, radius_y=170, letter_height_px=26, letter_height_mm=2,
            max_arc_degrees=60, max_characters=12, processes=('激光刻字',))

    def assert_preserved(self, result, exact_text):
        self.assertEqual(result.production['text'], exact_text)
        self.assertEqual(result.production['font'], 'smiley-sans')
        self.assertEqual(result.image.size, self.photo.size)
        changed = ImageChops.difference(self.photo, result.image).getbbox()
        self.assertIsNotNone(changed)
        left, top, right, bottom = changed
        allowed = result.changed_box
        self.assertTrue(left >= allowed[0] and top >= allowed[1] and right <= allowed[2] and bottom <= allowed[3])

    def test_chinese_sans_outer_band_keeps_exact_text_and_other_pixels(self):
        self.assert_preserved(engrave_band(self.photo, '平安喜乐', self.face, self.zone), '平安喜乐')

    def test_mixed_text_inner_band_keeps_exact_text_and_other_pixels(self):
        inner = self.zone.model_copy(update={'side': 'inner', 'option': '内侧', 'center_y': 400})
        self.assert_preserved(engrave_band(self.photo, '平安Ab12', self.face, inner), '平安Ab12')

    def test_chinese_sans_plate_keeps_exact_text_and_other_pixels(self):
        zone = PlateZone(option='吊坠背面', view='pendant_back', center_x=400, center_y=400,
            width_px=180, height_px=60, letter_height_mm=1.5, max_characters=6, processes=('激光刻字',))
        self.assert_preserved(engrave_plate(self.photo, '平安喜乐', self.face, zone), '平安喜乐')

    def test_missing_glyph_is_rejected_instead_of_drawing_a_box(self):
        with self.assertRaisesRegex(CompositionError, 'FONT_MISSING_GLYPH'):
            engrave_band(self.photo, '\u3400', self.face, self.zone)

    def test_chinese_obeys_the_measured_character_limit(self):
        with self.assertRaisesRegex(CompositionError, 'TEXT_TOO_LONG'):
            engrave_band(self.photo, '平' * 13, self.face, self.zone)


if __name__ == '__main__':
    unittest.main()
