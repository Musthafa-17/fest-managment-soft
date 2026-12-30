import { db, computeDenseRanking, getCachedCategories, getNormalizedCategoryFilterOptions, resolveProgramScoringType } from './firebase.js';
import { uiIcon } from './icon-registry.js';
import {
    collection, doc, getDoc, getDocs, onSnapshot, setDoc, query, where
} from "https://www.gstatic.com/firebasejs/12.10.0/firebase-firestore.js";
import { normalizeClasses } from './categories.js';

// ─────────────────────────────────────────────
// Module State
// ─────────────────────────────────────────────
let allCategories = [];
let allTeams = [];
let studentLookupMap = new Map(); // studentId -> studentDetails
let unsubscribeResults = null;
let computedScorers = []; // List of all students with points accumulated

let filters = {
    search: '',
    categoryId: '',
    teamId: '',
    gender: '',
    stage: '',
    status: ''
};

const AWARD_ELIGIBILITY_OPTIONS = [
    { id: 'all', label: 'All Contestants (Boys & Girls)' },
    { id: 'boys', label: 'Boys Only' },
    { id: 'girls', label: 'Girls Only' },
    { id: 'stage', label: 'Stage Only (All)' },
    { id: 'off_stage', label: 'Off-Stage Only (All)' },
    { id: 'boys_stage', label: 'Boys · Stage Only' },
    { id: 'boys_off_stage', label: 'Boys · Off-Stage Only' },
    { id: 'girls_stage', label: 'Girls · Stage Only' },
    { id: 'girls_off_stage', label: 'Girls · Off-Stage Only' }
];

const DEFAULT_AWARD_SETTINGS = {
    starEnabled: true,
    starTitle: 'Star of the Fest',
    starEligibility: 'boys_stage',
    starSubtitle: '',
    penEnabled: true,
    penTitle: 'Pen of the Fest',
    penEligibility: 'off_stage',
    penSubtitle: ''
};

let awardSettings = { ...DEFAULT_AWARD_SETTINGS };

function sanitizeAwardSettings(raw = {}) {
    const validIds = new Set(AWARD_ELIGIBILITY_OPTIONS.map(o => o.id));
    const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
    return {
        starEnabled: typeof raw.starEnabled === 'boolean' ? raw.starEnabled : true,
        starTitle: clean(raw.starTitle, 80) || DEFAULT_AWARD_SETTINGS.starTitle,
        starEligibility: validIds.has(raw.starEligibility) ? raw.starEligibility : DEFAULT_AWARD_SETTINGS.starEligibility,
        starSubtitle: clean(raw.starSubtitle, 120),
        penEnabled: typeof raw.penEnabled === 'boolean' ? raw.penEnabled : true,
        penTitle: clean(raw.penTitle, 80) || DEFAULT_AWARD_SETTINGS.penTitle,
        penEligibility: validIds.has(raw.penEligibility) ? raw.penEligibility : DEFAULT_AWARD_SETTINGS.penEligibility,
        penSubtitle: clean(raw.penSubtitle, 120)
    };
}

