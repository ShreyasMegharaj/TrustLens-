/**
 * TrustLens — Express Entry Point
 */
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");

mongoose.set('bufferCommands', false);

const authRoutes   = require("./routes/auth");
const verifyRoutes = require("./routes/verify");
const { geminiKey } = require("./services/forensics");

const app  = express();
const PORT = process.env.PORT || 5000;

// ── Middleware ────────────────────────────────────────────────────────────────
const ALLOWED_ORIGINS = [
  process.env.FRONTEND_URL || "http://localhost:5173",
  "http://localhost:5173",
  "http://localhost:3000",
  // Legacy Vercel URLs — keep so old deployments still work
  "https://frontend-rhid6kx7h-shreyasmegharaj2-2447s-projects.vercel.app",
];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, Postman, extensions)
    if (!origin) return callback(null, true);
    // Allow any *.vercel.app URL (covers all preview deployments)
    if (origin.endsWith(".vercel.app") || ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    if (/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return callback(null, true);
    callback(Object.assign(new Error("This origin is not permitted."), { status: 403 }));
  },
  credentials: true,
}));
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use("/api/auth",   authRoutes);
app.use("/api/verify", verifyRoutes);

// Health check
app.get("/health", (_, res) => res.json({
  status: "ok",
  service: "TrustLens Backend",
  visionConfigured: Boolean(geminiKey()),
  revision: process.env.RENDER_GIT_COMMIT?.slice(0, 12),
}));

// 404 handler
app.use((_, res) => res.status(404).json({ error: "Route not found" }));

// Global error handler
app.use((err, _req, res, _next) => {
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "The file exceeds the 50 MB upload limit." });
  }
  if (err.name === "MulterError") {
    return res.status(400).json({ error: "Upload a single file using the file field." });
  }
  console.error("[TrustLens]", err.stack || err.message);
  res.status(err.status || 500).json({ error: err.message || "Internal Server Error" });
});

// ── Database ──────────────────────────────────────────────────────────────────
// Start the server immediately so ML/verify routes work even without MongoDB.
// Auth routes will return 503 gracefully if Mongo is unavailable.
app.listen(PORT, () => console.log(`[TrustLens] Backend running on port ${PORT}`));

mongoose
  .connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
  .then(() => {
    console.log("[TrustLens] MongoDB connected");
  })
  .catch((err) => {
    console.error(
      "[TrustLens] MongoDB connection error (auth routes will be unavailable):",
      err.message,
    );
    console.error(
      "[TrustLens] FIX: Go to MongoDB Atlas → Network Access → Add your current IP address.",
    );
  });
