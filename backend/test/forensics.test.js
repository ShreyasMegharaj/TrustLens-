const assert = require("node:assert/strict");
const { before, test } = require("node:test");
const sharp = require("sharp");
const { GoogleGenerativeAI, GoogleGenerativeAIResponseError } = require("@google/generative-ai");

process.env.GEMINI_VISION_MODEL = "gemini-3.6-flash";
process.env.GEMINI_VISION_FALLBACK_MODEL = "gemini-3.5-flash-lite";
const { analyzeEvidence, geminiKey } = require("../services/forensics");

let image;
before(async () => {
  process.env.GOOGLE_API_KEY = "test-only";
  image = {
    originalname: "fixture.png",
    buffer: await sharp({ create: { width: 32, height: 32, channels: 3, background: "#528097" } }).png().toBuffer(),
  };
});

const localEdit = {
  location: "Total on page 1",
  finding: "A displaced row of digits sits on an isolated rectangle with a different background.",
  signal: "LOCAL_EDIT",
  ordinaryCausePlausible: false,
};

function stubGemini(context, generate) {
  return context.mock.method(GoogleGenerativeAI.prototype, "getGenerativeModel", (options) => ({
    generateContent: async (parts) => {
      const output = await generate(options, parts);
      return { response: { text: () => JSON.stringify(output) } };
    },
  }));
}

for (const mediaKind of ["RENDER_OR_ILLUSTRATION", "MIXED_MEDIA"]) {
  test(`${mediaKind} stays inconclusive even when the model flags an edit`, async (context) => {
    stubGemini(context, () => ({ mediaKind, assessment: "POSSIBLE_MANIPULATION", observations: [localEdit] }));
    for (const source of ["screenshot", "upload"]) {
      const result = await analyzeEvidence(image, source);
      assert.equal(result.verdict, "INCONCLUSIVE");
      assert.deepEqual(result.observations, []);
    }
  });
}

test("a plausible ordinary cause does not support a warning on a photo upload", async (context) => {
  stubGemini(context, () => ({
    mediaKind: "PHOTO_LIKE",
    assessment: "POSSIBLE_MANIPULATION",
    observations: [{ ...localEdit, ordinaryCausePlausible: true }],
  }));
  assert.equal((await analyzeEvidence(image, "upload")).verdict, "INCONCLUSIVE");
});

test("a specific unexplained document finding is displayed", async (context) => {
  stubGemini(context, () => ({
    mediaKind: "DOCUMENT", assessment: "POSSIBLE_MANIPULATION", observations: [localEdit],
  }));
  const result = await analyzeEvidence(image, "upload");
  assert.equal(result.verdict, "SUSPICIOUS");
  assert.deepEqual(result.observations, [{ location: localEdit.location, finding: localEdit.finding }]);
  assert.equal(result.confidenceScore, null);
});

test("an unavailable model falls back to a request without optional settings", async (context) => {
  const stub = stubGemini(context, ({ model, generationConfig }, parts) => {
    if (model === "gemini-3.6-flash") throw Object.assign(new Error("Model unavailable"), { status: 404 });
    assert.equal(generationConfig.thinkingConfig, undefined);
    assert.equal(parts[1].mediaResolution, undefined);
    return { mediaKind: "DOCUMENT", assessment: "NO_CLEAR_SIGNS", observations: [] };
  });
  const result = await analyzeEvidence(image, "screenshot");
  assert.equal(result.verdict, "CLEAN");
  assert.equal(stub.mock.callCount(), 2);
});

test("a rejected key produces a configuration error with no retry", async (context) => {
  const stub = stubGemini(context, () => {
    throw Object.assign(new Error("Invalid API key"), {
      status: 400,
      errorDetails: [{ reason: "API_KEY_INVALID" }],
    });
  });
  await assert.rejects(analyzeEvidence(image, "screenshot"), {
    status: 503, code: "VISION_ACCESS_REJECTED", retryable: false,
  });
  assert.equal(stub.mock.callCount(), 1);
});

test("a provider content block stays separate from an outage", async (context) => {
  const stub = stubGemini(context, () => {
    throw new GoogleGenerativeAIResponseError("Input blocked", { promptFeedback: { blockReason: "SAFETY" } });
  });
  await assert.rejects(analyzeEvidence(image, "upload"), {
    status: 422, code: "VISION_INPUT_BLOCKED", retryable: false,
  });
  assert.equal(stub.mock.callCount(), 1);
});

test("GEMINI_API_KEY works when GOOGLE_API_KEY is unset", (context) => {
  const previousKey = process.env.GOOGLE_API_KEY;
  const previousAlias = process.env.GEMINI_API_KEY;
  context.after(() => {
    process.env.GOOGLE_API_KEY = previousKey;
    if (previousAlias === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousAlias;
  });
  delete process.env.GOOGLE_API_KEY;
  process.env.GEMINI_API_KEY = "alias-test-only";
  assert.equal(geminiKey(), "alias-test-only");
});
