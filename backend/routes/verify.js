const express = require("express");
const mongoose = require("mongoose");
const path = require("node:path");
const { protect } = require("../middleware/auth");
const { upload, ALLOWED_DOC } = require("../middleware/upload");
const Verification = require("../models/Verification");
const { analyzeEvidence } = require("../services/forensics");

const router = express.Router();

function optionalProtect(req, res, next) {
  if (req.headers.authorization?.startsWith("Bearer ")) return protect(req, res, next);
  next();
}

router.post("/", optionalProtect, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Upload an image or PDF document." });

  const filename = req.file.originalname;
  const type = ALLOWED_DOC.includes(path.extname(filename).toLowerCase()) ? "pdf" : "image";
  const source = ["screenshot", "web_image"].includes(req.body.source) ? req.body.source : "upload";
  try {
    const result = await analyzeEvidence(req.file, source);
    let record;
    if (req.user) {
      try {
        record = await Verification.create({ userId: req.user._id, type, filename, ...result });
      } catch (error) {
        console.warn("[Verify] Could not save verification:", error.name);
      }
    }

    const { mlRawResponse, ...review } = result;
    return res.status(201).json({
      id: record?._id || `temp_${Date.now()}`,
      type,
      filename,
      ...review,
      ...(review.analysisMode === "image_origin" && review.verdict === mlRawResponse.ml?.verdict &&
        { reasons: mlRawResponse.ml.reasons }),
      ela_details: mlRawResponse.ml?.ela_details,
      createdAt: record?.createdAt || new Date(),
    });
  } catch (error) {
    if (!error.status) console.error("[Verify] Verification failed:", error.name);
    return res.status(error.status || 500).json({
      error: error.status ? error.message : "Verification failed. Please try again.",
      ...(error.code && { code: error.code, retryable: error.retryable }),
    });
  }
});

router.get("/history", protect, async (req, res) => {
  try {
    const page = Math.min(1_000_000, Math.max(1, parseInt(req.query.page, 10) || 1));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = { userId: req.user._id };
    const [records, total] = await Promise.all([
      Verification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select("-mlRawResponse"),
      Verification.countDocuments(filter),
    ]);
    return res.json({ records, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("[Verify/history]", error.name);
    return res.status(500).json({ error: "Failed to fetch history." });
  }
});

router.get("/:id", protect, async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(404).json({ error: "Verification not found." });
  }
  try {
    const record = await Verification.findOne({ _id: req.params.id, userId: req.user._id });
    if (!record) return res.status(404).json({ error: "Verification not found." });
    return res.json(record);
  } catch (error) {
    console.error("[Verify/detail]", error.name);
    return res.status(500).json({ error: "Failed to fetch record." });
  }
});

module.exports = router;
