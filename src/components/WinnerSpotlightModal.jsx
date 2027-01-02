import { useEffect, useRef, useState } from "react";
import { Download, Image as ImageIcon, Sparkles, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { formatProgramNumber } from "../lib/programNumbering.ts";
import {
  FESTIVAL_DOMAIN,
  FESTIVAL_HOST,
  downloadNodeAsPng,
  exportNodeAsPdf,
} from "../lib/festivalExports.js";
import { formatPoints } from "../lib/festivalService.js";
import {
  POSTER_THEME_PRESETS,
  resolvePosterThemePreset,
} from "../lib/meladAdminAnalytics.ts";

function resolveStageZone(item) {
  if (!item) return "Stage";
  return item.stageZone || (item.isStageItem === false ? "Off Stage" : "Stage");
}

export default function WinnerSpotlightModal({ result, settings, onClose }) {
  const cardRef = useRef(null);
  const [busy, setBusy] = useState("");
  const [exportError, setExportError] = useState("");
  const [themeId, setThemeId] = useState("light");
  const [tagline, setTagline] = useState("");
  const [showQr, setShowQr] = useState(true);

  useEffect(() => {
    if (!result) return;
    setExportError("");
    setTagline("");
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [result, onClose]);

  if (!result) return null;

  const theme = resolvePosterThemePreset(themeId);

  const runExport = async (type) => {
    setBusy(type);
    setExportError("");
    try {
      const code = result.programCode || "Event";
      if (type === "pdf") {
        await exportNodeAsPdf(cardRef.current, `Result_${code}.pdf`);
      } else {
        await downloadNodeAsPng(cardRef.current, `Result_${code}.png`);
      }
    } catch (err) {
      setExportError(err?.message || "Could not export result card.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Official Event Winner Card"
      className="no-print fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="liquid-glass animate-surface-in w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-[24px] p-4 sm:p-6 text-[var(--color-ink)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line)] pb-3 mb-4">
          <h3 className="text-sm font-bold text-[var(--color-sky-950)]">
            Official Event Winner Card
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => runExport("pdf")}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg liquid-glass-pill-active px-3.5 py-1.5 text-xs font-semibold disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{busy === "pdf" ? "Saving..." : "PDF"}</span>
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => runExport("png")}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg liquid-glass-input px-3.5 py-1.5 text-xs font-semibold text-[var(--color-ink)] disabled:opacity-60"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>{busy === "png" ? "Saving..." : "PNG"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close winner card"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg liquid-glass-input text-[var(--color-ink-soft)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Studio Kit Controls */}
        <div className="mb-4 rounded-xl border border-[var(--color-line)] bg-[var(--color-surface-muted)] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-ink-soft)]">
              Studio Theme
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {POSTER_THEME_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setThemeId(preset.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                    themeId === preset.id
                      ? "liquid-glass-pill-active border-transparent"
                      : "liquid-glass-input text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Optional caption e.g. Grand Stage Day 2..."
              aria-label="Winner card caption"
              className="flex-1 min-w-[160px] rounded-lg liquid-glass-input px-2.5 py-1.5 text-xs text-[var(--color-ink)]"
            />
            <button
              type="button"
              onClick={() => setShowQr((v) => !v)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition-colors whitespace-nowrap ${
                showQr
                  ? "liquid-glass-pill-active border-transparent"
                  : "liquid-glass-input text-[var(--color-ink-soft)]"
              }`}
            >
              {showQr ? "QR On" : "QR Off"}
            </button>
          </div>
        </div>

        {exportError && (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-[var(--color-rose-700)]"
          >
            {exportError}
          </p>
        )}

        <div
          ref={cardRef}
          className={`rounded-2xl border p-5 sm:p-7 ${theme.containerClass}`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className={`text-[11px] font-bold uppercase tracking-[0.14em] ${theme.eyebrowClass}`}>
                {settings?.instituteName} · {settings?.festivalTitle}
              </p>
              <h4 className="mt-1 font-display text-2xl sm:text-3xl font-bold leading-tight break-words">
                {result.programName}
              </h4>
              <p className={`mt-1 text-xs font-semibold ${theme.mutedClass}`}>
                {formatProgramNumber(result.programCode)} · {result.categoryName || "General"} ·{" "}
                {resolveStageZone(result)} ·{" "}
                {result.programType === "group"
                  ? "Group Event"
                  : result.programType === "general"
                    ? "General"
                    : "Individual"}
              </p>
              {tagline.trim() && (
                <p className={`mt-1.5 text-xs font-semibold ${theme.eyebrowClass}`}>
                  {tagline.trim()}
                </p>
              )}
            </div>
            <Sparkles className={`h-6 w-6 shrink-0 ${theme.eyebrowClass}`} />
          </div>

          <div className="mt-5 space-y-2">
            {(result.winners || []).map((w, i) => (
              <div
                key={i}
                className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${theme.cardClass}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`font-mono text-xs font-bold w-8 shrink-0 ${theme.rankClass}`}>
                    {w.rank === 1
                      ? "1st"
                      : w.rank === 2
                        ? "2nd"
                        : w.rank === 3
                          ? "3rd"
                          : "Gr"}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">
                      {w.participantName}
                    </p>
                    <p className={`text-xs truncate ${theme.mutedClass}`}>
                      {w.teamName}
                      {w.chestNo ? ` · Chest ${w.chestNo}` : ""}
                    </p>
                  </div>
                </div>
                <span className={`font-mono text-xs font-bold shrink-0 ${theme.accentScoreClass}`}>
                  {w.grade && w.grade !== "None" ? `${w.grade} · ` : ""}
                  {formatPoints(w.points)} pts
                </span>
              </div>
            ))}
          </div>

          <div className={`mt-5 flex items-center justify-between gap-4 border-t pt-3 ${theme.footerClass}`}>
            <div>
              <p className="text-[11px] font-bold">
                Official Verified Festival Result
              </p>
              <p className={`text-[10px] ${theme.mutedClass}`}>
                {FESTIVAL_HOST} · {settings?.academicYear}
              </p>
            </div>
            {showQr && (
              <div className="rounded-lg bg-white p-1.5 border border-sky-200/80 shadow-xs shrink-0">
                <QRCodeSVG
                  value={`${FESTIVAL_DOMAIN}/results?q=${encodeURIComponent(
                    result.programCode || result.programName,
                  )}`}
                  size={54}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
