"""TrustLens image origin estimates and JPEG compression measurements."""

import io
import os

from flask import Flask, jsonify, request
from flask_cors import CORS
from PIL import Image, ImageChops, ImageStat

from origin import declares_ai, estimate_origin, load_detector, load_second_opinion


MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 40_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
LABELS = {"REAL": "Likely real photo", "FAKE": "Likely AI-generated", "INCONCLUSIVE": "Unsure"}

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_BYTES + 1024 * 1024
CORS(app)

try:
    detector = load_detector()
except (OSError, ValueError) as error:
    app.logger.warning("Image detector unavailable: %s", error)
    detector = None

try:
    second_opinion = load_second_opinion() if detector is not None else None
except Exception as error:
    # A missing or incompatible optional ONNX session must not disable Frontier.
    app.logger.warning("PE-Small unavailable, using Frontier alone: %s", error)
    second_opinion = None


@app.errorhandler(413)
def file_too_large(_error):
    return jsonify(error="The file exceeds the 50 MB upload limit."), 413


@app.route("/health")
def health():
    mode = "image_origin" if detector is not None else "compression_only"
    return jsonify(status="ok", service="TrustLens Image Analysis", mode=mode,
                   hybrid=detector is not None and second_opinion is not None)


@app.route("/analyze/video", methods=["POST"])
def analyze_video():
    return jsonify(error="Video analysis has been retired.", type="unsupported"), 400


def jpeg_measurements(image):
    # Keep only a band of recompressed pixels in memory. Align to JPEG's 16-row
    # coding units and include overlap for chroma filtering at band boundaries.
    rows = max(16, (1_000_000 // image.width // 16) * 16)
    total = 0
    for start in range(0, image.height, rows):
        top = max(0, start - 16)
        end = min(image.height, start + rows)
        band = image.crop((0, top, image.width, min(image.height, end + 16)))
        if band.mode != "RGB":
            band = band.convert("RGB")
        with io.BytesIO() as encoded:
            band.save(encoded, format="JPEG", quality=90)
            encoded.seek(0)
            with Image.open(encoded) as recompressed:
                diff = ImageChops.difference(band, recompressed)
                area = diff.crop((0, start - top, image.width, end - top))
                total += sum(ImageStat.Stat(area).sum)
    difference = round(total / (image.width * image.height * 3), 4)
    return {
        "ela_score": difference,
        "ela_details": {"mean_recompression_difference": difference, "recompression_quality": 90},
    }


@app.post("/analyze/document", defaults={"origin": False})
@app.post("/analyze/image", defaults={"origin": True})
def analyze_image(origin):
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify(error="Upload an original image."), 400
    screenshot = request.form.get("source") == "screenshot"
    if screenshot and not origin:
        return jsonify(error="Screenshot crops lack the original image data."), 422

    stream = file.stream
    stream.seek(0, io.SEEK_END)
    if stream.tell() > MAX_FILE_BYTES:
        return file_too_large(None)
    stream.seek(0)

    try:
        formats = ["JPEG", "PNG", "WEBP"] if origin else ["JPEG"]
        with Image.open(stream, formats=formats) as image:
            if image.width * image.height > MAX_PIXELS or getattr(image, "is_animated", False):
                return jsonify(error="Upload a still image up to 40 megapixels."), 422
            image.load()
            measurements = jpeg_measurements(image) if not screenshot and image.format == "JPEG" else {}
            if origin and detector is not None:
                ai_declared = not screenshot and declares_ai(stream, Image.MIME[image.format])
                result = estimate_origin(detector, image, ai_declared, screenshot=screenshot,
                                         second_opinion=second_opinion)
                return jsonify(
                    type="image", analysisMode="image_origin", label=LABELS[result["verdict"]],
                    confidence_score=None, **result, **measurements,
                )
            if not measurements:
                return jsonify(error="The image detector is unavailable."), 503
    except (OSError, ValueError, Image.DecompressionBombError):
        return jsonify(error="Upload a readable image in a supported format."), 422

    return jsonify(
        type="document",
        verdict="INCONCLUSIVE",
        label="Inconclusive",
        analysisMode="compression_only",
        confidence_score=None,
        report="JPEG recompression differences describe how pixels changed when re-encoded. "
        "These measurements cannot establish whether an image was generated or edited.",
        **measurements,
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5001)))
