import { db, collection, getDocs, query, where, getDoc, doc } from './firebase.js';

const urlParams = new URLSearchParams(window.location.search);
let instId = urlParams.get('id') || urlParams.get('instId') || localStorage.getItem('inst_id') || localStorage.getItem('user_inst_id');
const isPreviewMode = urlParams.get('preview') === '1' || instId === 'demo';

let calculatedPointsMap = {};
let teamsMap = {};
let manualOverrides = {};
let currentBackground = 'default1';
let customBackgroundUrl = null;
let metadata = {};
let totalPublishedResults = 0;

let studioState = {
    layout: 'editorial',
    ratio: '4-5',
    scrim: 48,
    title: '',
    tagline: '',
    showRanks: true,
    showCountLine: true,
    exportScale: 2,
};

const SAMPLE_DEMO_TEAMS = {
    house_emerald: 'House Emerald',
    house_sapphire: 'House Sapphire',
    house_amber: 'House Amber',
    house_crimson: 'House Crimson',
};

const SAMPLE_DEMO_POINTS = {
    house_emerald: 184,
    house_sapphire: 162,
    house_amber: 148,
    house_crimson: 121,
};

function applySamplePreview(reason) {
    teamsMap = { ...SAMPLE_DEMO_TEAMS };
    calculatedPointsMap = { ...SAMPLE_DEMO_POINTS };
    totalPublishedResults = 28;

    const madrasaEl = document.getElementById('madrasaNameDisplay');
    const locEl = document.getElementById('locationDisplay');
    const badgeEl = document.getElementById('demoModeBadge');

    if (madrasaEl && (!metadata.madrasaName || isPreviewMode)) {
        madrasaEl.textContent = 'State Cultural Kalolsavam';
    }
    if (locEl && !locEl.textContent) {
        locEl.textContent = 'Kozhikode · Live Preview';
    }
    if (badgeEl) {
        badgeEl.textContent = reason || 'Sample Mode';
        badgeEl.classList.remove('hidden');
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!instId) {
        instId = 'demo';
    }

    const backLink = document.getElementById('posterBackLink');
    if (backLink && instId && instId !== 'demo') {
        backLink.href = `public-results.html?id=${encodeURIComponent(instId)}`;
    }

    loadLocalStates();
    setupControls();
    applyStudioStyleState();

    if (instId === 'demo') {
        applySamplePreview('Sample Preview');
        renderPoster();
        return;
    }

    try {
        await fetchMetadataAndTeams();
        await fetchPublishedResultsAndCalculate();

        if (Object.keys(teamsMap).length === 0 && Object.keys(calculatedPointsMap).length === 0 && isPreviewMode) {
            applySamplePreview('Sample Preview');
        }
        renderPoster();
    } catch (error) {
        console.warn('Could not fetch live poster data, falling back to sample preview if requested:', error);
        if (isPreviewMode) {
            applySamplePreview('Sample Fallback');
            renderPoster();
        } else {
            applySamplePreview('Offline Sample');
            renderPoster();
        }
    }
});

function studioKey(suffix) {
    return `teamPointPoster_${suffix}_${instId || 'demo'}`;
}

function loadLocalStates() {
    try {
        const savedOverrides = localStorage.getItem(studioKey('overrides'));
        if (savedOverrides) manualOverrides = JSON.parse(savedOverrides);

        const savedBg = localStorage.getItem(studioKey('bg'));
        if (savedBg) currentBackground = savedBg;

        const savedCustomBg = localStorage.getItem(studioKey('customBg'));
        if (savedCustomBg) customBackgroundUrl = savedCustomBg;

        const savedStudio = localStorage.getItem(studioKey('studio'));
        if (savedStudio) {
            studioState = { ...studioState, ...JSON.parse(savedStudio) };
        }
    } catch (e) {
        console.warn('Could not restore poster local state:', e);
    }

    applyBackground();
}

function persistStudioState() {
    try {
        localStorage.setItem(studioKey('studio'), JSON.stringify(studioState));
    } catch (_) { }
}

