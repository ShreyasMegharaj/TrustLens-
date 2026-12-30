"""Local photo-origin estimates from image pixels and embedded capture evidence."""

import io
import math

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from fetch_model import MODEL_PATH, verified

try:
    import c2pa
except ImportError:
    c2pa = None


# Community Forensics Frontier's published center-view preprocessing and boundary.
RESIZE = 440
CROP = 384
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
AI_BOUNDARY = 1.359375
# Mirror the model's 0.65 cutoff around its bias-adjusted midpoint for abstentions.
REAL_BOUNDARY = 2 * 0.7403357915937764 - AI_BOUNDARY


def load_detector():
    if not MODEL_PATH.is_file() or not verified(MODEL_PATH):
        raise ValueError("Run python fetch_model.py to install the image detector.")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(MODEL_PATH), options, providers=["CPUExecutionProvider"])


def declares_ai(stream, mime_type):
    """Only consider the current asset's creation action, never its ingredients."""
    if c2pa is None:
        return False
    settings = {
        "verify": {"remote_manifest_fetch": False, "ocsp_fetch": False},
        "core": {"allowed_network_hosts": []},
    }
    try:
        stream.seek(0)
        with c2pa.Context.from_dict(settings) as context, c2pa.Reader(mime_type, stream, context=context) as reader:
            if not reader.is_embedded() or reader.get_validation_state() not in ("Valid", "Trusted"):
                return False
            manifest = reader.get_active_manifest()
            for assertion in manifest.get("assertions", []):
                if assertion.get("label") not in ("c2pa.actions", "c2pa.actions.v2"):
                    continue
                for action in assertion["data"]["actions"]:
                    if action.get("action") == "c2pa.created" and action.get("digitalSourceType") in (
                        "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia",
                        "https://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia",
                    ):
                        return True
    except (c2pa.C2paError, KeyError, TypeError, AttributeError, ValueError):
        # Absent or damaged credentials carry no weight.
        return False
    finally:
        stream.seek(0)
    return False


def has_capture_settings(image):
    try:
        exif = image.getexif()
        capture = exif.get_ifd(0x8769)
        # Require make, model, matching sensor dimensions and positive exposure,
        # f-number, ISO and focal length. Any of these fields can be copied.
        return bool(
            exif.get(271) and exif.get(272)
            and (capture.get(40962), capture.get(40963)) in (image.size, image.size[::-1])
            and all(0 < float(capture.get(tag, 0)) < math.inf for tag in (33434, 33437, 34855, 37386))
        )
    except (OSError, ValueError, TypeError, OverflowError, ZeroDivisionError):
        return False


def center_box(image, size):
    left = (image.width - size) // 2
    top = (image.height - size) // 2
    return left, top, left + size, top + size


def visible_rgb(view):
    view = ImageOps.exif_transpose(view)
    if "A" in view.getbands() or "transparency" in view.info:
        background = Image.new("RGBA", view.size, "white")
        view = Image.alpha_composite(background, view.convert("RGBA"))
    return view.convert("RGB")


def predict_view(detector, view):
    pixels = np.asarray(view, dtype=np.float32) / 255
    normalized = (pixels - MEAN) / STD
    batch = normalized.transpose(2, 0, 1)[None]
    logit = detector.run(None, {"images": batch})[0].item()
    if not math.isfinite(logit):
        raise ValueError("Invalid image detector output.")
    return logit


