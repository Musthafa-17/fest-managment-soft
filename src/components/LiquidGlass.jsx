import { useLayoutEffect, useRef, useState } from "react";

/**
 * Clean ambient backdrop with soft atmospheric side blurs and zero optical
 * reflection or displacement warping so text remains sharp and undistorted.
 */
export function AmbientLiquidCanvas() {
  return (
    <div
      aria-hidden="true"
      className="no-print pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[var(--color-canvas)]"
    >
      {/* Left side atmospheric blur */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -left-24 top-0 bottom-0 w-72 sm:w-96 rounded-full opacity-70 dark:opacity-55"
        style={{
          background:
            "radial-gradient(closest-side at 28% 36%, rgba(0, 105, 114, 0.22), rgba(2, 132, 199, 0.12) 55%, transparent 100%)",
          filter: "blur(58px)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -left-20 bottom-0 h-[55vh] w-64 sm:w-80 rounded-full opacity-60 dark:opacity-40"
        style={{
          background:
            "radial-gradient(closest-side at 24% 68%, rgba(217, 119, 6, 0.14), rgba(2, 132, 199, 0.12) 58%, transparent 100%)",
          filter: "blur(60px)",
        }}
      />

      {/* Right side atmospheric blur */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -right-24 top-0 bottom-0 w-72 sm:w-96 rounded-full opacity-70 dark:opacity-55"
        style={{
          background:
            "radial-gradient(closest-side at 72% 30%, rgba(2, 132, 199, 0.20), rgba(79, 70, 229, 0.11) 55%, transparent 100%)",
          filter: "blur(58px)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -right-20 bottom-0 h-[55vh] w-64 sm:w-80 rounded-full opacity-60 dark:opacity-40"
        style={{
          background:
            "radial-gradient(closest-side at 76% 72%, rgba(5, 150, 105, 0.18), rgba(0, 105, 114, 0.12) 58%, transparent 100%)",
          filter: "blur(60px)",
        }}
      />
    </div>
  );
}

/**
 * Clean frosted glass content panel with subtle side-edge framing (no reflection/refraction).
 */
export function LiquidGlassPanel({
  as: Component = "div",
  interactive = false,
  className = "",
  onMouseMove,
  onPointerMove,
  onPointerLeave,
  children,
  ...rest
}) {
  return (
    <Component
      onMouseMove={onMouseMove}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className={`liquid-glass ${interactive ? "liquid-glass-interactive" : ""} ${className}`}
      {...rest}
    >
      {children}
    </Component>
  );
}

/**
 * Grouped Liquid Glass container for cohesive segmented bars and navigation capsules.
 */
export function GlassEffectContainer({
  as: Component = "div",
  className = "",
  children,
  ...rest
}) {
  return (
    <Component className={`liquid-glass-group ${className}`} {...rest}>
      {children}
    </Component>
  );
}

/**
 * Segmented Liquid Glass switcher with smooth gliding active capsule.
 */
export function SlidingGlassTabs({
  options = [],
  value,
  onChange,
  ariaLabel = "View selector",
  className = "",
  buttonClassName = "px-3.5 py-1.5 text-xs",
}) {
  const containerRef = useRef(null);
  const itemRefs = useRef([]);
  const [pill, setPill] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const update = () => {
      const idx = options.findIndex((o) => o.id === value);
      const container = containerRef.current;
      const el = idx >= 0 ? itemRefs.current[idx] : null;
      if (!container || !el || el.offsetWidth === 0) {
        setPill({ left: 0, width: 0 });
        return;
      }
      setPill({ left: el.offsetLeft, width: el.offsetWidth });
    };
    update();
    if (typeof ResizeObserver === "undefined" || !containerRef.current) return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [value, options]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`liquid-glass-group relative inline-flex flex-nowrap items-center gap-1 rounded-full p-1 max-w-full overflow-x-auto [scrollbar-width:none] ${className}`}
    >
      {pill.width > 0 && (
        <span
          aria-hidden="true"
          className="liquid-morph-capsule top-1 bottom-1 left-0 z-0"
          style={{
            width: `${pill.width}px`,
            transform: `translate3d(${pill.left}px, 0, 0)`,
          }}
        />
      )}
      {options.map((opt, idx) => {
        const active = opt.id === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              itemRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange?.(opt.id)}
            className={`relative z-10 inline-flex items-center gap-1.5 rounded-full font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 ${buttonClassName} ${
                active
                  ? pill.width > 0
                    ? "text-white"
                    : "liquid-glass-pill-active"
                  : "text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]"
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.15} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const ICON_TONES = {
  sky: "bg-[#006972]/12 text-[#006972] dark:bg-[#5EEAD4]/16 dark:text-[#5EEAD4]",
  purple: "bg-[#0284C7]/12 text-[#0284C7] dark:bg-[#38BDF8]/16 dark:text-[#38BDF8]",
  amber: "bg-[#D97706]/14 text-[#92400E] dark:bg-[#FBBF24]/16 dark:text-[#FBBF24]",
  emerald: "bg-[#059669]/14 text-[#059669] dark:bg-[#34D399]/16 dark:text-[#34D399]",
  indigo: "bg-[#4F46E5]/12 text-[#4F46E5] dark:bg-[#818CF8]/16 dark:text-[#818CF8]",
  rose: "bg-rose-500/15 text-[var(--color-rose-700)]",
};

/**
 * Rich, glitch-free chromatic glass icon well for headings, metrics, and cards.
 */
export function GlassIcon({
  icon: Icon,
  tone = "sky",
  size = "md",
  className = "",
}) {
  if (!Icon) return null;
  const boxSize =
    size === "sm"
      ? "h-8 w-8 rounded-xl"
      : size === "lg"
        ? "h-11 w-11 rounded-2xl"
        : "h-10 w-10 rounded-xl";
  const iconSize =
    size === "sm" ? "h-4 w-4" : size === "lg" ? "h-5 w-5" : "h-[18px] w-[18px]";

  return (
    <span
      aria-hidden="true"
      className={`liquid-glass-icon ${boxSize} ${ICON_TONES[tone] || ICON_TONES.sky} ${className}`}
    >
      <Icon className={`${iconSize} shrink-0`} strokeWidth={2.15} />
    </span>
  );
}

/**
 * Precision SVG radial progress indicator with tabular numerals.
 */
export function ProgressRing({ value = 0, size = 56, strokeWidth = 4.5 }) {
  const pct = Math.min(100, Math.max(0, Number(value) || 0));
  const r = (size - strokeWidth * 2) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - pct / 100);

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-full w-full -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-line)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-sky-700)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 240ms cubic-bezier(0.16, 1, 0.3, 1)" }}
        />
      </svg>
      <span className="absolute font-mono text-[11px] font-bold tabular-nums text-[var(--color-sky-950)]">
        {pct}%
      </span>
    </div>
  );
}