async function fetchMetadataAndTeams() {
    const metadataRef = doc(db, 'institutes', instId, 'metadata', 'dashboard');
    const metaSnap = await getDoc(metadataRef);
    if (metaSnap.exists()) {
        metadata = metaSnap.data();

        document.getElementById('madrasaNameDisplay').textContent = metadata.madrasaName || 'Festival Standings';
        document.getElementById('locationDisplay').textContent = metadata.madrasaLocation || '';

        if (!studioState.title && metadata.eventName) {
            document.getElementById('posterEventName').textContent = metadata.eventName;
        }
        if (!studioState.tagline && metadata.eventTagline) {
            document.getElementById('posterTagline').textContent = metadata.eventTagline;
        }

        const logoEl = document.getElementById('posterLogo');
        let logoSrc = metadata.madrasaLogo;

        try {
            const eventConfigRef = doc(db, 'institutes', instId, 'metadata', 'eventConfig');
            const eventConfigSnap = await getDoc(eventConfigRef);
            if (eventConfigSnap.exists()) {
                const eventConfig = eventConfigSnap.data();
                if (eventConfig.eventLogo) logoSrc = eventConfig.eventLogo;
                if (!studioState.title && eventConfig.eventName) {
                    document.getElementById('posterEventName').textContent = eventConfig.eventName;
                }
                if (!studioState.tagline && eventConfig.eventTagline) {
                    document.getElementById('posterTagline').textContent = eventConfig.eventTagline;
                }
                if (eventConfig.madrasaName) {
                    document.getElementById('madrasaNameDisplay').textContent = eventConfig.madrasaName;
                }
            }
        } catch (e) {
            console.warn('Error fetching eventConfig:', e);
        }

        if (logoSrc) {
            logoEl.src = logoSrc;
            logoEl.style.display = 'block';
        }
    }

    const teamsRef = collection(db, 'institutes', instId, 'teams');
    const teamsSnap = await getDocs(teamsRef);
    teamsSnap.forEach((docSnap) => {
        const data = docSnap.data();
        if (data.name) {
            teamsMap[docSnap.id] = data.name;
        }
    });
}

async function fetchPublishedResultsAndCalculate() {
    const resultsRef = collection(db, 'institutes', instId, 'results');
    const publishedQuery = query(resultsRef, where('status', '==', 'published'));
    const resultsSnap = await getDocs(publishedQuery);

    totalPublishedResults = resultsSnap.size;

    resultsSnap.forEach((docSnap) => {
        const r = docSnap.data();
        if (Array.isArray(r.marksData) && r.marksData.length > 0) {
            r.marksData.forEach((w) => {
                if (w.teamId && w.teamId !== 'teamless' && w.totalPoints > 0) {
                    const pts = Number(w.totalPoints || 0);
                    calculatedPointsMap[w.teamId] = (calculatedPointsMap[w.teamId] || 0) + pts;
                }
            });
        } else if (Array.isArray(r.winners)) {
            r.winners.forEach((w) => {
                if (w.teamId && w.teamId !== 'teamless' && w.marks > 0) {
                    const pts = Number(w.marks || 0);
                    calculatedPointsMap[w.teamId] = (calculatedPointsMap[w.teamId] || 0) + pts;
                }
            });
        }
    });
}

function applyStudioStyleState() {
    const poster = document.getElementById('posterContainer');
    if (!poster) return;

    poster.classList.remove('layout-editorial', 'layout-championship', 'layout-broadcast', 'layout-swiss');
    poster.classList.add(`layout-${studioState.layout}`);

    poster.classList.remove('ratio-4-5', 'ratio-1-1', 'ratio-9-16');
    poster.classList.add(`ratio-${studioState.ratio}`);

    const scrimRatio = Math.max(0, Math.min(85, Number(studioState.scrim) || 0)) / 100;
    poster.style.setProperty('--poster-scrim', scrimRatio.toFixed(2));

    const scrimValueLabel = document.getElementById('scrimValueLabel');
    if (scrimValueLabel) scrimValueLabel.textContent = `${studioState.scrim}%`;

    const titleEl = document.getElementById('posterEventName');
    const taglineEl = document.getElementById('posterTagline');
    if (titleEl && studioState.title.trim()) {
        titleEl.textContent = studioState.title.trim();
    } else if (titleEl && !studioState.title.trim()) {
        titleEl.textContent = metadata?.eventName || 'TEAM POINTS';
    }
    if (taglineEl && studioState.tagline.trim()) {
        taglineEl.textContent = studioState.tagline.trim();
    } else if (taglineEl && !studioState.tagline.trim()) {
        taglineEl.textContent = metadata?.eventTagline || 'CHAMPIONSHIP STANDINGS';
    }
}

