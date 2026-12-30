"""Local photo-origin estimates from image pixels and embedded capture evidence."""

import io
import logging
import math

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from fetch_model import MODEL_PATH, PE_PATH, PE_SHA256, SHA256, verified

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
MIDPOINT = 0.7403357915937764
REAL_BOUNDARY = 2 * MIDPOINT - AI_BOUNDARY
STRONG_MARGIN = math.log(0.9 / 0.1)
PE_SIZE = 256
# Use a dead band on the two-class logit difference. This is a decision
# threshold, not a calibrated probability that an image is genuine.
PE_MARGIN = math.log(0.65 / 0.35)


def load_detector(path=MODEL_PATH, digest=SHA256):
    if not path.is_file() or not verified(path, digest):
        raise ValueError(f"Run python fetch_model.py to install {path.name}.")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


def load_second_opinion():
    return load_detector(PE_PATH, PE_SHA256)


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


def predict_regions(model, image):
    """PE-Small expects RGB in [0, 1] and returns [fake, real] logits."""
    w, h = image.size
    side = min(w, h)
    # Long images use both ends. On near-square images use smaller, offset
    # patches so the two extra views are distinct from the center and each other.
    detail = 3 * side // 4 if max(w, h) < 1.25 * side else side
    boxes = [center_box(image, side), (0, 0, detail, detail), (w - detail, h - detail, w, h)]
    name = model.get_inputs()[0].name
    margins = []
    for box in boxes:
        # Resize from a box to avoid a full-resolution RGB copy of a large photo.
        view = visible_rgb(image.resize((PE_SIZE, PE_SIZE), Image.Resampling.BILINEAR, box=box))
        pixels = np.asarray(view, dtype=np.float32).transpose(2, 0, 1)[None] / 255
        fake, real = model.run(None, {name: pixels})[0].reshape(2)
        margin = float(fake - real)
        if not math.isfinite(margin):
            raise ValueError("Invalid PE-Small output.")
        margins.append(margin)
    return margins


def primary_vote(score):
    if score >= AI_BOUNDARY:
        return "FAKE"
    if score <= REAL_BOUNDARY:
        return "REAL"
    return "INCONCLUSIVE"


def regional_vote(margins):
    # Require the subject in the center and at least one other region to
    # agree. Do not average logits from two different model families.
    if margins:
        center, first, last = margins
        if center >= PE_MARGIN and max(first, last) >= PE_MARGIN:
            return "FAKE"
        if center <= -PE_MARGIN and min(first, last) <= -PE_MARGIN:
            return "REAL"
    return "INCONCLUSIVE"


