"""Install the pinned Community Forensics Frontier ONNX export."""

import hashlib
from pathlib import Path
from shutil import copyfileobj
from tempfile import NamedTemporaryFile
from urllib.request import urlopen


MODEL_PATH = Path(__file__).resolve().parent / "model" / "community_forensics_frontier_fp16.onnx"
MODEL_URL = (
    "https://huggingface.co/Thermostatic/community-forensics-frontier-detector-2026-08/"
    f"resolve/16db135220b318d811b207db576d90368980b595/{MODEL_PATH.name}"
)
SHA256 = "d75791ba2fa59146025d342cfaafa9ddeab24af117642a94f752ee4c1619375d"


def verified(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest() == SHA256


def install():
    if MODEL_PATH.is_file() and verified(MODEL_PATH):
        return
    MODEL_PATH.parent.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=MODEL_PATH.parent, suffix=".part", delete=False) as output:
        temp = Path(output.name)
    try:
        with urlopen(MODEL_URL, timeout=60) as response, temp.open("wb") as output:
            copyfileobj(response, output)
        if not verified(temp):
            raise ValueError("Unexpected detector checksum. Run fetch_model.py again.")
        temp.replace(MODEL_PATH)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    install()
    print("Verified", MODEL_PATH.name)
