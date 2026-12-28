import { db, createLogger } from './firebase.js';
const log = createLogger('live-display');
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/12.10.0/firebase-firestore.js";

// ─────────────────────────────────────────────
// STATE & CONFIGURATION
// ─────────────────────────────────────────────
function resolveInstituteId() {
    const urlParams = new URLSearchParams(window.location.search);
    const id = urlParams.get('id') || urlParams.get('instId');
    if (id) {
        try {
            localStorage.setItem('currentInstituteId', id);
            localStorage.setItem('melad_institute_id', id);
        } catch (_) { }
        return id;
    }
    return localStorage.getItem('currentInstituteId') ||
        localStorage.getItem('melad_institute_id') ||
        sessionStorage.getItem('currentInstituteId') ||
        sessionStorage.getItem('melad_institute_id');
}

const instId = resolveInstituteId();

let dashboardData = null;
let eventConfig = null;

let leaderboardData = [];
let categoryPerformanceData = [];
let latestPublishedResults = [];
let previousTeamPoints = {};
let teamColorMap = {};

let slidesList = [];
let currentSlideIndex = 0;
let rotatorTimer = null;
let isPaused = false;

const ROTATION_DURATION = 8500;

const TEAM_COLORS_PALETTE = [
    '#F4C34F', // Champagne Gold
    '#3B82F6', // Royal Blue
    '#10B981', // Emerald
    '#A855F7', // Amethyst
    '#EC4899', // Magenta
    '#06B6D4', // Cyan
    '#F97316', // Amber Orange
    '#F43F5E', // Crimson Rose
    '#14B8A6', // Teal
    '#84CC16'  // Lime
];

