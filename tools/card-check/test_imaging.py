import io
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

from imaging import prepare, similarity


class ImageMatchingTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.directory = Path(self.temp.name)
        self.image = Image.new('RGB', (600, 800), '#e0e6f0')
        draw = ImageDraw.Draw(self.image)
        draw.rectangle((30, 30, 400, 200), fill='#11447a')
        draw.ellipse((160, 250, 500, 700), fill='#e35c23')
        draw.polygon([(50, 600), (220, 460), (140, 750)], fill='#285d33')

    def tearDown(self):
        self.temp.cleanup()

    def fingerprint(self, image, fmt='PNG'):
        buffer = io.BytesIO()
        image.save(buffer, format=fmt)
        return prepare(buffer.getvalue(), self.directory)

    def test_recompressed_resize(self):
        original = self.fingerprint(self.image)
        candidate = self.fingerprint(self.image.resize((300, 400)), 'JPEG')
        self.assertNotEqual(original['sha256'], candidate['sha256'])
        self.assertGreaterEqual(similarity(original, candidate)[0], 90)

    def test_mirror(self):
        score, mode = similarity(self.fingerprint(self.image), self.fingerprint(ImageOps.mirror(self.image)))
        self.assertGreaterEqual(score, 90)
        self.assertEqual(mode, 'mirror')

    def test_identical_file(self):
        fingerprint = self.fingerprint(self.image)
        self.assertEqual(similarity(fingerprint, fingerprint), (100, 'identical_file'))

    def test_different_geometry_is_not_a_match(self):
        other = Image.new('RGB', (600, 800), '#333333')
        draw = ImageDraw.Draw(other)
        for y in range(0, 800, 45):
            draw.rectangle((0, y, 599, y + 18), fill='#fafafa')
        self.assertLess(similarity(self.fingerprint(self.image), self.fingerprint(other))[0], 90)

    def test_flat_reference_is_not_a_perceptual_match(self):
        result = similarity(self.fingerprint(Image.new('RGB', (600, 800), 'white')), self.fingerprint(self.image))
        self.assertIsNone(result[0])


if __name__ == '__main__':
    unittest.main()
