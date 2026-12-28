import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  Trophy,
} from "lucide-react";
import { LogoStrip } from "../components/PublicIdentityHeader.jsx";
import { EmptyState } from "../components/UiPrimitives.jsx";
import { useAuth } from "../lib/authContext.jsx";
import {
  computeTeamLeaderboard,
  FESTIVAL_EDITIONS,
  formatPoints,
  formatProgramNumber,
  getCachedLogos,
  getCachedPublicCollection,
  getCachedPublishedResults,
  getCachedSettings,
  subscribeLogos,
  subscribePublicCollection,
  subscribePublishedResults,
  subscribeSettings,
} from "../lib/festivalService.js";
import {
  buildLiveDisplaySlides,
  computeCategoryStandings,
  formatRelativeResultTime,
} from "../lib/publicHubAnalytics.ts";

const SLIDE_DURATION_MS = 8500;

export default function LiveDisplayPage() {
  const { activeFestival } = useAuth();
  const [settings, setSettings] = useState(() =>
    getCachedSettings(activeFestival),
  );
  const [logos, setLogos] = useState(() => getCachedLogos(activeFestival));
  const [teams, setTeams] = useState(() =>
    getCachedPublicCollection(activeFestival, "teams", 50),
  );
  const [categories, setCategories] = useState(() =>
    getCachedPublicCollection(activeFestival, "categories", 50),
  );
  const [programs, setPrograms] = useState(() =>
    getCachedPublicCollection(activeFestival, "programs", 250),
  );
  const [schedules, setSchedules] = useState(() =>
    getCachedPublicCollection(activeFestival, "schedules", 250),
  );
  const [results, setResults] = useState(
    () => getCachedPublishedResults(activeFestival, 250).items,
  );

  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    }),
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    setSettings(getCachedSettings(activeFestival));
    setLogos(getCachedLogos(activeFestival));
    setTeams(getCachedPublicCollection(activeFestival, "teams", 50));
    setCategories(getCachedPublicCollection(activeFestival, "categories", 50));
    setPrograms(getCachedPublicCollection(activeFestival, "programs", 250));
    setSchedules(getCachedPublicCollection(activeFestival, "schedules", 250));
    setResults(getCachedPublishedResults(activeFestival, 250).items);
    setSlideIndex(0);

    const unsubSettings = subscribeSettings(activeFestival, setSettings);
    const unsubLogos = subscribeLogos(activeFestival, setLogos);
    const unsubTeams = subscribePublicCollection(
      activeFestival,
      "teams",
      setTeams,
      50,
    );
    const unsubCats = subscribePublicCollection(
      activeFestival,
      "categories",
      setCategories,
      50,
    );
    const unsubPrograms = subscribePublicCollection(
      activeFestival,
      "programs",
      setPrograms,
      250,
    );
    const unsubSchedules = subscribePublicCollection(
      activeFestival,
      "schedules",
      setSchedules,
      250,
    );
    const unsubResults = subscribePublishedResults(
      activeFestival,
      setResults,
      250,
    );

    return () => {
      unsubSettings();
      unsubLogos();
      unsubTeams();
      unsubCats();
      unsubPrograms();
      unsubSchedules();
      unsubResults();
    };
  }, [activeFestival]);

  const leaderboard = useMemo(
    () => computeTeamLeaderboard(teams, results),
    [teams, results],
  );

  const categoryStandings = useMemo(
    () => computeCategoryStandings(teams, results, categories),
    [teams, results, categories],
  );

  const slides = useMemo(
    () =>
      buildLiveDisplaySlides(categoryStandings, {
        includeStageSlide: schedules.length > 0,
      }),
    [categoryStandings, schedules.length],
  );

  const safeSlideIndex = slides.length > 0 ? slideIndex % slides.length : 0;
  const activeSlide = slides[safeSlideIndex] || {
    id: "championship",
    type: "championship",
    title: "Team Championship",
    categoryName: null,
  };

  const stepSlide = useCallback(
    (delta) => {
      if (slides.length === 0) return;
      setSlideIndex((prev) => (prev + delta + slides.length) % slides.length);
    },
    [slides.length],
  );

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in embedded iframes
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (
        e.target &&
        (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")
      ) {
        return;
      }
      if (e.key === "ArrowRight") stepSlide(1);
      else if (e.key === "ArrowLeft") stepSlide(-1);
      else if (e.key === " ") {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepSlide, toggleFullscreen]);

  useEffect(() => {
    if (paused || slides.length <= 1) return undefined;
    const timer = setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slides.length);
    }, SLIDE_DURATION_MS);
    return () => clearInterval(timer);
  }, [paused, slides.length]);

  const activeCategoryData = useMemo(() => {
    if (!activeSlide.categoryKey) return null;
    return (
      categoryStandings.find((c) => c.key === activeSlide.categoryKey) || null
    );
  }, [categoryStandings, activeSlide.categoryKey]);

  const stageSummary = useMemo(() => {
    const liveSlots = schedules.filter((s) => s.status === "live");
    const upNextSlots = schedules
      .filter((s) => s.status === "scheduled")
      .slice(0, 6);
    return { liveSlots, upNextSlots };
  }, [schedules]);

  const recentResults = useMemo(() => {
    return [...results]
      .sort((a, b) => {
        const ta = a.publishedAt?.toMillis?.() || 0;
        const tb = b.publishedAt?.toMillis?.() || 0;
        return tb - ta;
      })
      .slice(0, 10);
  }, [results]);

  const totalPrograms = Math.max(programs.length, results.length);
  const pendingPrograms = Math.max(0, totalPrograms - results.length);
  const progressPct =
    totalPrograms > 0 ? Math.round((results.length / totalPrograms) * 100) : 0;
  const maxLeaderboardPts = Math.max(
    1,
    ...leaderboard.map((t) => Number(t.totalPoints || 0)),
  );
  const leaderPts = Number(leaderboard[0]?.totalPoints || 0);
  const editionLabel =
    FESTIVAL_EDITIONS[activeFestival]?.label || activeFestival;
  const usePodium = leaderboard.length >= 3;

  const slideLabel = `${String(safeSlideIndex + 1).padStart(2, "0")} / ${String(
    Math.max(slides.length, 1),
  ).padStart(2, "0")}`;

  return (
    <div
      className="min-h-screen flex flex-col justify-between gap-4 px-4 sm:px-6 lg:px-8 py-4 sm:py-5 text-slate-100 relative overflow-x-hidden"
      style={{
        background:
          "radial-gradient(ellipse 70% 50% at 50% -10%, rgba(244,195,79,0.12), transparent 65%), radial-gradient(ellipse 55% 40% at 15% 110%, rgba(16,185,129,0.08), transparent 65%), #04060B",
      }}
    >
      <div className="mx-auto w-full max-w-[1600px] flex-1 flex flex-col justify-between gap-4 relative z-10">
        {/* TOP BROADCAST HEADER */}
        <header className="rounded-2xl border border-white/10 bg-[#0C111D]/80 backdrop-blur-xl px-4 py-3 sm:px-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <LogoStrip
              settings={settings}
              logos={logos}
              size="sm"
              showFallbackEmblem
              maxLogos={2}
            />
            <div className="min-w-0">
              <h1 className="font-display text-lg sm:text-2xl font-extrabold tracking-tight text-white uppercase truncate">
                {settings.festivalTitle || "FESTIVAL CHAMPIONSHIP"}
              </h1>
              <div className="mt-0.5 flex items-center gap-2.5 font-mono text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-bold tracking-widest text-emerald-400">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  ON AIR
                </span>
                <span className="text-white/25">·</span>
                <span className="uppercase tracking-wider text-slate-400">
                  {editionLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 sm:gap-6 shrink-0">
            <div className="hidden lg:flex items-center gap-5 pr-5 border-r border-white/10">
              <div className="text-right">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Completed
                </p>
                <p className="font-display text-xl font-extrabold tabular-nums text-[#F4C34F]">
                  {results.length} / {totalPrograms}
                </p>
              </div>
              <div className="h-7 w-px bg-white/10" />
              <div className="text-right">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Progress
                </p>
                <p className="font-display text-xl font-extrabold tabular-nums text-emerald-400">
                  {progressPct}%
                </p>
              </div>
              <div className="h-7 w-px bg-white/10" />
              <div className="text-right">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Pending
                </p>
                <p className="font-display text-xl font-extrabold tabular-nums text-white">
                  {pendingPrograms}
                </p>
              </div>
              <div className="h-7 w-px bg-white/10" />
              <div className="text-right">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  Updated
                </p>
                <p className="font-mono text-sm font-bold tabular-nums text-slate-200">
                  {clockText}
                </p>
              </div>
            </div>

            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 whitespace-nowrap transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Hub</span>
            </Link>
          </div>
        </header>

        {/* ROTATOR TITLE BAR, DISCRETE CONTROLS & GOLDEN SWEEP TRACK */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[#F4C34F] shrink-0">
                {activeSlide.type === "catLeaders" ? (
                  <Crown className="h-5 w-5" />
                ) : activeSlide.type === "stages" ? (
                  <Radio className="h-5 w-5 text-emerald-400" />
                ) : (
                  <Trophy className="h-5 w-5" />
                )}
              </span>
              <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                {activeSlide.title}
              </h2>
              {activeSlide.categoryName && (
                <>
                  <span className="text-white/25 text-xl font-light">/</span>
                  <span className="font-display text-lg sm:text-xl font-semibold text-[#F4C34F] truncate">
                    {activeSlide.categoryName}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-bold tracking-wider text-slate-400 mr-2 tabular-nums">
                {slideLabel}
              </span>
              <button
                type="button"
                onClick={() => stepSlide(-1)}
                aria-label="Previous slide"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                aria-label={
                  paused ? "Resume slide rotation" : "Pause slide rotation"
                }
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                {paused ? (
                  <Play className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Pause className="h-3.5 w-3.5 text-[#F4C34F]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => stepSlide(1)}
                aria-label="Next slide"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={
                  isFullscreen ? "Exit fullscreen" : "Enter fullscreen"
                }
                className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/10">
            <div
              key={`${activeSlide.id}-${paused ? "paused" : "run"}`}
              className="h-full rounded-full bg-gradient-to-r from-[#F4C34F] via-amber-200 to-emerald-400"
              style={{
                width: "100%",
                transformOrigin: "left",
                animation: paused
                  ? "none"
                  : `liveRotatorSweep ${SLIDE_DURATION_MS}ms linear forwards`,
              }}
            />
          </div>
          <style>{`@keyframes liveRotatorSweep { from { transform: scaleX(0); } to { transform: scaleX(1); } }`}</style>
        </section>

        {/* MAIN VIEWPORT */}
        <main className="flex-1 flex flex-col justify-center min-h-[380px]">
          {activeSlide.type === "championship" && (
            <section className="space-y-4">
              {leaderboard.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-[#0C111D]/75 p-10">
                  <EmptyState
                    icon={Trophy}
                    title="No team standings yet"
                    description="Teams and published scores will project here automatically in real time."
                  />
                </div>
              ) : (
                <>
                  {usePodium && (
                    <div className="grid grid-cols-1 md:grid-cols-[1fr_1.15fr_1fr] items-end gap-4 lg:gap-5">
                      {[
                        { team: leaderboard[1], place: 2, label: "2nd Place" },
                        {
                          team: leaderboard[0],
                          place: 1,
                          label: "Champion Lead",
                        },
                        { team: leaderboard[2], place: 3, label: "3rd Place" },
                      ].map(({ team, place, label }) => {
                        const pts = Number(team.totalPoints || 0);
                        const gap = leaderPts - pts;
                        const pct = Math.max(
                          pts > 0 ? 4 : 0,
                          Math.round((pts / maxLeaderboardPts) * 100),
                        );
                        const isFirst = place === 1;
                        const orderClass =
                          place === 1
                            ? "order-1 md:order-2 md:min-h-[300px]"
                            : place === 2
                              ? "order-2 md:order-1 md:min-h-[250px]"
                              : "order-3 md:min-h-[225px]";
                        const surfaceClass = isFirst
                          ? "border-[#F4C34F]/45 bg-[#111827]/90 shadow-[0_24px_60px_-28px_rgba(244,195,79,0.4)]"
                          : place === 2
                            ? "border-slate-300/25 bg-[#0C111D]/80"
                            : "border-orange-300/25 bg-[#0C111D]/80";

                        return (
                          <article
                            key={team.id}
                            className={`relative rounded-2xl border p-6 flex flex-col justify-between overflow-hidden ${orderClass} ${surfaceClass}`}
                            style={{
                              borderTopWidth: "2px",
                              borderTopColor: team.color || "#F4C34F",
                            }}
                          >
                            {isFirst && (
                              <div
                                className="pointer-events-none absolute inset-x-0 top-0 h-32"
                                style={{
                                  background:
                                    "radial-gradient(ellipse 80% 100% at 50% 0%, rgba(244,195,79,0.18), transparent 70%)",
                                }}
                              />
                            )}
                            <div className="relative flex items-center justify-between gap-3">
                              <span
                                className={`font-mono text-xs font-extrabold uppercase tracking-[0.14em] ${
                                  isFirst
                                    ? "text-[#F4C34F]"
                                    : place === 2
                                      ? "text-slate-300"
                                      : "text-orange-300"
                                }`}
                              >
                                {label}
                              </span>
                              {isFirst ? (
                                <Crown className="h-6 w-6 text-[#F4C34F]" />
                              ) : (
                                <span className="font-mono text-xs font-bold tabular-nums text-slate-400">
                                  {gap > 0
                                    ? `-${formatPoints(gap)} pts`
                                    : "TIED"}
                                </span>
                              )}
                            </div>

                            <div className="relative my-5 min-w-0">
                              <div
                                className="h-1.5 w-10 rounded-full mb-3"
                                style={{
                                  backgroundColor: team.color || "#F4C34F",
                                }}
                              />
                              <h3
                                className={`font-display font-extrabold tracking-tight text-white leading-tight line-clamp-2 ${
                                  isFirst
                                    ? "text-2xl sm:text-4xl"
                                    : "text-xl sm:text-3xl"
                                }`}
                              >
                                {team.name}
                              </h3>
                              <p className="mt-2 font-mono text-xs text-slate-400 tabular-nums">
                                1st: {team.firstCount} · 2nd: {team.secondCount}{" "}
                                · 3rd: {team.thirdCount}
                              </p>
                            </div>

                            <div className="relative space-y-2.5">
                              <div className="flex items-baseline justify-between gap-2">
                                <span
                                  className={`font-display font-black tabular-nums leading-none ${
                                    isFirst
                                      ? "text-5xl sm:text-6xl text-[#F4C34F]"
                                      : "text-4xl sm:text-5xl text-white"
                                  }`}
                                >
                                  {formatPoints(pts)}
                                </span>
                                <span className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
                                  Points
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-700"
                                  style={{
                                    width: `${pct}%`,
                                    backgroundColor: team.color || "#F4C34F",
                                  }}
                                />
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {(usePodium ? leaderboard.slice(3) : leaderboard).length >
                    0 && (
                    <div className="space-y-2.5">
                      {(usePodium ? leaderboard.slice(3) : leaderboard).map(
                        (team, offset) => {
                          const idx = usePodium ? offset + 3 : offset;
                          const pts = Number(team.totalPoints || 0);
                          const gap = leaderPts - pts;
                          const pct = Math.max(
                            pts > 0 ? 4 : 0,
                            Math.round((pts / maxLeaderboardPts) * 100),
                          );
                          return (
                            <div
                              key={team.id}
                              className="rounded-xl border border-white/10 bg-[#0C111D]/75 px-4 sm:px-6 py-3.5 grid grid-cols-1 md:grid-cols-[minmax(200px,1.2fr)_1.4fr_auto] items-center gap-3 md:gap-6"
                            >
                              <div className="flex items-center gap-3.5 min-w-0">
                                <span className="font-mono text-sm font-extrabold tabular-nums text-slate-400 w-9 shrink-0">
                                  #{String(idx + 1).padStart(2, "0")}
                                </span>
                                <span
                                  className="h-6 w-2.5 rounded-sm shrink-0"
                                  style={{
                                    backgroundColor: team.color || "#F4C34F",
                                  }}
                                />
                                <div className="min-w-0">
                                  <p className="font-display text-lg font-bold text-white truncate">
                                    {team.name}
                                  </p>
                                  <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                                    1st: {team.firstCount} · 2nd:{" "}
                                    {team.secondCount} · 3rd: {team.thirdCount}
                                  </p>
                                </div>
                              </div>

                              <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-700"
                                  style={{
                                    width: `${pct}%`,
                                    backgroundColor: team.color || "#F4C34F",
                                  }}
                                />
                              </div>

                              <div className="flex items-baseline justify-end gap-3 shrink-0">
                                <span className="font-mono text-xs text-slate-400 tabular-nums">
                                  {gap > 0 ? `-${formatPoints(gap)}` : "LEAD"}
                                </span>
                                <span className="font-display text-2xl sm:text-3xl font-black tabular-nums text-white">
                                  {formatPoints(pts)}
                                </span>
                                <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                  pts
                                </span>
                              </div>
                            </div>
                          );
                        },
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {activeSlide.type === "catLeaders" && activeCategoryData && (
            <section className="space-y-4">
              {activeCategoryData.teams[0] && (() => {
                const first = activeCategoryData.teams[0];
                const second = activeCategoryData.teams[1];
                const leadMargin = second
                  ? Number(first.totalPoints || 0) -
                    Number(second.totalPoints || 0)
                  : 0;
                return (
                  <div className="rounded-3xl border border-[#F4C34F]/45 bg-[#111827]/90 p-6 sm:p-9 grid grid-cols-1 md:grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-6 shadow-[0_28px_65px_-34px_rgba(244,195,79,0.45)]">
                    <span className="h-16 w-16 sm:h-20 sm:w-20 rounded-2xl border border-[#F4C34F]/40 bg-[#F4C34F]/15 text-[#F4C34F] flex items-center justify-center shrink-0">
                      <Crown className="h-8 w-8 sm:h-10 sm:w-10" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold uppercase tracking-[0.14em] text-[#F4C34F]">
                        Category Leader
                        {leadMargin > 0
                          ? ` · +${formatPoints(leadMargin)} pts ahead`
                          : ""}
                      </p>
                      <h3 className="mt-1.5 font-display text-3xl sm:text-5xl font-black tracking-tight text-white truncate">
                        {first.name}
                      </h3>
                      <p className="mt-2 font-mono text-xs text-slate-300 tabular-nums">
                        1st: {first.firstCount} · 2nd: {first.secondCount} ·
                        3rd: {first.thirdCount}
                      </p>
                    </div>
                    <div className="md:text-right shrink-0">
                      <p className="font-display text-5xl sm:text-6xl font-black tabular-nums leading-none text-[#F4C34F]">
                        {formatPoints(first.totalPoints)}
                      </p>
                      <p className="mt-1.5 font-mono text-xs font-bold uppercase tracking-[0.16em] text-slate-400">
                        Total Points
                      </p>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeCategoryData.teams.slice(1, 3).map((t, i) => {
                  const topPts = Number(
                    activeCategoryData.teams[0]?.totalPoints || 0,
                  );
                  const gap = topPts - Number(t.totalPoints || 0);
                  return (
                    <div
                      key={t.id}
                      className="rounded-2xl border border-white/10 bg-[#0C111D]/80 p-5 sm:p-6 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <span
                          className={`font-mono text-2xl font-extrabold tabular-nums ${
                            i === 0 ? "text-slate-200" : "text-orange-300"
                          }`}
                        >
                          #0{i + 2}
                        </span>
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-bold uppercase tracking-widest text-slate-400">
                            {i === 0 ? "Runner-Up" : "Third Place"}
                          </span>
                          <p className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                            {t.name}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-display text-3xl sm:text-4xl font-black tabular-nums leading-none text-white">
                          {formatPoints(t.totalPoints)}
                        </p>
                        <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                          {gap > 0
                            ? `-${formatPoints(gap)} behind`
                            : "Tied for 1st"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {activeSlide.type === "catComparison" && activeCategoryData && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activeCategoryData.teams.map((t) => {
                const topPts = Math.max(
                  ...activeCategoryData.teams.map((x) =>
                    Number(x.totalPoints || 0),
                  ),
                  0,
                );
                const pts = Number(t.totalPoints || 0);
                const gap = topPts - pts;
                const isLeader = t.rank === 1 && pts > 0;
                return (
                  <div
                    key={t.id}
                    className={`rounded-2xl border p-5 space-y-3 ${
                      isLeader
                        ? "border-[#F4C34F]/45 bg-[#111827]/85"
                        : "border-white/10 bg-[#0C111D]/75"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`font-mono text-sm font-extrabold tabular-nums ${
                            isLeader ? "text-[#F4C34F]" : "text-slate-400"
                          }`}
                        >
                          #{String(t.rank).padStart(2, "0")}
                        </span>
                        <span className="font-display text-lg font-bold text-white truncate">
                          {t.name}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2.5 shrink-0">
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            isLeader ? "text-[#F4C34F]" : "text-slate-400"
                          }`}
                        >
                          {isLeader
                            ? "LEAD"
                            : gap > 0
                              ? `-${formatPoints(gap)}`
                              : "—"}
                        </span>
                        <span className="font-display text-2xl font-black tabular-nums text-white">
                          {formatPoints(pts)}
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-700"
                        style={{
                          width: `${t.pct}%`,
                          backgroundColor:
                            t.color || (isLeader ? "#F4C34F" : "#3B82F6"),
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {activeSlide.type === "stages" && (
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-2xl border border-white/10 bg-[#0C111D]/80 p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <span className="inline-flex items-center gap-2 font-display text-lg font-bold text-emerald-400">
                    <Radio className="h-4 w-4" />
                    On Stage Now
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {stageSummary.liveSlots.length} live
                  </span>
                </div>

                {stageSummary.liveSlots.length === 0 ? (
                  <EmptyState
                    icon={Radio}
                    title="No live stages marked right now"
                    description="Mark any stage slot as Live in Schedule to spotlight it here."
                  />
                ) : (
                  <div className="space-y-3">
                    {stageSummary.liveSlots.map((slot) => (
                      <div
                        key={slot.id}
                        className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-xs font-bold text-emerald-300">
                            {slot.stageName || "Main Stage"} ·{" "}
                            {slot.timeSlot || "Live"}
                          </p>
                          <p className="mt-0.5 font-display text-base font-bold text-white truncate">
                            {slot.programName}
                          </p>
                          {slot.categoryName && (
                            <p className="text-xs text-slate-300">
                              {slot.categoryName}
                            </p>
                          )}
                        </div>
                        <span className="font-mono text-xs font-bold text-emerald-300 uppercase shrink-0">
                          LIVE
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0C111D]/80 p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <span className="inline-flex items-center gap-2 font-display text-lg font-bold text-white">
                    <Clock className="h-4 w-4 text-[#F4C34F]" />
                    Up Next
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {stageSummary.upNextSlots.length} upcoming
                  </span>
                </div>

                {stageSummary.upNextSlots.length === 0 ? (
                  <EmptyState
                    icon={Clock}
                    title="No upcoming slots queued"
                    description="Upcoming stage items will appear here automatically."
                  />
                ) : (
                  <div className="divide-y divide-white/10">
                    {stageSummary.upNextSlots.map((slot) => (
                      <div
                        key={slot.id}
                        className="py-3 flex items-center justify-between gap-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">
                            {slot.programName}
                          </p>
                          <p className="text-xs text-slate-400 truncate">
                            {slot.stageName || "Stage"} ·{" "}
                            {slot.categoryName || ""}
                          </p>
                        </div>
                        <span className="font-mono text-xs font-semibold text-[#F4C34F] shrink-0">
                          {slot.timeSlot || "TBA"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}
        </main>

        {/* ANCHORED BROADCAST TICKER RAIL */}
        <footer className="rounded-2xl border border-white/10 bg-[#080C16]/95 overflow-hidden">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-stretch min-h-[70px]">
            <div className="flex items-center gap-2.5 px-4 sm:px-5 border-r border-[#F4C34F]/40 bg-[#F4C34F]/10 font-mono text-[11px] font-extrabold tracking-widest text-[#F4C34F] uppercase leading-tight whitespace-nowrap">
              <span className="h-2 w-2 rounded-full bg-[#F4C34F] animate-pulse shrink-0" />
              <span>
                Latest
                <br />
                Results
              </span>
            </div>

            {recentResults.length === 0 ? (
              <div className="flex items-center px-5 text-sm text-slate-400">
                Waiting for published competition results...
              </div>
            ) : recentResults.length === 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <span className="font-mono text-[11px] font-bold text-[#F4C34F]">
                    {formatProgramNumber(recentResults[0].programCode)} ·{" "}
                    {recentResults[0].categoryName || "General"}
                  </span>
                  <p className="font-display text-sm font-bold text-white truncate">
                    {recentResults[0].programName}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-200">
                  {(recentResults[0].winners || []).slice(0, 3).map((w, i) => (
                    <span key={i}>
                      <span className="font-mono text-[#F4C34F] mr-1">
                        #{w.rank || i + 1}
                      </span>
                      {w.participantName} ({w.teamName})
                    </span>
                  ))}
                  <span className="font-mono text-[11px] text-slate-400">
                    {formatRelativeResultTime(recentResults[0].publishedAt)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="live-ribbon-wrapper flex items-center">
                <div className="live-ribbon-track">
                  {[...recentResults, ...recentResults].map((res, idx) => {
                    const topWinner = (res.winners || [])[0];
                    return (
                      <div
                        key={`${res.id}-${idx}`}
                        className="w-[290px] sm:w-[320px] shrink-0 px-5 py-2.5 border-r border-white/10 flex flex-col justify-center gap-0.5"
                      >
                        <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
                          <span className="font-bold text-[#F4C34F]">
                            {formatProgramNumber(res.programCode)}
                          </span>
                          <span>·</span>
                          <span>
                            {formatRelativeResultTime(res.publishedAt)}
                          </span>
                        </div>
                        <p className="font-display text-sm font-bold text-white truncate">
                          {res.programName}
                        </p>
                        {topWinner && (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-slate-200 font-medium truncate">
                              {topWinner.participantName}
                            </span>
                            <span className="font-mono text-[11px] font-bold text-emerald-400 shrink-0">
                              {topWinner.teamName}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
