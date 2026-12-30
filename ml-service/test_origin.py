import io
import unittest
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image, ImageChops, ImageStat

from app import app, jpeg_measurements
from origin import estimate_origin


class OriginTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()
        self.image = Image.linear_gradient("L").resize((1200, 900)).convert("RGB")

    def test_camera_evidence_only_breaks_a_close_decision(self):
        with patch("origin.has_capture_settings", return_value=True), patch(
            "origin.predict_view", side_effect=[3, -2, 7, 5]
        ):
            self.assertEqual(estimate_origin(None, self.image, False)["verdict"], "REAL")
            self.assertEqual(estimate_origin(None, self.image, False)["verdict"], "FAKE")

    def test_missing_metadata_and_conflicting_credentials(self):
        model = Mock()
        model.run.return_value = [np.array([-5.0])]
        self.assertEqual(estimate_origin(model, self.image, False)["verdict"], "REAL")
        self.assertEqual(estimate_origin(model, self.image, True)["verdict"], "INCONCLUSIVE")
        model.run.return_value = [np.array([0.6])]
        self.assertEqual(estimate_origin(model, self.image, False)["verdict"], "INCONCLUSIVE")

    def test_upload_uses_pixels_even_with_misleading_file_names(self):
        model = Mock()
        model.run.return_value = [np.array([6.0])]
        for fmt, name in [("JPEG", "camera.jpg"), ("PNG", "real.png"), ("WEBP", "photo.webp")]:
            buffer = io.BytesIO()
            self.image.save(buffer, format=fmt)
            buffer.seek(0)
            with self.subTest(fmt=fmt), patch("app.detector", model):
                response = self.client.post("/analyze/image", data={"file": (buffer, name)})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json["verdict"], "FAKE")
                self.assertEqual("ela_details" in response.json, fmt == "JPEG")

    def test_screenshot_checks_pixels_only_and_explains_the_result(self):
        for score, verdict in [(-4, "REAL"), (5, "FAKE"), (0.5, "INCONCLUSIVE")]:
            buffer = io.BytesIO()
            self.image.save(buffer, format="PNG")
            buffer.seek(0)
            with self.subTest(verdict=verdict), patch("app.detector", Mock()), patch(
                "app.declares_ai"
            ) as credentials, patch("origin.has_capture_settings") as camera, patch(
                "origin.predict_view", return_value=score
            ):
                response = self.client.post("/analyze/image", data={
                    "source": "screenshot", "file": (buffer, "crop.png"),
                })
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json["verdict"], verdict)
                self.assertIn(len(response.json["reasons"]), (1, 2))
                self.assertIn("screenshot", response.json["report"])
                self.assertNotIn("ela_details", response.json)
                credentials.assert_not_called()
                camera.assert_not_called()

    def test_rejects_non_images_including_invalid_screenshot_crops(self):
        for source in ["upload", "screenshot"]:
            response = self.client.post("/analyze/image", data={
                "source": source, "file": (io.BytesIO(b"invalid"), "sample.png"),
            })
            self.assertEqual(response.status_code, 422)

    def test_screen_estimate_reports_disagreement_and_skips_original_file_evidence(self):
        with patch("origin.predict_view", side_effect=[3.0, -2.0, 7.0, -1.0]) as predict:
            mixed = estimate_origin(None, self.image, False, screenshot=True)
            self.assertEqual(mixed["verdict"], "INCONCLUSIVE")
            likely = estimate_origin(None, self.image, False, screenshot=True)
            self.assertEqual(likely["verdict"], "FAKE")
            self.assertIn("changed", likely["reasons"][1])
            self.assertEqual(predict.call_count, 4)

    def test_empty_or_tiny_selections_stay_inconclusive(self):
        for image in (self.image.resize((120, 105)), Image.new("RGB", (640, 480), "white")):
            result = estimate_origin(None, image, False, screenshot=True)
            self.assertEqual(result["verdict"], "INCONCLUSIVE")

    def test_banded_compression_matches_whole_frame(self):
        pixels = np.random.default_rng(47).integers(256, size=(1003, 1201, 3), dtype=np.uint8)
        image = Image.fromarray(pixels)
        with io.BytesIO() as encoded:
            image.save(encoded, format="JPEG", quality=90)
            with Image.open(encoded) as reference:
                stats = ImageStat.Stat(ImageChops.difference(image, reference))
        self.assertEqual(jpeg_measurements(image)["ela_score"], round(sum(stats.mean) / 3, 4))
