import io
import unittest
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image, ImageChops, ImageStat

from app import app, jpeg_measurements
from origin import decide, estimate_origin, predict_regions, regional_vote
from fetch_model import install_model


class OriginTests(unittest.TestCase):
    def setUp(self):
        # Keep endpoint tests independent of locally installed weights.
        self.enterContext(patch("app.second_opinion", None))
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

    def test_pe_input_regions_and_label_order(self):
        model = Mock()
        model.get_inputs.return_value = [Mock()]
        model.get_inputs.return_value[0].name = "pixels"
        model.run.return_value = [np.array([[1.5, -0.5]])]
        for shape in ((1000, 600), (600, 1000), (800, 800)):
            with self.subTest(shape=shape):
                model.reset_mock()
                pixels = Image.linear_gradient("L").resize(shape)
                if shape[0] > shape[1]:
                    pixels = pixels.transpose(Image.Transpose.ROTATE_90).resize(shape)
                photo = Image.merge("RGB", (pixels, Image.new("L", pixels.size), Image.new("L", pixels.size, 255)))
                self.assertEqual(predict_regions(model, photo), [2, 2, 2])
                center, first, last = [call.args[1]["pixels"] for call in model.run.call_args_list]
                self.assertEqual(center.shape, (1, 3, 256, 256))
                self.assertEqual(center.dtype, np.float32)
                self.assertEqual(center[0, 1].max(), 0)
                self.assertEqual(center[0, 2].min(), 1)
                self.assertLess(first.mean(), center.mean())
                self.assertLess(center.mean(), last.mean())

    def test_second_opinion_needs_center_and_another_region(self):
        for margins, expected in [([2, 1, -0.1], "FAKE"), ([-1, 0.3, -2], "REAL"),
                                  ([0, 2, 2], "INCONCLUSIVE"), ([1, 0.1, 0.2], "INCONCLUSIVE"),
                                  (None, "INCONCLUSIVE")]:
            with self.subTest(margins=margins):
                self.assertEqual(regional_vote(margins), expected)
                verdict, reasons = decide([3, -2], margins, 600, screenshot=True)
                self.assertEqual(verdict, expected)
                self.assertIn(len(reasons), (1, 2))
        self.assertEqual(decide([1, 1], [-2, -2, 2], 600)[0], "INCONCLUSIVE")

    def test_recompression_alone_cannot_decide_a_disputed_ai_result(self):
        opposing = [-1.0, -1.0, -0.5]
        self.assertEqual(decide([0.1, 4.1], opposing, 600, screenshot=True)[0], "INCONCLUSIVE")
        self.assertEqual(decide([4.1, 0.1], opposing, 600, screenshot=True)[0], "FAKE")

    def test_strong_primary_and_credentials_survive_second_opinion(self):
        self.assertEqual(decide([6, 7], [-3] * 3, 900)[0], "FAKE")
        self.assertEqual(decide([-5, -6], [3] * 3, 900)[0], "REAL")
        self.assertEqual(decide([-5, -6], [3] * 3, 900, ai_declared=True)[0], "INCONCLUSIVE")
        self.assertEqual(decide([1, 0], [3] * 3, 900, ai_declared=True)[0], "FAKE")
        self.assertEqual(decide([0, -1], [2] * 3, 600, screenshot=True)[0], "INCONCLUSIVE")

    def test_low_detail_or_unstable_crops_are_not_declared_real(self):
        model = Mock()
        small = self.image.resize((700, 255))
        result = estimate_origin(model, small, False, screenshot=True, second_opinion=model)
        self.assertEqual(result["verdict"], "INCONCLUSIVE")
        model.run.assert_not_called()
        self.assertEqual(decide([2, -6], [-2] * 3, 320, screenshot=True)[0], "INCONCLUSIVE")
        self.assertEqual(decide([-4, -5], [-2] * 3, 320, screenshot=True)[0], "REAL")

    def test_hybrid_endpoint_uses_regions_and_explains_fallback(self):
        for source in ["screenshot", "web_image", "upload"]:
            buffer = io.BytesIO()
            self.image.save(buffer, format="PNG")
            buffer.seek(0)
            with self.subTest(source=source), patch("app.detector", Mock()), patch(
                "app.second_opinion", Mock()
            ), patch("origin.predict_view", side_effect=[2, -0.5]), patch(
                "origin.predict_regions", return_value=[1, 2, -0.1]
            ) as regions:
                self.assertTrue(self.client.get("/health").json["hybrid"])
                response = self.client.post("/analyze/image", data={"source": source, "file": (buffer, "im.png")})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json["verdict"], "FAKE")
                self.assertIn("second model", response.json["reasons"][0])
                self.assertEqual(response.json["evidence"]["peMargins"], [1, 2, -0.1])
                self.assertIsNone(response.json["confidence_score"])
                regions.assert_called_once()

    def test_second_opinion_failure_keeps_primary_available(self):
        with patch("origin.predict_view", return_value=-4), patch(
            "origin.predict_regions", side_effect=RuntimeError("broken session")
        ), self.assertLogs("origin", "ERROR"):
            result = estimate_origin(None, self.image, False, second_opinion=Mock())
        self.assertEqual(result["verdict"], "REAL")
        self.assertTrue(result["evidence"]["peUnavailable"])
        self.assertFalse(self.client.get("/health").json["hybrid"])

    def test_bad_download_cannot_replace_an_existing_file(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as folder, patch("fetch_model.urlopen", return_value=io.BytesIO(b"wrong")):
            target = Path(folder) / "test.onnx"
            target.write_bytes(b"current")
            with self.assertRaises(ValueError):
                install_model(target, "https://example.test/model", "0" * 64)
            self.assertEqual(target.read_bytes(), b"current")
            self.assertEqual(list(target.parent.iterdir()), [target])

    def test_banded_compression_matches_whole_frame(self):
        pixels = np.random.default_rng(47).integers(256, size=(1003, 1201, 3), dtype=np.uint8)
        image = Image.fromarray(pixels)
        with io.BytesIO() as encoded:
            image.save(encoded, format="JPEG", quality=90)
            with Image.open(encoded) as reference:
                stats = ImageStat.Stat(ImageChops.difference(image, reference))
        self.assertEqual(jpeg_measurements(image)["ela_score"], round(sum(stats.mean) / 3, 4))
