const mongoose = require("mongoose");

const VerificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false, // Allows guest/extension verifications to succeed smoothly
      index: true,
    },
    type: {
      type: String,
      enum: ["image", "document", "pdf", "video"],
      default: "document",
      required: true,
    },
    filename: {
      type: String,
      required: true,
    },
    // Forensic output
    verdict: {
      type: String,
      enum: ["REAL", "CLEAN", "SUSPICIOUS", "TAMPERED", "FAKE", "INCONCLUSIVE"],
      required: true,
    },
    // "AI-Generated Media Detected", "Document Appears Genuine", etc.
    label: {
      type: String,
      required: true,
    },
    confidenceScore: {
      type: Number,
      default: null,
    },
    analysisMode: {
      type: String,
      enum: ["visual_review", "compression_only", "image_origin"],
    },
    reviewVersion: Number,
    observations: {
      type: [{ _id: false, location: String, finding: String }],
      default: undefined,
    },
    // Full ML / Vision payload (for audit trail & debugging)
    mlRawResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // AI-generated plain-language forensic report
    claudeReport: {
      type: String,
      default: "",
    },
    // UI-friendly risk level
    riskLevel: {
      type: String,
      enum: ["LOW", "MEDIUM", "HIGH"],
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Verification", VerificationSchema);