function renderPoster() {
    const mainContainer = document.getElementById('posterMain');
    const manualEditContainer = document.getElementById('manualEditContainer');
    mainContainer.innerHTML = '';
    manualEditContainer.innerHTML = '';

    if (studioState.showCountLine) {
        const resultCountEl = document.createElement('div');
        resultCountEl.className = 'result-count-display';
        resultCountEl.textContent = `After ${totalPublishedResults} Declared Events`;
        mainContainer.appendChild(resultCountEl);
    }

    const displayTeams = [];
    const allTeamIds = new Set([...Object.keys(calculatedPointsMap), ...Object.keys(teamsMap)]);

    allTeamIds.forEach((teamId) => {
        const teamName = teamsMap[teamId] || teamId;
        const actualPts = calculatedPointsMap[teamId] || 0;
        const finalPts = manualOverrides[teamId] !== undefined ? Number(manualOverrides[teamId]) : actualPts;
        displayTeams.push({
            id: teamId,
            name: teamName,
            actualPoints: actualPts,
            displayPoints: finalPts,
        });
    });

    if (displayTeams.length === 0) {
        mainContainer.innerHTML = '<div class="loading-state">No teams or published results found.</div>';
        manualEditContainer.innerHTML = '<p class="studio-muted-note">No teams found.</p>';
        return;
    }

    displayTeams.sort((a, b) => b.displayPoints - a.displayPoints);

    displayTeams.forEach((team, index) => {
        const rank = index + 1;
        const rankLabel = `#${String(rank).padStart(2, '0')}`;
        const card = document.createElement('div');
        card.className = 'team-points-card';
        card.setAttribute('data-rank', String(rank));

        const nameSizeCqi = Math.max(3.6, 5.4 - index * 0.35);
        const pointSizeCqi = Math.max(4.8, 6.6 - index * 0.35);
        const nameColor = rank === 1 ? '#FDE68A' : '#FFFFFF';

        const rankSpan = document.createElement('span');
        rankSpan.className = `team-rank${studioState.showRanks ? '' : ' is-hidden'}`;
        rankSpan.textContent = rankLabel;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'team-name';
        nameSpan.style.fontSize = `${nameSizeCqi}cqi`;
        nameSpan.style.color = nameColor;
        nameSpan.textContent = team.name;

        const ptsSpan = document.createElement('span');
        ptsSpan.className = 'points-value';
        ptsSpan.style.fontSize = `${pointSizeCqi}cqi`;
        ptsSpan.textContent = String(team.displayPoints);

        const rowDiv = document.createElement('div');
        rowDiv.className = 'team-row';
        rowDiv.appendChild(rankSpan);
        rowDiv.appendChild(nameSpan);
        rowDiv.appendChild(ptsSpan);
        card.appendChild(rowDiv);
        mainContainer.appendChild(card);

        const controlRow = document.createElement('div');
        controlRow.className = 'manual-team-row';
        const labelSpan = document.createElement('span');
        labelSpan.textContent = `${team.name} (${team.actualPoints})`;
        const inputEl = document.createElement('input');
        inputEl.type = 'number';
        inputEl.id = `manual_pt_${team.id}`;
        inputEl.value = String(team.displayPoints);
        controlRow.appendChild(labelSpan);
        controlRow.appendChild(inputEl);
        manualEditContainer.appendChild(controlRow);
    });

    window.currentDisplayTeams = displayTeams;
}