// ─────────────────────────────────────────────
// Init View
// ─────────────────────────────────────────────
export async function initTopScorersView(container, topActions) {
    if (!window.currentInstituteId) {
        container.innerHTML = '<div class="empty-state"><h3>Access Denied</h3><p>Please log in again.</p></div>';
        return;
    }

    if (unsubscribeResults) {
        unsubscribeResults();
        unsubscribeResults = null;
    }

    window.currentViewCleanup = () => {
        if (unsubscribeResults) {
            unsubscribeResults();
            unsubscribeResults = null;
        }
    };

    allCategories = [];
    allTeams = [];
    studentLookupMap.clear();
    computedScorers = [];
    filters = {
        search: '',
        categoryId: '',
        teamId: '',
        gender: '',
        stage: '',
        status: ''
    };

    topActions.innerHTML = `
        <button class="btn btn-primary" id="btnCustomizeAwards" style="font-weight:600; display:inline-flex; align-items:center; gap:0.35rem;">${uiIcon('sliders', { size: 15 })} Customize Awards</button>
        <button class="btn btn-secondary" id="btnBackToResults" style="font-weight:600; display:inline-flex; align-items:center; gap:0.35rem;">${uiIcon('chevronLeft', { size: 15 })} Back to Results</button>
    `;
    document.getElementById('btnBackToResults')?.addEventListener('click', () => window.navigateTo('results'));
    document.getElementById('btnCustomizeAwards')?.addEventListener('click', () => openAwardCustomizeModal());

    // Load Filters Options
    await loadStaticData();

    // Render Scaffolding
    let catOptions = '<option value="">All Categories</option>';
    const normCats = getNormalizedCategoryFilterOptions(allCategories);
    normCats.forEach(fc => {
        catOptions += `<option value="${fc.rawIds.join(',')}">${window.escapeHTML(fc.label)}</option>`;
    });

    let teamOptions = '<option value="">All Teams</option>';
    allTeams.forEach(t => {
        teamOptions += `<option value="${t.id}">${window.escapeHTML(t.name)}</option>`;
    });

    container.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:1.25rem; width:100%;">
            
            <!-- Filters Toolbar -->
            <div class="top-scorers-filter-toolbar">
                <div class="filter-item ts-search-wrapper">
                    <input type="text" id="tsSearchInput" class="form-input filter-input" placeholder="Search by chest or name..." />
                </div>
                <div class="filter-item ts-cat-wrapper">
                    <select id="tsCatFilter" class="form-input filter-select">${catOptions}</select>
                </div>
                <div class="filter-item ts-gender-wrapper">
                    <select id="tsGenderFilter" class="form-input filter-select">
                        <option value="">All Genders</option>
                        <option value="Boys">Boys</option>
                        <option value="Girls">Girls</option>
                        <option value="Mixed">Mixed</option>
                    </select>
                </div>
                <div class="filter-item ts-stage-wrapper">
                    <select id="tsStageFilter" class="form-input filter-select">
                        <option value="">All Stages</option>
                        <option value="Stage">Stage Only</option>
                        <option value="Off Stage">Off Stage Only</option>
                    </select>
                </div>
                <div class="filter-item ts-status-wrapper">
                    <select id="tsTeamFilter" class="form-input filter-select">${teamOptions}</select>
                    <select id="tsStatusFilter" class="form-input filter-select" style="display:none;">
                        <option value="">All Statuses</option>
                    </select>
                </div>
            </div>

            <!-- Summary Cards Grid -->
            <div class="grid" style="grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap:1rem; margin:0;">
                
                <!-- Card 1: Custom Award 1 (default: Star of the Fest) -->
                <div class="card" id="cardVocalWrap" style="padding:1.25rem; border-color:#c7d2fe; background:linear-gradient(135deg, #f5f3ff 0%, #ffffff 100%); display:flex; flex-direction:column; gap:0.4rem; position:relative; overflow:hidden;">
                    <span style="position:absolute; right:0.75rem; top:0.75rem; opacity:0.22; color:#4338ca;">${uiIcon('mic', { size: 30 })}</span>
                    <div id="cardVocalTitle" style="font-size:0.72rem; font-weight:700; color:#4338ca; text-transform:uppercase; letter-spacing:0.05em; display:flex; align-items:center; gap:0.35rem;">${uiIcon('trophy', { size: 14 })} ${window.escapeHTML(awardSettings.starTitle)}</div>
                    <div id="cardVocalSubtitle" style="font-size:0.68rem; color:#6366f1; font-weight:600;"></div>
                    <div id="cardVocalBody" style="margin-top:0.25rem;">
                        <span style="color:#64748b; font-size:0.85rem; font-style:italic;">No points recorded yet.</span>
                    </div>
                </div>

                <!-- Card 2: Custom Award 2 (default: Pen of the Fest) -->
                <div class="card" id="cardPenWrap" style="padding:1.25rem; border-color:#fed7aa; background:linear-gradient(135deg, #fff7ed 0%, #ffffff 100%); display:flex; flex-direction:column; gap:0.4rem; position:relative; overflow:hidden;">
                    <span style="position:absolute; right:0.75rem; top:0.75rem; opacity:0.22; color:#c2410c;">${uiIcon('edit', { size: 30 })}</span>
                    <div id="cardPenTitle" style="font-size:0.72rem; font-weight:700; color:#c2410c; text-transform:uppercase; letter-spacing:0.05em; display:flex; align-items:center; gap:0.35rem;">${uiIcon('trophy', { size: 14 })} ${window.escapeHTML(awardSettings.penTitle)}</div>
                    <div id="cardPenSubtitle" style="font-size:0.68rem; color:#ea580c; font-weight:600;"></div>
                    <div id="cardPenBody" style="margin-top:0.25rem;">
                        <span style="color:#64748b; font-size:0.85rem; font-style:italic;">No points recorded yet.</span>
                    </div>
                </div>

                <!-- Card 3: Total Participants -->
                <div class="card" style="padding:1.25rem; border-color:#cbd5e1; display:flex; flex-direction:column; gap:0.2rem; justify-content:center;">
                    <div style="font-size:0.72rem; font-weight:700; color:#475569; text-transform:uppercase; letter-spacing:0.05em; display:flex; align-items:center; gap:0.35rem;">${uiIcon('users', { size: 14 })} Total Participants</div>
                    <h2 class="tabular-nums" style="font-size:2rem; font-weight:850; margin:0.25rem 0 0 0; color:#1e293b;" id="cardTotalPart">0</h2>
                    <span style="font-size:0.7rem; color:#64748b; font-weight:600;">Scoring individual contestants</span>
                </div>

                <!-- Card 4: Highest Score -->
                <div class="card" style="padding:1.25rem; border-color:#cbd5e1; display:flex; flex-direction:column; gap:0.2rem; justify-content:center;">
                    <div style="font-size:0.72rem; font-weight:700; color:#475569; text-transform:uppercase; letter-spacing:0.05em; display:flex; align-items:center; gap:0.35rem;">${uiIcon('star', { size: 14 })} Highest Score</div>
                    <h2 class="tabular-nums" style="font-size:2rem; font-weight:850; margin:0.25rem 0 0 0; color:#1e293b;" id="cardHighScore">0 pts</h2>
                    <span style="font-size:0.7rem; color:#64748b; font-weight:600;">Contestant record score</span>
                </div>
            </div>

            <!-- Standings Table Card -->
            <div class="card" style="padding:1.25rem; border-color:#cbd5e1; width:100%; box-shadow:0 1px 3px rgba(0,0,0,0.05); min-height:0; display:flex; flex-direction:column;">
                <h3 style="font-size:1.05rem; font-weight:800; color:#0f172a; margin-top:0; margin-bottom:1rem; display:flex; align-items:center; gap:0.5rem;">
                    ${uiIcon('trophy', { size: 22, frame: true })} Contenders Rankings
                </h3>
                <div style="overflow-x:auto; background:#fff; border:1px solid #e2e8f0; border-radius:12px; width:100%;" id="tsTableContainer">
                    <!-- Table dynamically loaded -->
                </div>
            </div>
        </div>
    `;

    // Hook filters event listeners
    document.getElementById('tsSearchInput').oninput = (e) => {
        filters.search = e.target.value;
        renderContendersList();
    };

    document.getElementById('tsCatFilter').onchange = (e) => {
        filters.categoryId = e.target.value;
        renderContendersList();
    };

    document.getElementById('tsTeamFilter').onchange = (e) => {
        filters.teamId = e.target.value;
        renderContendersList();
    };

    document.getElementById('tsGenderFilter').onchange = (e) => {
        filters.gender = e.target.value;
        renderContendersList();
    };

    document.getElementById('tsStageFilter').onchange = (e) => {
        filters.stage = e.target.value;
        renderContendersList();
    };

    const statusFilter = document.getElementById('tsStatusFilter');
    if (statusFilter) {
        statusFilter.onchange = (e) => {
            filters.status = e.target.value;
            renderContendersList();
        };
    }

    // Subscribe to results live update
    subscribeResultsLive();
}

// ─────────────────────────────────────────────
// Load Static Filter Details
// ─────────────────────────────────────────────
async function loadStaticData() {
    const instId = window.currentInstituteId;
    try {
        // Categories
        allCategories = await getCachedCategories();

        // Teams
        const teamSnap = await getDocs(collection(db, "institutes", instId, "teams"));
        allTeams = teamSnap.docs.map(d => ({ id: d.id, name: d.data().name }));

        const teamMap = new Map();
        allTeams.forEach(t => teamMap.set(String(t.id), t.name));

        // Students lookup mapping cache
        const stuSnap = await getDocs(collection(db, "institutes", instId, "students"));
        stuSnap.forEach(d => {
            const data = d.data();
            const resolvedTeamName = data.teamId && teamMap.has(String(data.teamId))
                  ? teamMap.get(String(data.teamId))
                : (data.teamName && data.teamName !== '—' && data.teamName !== 'undefined' && data.teamName !== 'null' ? data.teamName : 'No Team');
            studentLookupMap.set(d.id, {
                studentId: d.id,
                studentName: data.name || '—',
                chestNumber: data.chestNumber || '—',
                gender: data.gender || 'Mixed',
                teamId: data.teamId || '',
                teamName: resolvedTeamName,
                categoryId: data.categoryId || '',
                categoryName: data.categoryName || 'General'
            });
        });

        // Saved Custom Award Settings
        try {
            const awardSnap = await getDoc(doc(db, "institutes", instId, "metadata", "awardSettings"));
            awardSettings = awardSnap.exists()
                ? sanitizeAwardSettings(awardSnap.data())
                : { ...DEFAULT_AWARD_SETTINGS };
        } catch (_) {
            awardSettings = { ...DEFAULT_AWARD_SETTINGS };
        }

    } catch (e) {
        console.error("Static data load failure in Top Scorers:", e);
    }
}

// ─────────────────────────────────────────────
// Real-time Results Listener
// ─────────────────────────────────────────────
function subscribeResultsLive() {
    const instId = window.currentInstituteId;
    const resultsRef = collection(db, "institutes", instId, "results");

    // The `status == 'published'` filter must live in the QUERY, not just in the
    // client-side filter below: Firestore rules are not filters, and the results
    // rule only allows reading published documents for non-admins.
    const publishedRef = query(resultsRef, where("status", "==", "published"));

    unsubscribeResults = onSnapshot(publishedRef, (snapshot) => {
        const publishedResults = snapshot.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(r => r.status === 'published');

        recalculateScorers(publishedResults);
    });
}

// ─────────────────────────────────────────────
// Aggregation & Dynamic Calculations
// ─────────────────────────────────────────────
function recalculateScorers(publishedResults) {
    const scorersMap = new Map(); // studentId -> computedContenderObj

    publishedResults.forEach(r => {
        const classType = resolveProgramScoringType(r);
        // Enforce strict scoring isolation rules: ONLY count individual and generalIndividual programs
        if (classType !== 'individual' && classType !== 'generalIndividual') return;

        const isStage = r.programLocation === 'Stage';
        const marksList = Array.isArray(r.marksData) ? r.marksData : [];

        marksList.forEach(item => {
            // Must have studentId and scored points
            const stuId = item.studentId;
            if (!stuId) return;

            const pts = item.totalPoints || 0;
            if (pts <= 0) return;

            // Load student profile details
            let stu = studentLookupMap.get(stuId);
            if (!stu) {
                // Double Fallback for legacy registration maps
                const matchedTeam = allTeams.find(t => String(t.id) === String(item.teamId || ''));
                const resolvedTeamName = item.teamId && matchedTeam
                    ? matchedTeam.name
                    : (item.teamName && item.teamName !== '—' && item.teamName !== 'undefined' && item.teamName !== 'null' ? item.teamName : 'No Team');
                stu = {
                    studentId: stuId,
                    studentName: item.studentName || '—',
                    chestNumber: item.chestNumber || '—',
                    gender: item.gender || r.genderCategory || 'Mixed',
                    teamId: item.teamId || '',
                    teamName: resolvedTeamName,
                    categoryId: r.categoryId || '',
                    categoryName: r.categoryName || 'General'
                };
            } else {
                if (stu.teamId) {
                    const matchedTeam = allTeams.find(t => String(t.id) === String(stu.teamId));
                    if (matchedTeam) stu.teamName = matchedTeam.name;
                }
                if (!stu.teamName || stu.teamName === '—' || stu.teamName === 'undefined' || stu.teamName === 'null') {
                    stu.teamName = 'No Team';
                }
            }

            // Resolve chestNumber with live student document as Single Source of Truth
            const mappedStudent = studentLookupMap.get(stuId);
            let chestNumber = (mappedStudent && mappedStudent.chestNumber && mappedStudent.chestNumber !== '—') 
                ? mappedStudent.chestNumber 
                : (stu.chestNumber || item.chestNumber || '—');
            
            if (chestNumber === 'undefined' || chestNumber === 'null') chestNumber = '—';
            stu.chestNumber = chestNumber;

            if (!scorersMap.has(stuId)) {
                scorersMap.set(stuId, {
                    ...stu,
                    stagePoints: 0,
                    offStagePoints: 0,
                    generalPoints: 0,
                    totalPoints: 0
                });
            }

            const contender = scorersMap.get(stuId);
            contender.totalPoints += pts;
            
            if (classType === 'generalIndividual') {
                contender.generalPoints += pts;
            } else if (isStage) {
                contender.stagePoints += pts;
            } else {
                contender.offStagePoints += pts;
            }
        });
    });

    computedScorers = [...scorersMap.values()];

    // Trigger render main grid
    renderContendersList();
}

// ─────────────────────────────────────────────
// Gender Normalization Helper
// ─────────────────────────────────────────────
function normalizeGender(g) {
    if (!g) return '';
    const str = String(g).trim().toLowerCase();
    if (str === 'boys' || str === 'boy' || str === 'male' || str === 'm') return 'boys';
    if (str === 'girls' || str === 'girl' || str === 'female' || str === 'f') return 'girls';
    if (str === 'mixed' || str === 'general' || str === 'common') return 'mixed';
    return str;
}

// ─────────────────────────────────────────────
// Summary Cards & Ties Handling (Fully Customizable)
// ─────────────────────────────────────────────
function scoreForEligibility(contender, eligibility) {
    const g = normalizeGender(contender.gender);
    if (eligibility.startsWith('boys') && g !== 'boys') return -1;
    if (eligibility.startsWith('girls') && g !== 'girls') return -1;
    if (eligibility.endsWith('off_stage')) return contender.offStagePoints || 0;
    if (eligibility.endsWith('stage')) return contender.stagePoints || 0;
    return contender.totalPoints || 0;
}

function getEligibilityLabel(eligibility) {
    const found = AWARD_ELIGIBILITY_OPTIONS.find(o => o.id === eligibility);
    return found ? found.label : 'All Contestants';
}

function renderCustomAwardCard({ wrapEl, titleEl, subtitleEl, bodyEl, enabled, title, subtitle, eligibility, scorers, accentColor, chipBg, chipBorder }) {
    if (!bodyEl) return;
    if (wrapEl) wrapEl.style.display = enabled ? 'flex' : 'none';
    if (!enabled) return;
    if (titleEl) titleEl.innerHTML = `${uiIcon('trophy', { size: 14 })} ${window.escapeHTML(title)}`;
    if (subtitleEl) subtitleEl.textContent = subtitle || getEligibilityLabel(eligibility);

    let maxPts = 0;
    const eligibleList = [];
    scorers.forEach(x => {
        const pts = scoreForEligibility(x, eligibility);
        if (pts > 0) {
            eligibleList.push({ ...x, _awardPts: pts });
            if (pts > maxPts) maxPts = pts;
        }
    });

    if (maxPts > 0) {
        const winners = eligibleList.filter(x => x._awardPts === maxPts);
        bodyEl.innerHTML = winners.map(w => `
            <div style="display:flex; flex-direction:column; border-bottom:1px solid #f1f5f9; padding-bottom:0.4rem; margin-bottom:0.4rem;">
                <span style="font-weight:800; font-size:1.15rem; color:#1e1b4b;">${window.escapeHTML(w.studentName)}</span>
                <div style="font-size:0.75rem; color:${accentColor}; font-weight:700; margin-top:0.1rem; display:flex; gap:0.5rem;">
                    <span>#${window.escapeHTML(w.chestNumber)}</span>
                    <span>·</span>
                    <span>${window.escapeHTML(w.teamName)}</span>
                    <span style="margin-left:auto; background:${chipBg}; padding:0.05rem 0.4rem; border-radius:4px; border:1px solid ${chipBorder};">${w._awardPts} pts</span>
                </div>
            </div>
        `).join('');
    } else {
        bodyEl.innerHTML = `<span style="color:#64748b; font-size:0.85rem; font-style:italic;">No qualifying ${window.escapeHTML(getEligibilityLabel(eligibility))} points recorded.</span>`;
    }
}

function openAwardCustomizeModal() {
    document.getElementById('awardCustomizeModal')?.remove();
    const buildOptions = (selected) => AWARD_ELIGIBILITY_OPTIONS.map(o =>
        `<option value="${o.id}" ${o.id === selected ? 'selected' : ''}>${window.escapeHTML(o.label)}</option>`
    ).join('');

    const modal = document.createElement('div');
    modal.id = 'awardCustomizeModal';
    modal.style.cssText = 'position:fixed; inset:0; z-index:9999; background:rgba(15,23,42,0.58); display:flex; align-items:center; justify-content:center; padding:1rem;';
    modal.innerHTML = `
        <div class="card" style="width:100%; max-width:560px; max-height:92vh; overflow-y:auto; padding:1.35rem; background:var(--color-surface, #fff); border-radius:16px; display:flex; flex-direction:column; gap:1rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
                <div>
                    <h3 style="margin:0; font-size:1.05rem; font-weight:800;">Customize Star &amp; Pen Awards</h3>
                    <p style="margin:0.2rem 0 0; font-size:0.78rem; color:#64748b;">Rename awards, toggle visibility, and choose Boys Only, Girls Only, All, Stage, Off-Stage, or combinations.</p>
                </div>
                <button type="button" class="btn btn-secondary" id="awardModalClose" style="padding:0.35rem 0.65rem;">✕</button>
            </div>

            <div style="display:grid; grid-template-columns:1fr; gap:0.85rem;">
                <div style="border:1px solid #c7d2fe; border-radius:12px; padding:0.9rem; display:flex; flex-direction:column; gap:0.55rem;">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <strong style="font-size:0.82rem; color:#4338ca;">Award 1</strong>
                        <label style="display:inline-flex; align-items:center; gap:0.35rem; font-size:0.78rem; font-weight:600; cursor:pointer;">
                            <input type="checkbox" id="awStarEnabled" ${awardSettings.starEnabled ? 'checked' : ''} /> Enabled
                        </label>
                    </div>
                    <input type="text" id="awStarTitle" class="form-input" maxlength="80" placeholder="Award name (e.g. Star of the Fest)" value="${window.escapeHTML(awardSettings.starTitle)}" />
                    <select id="awStarEligibility" class="form-input">${buildOptions(awardSettings.starEligibility)}</select>
                    <input type="text" id="awStarSubtitle" class="form-input" maxlength="120" placeholder="Optional subtitle / note" value="${window.escapeHTML(awardSettings.starSubtitle)}" />
                </div>

                <div style="border:1px solid #fed7aa; border-radius:12px; padding:0.9rem; display:flex; flex-direction:column; gap:0.55rem;">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <strong style="font-size:0.82rem; color:#c2410c;">Award 2</strong>
                        <label style="display:inline-flex; align-items:center; gap:0.35rem; font-size:0.78rem; font-weight:600; cursor:pointer;">
                            <input type="checkbox" id="awPenEnabled" ${awardSettings.penEnabled ? 'checked' : ''} /> Enabled
                        </label>
                    </div>
                    <input type="text" id="awPenTitle" class="form-input" maxlength="80" placeholder="Award name (e.g. Pen of the Fest)" value="${window.escapeHTML(awardSettings.penTitle)}" />
                    <select id="awPenEligibility" class="form-input">${buildOptions(awardSettings.penEligibility)}</select>
                    <input type="text" id="awPenSubtitle" class="form-input" maxlength="120" placeholder="Optional subtitle / note" value="${window.escapeHTML(awardSettings.penSubtitle)}" />
                </div>
            </div>

            <div id="awardModalStatus" style="font-size:0.78rem; font-weight:600; min-height:1rem; color:#0f766e;"></div>

            <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
                <button type="button" class="btn btn-secondary" id="awardModalCancel">Cancel</button>
                <button type="button" class="btn btn-primary" id="awardModalSave">Save Awards</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => modal.remove();
    modal.querySelector('#awardModalClose')?.addEventListener('click', closeModal);
    modal.querySelector('#awardModalCancel')?.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

    modal.querySelector('#awardModalSave')?.addEventListener('click', async () => {
        const statusEl = modal.querySelector('#awardModalStatus');
        const saveBtn = modal.querySelector('#awardModalSave');
        const next = sanitizeAwardSettings({
            starEnabled: Boolean(modal.querySelector('#awStarEnabled')?.checked),
            starTitle: modal.querySelector('#awStarTitle')?.value,
            starEligibility: modal.querySelector('#awStarEligibility')?.value,
            starSubtitle: modal.querySelector('#awStarSubtitle')?.value,
            penEnabled: Boolean(modal.querySelector('#awPenEnabled')?.checked),
            penTitle: modal.querySelector('#awPenTitle')?.value,
            penEligibility: modal.querySelector('#awPenEligibility')?.value,
            penSubtitle: modal.querySelector('#awPenSubtitle')?.value
        });
        if (saveBtn) saveBtn.disabled = true;
        if (statusEl) { statusEl.style.color = '#64748b'; statusEl.textContent = 'Saving...'; }
        try {
            await setDoc(doc(db, "institutes", window.currentInstituteId, "metadata", "awardSettings"), {
                ...next,
                updatedAt: new Date().toISOString()
            }, { merge: true });
            awardSettings = next;
            calculateFestContenders(computedScorers);
            renderContendersList();
            closeModal();
        } catch (err) {
            if (statusEl) {
                statusEl.style.color = '#dc2626';
                statusEl.textContent = err?.message || 'Could not save award settings.';
            }
            if (saveBtn) saveBtn.disabled = false;
        }
    });
}

