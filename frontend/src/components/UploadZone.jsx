import { useCallback, useState } from "react";

const ACCEPTED = {
  document: [".pdf", ".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"],
  all:      [".pdf", ".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"],
};

const MAX_SIZE = 50 * 1024 * 1024; // 50 MB

export default function UploadZone({ onFile, disabled = false }) {
  const [dragging, setDragging] = useState(false);
  const [error,    setError]    = useState("");

  const validate = (file) => {
    const ext = "." + file.name.split(".").pop().toLowerCase();
    if (!ACCEPTED.all.includes(ext)) {
      setError(`Unsupported format: ${ext}. Please upload a PDF document, receipt, or image file.`);
      return false;
    }
    if (file.size > MAX_SIZE) {
      setError("File is too large. Maximum size is 50 MB.");
      return false;
    }
    setError("");
    return true;
  };

  const handleFile = useCallback((file) => {
    if (!file || disabled) return;
    if (validate(file)) onFile(file);
  }, [disabled, onFile]);

  const onDrop     = (e) => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0]); };
  const onDragOver  = (e) => { e.preventDefault(); setDragging(true);  };
  const onDragLeave = ()  => setDragging(false);
  const onInputChange = (e) => handleFile(e.target.files[0]);

  return (
    <div className="space-y-3">

      {/* Dashed evidence drop area */}
      <label
        htmlFor="file-input"
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        className={`flex flex-col items-center justify-center gap-5 p-10 cursor-pointer
          border-[3px] border-dashed border-ink bg-white transition-all duration-200
          ${dragging ? "dropzone-active bg-note-blue" : "hover:border-brand hover:bg-blue-50/30"}`}
        style={{ borderRadius: "8px 20px 8px 16px" }}
      >
        {/* Icon in a note-yellow circle */}
        <div className={`w-16 h-16 rounded-full border-2 border-ink flex items-center justify-center transition-all duration-200
          ${dragging ? "bg-note-blue shadow-hard-blue" : "bg-note-yellow shadow-hard"}`}>
          {dragging ? (
            <svg className="w-8 h-8 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M12 5v14M5 12l7 7 7-7"/>
            </svg>
          ) : (
            <svg className="w-8 h-8 text-ink" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/>
              <line x1="16" y1="17" x2="8" y2="17"/>
              <polyline points="10 9 9 9 8 9"/>
            </svg>
          )}
        </div>

        {/* Main text */}
        <div className="text-center space-y-1">
          <p className="font-heading font-bold text-lg text-ink">
            {dragging ? "Drop document or image here!" : "Drop evidence here"}
          </p>
          <p className="font-body text-sm text-faint">
            or <span className="text-brand underline underline-offset-2">click to browse files</span>
          </p>
        </div>

        {/* Sketchy arrow */}
        <div className="text-faint text-2xl leading-none" aria-hidden="true">
          &#8595;
        </div>

        {/* Format chips as evidence tags */}
        <div className="flex flex-wrap justify-center gap-2">
          {["PDF", "JPG", "PNG", "WEBP", "RECEIPTS"].map((fmt) => (
            <span key={fmt} className="label-tag text-xs">
              {fmt}
            </span>
          ))}
        </div>

        <p className="text-xs text-faint font-body">Max 50 MB &middot; PDF documents, receipts, or images</p>
      </label>

      <input
        id="file-input"
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp,.bmp,.tiff"
        disabled={disabled}
        onChange={onInputChange}
        className="sr-only"
      />

      {error && (
        <div className="flex items-center gap-2 text-risk-high text-xs font-heading font-bold bg-red-50 border-2 border-risk-high p-3"
          style={{ borderRadius: "4px 8px 4px 6px" }}>
          <span>&#9888;</span>
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