def screen_estimate(detector, overview):
    # A page often resamples a photo before the screenshot. Compare the rendered
    # center with a JPEG copy of that exact view to reduce sensitivity to scaling.
    # Both are classifier predictions, not an authenticity test based on JPEG error.
    scores = [predict_view(detector, overview)]
    with io.BytesIO() as buffer:
        overview.save(buffer, format="JPEG", quality=90)
        buffer.seek(0)
        with Image.open(buffer) as copy:
            scores.append(predict_view(detector, copy))
    mean = sum(scores) / len(scores)
    if mean >= AI_BOUNDARY:
        verdict = "FAKE"
        kind = "AI-generated images"
        supports = [score >= AI_BOUNDARY for score in scores]
    elif mean <= REAL_BOUNDARY:
        verdict = "REAL"
        kind = "camera photos"
        supports = [score <= REAL_BOUNDARY for score in scores]
    else:
        verdict = "INCONCLUSIVE"
    if verdict == "INCONCLUSIVE":
        reasons = ["The crop and its JPEG copy gave no clear answer about the image’s origin."]
    else:
        view = "crop" if supports[0] else "JPEG copy"
        reasons = [
            f"The {view} has pixel patterns typical of {kind}.",
            "The prediction held up after JPEG compression." if all(supports) else
            "Compression changed the prediction. Check the original for a more reliable result.",
        ]
    return {
        "verdict": verdict, "reasons": reasons,
        "report": " ".join(reasons) + " This estimate uses only screenshot pixels.",
        "evidence": {"logits": scores, "screenshot": True, "jpegQuality": 90},
    }


def estimate_origin(detector, image, ai_declared, *, screenshot=False):
    short_side = min(image.size)
    if short_side < 128:
        return {"verdict": "INCONCLUSIVE", "report": "There is too little image detail to estimate the origin."}

    resized = image.resize((RESIZE, RESIZE), Image.Resampling.BICUBIC, box=center_box(image, short_side))
    overview = visible_rgb(resized.crop(center_box(resized, CROP)))
    darkest, lightest = overview.convert("L").getextrema()
    if darkest == lightest:
        return {"verdict": "INCONCLUSIVE", "report": "The center of the image has no visible contrast."}
    if screenshot:
        return screen_estimate(detector, overview)

    scores = [predict_view(detector, overview)]
    # When shrinking by at least 2x, sample the same area at native resolution
    # too. Downsampling can smooth away the texture of a genuine photograph.
    if short_side >= 2 * RESIZE:
        detail = visible_rgb(image.crop(center_box(image, CROP)))
        scores.append(predict_view(detector, detail))
    mean = sum(scores) / len(scores)
    camera = has_capture_settings(image)
    evidence = {"logits": scores, "cameraSettings": camera, "aiDeclared": ai_declared}

    if ai_declared and mean <= REAL_BOUNDARY:
        verdict = "INCONCLUSIVE"
        report = "The embedded AI creation record conflicts with the image model."
    elif mean >= AI_BOUNDARY or ai_declared:
        verdict = "FAKE"
        report = "The embedded Content Credentials report AI generation." if ai_declared else (
            "The image model found patterns more typical of generated images. Editing and resizing can affect this estimate."
        )
    elif mean <= REAL_BOUNDARY or (camera and min(scores) <= REAL_BOUNDARY):
        verdict = "REAL"
        report = "The image model favors a camera photo."
        if camera:
            report = "Image detail and the embedded camera settings point to a camera photo."
        report += " This estimate can miss later edits."
    else:
        verdict = "INCONCLUSIVE"
        report = "The image model could not reliably distinguish a camera photo from an AI-generated image."
    reasons = []
    if verdict in ("REAL", "FAKE"):
        if ai_declared:
            reasons.append("The embedded Content Credentials record AI generation.")
        if camera and verdict == "REAL":
            reasons.append("The camera settings include exposure data and matching image dimensions.")
        kind = "camera photos" if verdict == "REAL" else "AI-generated images"
        supports = [score <= REAL_BOUNDARY if verdict == "REAL" else score >= AI_BOUNDARY for score in scores]
        if supports[0]:
            reasons.append(f"Pixel patterns in the center look more like those in {kind}.")
        if len(scores) == 2 and supports[1]:
            reasons.append("A separate check of fine detail agrees." if supports[0] else
                           f"Fine detail at full resolution looks more like that in {kind}.")
    if not reasons:
        reasons.append(report)
    return {"verdict": verdict, "report": report, "evidence": evidence, "reasons": reasons[:2]}
