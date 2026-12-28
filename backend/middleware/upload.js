const multer = require("multer");
const path   = require("path");

const ALLOWED_IMAGE = [".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"];
const ALLOWED_DOC   = [".pdf"];
const ALL_ALLOWED   = [...ALLOWED_IMAGE, ...ALLOWED_DOC];

// Use memory storage — we stream bytes to the ML service / Gemini Vision, no disk needed
const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB (plenty for high-res images and documents)
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALL_ALLOWED.includes(ext)) {
      cb(null, true);
    } else {
      const err = new Error(
        `Unsupported file type: ${ext}. Allowed formats: ${ALL_ALLOWED.join(", ")}`
      );
      err.status = 400;
      cb(err, false);
    }
  },
});

module.exports = { upload, ALLOWED_IMAGE, ALLOWED_DOC, ALL_ALLOWED };