function calculateFestContenders(scorers = computedScorers) {
    const cardVocal = document.getElementById('cardVocalBody');
    const cardPen = document.getElementById('cardPenBody');
    const cardTotalPart = document.getElementById('cardTotalPart');
    const cardHighScore = document.getElementById('cardHighScore');

    if (!cardVocal || !cardPen) return;

    // 1. Total Scoring Participants Count
    const scoringCount = scorers.filter(x => x.totalPoints > 0).length;
    if (cardTotalPart) cardTotalPart.textContent = scoringCount;

    // 2. Highest Score
    let highScore = 0;
    scorers.forEach(x => {
        if (x.totalPoints > highScore) highScore = x.totalPoints;
    });
    if (cardHighScore) cardHighScore.textContent = `${highScore} pts`;

    // 3. Award 1 (Customizable, default Star of the Fest)
    renderCustomAwardCard({
        wrapEl: document.getElementById('cardVocalWrap'),
        titleEl: document.getElementById('cardVocalTitle'),
        subtitleEl: document.getElementById('cardVocalSubtitle'),
        bodyEl: cardVocal,
        enabled: awardSettings.starEnabled,
        title: awardSettings.starTitle,
        subtitle: awardSettings.starSubtitle,
        eligibility: awardSettings.starEligibility,
        scorers,
        accentColor: '#4338ca',
        chipBg: '#eff6ff',
        chipBorder: '#bfdbfe'
    });

    // 4. Award 2 (Customizable, default Pen of the Fest)
    renderCustomAwardCard({
        wrapEl: document.getElementById('cardPenWrap'),
        titleEl: document.getElementById('cardPenTitle'),
        subtitleEl: document.getElementById('cardPenSubtitle'),
        bodyEl: cardPen,
        enabled: awardSettings.penEnabled,
        title: awardSettings.penTitle,
        subtitle: awardSettings.penSubtitle,
        eligibility: awardSettings.penEligibility,
        scorers,
        accentColor: '#c2410c',
        chipBg: '#fff7ed',
        chipBorder: '#ffedd5'
    });
}

