"""TrustLens JPEG compression measurements."""

import io
import os

from flask import Flask, jsonify, request
from flask_cors import CORS
from PIL import Image, ImageChops, ImageStat


MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 30_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_BYTES + 1024 * 1024
CORS(app)


@app.errorhandler(413)
def file_too_large(_error):
    return jsonify(error="The file exceeds the 50 MB upload limit."), 413


@app.route("/health")
def health():
    return jsonify(status="ok", service="TrustLens JPEG Measurements", mode="compression_only")


@app.route("/analyze/video", methods=["POST"])
def analyze_video():
    return jsonify(error="Video analysis has been retired.", type="unsupported"), 400


@app.route("/analyze/document", methods=["POST"])
def analyze_document():
    file = request.files.get("file")
    if not file or not file.filename:
        return jsonify(error="Upload an original JPEG image."), 400
    if request.form.get("source") == "screenshot":
        return jsonify(error="Screenshot crops do not preserve the original JPEG compression history."), 422

    stream = file.stream
    stream.seek(0, io.SEEK_END)
    if stream.tell() > MAX_FILE_BYTES:
        return file_too_large(None)
    stream.seek(0)

    try:
        with Image.open(stream, formats=["JPEG"]) as jpeg:
            if jpeg.width * jpeg.height > MAX_PIXELS:
                return jsonify(error="The JPEG exceeds 30 megapixels."), 422
            original = jpeg.convert("RGB")
        with io.BytesIO() as encoded:
            original.save(encoded, format="JPEG", quality=90)
            encoded.seek(0)
            with Image.open(encoded) as recompressed:
                stats = ImageStat.Stat(ImageChops.difference(original, recompressed))
    except (OSError, ValueError, Image.DecompressionBombError):
        return jsonify(error="Upload a readable JPEG image for compression measurements."), 422

    mean_difference = round(sum(stats.mean) / 3, 4)
    return jsonify(
        type="document",
        verdict="INCONCLUSIVE",
        label="Inconclusive",
        analysisMode="compression_only",
        confidence_score=None,
        report="JPEG recompression differences describe how pixels changed when re-encoded. "
        "These measurements cannot establish whether an image was generated or edited.",
        ela_score=mean_difference,
        ela_details={
            "mean_recompression_difference": mean_difference,
            "recompression_quality": 90,
        },
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5001)))
