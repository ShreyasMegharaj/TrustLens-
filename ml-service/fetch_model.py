"""Install the pinned Frontier and PE-Small ONNX exports."""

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
PE_PATH = MODEL_PATH.with_name("imdet_pe_small.onnx")
PE_URL = (
    "https://huggingface.co/Deckard618/imdet/resolve/"
    "17e493fd263f9195999d01dde1eee78ea8956638/pe_small/model.onnx"
)
PE_SHA256 = "7c65b8ec821821c298e995db8e2efffe31b4b2293fc72f7be2c7af2432ce9d91"


def verified(path, digest=SHA256):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest() == digest


def install_model(path, url, digest):
    if path.is_file() and verified(path, digest):
        return
    path.parent.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, suffix=".part", delete=False) as output:
        temp = Path(output.name)
    try:
        with urlopen(url, timeout=120) as response, temp.open("wb") as output:
            copyfileobj(response, output)
        if not verified(temp, digest):
            raise ValueError(f"Unexpected checksum for {path.name}. Run fetch_model.py again.")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def install():
    install_model(MODEL_PATH, MODEL_URL, SHA256)
    install_model(PE_PATH, PE_URL, PE_SHA256)


if __name__ == "__main__":
    install()
    print("Verified", MODEL_PATH.name, "and", PE_PATH.name)
