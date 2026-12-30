# Photo classifiers

Run `python fetch_model.py` from `ml-service` before starting the app. The installer downloads about 91 MB the first time, verifies SHA-256 digests and replaces each file only after it matches. A later run skips verified files. The weights stay outside Git.

| Model | Project and license | Role |
| --- | --- | --- |
| Community Forensics Frontier | [Thermostatic, MIT](https://huggingface.co/Thermostatic/community-forensics-frontier-detector-2026-08/tree/16db135220b318d811b207db576d90368980b595) | Main estimate from the center and, when available, a second view |
| PE-Core S16 | [Deckard618/imdet, Apache 2.0](https://huggingface.co/Deckard618/imdet/tree/17e493fd263f9195999d01dde1eee78ea8956638/pe_small) · [Meta Perception Encoder](https://github.com/facebookresearch/perception_models) | Second opinion from three regions |

## How the decision works

Frontier receives a normalized 384-pixel crop. Large originals also provide a native-resolution detail. Screenshots use a recompressed copy for the second view and never contribute camera or credential evidence. Screenshots with a short side below 256 pixels return **Unsure**. Below 384 pixels, both Frontier views must give the same clear verdict.

PE-Small receives 256-pixel RGB crops scaled to [0, 1]. It checks the center and both ends of a long image, or two diagonally offset patches on near-square images. Its vote requires the center and at least one other view to agree outside the uncertainty band. A strong opposing region prevents PE-Small alone from resolving a tie.

The models have different output scales. TrustLens averages the Frontier views and compares their decision with the PE-Small vote. A conflicting vote can make the result **Unsure**. A clear Frontier verdict that survives disagreement includes a caution. Validated AI creation records and camera settings are checked separately on original files. The combined rule has no calibrated confidence percentage.

The service can still run Frontier when the second session is unavailable. Check `GET /health` for `mode` set to `image_origin` and `hybrid` set to `true` to confirm both sessions loaded.