async function runPosterExport(btnEl) {
    const poster = document.getElementById('posterContainer');
    if (!poster || typeof window.html2canvas !== 'function') return;

    const originalText = btnEl ? btnEl.textContent : '';
    try {
        if (btnEl) {
            btnEl.textContent = 'Exporting...';
            btnEl.disabled = true;
        }
        const canvas = await window.html2canvas(poster, {
            scale: Number(studioState.exportScale) || 2,
            useCORS: true,
            backgroundColor: null,
        });
        const link = document.createElement('a');
        link.download = `Team_Standings_${studioState.layout}_${studioState.ratio}.png`;
        link.href = canvas.toDataURL('image/png', 1.0);
        link.click();
    } catch (error) {
        console.error('Error generating poster image:', error);
    } finally {
        if (btnEl) {
            btnEl.textContent = originalText;
            btnEl.disabled = false;
        }
    }
}

function setupControls() {
    // Layout Preset buttons
    const layoutBtns = document.querySelectorAll('#layoutPresetGroup [data-layout]');
    layoutBtns.forEach((btn) => {
        const active = btn.getAttribute('data-layout') === studioState.layout;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
        btn.addEventListener('click', () => {
            studioState.layout = btn.getAttribute('data-layout') || 'editorial';
            layoutBtns.forEach((b) => {
                const isAct = b === btn;
                b.classList.toggle('active', isAct);
                b.setAttribute('aria-checked', String(isAct));
            });
            persistStudioState();
            applyStudioStyleState();
        });
    });

    // Aspect Ratio buttons
    const ratioBtns = document.querySelectorAll('#aspectRatioGroup [data-ratio]');
    ratioBtns.forEach((btn) => {
        const active = btn.getAttribute('data-ratio') === studioState.ratio;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
        btn.addEventListener('click', () => {
            studioState.ratio = btn.getAttribute('data-ratio') || '4-5';
            ratioBtns.forEach((b) => {
                const isAct = b === btn;
                b.classList.toggle('active', isAct);
                b.setAttribute('aria-checked', String(isAct));
            });
            persistStudioState();
            applyStudioStyleState();
        });
    });

    // Scrim Contrast Slider
    const scrimRange = document.getElementById('scrimRange');
    if (scrimRange) {
        scrimRange.value = String(studioState.scrim);
        scrimRange.addEventListener('input', (e) => {
            studioState.scrim = Number(e.target.value) || 0;
            persistStudioState();
            applyStudioStyleState();
        });
    }

    // Editable Headline & Tagline
    const titleInput = document.getElementById('posterTitleInput');
    const taglineInput = document.getElementById('posterTaglineInput');
    if (titleInput) {
        titleInput.value = studioState.title || '';
        titleInput.addEventListener('input', (e) => {
            studioState.title = e.target.value;
            persistStudioState();
            applyStudioStyleState();
        });
    }
    if (taglineInput) {
        taglineInput.value = studioState.tagline || '';
        taglineInput.addEventListener('input', (e) => {
            studioState.tagline = e.target.value;
            persistStudioState();
            applyStudioStyleState();
        });
    }

    // Toggles
    const toggleShowRanks = document.getElementById('toggleShowRanks');
    const toggleShowCountLine = document.getElementById('toggleShowCountLine');
    if (toggleShowRanks) {
        toggleShowRanks.checked = Boolean(studioState.showRanks);
        toggleShowRanks.addEventListener('change', (e) => {
            studioState.showRanks = Boolean(e.target.checked);
            persistStudioState();
            renderPoster();
        });
    }
    if (toggleShowCountLine) {
        toggleShowCountLine.checked = Boolean(studioState.showCountLine);
        toggleShowCountLine.addEventListener('change', (e) => {
            studioState.showCountLine = Boolean(e.target.checked);
            persistStudioState();
            renderPoster();
        });
    }

    // Background thumbs
    const thumbs = document.querySelectorAll('.bg-thumb');
    if (currentBackground && !currentBackground.startsWith('custom')) {
        const activeThumb = document.querySelector(`.bg-thumb[data-bg="${currentBackground}"]`);
        if (activeThumb) activeThumb.classList.add('active');
    }

    thumbs.forEach((thumb) => {
        thumb.addEventListener('click', (e) => {
            const btn = e.currentTarget;
            thumbs.forEach((t) => t.classList.remove('active'));
            btn.classList.add('active');

            const bgId = btn.getAttribute('data-bg');
            currentBackground = bgId;
            try { localStorage.setItem(studioKey('bg'), bgId); } catch (_) { }
            applyBackground();
        });
    });

    // Custom upload
    const customBgUpload = document.getElementById('customBgUpload');
    const clearCustomBgBtn = document.getElementById('clearCustomBgBtn');

    if (customBgUpload) {
        customBgUpload.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (event) => {
                const base64Str = event.target.result;
                customBackgroundUrl = base64Str;
                currentBackground = 'custom';
                try {
                    localStorage.setItem(studioKey('customBg'), base64Str);
                    localStorage.setItem(studioKey('bg'), 'custom');
                } catch (_) { }
                thumbs.forEach((t) => t.classList.remove('active'));
                applyBackground();
            };
            reader.readAsDataURL(file);
        });
    }

    if (clearCustomBgBtn) {
        clearCustomBgBtn.addEventListener('click', () => {
            customBackgroundUrl = null;
            try {
                localStorage.removeItem(studioKey('customBg'));
                localStorage.setItem(studioKey('bg'), 'default1');
            } catch (_) { }
            currentBackground = 'default1';
            thumbs.forEach((t) => t.classList.remove('active'));
            const first = document.querySelector('.bg-thumb[data-bg="default1"]');
            if (first) first.classList.add('active');
            applyBackground();
        });
    }

    // Manual overrides save & reset
    document.getElementById('saveManualPointsBtn')?.addEventListener('click', () => {
        if (!window.currentDisplayTeams) return;
        const newOverrides = {};
        window.currentDisplayTeams.forEach((team) => {
            const input = document.getElementById(`manual_pt_${team.id}`);
            if (input) {
                const val = parseFloat(input.value);
                if (!isNaN(val) && val !== team.actualPoints) {
                    newOverrides[team.id] = val;
                }
            }
        });
        manualOverrides = newOverrides;
        try { localStorage.setItem(studioKey('overrides'), JSON.stringify(manualOverrides)); } catch (_) { }
        renderPoster();
    });

    document.getElementById('resetManualPointsBtn')?.addEventListener('click', () => {
        manualOverrides = {};
        try { localStorage.removeItem(studioKey('overrides')); } catch (_) { }
        renderPoster();
    });

    // Export & Print
    const scaleSelect = document.getElementById('exportScaleSelect');
    if (scaleSelect) {
        scaleSelect.value = String(studioState.exportScale || 2);
        scaleSelect.addEventListener('change', (e) => {
            studioState.exportScale = Number(e.target.value) || 2;
            persistStudioState();
        });
    }

    const downloadBtn = document.getElementById('downloadImageBtn');
    const topDownloadBtn = document.getElementById('topDownloadBtn');
    const printBtn = document.getElementById('printPosterBtn');

    downloadBtn?.addEventListener('click', () => runPosterExport(downloadBtn));
    topDownloadBtn?.addEventListener('click', () => runPosterExport(topDownloadBtn));
    printBtn?.addEventListener('click', () => window.print());
}

function applyBackground() {
    const poster = document.getElementById('posterContainer');
    const clearBtn = document.getElementById('clearCustomBgBtn');
    if (!poster) return;

    if (currentBackground === 'custom' && customBackgroundUrl) {
        poster.style.backgroundImage = `url('${customBackgroundUrl}')`;
        if (clearBtn) clearBtn.style.display = 'block';
        return;
    }

    if (clearBtn) clearBtn.style.display = 'none';
    const backgrounds = {
        default1: "url('../assets/tema-poster/team1.jfif')",
        default2: "url('../assets/tema-poster/team2.jfif')",
        default3: "url('../assets/tema-poster/team3.jfif')",
        default4: "url('../assets/tema-poster/team4.jfif')",
        bg1: "url('../assets/poster-backgrounds/bg1.jpg')",
        bg2: "url('../assets/poster-backgrounds/bg2.jpg')",
        bg3: "url('../assets/poster-backgrounds/bg3.jpg')",
        bg4: "url('../assets/poster-backgrounds/bg4.jpg')",
    };
    poster.style.backgroundImage = backgrounds[currentBackground] || backgrounds.default1;
}
