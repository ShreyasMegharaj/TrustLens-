# Photo classifier

Run `python fetch_model.py` in `ml-service` to install the 44 MB [Community Forensics Frontier ONNX model](https://huggingface.co/Thermostatic/community-forensics-frontier-detector-2026-08/tree/16db135220b318d811b207db576d90368980b595). The installer checks the pinned SHA-256 digest before replacing the local model. The [model card](https://huggingface.co/Thermostatic/community-forensics-frontier-detector-2026-08) describes its MIT license, training data and limitations.

TrustLens averages raw logits when it uses two views. The result is a screening estimate. The app leaves confidence percentages blank because the combined decision has no calibrated probability.
