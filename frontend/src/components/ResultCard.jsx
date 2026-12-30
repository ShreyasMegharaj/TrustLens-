const VERDICT_STYLE = {
  CLEAN: "badge-low",
  REAL: "badge-low",
  SUSPICIOUS: "badge-medium",
  TAMPERED: "badge-high",
  FAKE: "badge-high",
};

export default function ResultCard({ result }) {
  const isPdf = result.type === "pdf" || result.filename?.toLowerCase().endsWith(".pdf");
  const format = isPdf ? "PDF document" : result.type === "video" ? "Video" : "Image";
  const earlierReview = !result.reviewVersion;
  const compression = result.ela_details || result.mlRawResponse?.ml?.ela_details;
  const hasVisibleFinding = result.verdict === "SUSPICIOUS" || result.verdict === "TAMPERED" || result.verdict === "FAKE";
  const stored = result.mlRawResponse?.ml;
  const reasons = result.analysisMode === "image_origin"
    ? result.reasons ?? (stored && stored.verdict === result.verdict ? stored.reasons : undefined)
    : undefined;
  const points = Array.isArray(reasons) ? reasons.filter(text => typeof text === "string" && text.trim()).slice(0, 2) : [];
  // The service also supplies a standalone text report. Keep its limitations
  // and any separate visual review warning without repeating the bullet list.
  const summary = points.join(" ");
  const report = result.claudeReport?.startsWith(summary)
    ? result.claudeReport.slice(summary.length).trim()
    : result.claudeReport;
  const cameraPhoto = result.analysisMode === "image_origin" && result.verdict === "REAL";
  const badge = earlierReview || hasVisibleFinding || cameraPhoto ? (VERDICT_STYLE[result.verdict] || "badge-medium") : "badge-neutral";

  return (
    <article className="card p-6 space-y-5 animate-slide-up">
      <div className="space-y-2">
        <p className="font-body text-sm text-faint break-all">{result.filename} · {format}</p>
        <h2 className={`badge ${badge} text-base`}>
          {result.label || result.verdict || "Inconclusive"}
        </h2>
        {earlierReview && (
          <p className="font-body text-sm text-faint">
            Earlier analysis version{Number.isFinite(result.confidenceScore) && ` · Reported score ${result.confidenceScore.toFixed(1)}%`}
          </p>
        )}
      </div>

      {points.length > 0 && (
        <ul className="space-y-2 pl-5 list-disc font-body text-base text-ink break-words">
          {points.map((point, index) => <li key={index}>{point}</li>)}
        </ul>
      )}

      {report && (
        <p className="font-body text-base text-ink leading-relaxed break-words">{report}</p>
      )}

      {!!result.observations?.length && (
        <div className="bg-note-yellow border-2 border-ink p-4 rounded-md">
          <h3 className="font-heading font-bold text-ink mb-2">Visual observations</h3>
          <ul className="space-y-2 pl-5 list-disc font-body text-sm text-ink break-words">
            {result.observations.map(({ location, finding }, index) => (
              <li key={index}><strong>{location}</strong> · {finding}</li>
            ))}
          </ul>
        </div>
      )}

      {Number.isFinite(compression?.mean_recompression_difference) && (
        <details className="font-body text-sm text-faint">
          <summary className="cursor-pointer">JPEG compression measurements</summary>
          <p className="mt-1">
            Mean pixel difference after recompression at JPEG quality {compression.recompression_quality} ·{" "}
            {compression.mean_recompression_difference.toFixed(3)}
          </p>
        </details>
      )}

      {result.createdAt && (
        <p className="text-xs font-body text-faint border-t-2 border-dashed border-faint pt-3">
          Reviewed {new Date(result.createdAt).toLocaleString()}
        </p>
      )}
    </article>
  );
}
