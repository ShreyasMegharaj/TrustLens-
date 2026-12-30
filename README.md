# TrustLens

TrustLens reviews images, receipts, and PDFs for visible signs of digital editing or AI generation. The web app stores reviews for signed-in users. The Chrome and Edge extension can submit a screenshot crop or a web image without an account.

[Hosted web app](https://frontend-gilt-pi-88.vercel.app/)

## Screenshot review

1. Click the pinned TrustLens icon on a web page. The extension freezes the visible tab and opens the selector on top of it.
2. Drag over a single photo. Move the box, pull any edge or corner, or click the dimensions to enter exact pixel values. **Full view** selects the entire visible tab.
3. Click **Analyze** to send the selected pixels. If one web image matches the selection, **Preview original** opens the full file for inspection. Choose **Back to crop** to keep the selection, or **Analyze** to send the entire previewed image.
4. The result shows **Real** for a likely camera photo, **AI-generated** for a likely synthetic image, or **Unsure** when the evidence is unclear. It gives up to two reasons.
5. **Adjust area** lets you change the crop. **Done**, **Esc**, or clicking the toolbar icon again closes the overlay.

The screenshot stays in memory. Previewing the web image retrieves it from its source. Analysis starts only when you choose **Analyze**. If a browser page blocks overlays, the selector can open in a separate tab where screenshot capture is permitted.

To review the original web image, right-click it and choose **Check with TrustLens**. The extension displays the image before you approve the upload.

## Analysis

Original photo uploads and web images can return **Likely real photo**, **Likely AI-generated**, or **Unsure**. The Python service runs [two local image classifiers](ml-service/model/README.md). Community Forensics Frontier checks the center and native detail on large photos. PE-Small checks three regions and can resolve close calls. The service also checks embedded AI creation records and camera settings on original files. The models can miss partial edits and mistake heavily processed photos for generated images. JPEG measurements describe recompression only.

Select at least 256 pixels on each side for a screenshot check. The detector compares the rendered crop with a JPEG copy and checks whether the other regions support the prediction. These estimates can change with display size, compression and cropping. Screen captures cannot provide the original camera settings or embedded credentials. Use the original image when possible.

The backend also uses Gemini for a visual review of edits. When visual review identifies a document, drawing or mixed scene, the app skips the photo verdict. A specific edit warning can take priority over a camera prediction.

- **Possible manipulation** means the visual review found specific irregularities to examine.
- **No clear signs of manipulation** means no clear signs stood out in the submitted material.
- **Inconclusive** means the available evidence was insufficient.

## Local development

Run these services in separate terminals. Copy each service's `.env.example` to `.env` where needed.

| Directory | Start | Local address |
| --- | --- | --- |
| `ml-service` | With Python 3.11 or 3.12, run `python -m pip install -r requirements.txt`, `python fetch_model.py`, then `python app.py` | `http://localhost:5001` |
| `backend` | `npm ci`, then `npm run dev` | `http://localhost:5000/api` |
| `frontend` | `npm ci`, then `npm run dev` | `http://localhost:5173` |

Set `ML_SERVICE_URL` in `backend/.env` for image detection. Run the model installer again when upgrading to the two-model version. Check that `/health` on port 5001 reports `image_origin` and `hybrid` is `true`. Run `python -m unittest` in `ml-service` and `npm test` in `backend` for the regression tests.

Set `GOOGLE_API_KEY` in `backend/.env` for visual review. When configured, the backend also sends submitted media to Gemini. `GEMINI_VISION_MODEL` and `GEMINI_VISION_FALLBACK_MODEL` override the primary and fallback Gemini models. Set `MONGODB_URI` and `JWT_SECRET` for account sign-in and history. Set `VITE_API_URL=http://localhost:5000/api` in the frontend environment when using the local backend.

In Chrome or Edge, open the extensions page, enable developer mode, choose **Load unpacked**, then select this repository's `extension/` directory and pin TrustLens. Reload an existing unpacked installation after an update. The website also serves `/TrustLens-extension.zip` from the same sources. Extract it before loading the included `extension/` folder.

The unpacked extension defaults to the local addresses above and respects saved service URLs. Use the sliders icon to change the services. **Use hosted services** requires the corresponding backend and detector release to be deployed. Review requests go to the selected backend and may be processed by Gemini. The detector can accept the crop directly if the backend is unavailable.
