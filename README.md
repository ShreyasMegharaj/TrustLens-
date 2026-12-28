# TrustLens

TrustLens reviews images, receipts, and PDFs for visible signs of digital editing or AI generation. The web app stores reviews for signed-in users. The Chrome and Edge extension can submit a screenshot crop or a web image without an account.

[Hosted web app](https://frontend-gilt-pi-88.vercel.app/)

## Screenshot review

1. Open a page and click the TrustLens toolbar icon.
2. Drag over the part of the screenshot you want to review. Move the crop box, resize it with its corners, or enter its position and size in pixels. Choose **Use full screenshot** if you want the entire visible tab.
3. Select **Analyze crop** to upload those pixels. **Edit crop** returns to the selection after a review.

To review the original web image, right-click it and choose **Check with TrustLens**. The extension displays the image before you approve the upload.

## Analysis

The backend uses Gemini to report visible observations from the submitted media. New reviews have three possible outcomes.

- **Possible manipulation** means the visual review found specific irregularities to examine.
- **No clear signs of manipulation** means no clear signs stood out in the submitted material.
- **Inconclusive** means the available evidence was insufficient.

The Flask service measures recompression differences on JPEG files. These measurements alone cannot verify authenticity, editing, or AI generation. A screenshot also lacks the original file's compression history and provenance.

## Local development

Run these services in separate terminals. Copy each service's `.env.example` to `.env` where needed.

| Directory | Start | Local address |
| --- | --- | --- |
| `ml-service` | `pip install -r requirements.txt`, then `python app.py` | `http://localhost:5001` |
| `backend` | `npm ci`, then `npm run dev` | `http://localhost:5000/api` |
| `frontend` | `npm ci`, then `npm run dev` | `http://localhost:5173` |

Set `GOOGLE_API_KEY` in `backend/.env` for visual review and `ML_SERVICE_URL` for JPEG measurements. `GEMINI_VISION_MODEL` and `GEMINI_VISION_FALLBACK_MODEL` override the primary and fallback Gemini models. Set `MONGODB_URI` and `JWT_SECRET` for account sign-in and history. Set `VITE_API_URL=http://localhost:5000/api` in the frontend environment when using the local backend.

In Chrome or Edge, open the extensions page, enable developer mode, and choose **Load unpacked**. Select this repository's `extension/` directory. For local testing, set the backend API, ML service, and website addresses under **Settings** in the extension editor.