const SVG_ICONS = {
    trophy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path><path d="M4 22h16"></path><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"></path><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"></path><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"></path></svg>`,
    crown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"></path></svg>`,
    bars: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>`
};

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────
function escapeHTML(str) {
    if (!str && str !== 0) return '';
    const div = document.createElement('div');
    div.textContent = String(str);
    return div.innerHTML;
}

function sanitizeImageSrc(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('data:image/')) {
        return trimmed;
    }
    if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
        return trimmed;
    }
    return null;
}

function formatTimeAMPM(timestamp) {
    const date = timestamp ? new Date(timestamp) : new Date();
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
}

function formatTimeAgo(timestamp) {
    if (!timestamp) return 'Just now';
    const diffMs = Date.now() - timestamp;
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return formatTimeAMPM(timestamp);
}

function assignTeamColors() {
    const teamNames = new Set();
    leaderboardData.forEach(t => { if (t.name) teamNames.add(t.name); });
    categoryPerformanceData.forEach(cat => {
        if (Array.isArray(cat.teams)) {
            cat.teams.forEach(t => { if (t.name) teamNames.add(t.name); });
        }
    });

    const sortedNames = Array.from(teamNames).sort();
    sortedNames.forEach((name, idx) => {
        if (!teamColorMap[name]) {
            teamColorMap[name] = TEAM_COLORS_PALETTE[idx % TEAM_COLORS_PALETTE.length];
        }
    });
}

function animateValue(element, start, end, duration = 550, suffix = "") {
    if (!element) return;
    if (isNaN(start)) start = 0;
    if (isNaN(end)) end = 0;
    if (start === end) {
        element.textContent = `${end}${suffix}`;
        return;
    }

    const startTime = performance.now();
    function update(currentTime) {
        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const ease = 1 - Math.pow(1 - progress, 3);
        const currentVal = Math.round(start + (end - start) * ease);
        element.textContent = `${currentVal}${suffix}`;
        if (progress < 1) {
            requestAnimationFrame(update);
        } else {
            element.textContent = `${end}${suffix}`;
        }
    }
    requestAnimationFrame(update);
}

// ─────────────────────────────────────────────
// HEADER UPDATE
// ─────────────────────────────────────────────
function updateHeader() {
    const title = eventConfig?.eventName || eventConfig?.madrasaName || "FESTIVAL CHAMPIONSHIP";
    const titleEl = document.getElementById('liveMeeladName');
    if (titleEl) titleEl.textContent = title.toUpperCase();

    const logoImg = document.getElementById('headerLogoImg');
    const logoFallback = document.getElementById('headerLogoFallback');
    let cachedPlatformLogo = null;
    try {
        cachedPlatformLogo = localStorage.getItem('fest_platform_logo_v1');
    } catch (_) { }
    const displayLogo = sanitizeImageSrc(eventConfig?.eventLogo) || sanitizeImageSrc(cachedPlatformLogo);

    if (logoImg && logoFallback) {
        if (displayLogo) {
            logoImg.src = displayLogo;
            logoImg.style.display = 'block';
            logoFallback.style.display = 'none';
        } else {
            logoImg.style.display = 'none';
            logoFallback.style.display = 'block';
        }
    }

    const totalProgCount = dashboardData?.programsCount || 0;
    const completedCount = dashboardData?.publicPublishedResultsCount || 0;
    const pendingCount = dashboardData?.publicPendingProgramsCount !== undefined
        ? dashboardData.publicPendingProgramsCount
        : Math.max(0, totalProgCount - completedCount);
    const progressPct = dashboardData?.publicOverallProgressPct !== undefined
        ? dashboardData.publicOverallProgressPct
        : (totalProgCount > 0 ? Math.round((completedCount / totalProgCount) * 100) : 0);

    const statCompleted = document.getElementById('statCompletedProg');
    const statProgress = document.getElementById('statProgressPct');
    const statPending = document.getElementById('statPendingProg');
    const statLastUpdated = document.getElementById('statLastUpdated');

    if (statCompleted) {
        statCompleted.textContent = `${completedCount} / ${totalProgCount}`;
    }
    if (statProgress) {
        const oldPct = parseInt((statProgress.textContent || '0').replace('%', ''), 10) || 0;
        animateValue(statProgress, oldPct, progressPct, 500, '%');
    }
    if (statPending) {
        const oldPending = parseInt(statPending.textContent || '0', 10) || 0;
        animateValue(statPending, oldPending, pendingCount, 500, '');
    }
    if (statLastUpdated) {
        const lastUpdatedDate = dashboardData?.lastUpdated?.seconds
            ? new Date(dashboardData.lastUpdated.seconds * 1000)
            : new Date();
        statLastUpdated.textContent = formatTimeAMPM(lastUpdatedDate);
    }
}

// ─────────────────────────────────────────────
// SCREEN 1: TEAM CHAMPIONSHIP (PODIUM + REST)
// ─────────────────────────────────────────────
function renderTeamChampionship() {
    const grid = document.getElementById('teamChampionshipGrid');
    if (!grid) return;

    assignTeamColors();

    if (!leaderboardData || leaderboardData.length === 0) {
        grid.innerHTML = `
            <div class="live-empty-state">
                <div class="live-empty-title">No Team Standings Yet</div>
                <p class="live-empty-sub">Published competition scores will project live on this screen.</p>
            </div>
        `;
        return;
    }

    const maxPoints = Math.max(...leaderboardData.map(t => Number(t.points) || 0), 1);
    const leaderPoints = Number(leaderboardData[0]?.points) || 0;
    const usePodium = leaderboardData.length >= 3;
    let html = '';

    const buildPointId = (name, idx) => `team-pts-${idx}-${String(name || '').replace(/[^a-zA-Z0-9]/g, '_')}`;

    if (usePodium) {
        const podiumOrder = [
            { data: leaderboardData[1], place: 2, label: '2nd Place' },
            { data: leaderboardData[0], place: 1, label: 'Champion Lead' },
            { data: leaderboardData[2], place: 3, label: '3rd Place' }
        ];

        html += `<div class="podium-grid">`;
        podiumOrder.forEach(({ data: t, place, label }) => {
            const pts = Number(t.points) || 0;
            const pct = pts > 0 ? Math.min(Math.round((pts / maxPoints) * 100), 100) : 0;
            const color = teamColorMap[t.name] || TEAM_COLORS_PALETTE[place - 1];
            const gap = leaderPoints - pts;
            const pointId = buildPointId(t.name, place - 1);

            html += `
                <article class="podium-card podium-place-${place}" style="--team-color: ${color};">
                    <div class="podium-top-row">
                        <span class="podium-rank-num">${label}</span>
                        ${place === 1
                            ? `<span class="podium-crown" aria-hidden="true">${SVG_ICONS.crown}</span>`
                            : `<span class="podium-gap">${gap > 0 ? `-${gap} pts` : 'TIED'}</span>`
                        }
                    </div>
                    <div class="podium-team-block">
                        <div class="podium-team-dot"></div>
                        <div class="podium-team-name">${escapeHTML(t.name)}</div>
                    </div>
                    <div>
                        <div class="podium-score-row">
                            <span class="podium-points-num" id="${pointId}">${pts}</span>
                            <span class="podium-points-unit">Points</span>
                        </div>
                        <div class="team-bar-track">
                            <div class="team-bar-fill" style="width: ${pct}%; background: ${color};"></div>
                        </div>
                    </div>
                </article>
            `;
        });
        html += `</div>`;
    }

    const restRows = usePodium ? leaderboardData.slice(3, 8) : leaderboardData;
    if (restRows.length > 0) {
        html += `<div class="standings-rest-list">`;
        restRows.forEach((t, offset) => {
            const idx = usePodium ? offset + 3 : offset;
            const rank = idx + 1;
            const pts = Number(t.points) || 0;
            const pct = pts > 0 ? Math.min(Math.round((pts / maxPoints) * 100), 100) : 0;
            const color = teamColorMap[t.name] || TEAM_COLORS_PALETTE[idx % TEAM_COLORS_PALETTE.length];
            const gap = leaderPoints - pts;
            const pointId = buildPointId(t.name, idx);

            html += `
                <div class="team-card-row rank-${rank}">
                    <div class="team-card-left">
                        <span class="team-rank-badge">#${String(rank).padStart(2, '0')}</span>
                        <span class="team-color-pip" style="background: ${color};"></span>
                        <span class="team-name-text">${escapeHTML(t.name)}</span>
                    </div>
                    <div class="team-card-center">
                        <div class="team-bar-track">
                            <div class="team-bar-fill" style="width: ${pct}%; background: ${color};"></div>
                        </div>
                    </div>
                    <div class="team-card-right">
                        <span class="team-gap-inline">${gap > 0 ? `-${gap}` : 'LEAD'}</span>
                        <span class="team-points-num" id="${pointId}">${pts}</span>
                        <span class="team-points-unit">pts</span>
                    </div>
                </div>
            `;
        });
        html += `</div>`;
    }

    grid.innerHTML = html;

    leaderboardData.slice(0, 8).forEach((t, idx) => {
        const prev = previousTeamPoints[t.name] || 0;
        const pts = Number(t.points) || 0;
        const el = document.getElementById(buildPointId(t.name, idx));
        if (el) animateValue(el, prev, pts, 550, '');
        previousTeamPoints[t.name] = pts;
    });
}

// ─────────────────────────────────────────────
// SCREEN 2: CATEGORY LEADERS
// ─────────────────────────────────────────────
function renderCategoryLeaders(catName) {
    const container = document.getElementById('categoryLeadersContainer');
    if (!container) return;

    const catData = categoryPerformanceData.find(c => c.categoryName === catName);
    if (!catData || !catData.teams || catData.teams.length === 0) {
        container.innerHTML = `
            <div class="live-empty-state">
                <div class="live-empty-title">No Results for ${escapeHTML(catName)}</div>
                <p class="live-empty-sub">Standings will appear once results are released.</p>
            </div>
        `;
        return;
    }

    const first = catData.teams[0] || null;
    const second = catData.teams[1] || null;
    const third = catData.teams[2] || null;
    const leaderPts = Number(first?.points) || 0;
    let html = '';

    if (first) {
        const firstColor = teamColorMap[first.name] || '#F4C34F';
        const leadMargin = second ? leaderPts - (Number(second.points) || 0) : 0;
        html += `
            <div class="cat-leader-hero-card">
                <div class="cat-hero-badge" aria-hidden="true">${SVG_ICONS.crown}</div>
                <div class="cat-hero-info">
                    <div class="cat-hero-rank-label">Category Leader${leadMargin > 0 ? ` · +${leadMargin} pts ahead` : ''}</div>
                    <div class="cat-hero-team-name">${escapeHTML(first.name)}</div>
                    <div class="cat-hero-bar-wrap">
                        <div class="team-bar-track">
                            <div class="team-bar-fill" style="width: ${first.pct || 0}%; background: ${firstColor};"></div>
                        </div>
                    </div>
                </div>
                <div class="cat-hero-points-wrap">
                    <div class="cat-hero-points-num">${leaderPts}</div>
                    <div class="cat-hero-points-unit">Points</div>
                </div>
            </div>
        `;
    }

    if (second || third) {
        html += `<div class="cat-runners-grid">`;
        const runners = [
            { data: second, rankClass: 'runner-2', num: '#02', label: 'Runner-Up' },
            { data: third, rankClass: 'runner-3', num: '#03', label: 'Third Place' }
        ];
        runners.forEach(({ data: r, rankClass, num, label }) => {
            if (!r) return;
            const pts = Number(r.points) || 0;
            const gap = leaderPts - pts;
            html += `
                <div class="cat-runner-card ${rankClass}">
                    <div class="cat-runner-left">
                        <div class="cat-runner-rank-num">${num}</div>
                        <div class="cat-runner-title-group">
                            <span class="cat-runner-rank-label">${label}</span>
                            <span class="cat-runner-team-name">${escapeHTML(r.name)}</span>
                        </div>
                    </div>
                    <div class="cat-runner-score-block">
                        <div class="cat-runner-points">${pts}</div>
                        <div class="cat-runner-gap">${gap > 0 ? `-${gap} pts behind` : 'Tied for 1st'}</div>
                    </div>
                </div>
            `;
        });
        html += `</div>`;
    }

    container.innerHTML = html;
}

// ─────────────────────────────────────────────
// SCREEN 3: CATEGORY COMPARISON
// ─────────────────────────────────────────────
function renderCategoryComparison(catName) {
    const container = document.getElementById('categoryComparisonContainer');
    if (!container) return;

    const catData = categoryPerformanceData.find(c => c.categoryName === catName);
    if (!catData || !catData.teams || catData.teams.length === 0) {
        container.innerHTML = `
            <div class="live-empty-state" style="grid-column: 1 / -1;">
                <div class="live-empty-title">No Comparison Data for ${escapeHTML(catName)}</div>
                <p class="live-empty-sub">Head-to-head bars update automatically as marks publish.</p>
            </div>
        `;
        return;
    }

    const leaderPts = Math.max(...catData.teams.map(t => Number(t.points) || 0), 0);

    container.innerHTML = catData.teams.map((t, idx) => {
        const pts = Number(t.points) || 0;
        const gap = leaderPts - pts;
        const isLeader = t.rank === 1 && pts > 0;
        const color = teamColorMap[t.name] || TEAM_COLORS_PALETTE[idx % TEAM_COLORS_PALETTE.length];

        return `
            <div class="cat-comp-card ${isLeader ? 'is-leader' : ''}">
                <div class="cat-comp-top">
                    <div class="cat-comp-team-info">
                        <span class="cat-comp-rank-badge">#${String(t.rank || idx + 1).padStart(2, '0')}</span>
                        <span class="cat-comp-team-name">${escapeHTML(t.name)}</span>
                    </div>
                    <div class="cat-comp-score-right">
                        <span class="cat-comp-gap">${isLeader ? 'LEAD' : (gap > 0 ? `-${gap}` : '—')}</span>
                        <span class="cat-comp-points-num">${pts}</span>
                    </div>
                </div>
                <div class="cat-comp-bar-track">
                    <div class="cat-comp-bar-fill" style="width: ${t.pct || 0}%; background: ${color};"></div>
                </div>
            </div>
        `;
    }).join('');
}

// ─────────────────────────────────────────────
// LATEST PUBLISHED RESULTS MARQUEE
// ─────────────────────────────────────────────
function renderLatestPublishedResultsGrid() {
    const track = document.getElementById('ribbonTrack');
    const wrapper = document.getElementById('ribbonWrapper');
    if (!track) return;

    if (!latestPublishedResults || latestPublishedResults.length === 0) {
        if (wrapper) wrapper.classList.add('is-empty');
        track.style.animation = 'none';
        track.innerHTML = `
            <div class="latest-result-empty">
                Waiting for published competition results...
            </div>
        `;
        return;
    }

    if (wrapper) wrapper.classList.remove('is-empty');

    const items = latestPublishedResults.slice(0, 10);
    const renderCard = (item) => {
        const progCode = item.programCode ? `P-${item.programCode}` : 'RESULT';
        const progName = item.programName || 'Competition';
        const catName = item.categoryName || '';
        const winnerName = item.winnerName || 'Winner';
        const winningTeam = item.winningTeam || '';
        const timeAgoText = formatTimeAgo(item.publishedAt);

        return `
            <div class="ribbon-card">
                <div class="ribbon-card-top">
                    <span class="ribbon-prog-num">${escapeHTML(progCode)}</span>
                    ${catName ? `<span class="ribbon-sep">·</span><span>${escapeHTML(catName)}</span>` : ''}
                    <span class="ribbon-sep">·</span>
                    <span>${escapeHTML(timeAgoText)}</span>
                </div>
                <div class="ribbon-prog-name" title="${escapeHTML(progName)}">${escapeHTML(progName)}</div>
                <div class="ribbon-winner-row">
                    <span class="ribbon-winner-name">${escapeHTML(winnerName)}</span>
                    ${winningTeam ? `<span class="ribbon-team-label">${escapeHTML(winningTeam)}</span>` : ''}
                </div>
            </div>
        `;
    };

    const cardsHTML = items.map(renderCard).join('');
    track.style.animation = '';
    track.innerHTML = cardsHTML + cardsHTML;
}

// ─────────────────────────────────────────────
// SLIDE ROTATION ENGINE & CONTROLS
// ─────────────────────────────────────────────
function buildSlidesSequence() {
    slidesList = [
        {
            type: 'championship',
            title: 'Team Championship',
            icon: SVG_ICONS.trophy,
            categoryName: null
        }
    ];

    if (categoryPerformanceData.length > 0) {
        categoryPerformanceData.forEach(cat => {
            slidesList.push({
                type: 'catLeaders',
                title: 'Category Leaders',
                icon: SVG_ICONS.crown,
                categoryName: cat.categoryName
            });
        });

        categoryPerformanceData.forEach(cat => {
            slidesList.push({
                type: 'catComparison',
                title: 'Category Comparison',
                icon: SVG_ICONS.bars,
                categoryName: cat.categoryName
            });
        });
    }

    if (currentSlideIndex >= slidesList.length) {
        currentSlideIndex = 0;
    }
}

function updateSlideCounter() {
    const counter = document.getElementById('slideCounter');
    if (!counter) return;
    const total = Math.max(slidesList.length, 1);
    const current = String(currentSlideIndex + 1).padStart(2, '0');
    counter.textContent = `${current} / ${String(total).padStart(2, '0')}`;
}

function displayCurrentSlide() {
    if (slidesList.length === 0) buildSlidesSequence();
    const slide = slidesList[currentSlideIndex];
    if (!slide) return;

    const screenTeam = document.getElementById('screenTeamChampionship');
    const screenLeaders = document.getElementById('screenCategoryLeaders');
    const screenComp = document.getElementById('screenCategoryComparison');

    const viewIcon = document.getElementById('viewIcon');
    const viewTitle = document.getElementById('viewTitle');
    const viewCatSep = document.getElementById('viewCategorySep');
    const viewCatBadge = document.getElementById('viewCategoryBadge');

    if (viewIcon) viewIcon.innerHTML = slide.icon;
    if (viewTitle) viewTitle.textContent = slide.title;

    if (slide.categoryName && viewCatBadge) {
        viewCatBadge.textContent = slide.categoryName;
        viewCatBadge.style.display = 'inline';
        if (viewCatSep) viewCatSep.style.display = 'inline';
    } else if (viewCatBadge) {
        viewCatBadge.style.display = 'none';
        if (viewCatSep) viewCatSep.style.display = 'none';
    }

    [screenTeam, screenLeaders, screenComp].forEach(s => {
        if (s) s.classList.remove('active');
    });

    if (slide.type === 'championship') {
        renderTeamChampionship();
        if (screenTeam) screenTeam.classList.add('active');
    } else if (slide.type === 'catLeaders') {
        renderCategoryLeaders(slide.categoryName);
        if (screenLeaders) screenLeaders.classList.add('active');
    } else if (slide.type === 'catComparison') {
        renderCategoryComparison(slide.categoryName);
        if (screenComp) screenComp.classList.add('active');
    }

    updateSlideCounter();
    resetProgressAnimation();
}

function resetProgressAnimation() {
    const fill = document.getElementById('rotatorProgressFill');
    if (!fill) return;
    fill.style.transition = 'none';
    fill.style.width = isPaused ? '100%' : '0%';
    if (isPaused) return;
    void fill.offsetWidth;
    fill.style.transition = `width ${ROTATION_DURATION}ms linear`;
    fill.style.width = '100%';
}

function startRotationInterval() {
    if (rotatorTimer) clearInterval(rotatorTimer);
    if (isPaused) return;
    rotatorTimer = setInterval(() => {
        if (slidesList.length > 1) {
            currentSlideIndex = (currentSlideIndex + 1) % slidesList.length;
            displayCurrentSlide();
        }
    }, ROTATION_DURATION);
}

function goToSlideDelta(delta) {
    if (slidesList.length === 0) return;
    currentSlideIndex = (currentSlideIndex + delta + slidesList.length) % slidesList.length;
    displayCurrentSlide();
    startRotationInterval();
}

function togglePause() {
    isPaused = !isPaused;
    const btn = document.getElementById('btnTogglePause');
    const iconPause = document.getElementById('iconPause');
    const iconPlay = document.getElementById('iconPlay');
    if (btn) {
        btn.setAttribute('aria-pressed', String(isPaused));
        btn.setAttribute('aria-label', isPaused ? 'Resume slide rotation' : 'Pause slide rotation');
    }
    if (iconPause) iconPause.style.display = isPaused ? 'none' : 'block';
    if (iconPlay) iconPlay.style.display = isPaused ? 'block' : 'none';

    if (isPaused) {
        if (rotatorTimer) clearInterval(rotatorTimer);
        resetProgressAnimation();
    } else {
        resetProgressAnimation();
        startRotationInterval();
    }
}

function initSlideControls() {
    document.getElementById('btnPrevSlide')?.addEventListener('click', () => goToSlideDelta(-1));
    document.getElementById('btnNextSlide')?.addEventListener('click', () => goToSlideDelta(1));
    document.getElementById('btnTogglePause')?.addEventListener('click', togglePause);
    document.getElementById('btnFullscreenToggle')?.addEventListener('click', toggleFullscreen);

    document.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if (e.key === 'ArrowRight') goToSlideDelta(1);
        else if (e.key === 'ArrowLeft') goToSlideDelta(-1);
        else if (e.key === ' ') {
            e.preventDefault();
            togglePause();
        } else if (e.key === 'f' || e.key === 'F') {
            toggleFullscreen();
        }
    });
}

// ─────────────────────────────────────────────
// REALTIME LISTENERS
// ─────────────────────────────────────────────
async function initLiveDisplayEngine() {
    updateHeader();

    if (!instId) {
        const viewIcon = document.getElementById('viewIcon');
        if (viewIcon) viewIcon.innerHTML = SVG_ICONS.trophy;
        const wrapper = document.getElementById('ribbonWrapper');
        if (wrapper) wrapper.classList.add('is-empty');
        const grid = document.getElementById('teamChampionshipGrid');
        if (grid) {
            grid.innerHTML = `
                <div class="live-empty-state">
                    <div class="live-empty-title">No Championship Selected</div>
                    <p class="live-empty-sub">Open Live Display from the Admin Dashboard or append <strong>?id=INSTITUTE_ID</strong> to the URL.</p>
                </div>
            `;
        }
        buildSlidesSequence();
        updateSlideCounter();
        return;
    }

    const configRef = doc(db, "institutes", instId, "metadata", "eventConfig");
    onSnapshot(configRef, (snap) => {
        eventConfig = snap.exists() ? snap.data() : null;
        updateHeader();
    }, err => console.warn("Event config snapshot error:", err));

    const dashMetaRef = doc(db, "institutes", instId, "metadata", "dashboard");
    onSnapshot(dashMetaRef, (snap) => {
        if (snap.exists()) {
            const data = snap.data();
            dashboardData = data;
            leaderboardData = data.publicLeaderboard || [];
            categoryPerformanceData = data.publicCategoryPerformance || [];
            latestPublishedResults = data.publicLatestPublishedResults || [];
        } else {
            dashboardData = null;
            leaderboardData = [];
            categoryPerformanceData = [];
            latestPublishedResults = [];
        }

        assignTeamColors();
        buildSlidesSequence();
        updateHeader();
        updateSlideCounter();
        renderLatestPublishedResultsGrid();

        const slide = slidesList[currentSlideIndex];
        if (slide) {
            if (slide.type === 'championship') renderTeamChampionship();
            else if (slide.type === 'catLeaders') renderCategoryLeaders(slide.categoryName);
            else if (slide.type === 'catComparison') renderCategoryComparison(slide.categoryName);
        }
    }, err => console.warn("Dashboard metadata snapshot error:", err));

    buildSlidesSequence();
    displayCurrentSlide();
    startRotationInterval();
}

// ─────────────────────────────────────────────
// FULLSCREEN & PWA
// ─────────────────────────────────────────────
function isFullscreenActive() {
    return !!(
        document.fullscreenElement ||
        document.webkitFullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement
    );
}

function toggleFullscreen() {
    if (isFullscreenActive()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
        if (exit) exit.call(document).catch(() => {});
    } else {
        const el = document.documentElement;
        const enter = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
        if (enter) enter.call(el).catch(() => {});
    }
}

function updateFullscreenButtonIcon() {
    const active = isFullscreenActive();
    const enterIcon = document.getElementById('iconFsEnter');
    const exitIcon = document.getElementById('iconFsExit');
    if (enterIcon) enterIcon.style.display = active ? 'none' : 'block';
    if (exitIcon) exitIcon.style.display = active ? 'block' : 'none';
}

function initFullscreenHandler() {
    ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']
        .forEach(evt => document.addEventListener(evt, updateFullscreenButtonIcon));
    updateFullscreenButtonIcon();
}

let deferredInstallPrompt = null;

function registerLiveServiceWorker() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('../sw-live.js', { scope: '../' })
            .then(reg => log.debug('[PWA SW] Registered sw-live.js with scope:', reg.scope))
            .catch(err => console.warn('[PWA SW] Registration failed:', err));
    }
}

function initPwaInstallHandler() {
    const btnInstall = document.getElementById('btnInstallPwa');
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) {
        if (btnInstall) btnInstall.style.display = 'none';
        return;
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        if (btnInstall) btnInstall.style.display = 'inline-flex';
    });

    btnInstall?.addEventListener('click', () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.then(() => {
            deferredInstallPrompt = null;
            btnInstall.style.display = 'none';
        });
    });

    window.addEventListener('appinstalled', () => {
        if (btnInstall) btnInstall.style.display = 'none';
    });
}

async function requestWakeLock() {
    if ('wakeLock' in navigator) {
        try {
            await navigator.wakeLock.request('screen');
        } catch (_) { }
    }
}

function initPwaFeatures() {
    registerLiveServiceWorker();
    initPwaInstallHandler();
    requestWakeLock();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') requestWakeLock();
    });
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
        screen.orientation.lock('landscape').catch(() => {});
    }
}

document.addEventListener('DOMContentLoaded', () => {
    initSlideControls();
    initLiveDisplayEngine();
    initFullscreenHandler();
    initPwaFeatures();
});