// ─────────────────────────────────────────────
// Dynamic Rendering and Filtering
// ─────────────────────────────────────────────
function renderContendersList() {
    const container = document.getElementById('tsTableContainer');
    if (!container) return;

    // Apply active Search and Select filters in specified order:
    // 1. Search -> 2. Category -> 3. Gender -> 4. Stage -> 5. Team
    let filtered = computedScorers.filter(c => {
        // 1. Search
        if (filters.search) {
            const query = filters.search.trim().toLowerCase();
            const chest = (c.chestNumber || '').toLowerCase();
            const name = (c.studentName || '').toLowerCase();
            if (!chest.includes(query) && !name.includes(query)) return false;
        }

        // 2. Category
        if (filters.categoryId) {
            const acceptedIds = filters.categoryId.split(',');
            if (!acceptedIds.includes(String(c.categoryId))) return false;
        }

        // 3. Gender
        if (filters.gender) {
            const targetGender = normalizeGender(filters.gender);
            const contestantGender = normalizeGender(c.gender);
            if (contestantGender !== targetGender) return false;
        }

        // 4. Stage
        if (filters.stage === 'Stage' && c.stagePoints <= 0) return false;
        if (filters.stage === 'Off Stage' && c.offStagePoints <= 0) return false;

        // 5. Team
        if (filters.teamId && c.teamId !== filters.teamId) return false;

        return true;
    });

    // Dynamically update card statistics for active filtered contenders
    calculateFestContenders(filtered);

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="padding:3rem 1.25rem;">
                <div class="empty-state-icon">${uiIcon('trophy', { size: 32, frame: true })}</div>
                <h3>No top scorers available yet.</h3>
                <p style="color:#64748b;">Try adjusting filters or publishing results.</p>
            </div>
        `;
        return;
    }

    // Sort list by active stage or total points
    filtered.sort((a, b) => {
        if (filters.stage === 'Stage') {
            return b.stagePoints - a.stagePoints;
        } else if (filters.stage === 'Off Stage') {
            return b.offStagePoints - a.offStagePoints;
        } else {
            return b.totalPoints - a.totalPoints;
        }
    });

    // Compute active standard competition ranks handling ties
    computeDenseRanking(filtered, item => {
        return filters.stage === 'Stage' ? item.stagePoints 
             : (filters.stage === 'Off Stage' ? item.offStagePoints : item.totalPoints);
    }, 'rank');

    container.innerHTML = `
        <table style="width:100%; border-collapse:collapse; min-width:700px; font-size:0.82rem; color:#1e293b;">
            <thead>
                <tr style="background:#f8fafc; border-bottom:2px solid #cbd5e1; text-align:left;">
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:80px; text-align:center;">Rank</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:90px; text-align:center;">Chest No</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700;">Student Name</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:90px;">Gender</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:150px;">Team Name</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:120px;">Category</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:130px; text-align:center;">Points Breakdown</th>
                    <th style="padding:0.5rem 0.75rem; color:#475569; font-weight:700; width:100px; text-align:center;">Total Points</th>
                </tr>
            </thead>
            <tbody>
                ${filtered.map(c => {
                    let rankHTML = `<span class="tabular-nums">#${c.rank}</span>`;
                    if (c.rank === 1) rankHTML = '<span class="badge tabular-nums" style="background:rgba(245,158,11,0.16); color:#b45309; border:1px solid rgba(245,158,11,0.35);">#1 Gold</span>';
                    else if (c.rank === 2) rankHTML = '<span class="badge tabular-nums" style="background:rgba(100,116,139,0.14); color:#475569; border:1px solid rgba(100,116,139,0.3);">#2 Silver</span>';
                    else if (c.rank === 3) rankHTML = '<span class="badge tabular-nums" style="background:rgba(217,119,6,0.14); color:#9a3412; border:1px solid rgba(217,119,6,0.3);">#3 Bronze</span>';

                    const displayedPoints = filters.stage === 'Stage' ? c.stagePoints 
                                         : (filters.stage === 'Off Stage' ? c.offStagePoints : c.totalPoints);

                    let displayChest = c.chestNumber || '—';
                    if (displayChest === 'undefined' || displayChest === 'null') displayChest = '—';

                    return `
                        <tr style="border-bottom:1px solid #e2e8f0; hover:background:#f8fafc;">
                            <td style="padding:0.5rem 0.75rem; text-align:center; font-weight:800; color:#475569;">${rankHTML}</td>
                            <td style="padding:0.5rem 0.75rem; text-align:center; font-weight:800; color:#0f172a;">${window.escapeHTML(displayChest)}</td>
                            <td style="padding:0.5rem 0.75rem; font-weight:700; color:#1e293b;">${window.escapeHTML(c.studentName)}</td>
                            <td style="padding:0.5rem 0.75rem; color:#475569; font-weight:600;">${window.escapeHTML(c.gender)}</td>
                            <td style="padding:0.5rem 0.75rem; color:#475569; font-weight:600;">${window.escapeHTML(c.teamName)}</td>
                            <td style="padding:0.5rem 0.75rem; color:#64748b;">${window.escapeHTML(c.categoryName)}</td>
                            <td style="padding:0.5rem 0.75rem; text-align:center; color:#64748b;">
                                <div style="display:flex; flex-direction:column; gap:0.05rem; font-size:0.72rem;">
                                    <span>Stage: <strong>${c.stagePoints}</strong></span>
                                    <span>Off-stage: <strong>${c.offStagePoints}</strong></span>
                                    <span>Gen Indi: <strong>${c.generalPoints}</strong></span>
                                </div>
                            </td>
                            <td style="padding:0.5rem 0.75rem; text-align:center; font-weight:850; color:#4338ca; font-size:0.9rem;">
                                ${displayedPoints} pts
                            </td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
    `;
}