def decide(scores, margins, short_side, *, screenshot=False, camera=False, ai_declared=False):
    """Return a verdict and the evidence that actually decided it."""
    mean = sum(scores) / len(scores)
    primary = primary_vote(mean)
    secondary = regional_vote(margins)
    views = [primary_vote(score) for score in scores]
    stable = len(views) > 1 and all(view == primary for view in views)

    if not screenshot:
        if ai_declared:
            if primary == "REAL" or (primary == "INCONCLUSIVE" and secondary == "REAL"):
                return "INCONCLUSIVE", ["The AI creation record conflicts with the image detail."]
            return "FAKE", ["The embedded Content Credentials record AI generation."]
        if camera and primary == "INCONCLUSIVE" and "REAL" in views:
            primary = "REAL"

    if screenshot and short_side < CROP and (not stable or primary == "INCONCLUSIVE"):
        return "INCONCLUSIVE", ["This small crop gave no consistent answer after compression."]

    if primary == "INCONCLUSIVE":
        # A split regional vote is too weak to settle a close primary result.
        split = margins and min(margins) <= -PE_MARGIN and max(margins) >= PE_MARGIN
        if secondary == "INCONCLUSIVE" or split:
            return "INCONCLUSIVE", ["The image checks found no clear evidence of how this was made."]
        kind = "a camera photo" if secondary == "REAL" else "an AI-generated image"
        return secondary, [
            f"The second model favors {kind} in the center and another region.",
            "The first model was uncertain.",
        ]

    conflict = secondary not in ("INCONCLUSIVE", primary)
    # Recompression can hide generation traces. Keep an AI signal present
    # in both the unmodified screenshot and the primary average. A JPEG-only
    # signal or a marginal camera prediction needs more support.
    marginal = abs(mean - MIDPOINT) < STRONG_MARGIN
    if screenshot and primary == "FAKE":
        marginal = views[0] != "FAKE"
    if conflict and marginal:
        return "INCONCLUSIVE", ["The two image models disagree about the source."]

    kind = "camera photos" if primary == "REAL" else "AI-generated images"
    if views[0] == primary:
        reasons = [f"Patterns in the center resemble those in {kind}."]
    elif screenshot:
        reasons = [f"After JPEG compression, the crop looked closer to {kind}."]
    else:
        reasons = [f"Fine detail at full resolution resembles that in {kind}."]
    if conflict:
        reasons.append("The second model disagrees, so treat this estimate with caution.")
    elif camera and primary == "REAL":
        reasons.append("Camera settings include exposure data and matching image dimensions.")
    elif secondary == primary:
        reasons.append("A second model agrees across multiple regions.")
    elif screenshot:
        reasons.append("The prediction held up after JPEG compression." if stable else
                       "Compression changed the prediction. Check the original image.")
    elif stable:
        reasons.append("Fine detail at full resolution supports the same result.")
    return primary, reasons


def estimate_origin(detector, image, ai_declared, *, screenshot=False, second_opinion=None):
    short_side = min(image.size)
    if short_side < (PE_SIZE if screenshot else 128):
        reason = ("This crop is too small. Select at least 256 pixels on each side." if screenshot else
                  "There is too little image detail to estimate the origin.")
        return {"verdict": "INCONCLUSIVE", "report": reason, "reasons": [reason]}

    resized = image.resize((RESIZE, RESIZE), Image.Resampling.BICUBIC, box=center_box(image, short_side))
    overview = visible_rgb(resized.crop(center_box(resized, CROP)))
    darkest, lightest = overview.convert("L").getextrema()
    if darkest == lightest:
        reason = "The center of the image has no visible contrast."
        return {"verdict": "INCONCLUSIVE", "report": reason, "reasons": [reason]}

    scores = [predict_view(detector, overview)]
    evidence = {"logits": scores}
    camera = False
    if screenshot:
        with io.BytesIO() as buffer:
            overview.save(buffer, format="JPEG", quality=90)
            buffer.seek(0)
            with Image.open(buffer) as copy:
                scores.append(predict_view(detector, copy))
        evidence.update(screenshot=True, jpegQuality=90)
    else:
        if short_side >= 2 * RESIZE:
            detail = visible_rgb(image.crop(center_box(image, CROP)))
            scores.append(predict_view(detector, detail))
        camera = has_capture_settings(image)
        evidence.update(cameraSettings=camera, aiDeclared=ai_declared)

    margins = None
    if second_opinion is not None and short_side >= PE_SIZE:
        try:
            margins = predict_regions(second_opinion, image)
            evidence["peMargins"] = margins
        except Exception:
            # ONNX Runtime has several native exception types. Preserve a
            # usable primary result if the optional second session fails.
            logging.getLogger(__name__).exception("PE-Small failed during inference")
            evidence["peUnavailable"] = True
    verdict, reasons = decide(scores, margins, short_side, screenshot=screenshot,
                              camera=camera, ai_declared=ai_declared)
    if screenshot:
        limitation = "This estimate uses only screenshot pixels."
    elif verdict == "INCONCLUSIVE":
        limitation = "Try the original file with its camera settings or Content Credentials."
    else:
        limitation = "This estimate can miss edits to part of the image."
    return {"verdict": verdict, "reasons": reasons, "report": " ".join([*reasons, limitation]),
            "evidence": evidence}
