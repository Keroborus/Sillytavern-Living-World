/**
 * Living World — the workspace.
 *
 * Laid out like Dossier and Lorekeeper: a top bar (Back on the left), a left column of sections and a main
 * column with a crumb, a title and an explanation. Colours come from Yggdrasil's --lrt-* variables, falling
 * back to SillyTavern's theme.
 *
 * Two ways to show it:
 *   - full:  full-screen, over the chat (like Dossier and Lorekeeper);
 *   - float: "pulled out" — a smaller window beside the chat that stays open while you play. Drag it by its
 *            top bar, resize it from the corner; it remembers where it was. On a phone it becomes a bottom sheet.
 */

import {
    LOG, TIERS, SEVERITIES, TIER_LABEL, TIER_ICON, TIER_BRIEF, SEVERITY_BRIEF, DEFAULT_SURFACE,
    ctx, settings, saveSettings, isGenerating, getProgress, stopGenerating, isOverdue, getBookCfg, getState, saveState, hasChat, esc, cap, describeKind,
    castList, cardTags, activeTagProfile, storyNow, presentNames, sceneState, loadPool, startEvent, advance, liveCount, pull,
    saveEventToBook, readBookSettings, writeBookSettings, buildInjection, updateInjection, commit,
    editEvent, writeEventToBook, bookRef, approvePending, dropPending, rerollPending, recordHistory, resolveHistoryBook,
    worldNames, joinWorld, leaveWorld, deleteWorld, suggestWorldName, applyTimeSkip, describeHours, worldTurn,
} from './core.js';
import { showWorldEditor, world_names } from '../../../world-info.js';
import { focusPeople, recurringLines } from './lore.js';
import { currentMeters, describeMeter, tension, normMeter } from './meters.js';

const icon = (name, extra = '') => `<i class="fa-solid ${name} ${extra}" aria-hidden="true"></i>`;
const stageText = ev => (ev.stage === 'developing' ? ev.text.developing : ev.stage === 'resolved' ? ev.text.resolved : ev.text.breaking);
const isPhone = () => window.matchMedia?.('(max-width: 760px)').matches;

const FOCUS = {
    cast: ['fa-people-group', 'The cast', 'Build it around the cast, ideally people who aren\'t in the scene'],
    place: ['fa-location-dot', 'This place', 'Set it near where the scene is (Tracker location)'],
    time: ['fa-clock', 'Right now', 'Tie it to the story\'s time of day, season and weather'],
    scene: ['fa-door-open', 'Reaches the scene', 'Something the characters present hear of or are touched by now; it starts as a story hook'],
    persona: ['fa-house-chimney-user', "Persona's people", "Build it around your persona's own family and circle"],
};

const SECTIONS = [
    { id: 'now', icon: 'fa-bolt', label: 'Happening now', explain: 'What is going on off-screen right now, and anything waiting for your OK.' },
    { id: 'start', icon: 'fa-dice-d20', label: 'Start an event', explain: 'Roll an event by kind, build one around the story, or skip time ahead.' },
    { id: 'mood', icon: 'fa-gauge-high', label: 'World mood', explain: 'The meters events push up and down. A tense world brings more World, Rumor and dangerous events.' },
    { id: 'follow', icon: 'fa-link', label: 'Follow-ups', explain: 'Events queued to follow ones that have ended.' },
    { id: 'lasting', icon: 'fa-feather-pointed', label: 'Lasting history', explain: 'Big events that ended, ready to be written into a lorebook so the story remembers them.' },
    { id: 'people', icon: 'fa-user-group', label: 'Recurring characters', explain: 'People from your lorebooks who have turned up in this world\'s events.' },
    { id: 'past', icon: 'fa-clock-rotate-left', label: 'Recently', explain: 'Events that have run their course.' },
    { head: 'Setup' },
    { id: 'context', icon: 'fa-location-dot', label: 'Story and cast', explain: 'What Living World knows about the scene, the cast, and when to hold events back.' },
    { id: 'shared', icon: 'fa-globe', label: 'Shared world', explain: 'Let several chats share one world: the same mood, history and recurring characters.' },
    { id: 'books', icon: 'fa-book', label: 'Event books', explain: 'The lorebooks this chat draws events from, and their Living World settings.' },
    { id: 'prompt', icon: 'fa-terminal', label: 'What the model sees', explain: 'The exact text Living World adds to the prompt right now.' },
];

const ui = {
    root: null,
    editingId: null,
    book: null,          // the event book open in the Event books pane
    bookDraft: null,     // its settings while being edited
    pendingRender: false,
    focus: { cast: false, place: false, time: false, scene: false, persona: false, person: '', idea: '' },
    people: { people: [], persona: [], allGroups: [] },
};

// ───────────────────────────── open / close / modes ─────────────────────────────

export async function openWorkspace(section = null, { mode = null, book = null } = {}) {
    if (section) settings.ui.section = section;
    if (mode) settings.ui.mode = mode;
    if (book) { ui.book = book; ui.bookDraft = null; settings.ui.section = 'books'; }
    saveSettings();
    if (!ui.root) build();
    ui.root.hidden = false;
    applyMode();
    if (hasChat()) {
        await loadPool().catch(() => {});
        ui.people = await focusPeople(getBookCfg()).catch(() => ({ people: [], persona: [], allGroups: [] }));
    }
    if (ui.book && !ui.bookDraft) ui.bookDraft = await readBookSettings(ui.book).catch(() => null);
    render();
}

export function closeWorkspace() {
    if (!ui.root) return;
    ui.root.hidden = true;
    ui.editingId = null;
}

export const isOpen = () => !!ui.root && !ui.root.hidden;

/** Called when anything changes; waits if you are typing in the workspace. */
export function refreshWorkspace() {
    if (!isOpen()) return;
    const a = document.activeElement;
    if (ui.editingId || (a && ui.root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) { ui.pendingRender = true; return; }
    render();
}

function applyMode() {
    const r = ui.root;
    const float = settings.ui.mode === 'float';
    r.classList.toggle('is-float', float);
    r.classList.toggle('is-full', !float);
    if (float && !isPhone()) {
        const w = Math.max(340, Math.min(window.innerWidth - 20, Number(settings.ui.w) || 440));
        const h = Math.max(320, Math.min(window.innerHeight - 20, Number(settings.ui.h) || 620));
        const x = Number.isFinite(settings.ui.x) ? settings.ui.x : window.innerWidth - w - 24;
        const y = Number.isFinite(settings.ui.y) ? settings.ui.y : 72;
        Object.assign(r.style, { width: `${w}px`, height: `${h}px`, left: `${Math.max(0, Math.min(window.innerWidth - 120, x))}px`, top: `${Math.max(0, Math.min(window.innerHeight - 60, y))}px` });
    } else {
        Object.assign(r.style, { width: '', height: '', left: '', top: '' });
    }
}

function build() {
    const r = document.createElement('div');
    r.className = 'lw-ws';
    r.hidden = true;
    r.setAttribute('role', 'dialog');
    r.setAttribute('aria-label', 'Living World');
    document.body.append(r);
    ui.root = r;
    r.addEventListener('click', e => { onClick(e, r).catch(err => { console.error(LOG, err); toastr.error(String(err.message ?? err), 'Living World'); }); });
    r.addEventListener('change', onChange);
    r.addEventListener('focusout', () => setTimeout(() => { if (ui.pendingRender && !r.contains(document.activeElement)) { ui.pendingRender = false; render(); } }, 0));
    r.addEventListener('keydown', e => { if (e.key === 'Escape' && settings.ui.mode !== 'float') { e.stopPropagation(); closeWorkspace(); } });
    // dragging the pulled-out window by its top bar
    r.addEventListener('pointerdown', e => {
        if (settings.ui.mode !== 'float' || isPhone()) return;
        const bar = e.target.closest('.lw-top');
        if (!bar || e.target.closest('button, input, select, a, label')) return;
        const start = { x: e.clientX, y: e.clientY, left: r.offsetLeft, top: r.offsetTop };
        bar.setPointerCapture(e.pointerId);
        const move = ev => {
            r.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, start.left + ev.clientX - start.x))}px`;
            r.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, start.top + ev.clientY - start.y))}px`;
        };
        const up = () => {
            bar.removeEventListener('pointermove', move);
            bar.removeEventListener('pointerup', up);
            settings.ui.x = r.offsetLeft;
            settings.ui.y = r.offsetTop;
            saveSettings();
        };
        bar.addEventListener('pointermove', move);
        bar.addEventListener('pointerup', up);
    });
    // remember the size after resizing from the corner
    let t = null;
    new ResizeObserver(() => {
        if (settings.ui.mode !== 'float' || isPhone() || r.hidden) return;
        clearTimeout(t);
        t = setTimeout(() => { settings.ui.w = r.offsetWidth; settings.ui.h = r.offsetHeight; saveSettings(); }, 300);
    }).observe(r);
    window.addEventListener('resize', () => { if (isOpen()) applyMode(); });
}

// ───────────────────────────── shell ─────────────────────────────

function counts(st) {
    return {
        now: st.active.length + (st.pending?.length ?? 0),
        follow: st.followUps.length,
        lasting: st.toRecord?.length ?? 0,
        people: Object.keys(st.npcs ?? {}).length,
        past: st.history.length,
        books: getBookCfg().books.length,
        mood: (getBookCfg().meters ?? []).length,
    };
}

function render() {
    refreshDock();
    const r = ui.root;
    if (!r || r.hidden) return;
    ui.pendingRender = false;
    const float = settings.ui.mode === 'float';
    const st = hasChat() ? getState() : null;
    const scrollTop = r.querySelector('.lw-main')?.scrollTop ?? 0;
    const sec = SECTIONS.find(s => s.id === settings.ui.section) ?? SECTIONS[0];
    const c = ctx();
    if (!st) {
        r.innerHTML = `${topBar(null, float)}<div class="lw-empty">${icon('fa-earth-europe')}<h2>No chat open</h2><p>Open a chat to see its off-screen world.</p></div>`;
        return;
    }
    const n = counts(st);
    const pending = n.lasting && sec.id !== 'lasting';
    const nav = SECTIONS.map(s => s.head
        ? `<h4 class="lw-section">${esc(s.head)}</h4>`
        : `<button type="button" class="lw-row ${s.id === sec.id ? 'is-current' : ''}" data-sec="${s.id}" title="${esc(s.label)}">
              ${icon(s.icon)}<span class="lw-grow-x lw-row-label">${esc(s.label)}</span>
              ${s.id === 'lasting' && pending ? `<span class="lw-hit">${n.lasting}</span>` : n[s.id] ? `<small>${n[s.id]}</small>` : ''}
           </button>`).join('');
    r.innerHTML = `
        ${topBar(st, float)}
        <div class="lw-body">
            <nav class="lw-side" aria-label="Living World sections">
                ${float ? '' : `<div class="lw-side-card">${sideCard(st)}</div><h4 class="lw-section">This chat</h4>`}
                ${nav}
                ${float ? '' : `<div class="lw-divider"></div>
                <div class="lw-side-actions">
                    <button type="button" class="lw-btn" data-act="settings">${icon('fa-sliders')}<span>Settings</span></button>
                </div>`}
            </nav>
            <main class="lw-main">
                <div class="lw-head">
                    <div class="lw-head-info">
                        <span class="lw-crumb">Living World ${icon('fa-chevron-right')} ${esc(c.name2 || 'Chat')}</span>
                        <h2 class="lw-title">${esc(sec.label)}</h2>
                        ${float ? '' : `<p class="lw-explain">${esc(sec.explain)}</p>`}
                    </div>
                </div>
                <div class="lw-pane">${pane(sec.id, st)}</div>
            </main>
        </div>`;
    const main = r.querySelector('.lw-main');
    if (main) main.scrollTop = scrollTop;
}

function topBar(st, float) {
    const scene = st ? sceneState() : null;
    const status = st ? [
        st.shared ? `<span class="lw-pill" title="This chat shares the world '${esc(st.shared)}'">${icon('fa-globe')} ${esc(st.shared)}</span>` : '',
        st.paused ? `<span class="lw-pill is-warn">${icon('fa-pause')} Paused</span>` : scene?.held ? `<span class="lw-pill is-warn" title="${esc(scene.why)}">${icon('fa-hand')} Held</span>` : '',
        isGenerating() ? `<span class="lw-pill">${icon('fa-spinner', 'fa-spin')} Writing… <span data-lw-since="${getProgress()?.started ?? Date.now()}"></span></span>` : '',
        float ? '' : `<span class="lw-pill">Round ${st.turn}</span>`,
    ].join('') : '';
    return `
        <header class="lw-top" ${float ? 'title="Drag to move"' : ''}>
            ${float ? `<span class="lw-grip">${icon('fa-grip-vertical')}</span>` : `<button type="button" class="lw-icon-btn" data-act="close" aria-label="Back" title="Back">${icon('fa-arrow-left')}</button>`}
            <div class="lw-brand">
                <span class="lw-kicker">${icon('fa-earth-europe')} Living World</span>
                <span class="lw-brand-title">${esc(ctx().name2 || 'Off-screen')}</span>
            </div>
            <span class="lw-status">${status}</span>
            <span class="lw-grow-x"></span>
            ${st ? `<button type="button" class="lw-icon-btn lw-small" data-act="toggle-pause" title="${st.paused ? 'Resume new events' : 'Pause new events in this chat'}">${icon(st.paused ? 'fa-play' : 'fa-pause')}</button>` : ''}
            ${float
                ? `<button type="button" class="lw-icon-btn lw-small" data-act="mode-full" title="Expand to full screen">${icon('fa-maximize')}</button>
                   <button type="button" class="lw-icon-btn lw-small" data-act="close" title="Close">${icon('fa-xmark')}</button>`
                : `<button type="button" class="lw-btn" data-act="mode-float" title="Pull it out into a window beside the chat">${icon('fa-up-right-from-square')}<span>Pull out</span></button>`}
        </header>`;
}

function sideCard(st) {
    const now = storyNow();
    const defs = getBookCfg().meters ?? [];
    const t = defs.length && settings.meters?.on ? tension(defs) : null;
    const tLabel = t === null ? '' : t > 0.35 ? 'tense' : t > 0.12 ? 'uneasy' : t < -0.35 ? 'very calm' : t < -0.12 ? 'calm' : 'balanced';
    return `
        <div class="lw-sc-row">${icon('fa-clock')}<span>${now?.known ? esc(now.time) : '<span class="lw-faint">Story time unknown</span>'}</span></div>
        ${now?.location ? `<div class="lw-sc-row">${icon('fa-location-dot')}<span>${esc(now.location)}</span></div>` : ''}
        ${now?.weather ? `<div class="lw-sc-row">${icon('fa-cloud-sun')}<span>${esc(now.weather)}</span></div>` : ''}
        <div class="lw-sc-row">${icon('fa-gauge-high')}<span>${t === null ? '<span class="lw-faint">No mood meters</span>' : `World mood: <b>${tLabel}</b>`}</span></div>
        <div class="lw-sc-row">${icon('fa-bolt')}<span>${liveCount(st)} of ${settings.maxActive} slots in use</span></div>`;
}

// ───────────────────────────── panes ─────────────────────────────

function pane(id, st) {
    switch (id) {
        case 'now': return paneNow(st);
        case 'start': return paneStart(st);
        case 'mood': return paneMood(st);
        case 'follow': return paneFollow(st);
        case 'lasting': return paneLasting(st);
        case 'people': return panePeople(st);
        case 'past': return panePast(st);
        case 'context': return paneContext(st);
        case 'shared': return paneShared(st);
        case 'books': return paneBooks(st);
        case 'prompt': return `<pre class="lw-pre">${esc(buildInjection(st) || '(nothing right now)')}</pre>`;
        default: return '';
    }
}

// ───────────────────────────── progress card (while the model writes an event) ─────────────────────────────

const SLOW_AFTER = 40; // seconds

const secondsSince = t => Math.max(0, Math.round((Date.now() - t) / 1000));
const fmtSecs = n => (n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, '0')}s`);

/** The live "Writing…" card: what it's writing, each step, the time so far, and Stop. Shared by the workspace and the dock. */
export function progressCard() {
    const p = getProgress();
    if (!p) return '';
    if (p.done === 'ok') return '';
    if (p.done) {
        return `<div class="lw-note is-warn lw-prog-done">${icon(p.done === 'stopped' ? 'fa-circle-stop' : 'fa-triangle-exclamation')}<div><b>${esc(p.label)}:</b> ${esc(p.msg)}</div></div>`;
    }
    const at = p.steps.findIndex(s => s.id === p.step);
    const secs = secondsSince(p.started);
    const steps = p.steps.map((s, i) => {
        const state = i < at ? 'is-done' : i === at ? 'is-now' : '';
        const ic = i < at ? icon('fa-check') : i === at ? icon('fa-spinner', 'fa-spin') : icon('fa-circle', 'lw-dot');
        return `<li class="${state}">${ic}<span>${esc(s.label)}${i === at && p.note ? ` <small>· ${esc(p.note)}</small>` : ''}</span></li>`;
    }).join('');
    return `
        <article class="lw-card lw-prog" aria-live="polite">
            <div class="lw-card-head">
                <h3 class="lw-card-title">${icon('fa-feather-pointed')} Writing an event…</h3>
                <span class="lw-prog-time" data-lw-since="${p.started}">${fmtSecs(secs)}</span>
            </div>
            <div class="lw-chips"><span class="lw-chip lw-tier">${esc(p.label)}</span><span class="lw-chip">Generated</span></div>
            <div class="lw-prog-bar"><span style="width:${Math.round(((at + 0.5) / p.steps.length) * 100)}%"></span></div>
            <ol class="lw-prog-steps">${steps}</ol>
            <p class="lw-prog-slow" data-lw-slow="${p.started}" ${secs < SLOW_AFTER ? 'hidden' : ''}>Taking a while. The model may be slow or busy. You can keep chatting; the event appears when it's ready.</p>
            <div class="lw-card-actions">${btn('gen-stop', 'fa-circle-stop', 'Stop', 'lw-sm', 'title="Stop waiting and throw away whatever comes back"')}</div>
        </article>`;
}

// keep the timers on any progress card or ticker ticking without redrawing
setInterval(() => {
    for (const el of document.querySelectorAll('[data-lw-since]')) el.textContent = fmtSecs(secondsSince(Number(el.dataset.lwSince)));
    for (const el of document.querySelectorAll('[data-lw-slow]')) if (secondsSince(Number(el.dataset.lwSlow)) >= SLOW_AFTER) el.hidden = false;
}, 1000);

const empty = (ic, text, extra = '') => `<div class="lw-empty-pane">${icon(ic)}<p>${text}</p>${extra}</div>`;
const btn = (act, ic, label, cls = '', attrs = '') => `<button type="button" class="lw-btn ${cls}" data-act="${act}" ${attrs}>${icon(ic)}<span>${label}</span></button>`;

function kindOptions() {
    return [['', 'Any (weighted)'], ['news', 'News'], ['rumor', 'Rumor'], ['cast', 'Cast'], ['world:minor', 'World · Minor'], ['world:moderate', 'World · Moderate'], ['world:dangerous', 'World · Dangerous'], ['cosmic', 'Cosmic']];
}

function bookPicker(id) {
    const books = getBookCfg().books;
    if (books.length <= 1) return '';
    return `<select class="lw-input lw-book-pick" data-pick="${esc(id)}">${books.map(b => `<option>${esc(b)}</option>`).join('')}</select>`;
}

function saveButton(item, id, kind) {
    if (item.source !== 'generated' || !getBookCfg().books.length) return '';
    if (item.savedTo) return `<span class="lw-chip" title="Saved to ${esc(item.savedTo)}">${icon('fa-check')} Saved</span>`;
    return `${bookPicker(id)}${btn(kind, 'fa-book-medical', 'Save to book', 'lw-sm', 'title="Keep this event as an entry in a lorebook"')}`;
}

function eventCard(ev, { pending = false } = {}) {
    if (ev.id === ui.editingId) return editForm(ev);
    const chips = [
        `<span class="lw-chip lw-tier">${icon(TIER_ICON[ev.tier])} ${esc(describeKind(ev))}</span>`,
        pending ? '<span class="lw-chip is-accent">Waiting for your OK</span>'
            : ev.pulled ? `<span class="lw-chip is-accent">${icon('fa-flag')} Story hook</span>` : `<span class="lw-chip">${esc(cap(ev.stage))} · ${ev.left} left</span>`,
        `<span class="lw-chip" title="${ev.source === 'book' ? esc(ev.book) : 'Written by the model'}">${ev.source === 'book' ? 'Book' : 'Generated'}</span>`,
        ev.followOf ? `<span class="lw-chip" title="Follows from ${esc(ev.followOf)}">${icon('fa-link')} follow-up</span>` : '',
        ev.focus?.length ? `<span class="lw-chip" title="Generated with a focus">${ev.focus.map(k => icon(FOCUS[k]?.[0] ?? 'fa-crosshairs')).join(' ')}</span>` : '',
        ev.effects || (pending && ev.effectsText) ? `<span class="lw-chip" title="Effect on the world mood">${icon('fa-gauge-high')} ${esc(ev.effects || ev.effectsText)}</span>` : '',
        ev.edited ? '<span class="lw-chip">edited</span>' : '',
    ].join('');
    const actions = pending
        ? `${btn('approve', 'fa-check', 'Approve', 'lw-primary lw-sm')}${btn('reroll-pending', 'fa-dice', 'Reroll', 'lw-sm')}${btn('drop-pending', 'fa-xmark', 'Drop', 'lw-sm')}`
        : `${ev.pulled ? btn('unpull', 'fa-feather', 'Let it fade', 'lw-sm', 'title="Back to the background: it carries on and ends by itself"') : btn('pull', 'fa-flag', 'Pull into story', 'lw-sm', 'title="Make it part of the story: it can reach the scene, and it won\'t end by itself"')}
           ${btn('advance', 'fa-forward-step', ev.pulled ? 'Wrap up' : 'Next stage', 'lw-sm')}
           ${btn('reroll', 'fa-dice', 'Reroll', 'lw-sm')}
           ${btn('end', 'fa-xmark', 'Drop', 'lw-sm')}
           ${saveButton(ev, ev.id, 'save')}`;
    return `
        <article class="lw-card lw-t-${ev.tier}${ev.pulled ? ' is-hook' : ''}${pending ? ' is-pending' : ''}" data-id="${esc(ev.id)}">
            <div class="lw-card-head">
                <h3 class="lw-card-title">${esc(ev.title)}</h3>
                <span class="lw-card-tools">
                    <button type="button" class="lw-icon-btn lw-small" data-act="edit" title="Edit this event">${icon('fa-pen')}</button>
                    ${bookRef(ev) ? `<button type="button" class="lw-icon-btn lw-small" data-act="open-entry" title="Open its entry in ${esc(ev.book)}">${icon('fa-book-open')}</button>` : ''}
                </span>
            </div>
            <div class="lw-chips">${chips}</div>
            <p class="lw-card-text">${esc(pending ? ev.text.breaking : stageText(ev))}</p>
            ${pending && ev.text.resolved ? `<p class="lw-card-sub">Ends: ${esc(ev.text.resolved)}</p>` : ''}
            <div class="lw-card-actions">${actions}</div>
        </article>`;
}

function editForm(ev) {
    const opt = (v, l, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`;
    const kind = ev.tier === 'world' ? `world:${ev.severity || 'minor'}` : ev.tier;
    const ref = bookRef(ev);
    return `
        <article class="lw-card lw-t-${ev.tier} is-editing" data-id="${esc(ev.id)}">
            <div class="lw-grid-4">
                <label class="lw-field"><span>Title</span><input class="lw-input" data-e="title" value="${esc(ev.title)}"></label>
                <label class="lw-field"><span>Kind</span><select class="lw-input" data-e="kind">${kindOptions().slice(1).map(([v, l]) => opt(v, l, kind)).join('')}</select></label>
                <label class="lw-field"><span>Stage</span><select class="lw-input" data-e="stage">${opt('breaking', 'Breaking', ev.stage)}${opt('developing', 'Developing', ev.stage)}${opt('resolved', 'Resolved', ev.stage)}</select></label>
                <label class="lw-field"><span>Rounds left</span><input class="lw-input" type="number" min="1" max="99" data-e="left" value="${esc(ev.left)}"></label>
            </div>
            <label class="lw-field"><span>Breaking</span><textarea class="lw-input" rows="2" data-e="breaking">${esc(ev.text.breaking)}</textarea></label>
            <label class="lw-field"><span>Developing <small>(optional)</small></span><textarea class="lw-input" rows="2" data-e="developing">${esc(ev.text.developing)}</textarea></label>
            <label class="lw-field"><span>Resolved</span><textarea class="lw-input" rows="2" data-e="resolved">${esc(ev.text.resolved)}</textarea></label>
            ${ref ? `<label class="lw-check"><input type="checkbox" data-e="tobook"><span>Also save this wording to the entry in ${esc(ref.book)}${ev.templated ? ' <b>(replaces its placeholders with the names used here)</b>' : ''}</span></label>` : ''}
            <div class="lw-card-actions">${btn('edit-save', 'fa-check', 'Save', 'lw-primary lw-sm')}${btn('edit-cancel', 'fa-xmark', 'Cancel', 'lw-sm')}</div>
        </article>`;
}

function paneNow(st) {
    const pending = st.pending ?? [];
    const parts = [];
    if (pending.length) parts.push(`<h4 class="lw-sub">${icon('fa-circle-question')} Waiting for your OK</h4>${pending.map(ev => eventCard(ev, { pending: true })).join('')}`);
    if (st.catchUp && st.turn <= st.catchUp.until) {
        const cu = st.catchUp;
        parts.push(`<div class="lw-note">${icon('fa-hourglass-half')}<div><b>Time skip: about ${esc(describeHours(cu.hours))}.</b> ${cu.ended.length} ended, ${cu.moved.length} moved on${cu.started.length ? `, ${cu.started.length} new` : ''}. The model is told so for the next couple of rounds.</div></div>`);
    }
    const scene = sceneState();
    if (scene.held) parts.push(`<div class="lw-note is-warn">${icon('fa-hand')}<div><b>Held:</b> ${esc(scene.why)}${scene.mode === 'light' ? ' (News and Cast only)' : '. Background events are hidden from the prompt until the scene moves on.'}</div></div>`);
    const prog = progressCard();
    if (prog) parts.push(prog);
    parts.push(st.active.length
        ? st.active.map(ev => eventCard(ev)).join('')
        : prog && !getProgress()?.done ? '' : empty('fa-moon', 'Nothing is happening off-screen right now.', `<div class="lw-card-actions">${btn('go-start', 'fa-dice-d20', 'Start an event', 'lw-primary')}</div>`));
    const prof = activeTagProfile();
    const since = st.turn - Math.max(0, st.lastStart);
    const gapLeft = settings.minGap - (st.turn - st.lastStart);
    const max = Number(settings.maxGap) || 0;
    const state = liveCount(st) >= settings.maxActive ? ' · full, waiting for one to end'
        : gapLeft > 0 ? ` · resting ${gapLeft} more round${gapLeft === 1 ? '' : 's'}`
            : isOverdue(st) ? ' · overdue, one starts next round' : '';
    parts.push(`<p class="lw-foot">Round ${st.turn} · ${since} since the last event · about 1 in ${prof?.everyN || settings.everyN} rounds${prof ? ` (mix for ${esc(prof.tag)})` : ''}${max ? `, sure by ${max}` : ''}${state}.</p>`);
    return parts.join('');
}

function personSelect() {
    const people = ui.people.people;
    if (!people.length) return '';
    const groups = new Map();
    for (const p of people) {
        const g = p.group || 'People';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(p);
    }
    const opt = (v, l) => `<option value="${esc(v)}" ${ui.focus.person === v ? 'selected' : ''}>${esc(l)}</option>`;
    return `<select class="lw-input" data-focus="person" title="Build the event around someone from your lorebooks">
        ${opt('', 'Around someone…')}${opt('role:ally', 'A random ally')}${opt('role:enemy', 'A random enemy')}
        ${[...groups].map(([g, ps]) => `<optgroup label="${esc(g)}">${ps.map(p => opt(`name:${p.name}`, `${p.name}${p.role ? ` (${p.role})` : ''}`)).join('')}</optgroup>`).join('')}
    </select>`;
}

const focusOn = () => ui.focus.persona || !!ui.focus.person || ui.focus.cast || ui.focus.place || ui.focus.time || ui.focus.scene || !!ui.focus.idea.trim();

function paneStart(st) {
    const now = storyNow();
    const present = presentNames();
    return `
        <section class="lw-box">
            <h4>Roll an event</h4>
            <div class="lw-inline">
                <select class="lw-input" data-field="kind">${kindOptions().map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
                <select class="lw-input" data-field="source"><option value="auto">Book or generated</option><option value="book">From a book</option><option value="generate">Generate</option></select>
                ${btn('roll', 'fa-dice-d20', 'Start', 'lw-primary')}
            </div>
        </section>
        <section class="lw-box">
            <h4>Build it around the story <small>(always generated)</small></h4>
            <div class="lw-chip-row">
                ${Object.entries(FOCUS).filter(([k]) => k !== 'persona' || ui.people.persona.length).map(([k, [ic, label, tip]]) =>
                    `<label class="lw-toggle ${ui.focus[k] ? 'is-on' : ''}" title="${esc(tip)}"><input type="checkbox" data-focus="${k}" ${ui.focus[k] ? 'checked' : ''}>${icon(ic)} ${label}</label>`).join('')}
            </div>
            <div class="lw-inline">${personSelect()}<input class="lw-input lw-grow-x" data-focus="idea" placeholder="Idea (optional): Tony's birthday, a storm, an old friend…" value="${esc(ui.focus.idea)}"></div>
            ${focusOn() ? `<p class="lw-hint">${icon('fa-wand-magic-sparkles')} Uses the kind picked above${now?.known || present.length ? `, plus ${[present.length ? `${present.length} present` : '', now?.location ? 'the location' : '', now?.known ? 'the story time' : ''].filter(Boolean).join(', ')}` : ''}.</p>` : ''}
        </section>
        <section class="lw-box">
            <h4>Skip time</h4>
            <p class="lw-hint">Moves the world on as if the story jumped ahead: events advance or end, follow-ups come due, the mood settles and a few new things happen. ${settings.timeSkip?.on ? 'Tracker\'s clock does this by itself when the story jumps ' + (settings.timeSkip.minHours || 6) + '+ hours.' : ''}</p>
            <div class="lw-inline">
                <select class="lw-input" data-field="skip">
                    <option value="8">A few hours</option><option value="14" selected>Overnight</option><option value="26">A day</option>
                    <option value="72">A few days</option><option value="168">A week</option><option value="720">A month</option>
                </select>
                ${btn('skip', 'fa-forward-fast', 'Skip ahead')}
            </div>
        </section>`;
}

function paneMood(st) {
    const defs = getBookCfg().meters ?? [];
    if (!settings.meters?.on) return empty('fa-gauge', 'World mood is switched off in Settings.');
    if (!defs.length) return empty('fa-gauge', 'None of this chat\'s event books has mood meters.', `<div class="lw-card-actions">${btn('go-books', 'fa-book', 'Add some in Event books')}</div>`);
    const ms = currentMeters(defs);
    const t = tension(defs);
    const tLabel = t > 0.35 ? 'tense' : t > 0.12 ? 'uneasy' : t < -0.35 ? 'very calm' : t < -0.12 ? 'calm' : 'balanced';
    return `
        <div class="lw-chips lw-mb"><span class="lw-chip is-accent">Overall: ${tLabel}</span>${settings.meters.shape ? '<span class="lw-chip">Shapes the event mix</span>' : ''}${st.shared ? `<span class="lw-chip">${icon('fa-globe')} Shared with ${esc(st.shared)}</span>` : ''}</div>
        ${ms.map(m => `
            <section class="lw-meter" data-meter="${esc(m.id)}">
                <div class="lw-meter-top"><b>${esc(m.label)}</b><span>${m.value} · ${esc(describeMeter(m))}</span></div>
                <div class="lw-meter-bar ${m.tension > 0 ? 'is-trouble' : m.tension < 0 ? 'is-calm' : ''}"><span style="width:${m.value}%"></span><i style="left:${m.start}%" title="Starts at ${m.start}"></i></div>
                <div class="lw-meter-ends"><small>${esc(m.low)}</small>
                    <span><button type="button" class="lw-icon-btn lw-small" data-act="meter" data-d="-5" title="Lower by 5">${icon('fa-minus')}</button><button type="button" class="lw-icon-btn lw-small" data-act="meter" data-d="5" title="Raise by 5">${icon('fa-plus')}</button></span>
                    <small>${esc(m.high)}</small></div>
            </section>`).join('')}
        <div class="lw-card-actions">${btn('meters-reset', 'fa-rotate-left', 'Reset to starting values')}</div>`;
}

function paneFollow(st) {
    if (!st.followUps.length) return empty('fa-link', 'No follow-ups queued. When an event with a follow-up ends, there\'s a ' + settings.followChance + '% chance one is queued here.');
    return st.followUps.map((f, i) => `
        <article class="lw-card">
            <div class="lw-card-head"><h3 class="lw-card-title">${esc(f.bookTitle || (f.tier ? TIER_LABEL[f.tier] : 'Event'))}</h3>
                <span class="lw-card-tools"><button type="button" class="lw-icon-btn lw-small" data-act="drop-follow" data-i="${i}" title="Drop">${icon('fa-xmark')}</button></span></div>
            <div class="lw-chips"><span class="lw-chip">${icon('fa-link')} after ${esc(f.from.title)}</span><span class="lw-chip">due at round ${f.due}</span></div>
            ${f.idea ? `<p class="lw-card-text">${esc(f.idea)}</p>` : ''}
        </article>`).join('');
}

function historyBookOptions(st) {
    const cfg = getBookCfg();
    const all = (world_names ?? []).filter(n => !cfg.books.includes(n) && !/^Φ/.test(n)).sort((a, b) => a.localeCompare(b));
    return [...new Set([resolveHistoryBook(st), ...all])].filter(Boolean);
}

function paneLasting(st) {
    const items = st.toRecord ?? [];
    const recorded = st.recorded ?? [];
    const cur = resolveHistoryBook(st);
    const parts = [];
    if (!items.length && !recorded.length) return empty('fa-feather-pointed', `Nothing to record yet. When a ${settings.record?.min === 'moderate' ? 'Moderate or Dangerous' : 'Dangerous'} World event, a Cosmic event or a story hook ends, it shows up here.`);
    if (items.length) {
        parts.push(`<section class="lw-box"><label class="lw-field"><span>Record into</span>
            <select class="lw-input" data-field="historyBook">${cur ? '' : '<option value="">Pick a lorebook…</option>'}${historyBookOptions(st).map(b => `<option ${b === cur ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label></section>`);
        parts.push(items.map((r, i) => `
            <article class="lw-card lw-t-${r.tier}" data-rec="${i}">
                <div class="lw-card-head"><h3 class="lw-card-title">${esc(r.title)}</h3></div>
                <div class="lw-chips"><span class="lw-chip lw-tier">${icon(TIER_ICON[r.tier])} ${esc(describeKind(r))}</span></div>
                <label class="lw-field"><span>Entry text</span><textarea class="lw-input" rows="2" data-r="line">${esc(r.line)}</textarea></label>
                <label class="lw-field"><span>Keywords</span><input class="lw-input" data-r="keys" value="${esc(r.keys.join(', '))}"></label>
                <div class="lw-card-actions">${btn('record', 'fa-feather-pointed', 'Record', 'lw-primary lw-sm')}${btn('record-skip', 'fa-xmark', 'Skip', 'lw-sm')}</div>
            </article>`).join(''));
    }
    if (recorded.length) parts.push(`<h4 class="lw-sub">Recorded</h4><div class="lw-list">${recorded.slice(0, 20).map((r, i) => `
        <div class="lw-list-row">${icon('fa-feather-pointed')}<span class="lw-grow-x"><b>${esc(r.title)}</b> <small>→ ${esc(r.book)}</small></span>
            <button type="button" class="lw-icon-btn lw-small" data-act="open-recorded" data-i="${i}" title="Open the entry">${icon('fa-book-open')}</button></div>`).join('')}</div>`);
    return parts.join('');
}

function panePeople(st) {
    if (!settings.lore?.recurring) return empty('fa-user-group', 'Recurring characters are switched off in Settings.');
    const lines = recurringLines(st, 40);
    if (!lines.length) return empty('fa-user-group', 'Nobody from your lorebooks has turned up in events yet.');
    return `<div class="lw-list">${lines.map(l => `<div class="lw-list-row">${icon('fa-user')}<span class="lw-grow-x">${esc(l)}</span></div>`).join('')}</div>
        <div class="lw-card-actions">${btn('npcs-clear', 'fa-eraser', 'Forget them')}</div>`;
}

function panePast(st) {
    if (!st.history.length) return empty('fa-clock-rotate-left', 'Nothing has finished yet.');
    return `<div class="lw-list">${st.history.slice(0, 30).map((h, i) => `
        <div class="lw-list-row lw-t-${h.tier}">${icon(TIER_ICON[h.tier])}
            <span class="lw-grow-x"><b>${esc(h.title)}</b> <small>${esc(describeKind(h))} · round ${h.turn}${h.where ? ` · with ${esc(h.where)}` : ''}${h.source === 'generated' ? ' · generated' : ''}</small><br><span class="lw-muted">${esc(h.outcome)}</span>
            ${h.text ? `<span class="lw-card-actions" data-hist="${i}">${saveButton(h, `h${i}`, 'save-hist')}</span>` : ''}</span>
            ${bookRef(h) ? `<button type="button" class="lw-icon-btn lw-small" data-act="open-entry-hist" data-i="${i}" title="Open its entry in ${esc(h.book)}">${icon('fa-book-open')}</button>` : ''}
        </div>`).join('')}</div>
        <div class="lw-card-actions">${btn('clear-history', 'fa-broom', 'Clear history')}</div>`;
}

function paneContext(st) {
    const now = storyNow();
    const present = presentNames();
    const prof = activeTagProfile();
    const cast = castList();
    const scene = sceneState();
    return `
        <section class="lw-box">
            <h4>The scene</h4>
            <div class="lw-kv"><span>Story time</span><b>${now?.known ? esc(now.time) : '<span class="lw-faint">unknown (no Tracker data)</span>'}</b></div>
            <div class="lw-kv"><span>Place</span><b>${esc(now?.location || '—')}</b></div>
            <div class="lw-kv"><span>Weather</span><b>${esc(now?.weather || '—')}</b></div>
            ${now?.known ? `<div class="lw-kv"><span>Matches "When:"</span><b>${esc([...now.tokens].join(', '))}</b></div>` : ''}
            <div class="lw-kv"><span>In the scene</span><b>${present.length ? esc(present.join(', ')) : '<span class="lw-faint">unknown</span>'}</b></div>
            <div class="lw-kv"><span>Card tags</span><b>${esc(cardTags().join(', ') || 'none')}${prof ? ` · mix: ${esc(prof.tag)}` : ''}</b></div>
        </section>
        <section class="lw-box">
            <h4>Holding events back</h4>
            <p class="lw-hint">${scene.held ? `${icon('fa-hand')} Held now: ${esc(scene.why)}.` : 'Nothing is being held right now.'}</p>
            <label class="lw-field"><span>Scene sense in this chat</span>
                <select class="lw-input" data-field="holdOverride">
                    <option value="auto" ${st.holdOverride === 'auto' ? 'selected' : ''}>Automatic (intimate scenes and fights)</option>
                    <option value="on" ${st.holdOverride === 'on' ? 'selected' : ''}>Hold events now</option>
                    <option value="off" ${st.holdOverride === 'off' ? 'selected' : ''}>Never hold in this chat</option>
                </select></label>
            <label class="lw-check"><input type="checkbox" data-act="pause" ${st.paused ? 'checked' : ''}><span>Pause new events in this chat</span></label>
        </section>
        <section class="lw-box">
            <h4>Cast</h4>
            <label class="lw-field"><span>Cast (comma-separated)</span><input class="lw-input" data-field="cast" placeholder="${esc(cast.join(', '))}" value="${esc(st.cast)}"></label>
            <p class="lw-hint">Now: ${esc(cast.join(', ') || 'nobody')}. Leave empty to use the Author's Note "Main characters:" line or the card names.</p>
            <label class="lw-field"><span>Setting brief for generated events (optional)</span><textarea class="lw-input" rows="3" data-field="brief" placeholder="Defaults to the event books' notes.">${esc(st.brief)}</textarea></label>
        </section>`;
}

function paneShared(st) {
    const names = worldNames();
    if (st.shared) {
        const W = settings.worlds?.[st.shared];
        return `
            <section class="lw-box">
                <h4>${icon('fa-globe')} ${esc(st.shared)}</h4>
                <p class="lw-hint">This chat shares its world mood, finished events, recurring characters and recorded history with every chat that joins <b>${esc(st.shared)}</b>. What's happening right now, follow-ups and the scene stay with each chat.</p>
                <div class="lw-kv"><span>Chats that have joined</span><b>${W?.chats?.length ?? 1}</b></div>
                <div class="lw-kv"><span>Rounds played in this world</span><b>${W?.clock ?? 0}</b></div>
                <div class="lw-kv"><span>Finished events</span><b>${st.history.length}</b></div>
                <div class="lw-card-actions">${btn('world-leave', 'fa-right-from-bracket', 'Leave (keep a copy here)')}</div>
            </section>`;
    }
    return `
        <section class="lw-box">
            <h4>Join or start a shared world</h4>
            <p class="lw-hint">Chats in the same shared world have one world mood, one history and the same recurring characters, so news from one story is still true in the next. Use the same name in each chat. A new world starts from this chat's current state.</p>
            <div class="lw-inline">
                <input class="lw-input lw-grow-x" data-field="world-name" list="lw-worlds" placeholder="World name" value="${esc(suggestWorldName())}">
                <datalist id="lw-worlds">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
                ${btn('world-join', 'fa-globe', 'Join', 'lw-primary')}
            </div>
        </section>
        ${names.length ? `<h4 class="lw-sub">Existing worlds</h4><div class="lw-list">${names.map(n => `
            <div class="lw-list-row">${icon('fa-globe')}<span class="lw-grow-x"><b>${esc(n)}</b> <small>${settings.worlds[n]?.chats?.length ?? 0} chats · ${settings.worlds[n]?.history?.length ?? 0} events</small></span>
                <button type="button" class="lw-btn lw-sm" data-act="world-join-name" data-name="${esc(n)}">Join</button>
                <button type="button" class="lw-icon-btn lw-small" data-act="world-delete" data-name="${esc(n)}" title="Delete this shared world">${icon('fa-trash-can')}</button></div>`).join('')}</div>` : ''}`;
}

function meterRow(m) {
    return `<div class="lw-meter-row">
        <input class="lw-input" data-m="label" placeholder="Name, e.g. Hydra activity" value="${esc(m?.label ?? '')}">
        <input class="lw-input" data-m="low" placeholder="low word" value="${esc(m?.low ?? '')}">
        <input class="lw-input" data-m="high" placeholder="high word" value="${esc(m?.high ?? '')}">
        <input class="lw-input" type="number" min="0" max="100" data-m="start" title="Starting value" value="${esc(m?.start ?? 50)}">
        <select class="lw-input" data-m="tension" title="Does a high value mean trouble?"><option value="1" ${m?.tension === 1 ? 'selected' : ''}>high = trouble</option><option value="-1" ${m?.tension === -1 ? 'selected' : ''}>high = calm</option><option value="0" ${!m?.tension ? 'selected' : ''}>neither</option></select>
        <button type="button" class="lw-icon-btn lw-small" data-act="meter-del" title="Remove">${icon('fa-trash-can')}</button>
    </div>`;
}

function paneBooks(st) {
    const cfg = getBookCfg();
    const list = cfg.books.length ? `<div class="lw-list">${cfg.books.map(b => `
        <button type="button" class="lw-list-row lw-list-btn ${b === ui.book ? 'is-current' : ''}" data-act="pick-book" data-book="${esc(b)}">${icon('fa-book')}<span class="lw-grow-x">${esc(b)}</span>${icon('fa-chevron-right')}</button>`).join('')}</div>`
        : empty('fa-book', 'No event books are linked to this chat. Event books hold entries titled "Event · News · …" and so on.');
    if (!ui.book || !ui.bookDraft) return list;
    const v = ui.bookDraft;
    const groupsAll = [...new Set([...ui.people.allGroups, ...v.groups])].sort();
    return `${list}
        <section class="lw-box lw-book-form" data-book="${esc(ui.book)}">
            <div class="lw-card-head"><h3 class="lw-card-title">${esc(ui.book)}</h3>
                <span class="lw-card-tools">${typeof window.Lorekeeper?.openWorkspace === 'function' ? `<button type="button" class="lw-icon-btn lw-small" data-act="book-lorekeeper" title="Open in Lorekeeper">${icon('fa-book-atlas')}</button>` : ''}</span></div>
            <p class="lw-hint">${v.events} event${v.events === 1 ? '' : 's'}. These settings apply to every chat that uses this book. Empty fields use the defaults.</p>
            <label class="lw-field"><span>Setting brief for generated events (the book's notes)</span><textarea class="lw-input" rows="4" data-k="notes">${esc(v.notes)}</textarea></label>
            <label class="lw-field"><span>How events reach the characters</span><input class="lw-input" data-k="surface" value="${esc(v.surface)}" placeholder="${esc(DEFAULT_SURFACE)}"></label>
            <div class="lw-field"><span>Tiers used</span><div class="lw-chip-row">${TIERS.map(t => `<label class="lw-toggle ${v.off.includes(t) ? '' : 'is-on'}"><input type="checkbox" data-off="${t}" ${v.off.includes(t) ? '' : 'checked'}>${icon(TIER_ICON[t])} ${TIER_LABEL[t]}</label>`).join('')}</div></div>
            <div class="lw-field"><span>Lore groups to draw people from <small>(none = all)</small></span><div class="lw-chip-row">${groupsAll.map(g => `<label class="lw-toggle ${v.groups.includes(g) ? 'is-on' : ''}"><input type="checkbox" data-group="${esc(g)}" ${v.groups.includes(g) ? 'checked' : ''}>${esc(g)}</label>`).join('') || '<small>No grouped people in the linked lorebooks.</small>'}</div></div>
            <label class="lw-field"><span>People to leave out <small>(comma-separated)</small></span><input class="lw-input" data-k="exclude" value="${esc(v.exclude.join(', '))}" placeholder="Thanos, Ultron"></label>
            <label class="lw-field"><span>Record lasting history into</span><select class="lw-input" data-k="historyBook"><option value="">Ask each chat</option>${(world_names ?? []).filter(n => n !== ui.book).sort().map(n => `<option ${n === v.historyBook ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
            <div class="lw-field"><span>World mood meters</span><div class="lw-meter-edit">${v.meters.map(meterRow).join('')}</div>${btn('meter-add', 'fa-plus', 'Add a meter', 'lw-sm')}</div>
            <details class="lw-details"><summary>What each tier means here</summary>${TIERS.map(t => `<label class="lw-field"><span>${TIER_LABEL[t]}</span><textarea class="lw-input" rows="2" data-tier="${t}" placeholder="${esc(TIER_BRIEF[t])}">${esc(v.tiers[t])}</textarea></label>`).join('')}</details>
            <details class="lw-details"><summary>What each World severity means here</summary>${SEVERITIES.map(s => `<label class="lw-field"><span>${cap(s)}</span><textarea class="lw-input" rows="2" data-sev="${s}" placeholder="${esc(SEVERITY_BRIEF[s])}">${esc(v.severity[s])}</textarea></label>`).join('')}</details>
            <div class="lw-card-actions">${btn('book-save', 'fa-floppy-disk', 'Save', 'lw-primary')}${btn('book-close', 'fa-xmark', 'Close')}</div>
        </section>`;
}

function readBookForm(el) {
    return {
        notes: el.querySelector('[data-k="notes"]').value,
        surface: el.querySelector('[data-k="surface"]').value,
        off: TIERS.filter(t => !el.querySelector(`[data-off="${t}"]`).checked),
        tiers: Object.fromEntries(TIERS.map(t => [t, el.querySelector(`[data-tier="${t}"]`).value])),
        severity: Object.fromEntries(SEVERITIES.map(s => [s, el.querySelector(`[data-sev="${s}"]`).value])),
        groups: [...el.querySelectorAll('[data-group]')].filter(x => x.checked).map(x => x.dataset.group),
        historyBook: el.querySelector('[data-k="historyBook"]').value,
        exclude: el.querySelector('[data-k="exclude"]').value.split(',').map(x => x.trim()).filter(Boolean),
        meters: [...el.querySelectorAll('.lw-meter-row')].map(r => normMeter({
            label: r.querySelector('[data-m="label"]').value, low: r.querySelector('[data-m="low"]').value, high: r.querySelector('[data-m="high"]').value,
            start: Number(r.querySelector('[data-m="start"]').value), tension: Number(r.querySelector('[data-m="tension"]').value),
        })).filter(Boolean),
    };
}

// ───────────────────────────── entries ─────────────────────────────

/** Open a book event's lorebook entry: in Lorekeeper if it's there, else SillyTavern's own editor. */
async function openEntry(ref, title) {
    if (!ref) return;
    if (settings.ui.mode !== 'float' || isPhone()) closeWorkspace();
    if (typeof window.Lorekeeper?.openEntry === 'function') { await window.Lorekeeper.openEntry(ref.book, ref.uid); return; }
    if (!document.querySelector('#WorldInfo.openDrawer')) document.querySelector('#WIDrawerIcon')?.click();
    await showWorldEditor(ref.book);
    setTimeout(() => {
        const row = document.querySelector(`#world_popup_entries_list .world_entry[uid="${ref.uid}"]`);
        if (row) { row.scrollIntoView({ block: 'center' }); row.querySelector('.inline-drawer-toggle')?.click(); }
        else toastr.info(`Look for "${title}" in ${ref.book}.`, 'Living World');
    }, 400);
}

function openSettingsDrawer() {
    closeWorkspace();
    const drawer = document.querySelector('#extensions-settings-button .drawer-toggle');
    if (drawer && !document.querySelector('#rm_extensions_block.openDrawer')) drawer.click();
    setTimeout(() => {
        const box = document.querySelector('.lw-settings .inline-drawer');
        if (!box) return;
        if (!box.querySelector('.inline-drawer-content')?.offsetParent) box.querySelector('.inline-drawer-toggle')?.click();
        box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 250);
}

// ───────────────────────────── events ─────────────────────────────

async function onClick(e, scope = ui.root) {
    const secBtn = e.target.closest('[data-sec]');
    if (secBtn) { settings.ui.section = secBtn.dataset.sec; saveSettings(); ui.editingId = null; render(); scope.querySelector('.lw-main')?.scrollTo?.(0, 0); return; }
    const b = e.target.closest('[data-act]');
    const act = b?.dataset.act;
    if (!act || act === 'pause') return;
    if (act === 'close') { closeWorkspace(); return; }
    if (act === 'mode-float') { settings.ui.mode = 'float'; saveSettings(); applyMode(); render(); return; }
    if (act === 'mode-full') { settings.ui.mode = 'full'; saveSettings(); applyMode(); render(); return; }
    if (act === 'settings') { openSettingsDrawer(); return; }
    const st = hasChat() ? getState() : null;
    if (!st) return;
    const id = e.target.closest('[data-id]')?.dataset.id;
    const ev = st.active.find(a => a.id === id) ?? (st.pending ?? []).find(a => a.id === id);
    const pickFor = key => scope.querySelector(`[data-pick="${key}"]`)?.value || getBookCfg().books[0];
    const go = s => { settings.ui.section = s; saveSettings(); render(); };

    switch (act) {
        case 'go-start': return go('start');
        case 'gen-stop': stopGenerating(); return;
        case 'go-books': return go('books');
        case 'toggle-pause': st.paused = !st.paused; return commit();
        case 'approve': if (ev) approvePending(st, ev.id); return;
        case 'drop-pending': if (ev) dropPending(st, ev.id); return;
        case 'reroll-pending': if (ev) { const p = rerollPending(st, ev.id); render(); await p; } return;
        case 'meter': {
            const mid = b.closest('[data-meter]')?.dataset.meter;
            st.meters[mid] = Math.max(0, Math.min(100, (st.meters[mid] ?? 50) + Number(b.dataset.d)));
            return commit();
        }
        case 'meters-reset': st.meters = {}; return commit();
        case 'npcs-clear': st.npcs = {}; return commit();
        case 'record': case 'record-skip': {
            const i = Number(b.closest('[data-rec]')?.dataset.rec);
            const r = st.toRecord?.[i];
            if (!r) return;
            if (act === 'record-skip') { st.toRecord.splice(i, 1); return commit(); }
            const book = resolveHistoryBook(st) || scope.querySelector('[data-field="historyBook"]')?.value;
            if (!book) { toastr.warning('Pick a lorebook to record into first.', 'Living World'); return; }
            await recordHistory(st, r, book);
            toastr.success(`Recorded "${r.title}" in ${book}.`, 'Living World');
            return commit();
        }
        case 'open-recorded': { const r = st.recorded?.[Number(b.dataset.i)]; if (r) await openEntry({ book: r.book, uid: r.uid }, r.title); return; }
        case 'edit': if (ev) { ui.editingId = ev.id; render(); scope.querySelector('[data-e="title"]')?.focus(); } return;
        case 'edit-cancel': ui.editingId = null; return render();
        case 'edit-save': {
            if (!ev) return;
            const card = e.target.closest('.lw-card');
            const val = k => card.querySelector(`[data-e="${k}"]`)?.value ?? '';
            const [tier, severity] = val('kind').split(':');
            editEvent(st, ev, { title: val('title'), tier, severity, stage: val('stage'), left: val('left'), breaking: val('breaking'), developing: val('developing'), resolved: val('resolved') });
            const toBook = card.querySelector('[data-e="tobook"]')?.checked;
            ui.editingId = null;
            commit();
            if (toBook) { await writeEventToBook(ev); ev.templated = false; toastr.success(`Updated the entry in ${ev.book}.`, 'Living World'); }
            return;
        }
        case 'open-entry': if (ev) await openEntry(bookRef(ev), ev.title); return;
        case 'open-entry-hist': { const h = st.history[Number(b.dataset.i)]; await openEntry(bookRef(h), h?.title); return; }
        case 'advance': if (ev) { if (ev.pulled) { pull(st, ev, false); ev.stage = 'developing'; } advance(st, ev); commit(); } return;
        case 'pull': if (ev) { pull(st, ev, true); ev.wasPulled = true; commit(); } return;
        case 'unpull': if (ev) { pull(st, ev, false); commit(); } return;
        case 'end': if (ev) { st.active = st.active.filter(a => a.id !== ev.id); commit(); } return;
        case 'reroll': if (ev) { st.active = st.active.filter(a => a.id !== ev.id); commit(); await startEvent({ tier: ev.tier, severity: ev.severity }, ev.source === 'book' ? 'auto' : 'generate'); } return;
        case 'save': if (ev) { const book = pickFor(ev.id); await saveEventToBook(ev, book); toastr.success(`Saved "${ev.title}" to ${book}.`, 'Living World'); commit(); } return;
        case 'save-hist': {
            const i = Number(e.target.closest('[data-hist]')?.dataset.hist);
            const h = st.history[i];
            if (!h?.text) return;
            const book = pickFor(`h${i}`);
            await saveEventToBook({ ...h }, book);
            h.savedTo = book;
            toastr.success(`Saved "${h.title}" to ${book}.`, 'Living World');
            return commit();
        }
        case 'drop-follow': st.followUps.splice(Number(b.dataset.i), 1); return commit();
        case 'roll': {
            const kindVal = scope.querySelector('[data-field="kind"]')?.value ?? '';
            const source = scope.querySelector('[data-field="source"]')?.value ?? 'auto';
            const kind = kindVal ? { tier: kindVal.split(':')[0], severity: kindVal.split(':')[1] ?? null } : null;
            const f = { ...ui.focus, idea: ui.focus.idea.trim(), person: '', personRole: '' };
            if (ui.focus.person.startsWith('name:')) f.person = ui.focus.person.slice(5);
            if (ui.focus.person.startsWith('role:')) f.personRole = ui.focus.person.slice(5);
            const p = startEvent(kind, source, focusOn() ? { focus: f } : {});
            settings.ui.section = 'now';
            saveSettings();
            render();
            await p;
            return;
        }
        case 'skip': {
            const hours = Number(scope.querySelector('[data-field="skip"]').value) || 14;
            settings.ui.section = 'now';
            await applyTimeSkip(st, hours, { manual: true });
            return render();
        }
        case 'clear-history': st.history = []; return commit();
        case 'world-join': return joinWorld(st, scope.querySelector('[data-field="world-name"]').value);
        case 'world-join-name': return joinWorld(st, b.dataset.name);
        case 'world-leave': return leaveWorld(st);
        case 'world-delete': {
            const { callGenericPopup, POPUP_TYPE, POPUP_RESULT } = ctx();
            const ok = await callGenericPopup(`Delete the shared world "${esc(b.dataset.name)}"? Chats that joined it keep running on their own.`, POPUP_TYPE.CONFIRM);
            if (ok === (POPUP_RESULT?.AFFIRMATIVE ?? 1)) { deleteWorld(b.dataset.name); render(); }
            return;
        }
        case 'pick-book': ui.book = b.dataset.book; ui.bookDraft = await readBookSettings(ui.book); return render();
        case 'book-close': ui.book = null; ui.bookDraft = null; return render();
        case 'book-lorekeeper': { const name = ui.book; closeWorkspace(); window.Lorekeeper?.openWorkspace?.(name); return; }
        case 'meter-add': b.closest('.lw-field').querySelector('.lw-meter-edit').insertAdjacentHTML('beforeend', meterRow(null)); return;
        case 'meter-del': b.closest('.lw-meter-row')?.remove(); return;
        case 'book-save': {
            const el = b.closest('.lw-book-form');
            const out = readBookForm(el);
            await writeBookSettings(ui.book, out);
            ui.bookDraft = await readBookSettings(ui.book);
            toastr.success(`Saved Living World settings for ${ui.book}.`, 'Living World');
            updateInjection();
            return render();
        }
        default: return;
    }
}

function onChange(e) {
    const t = e.target;
    const st = hasChat() ? getState() : null;
    if (!st) return;
    if (t.dataset.act === 'pause') { st.paused = t.checked; commit(); return; }
    // toggles light up as they change
    if (t.closest('.lw-toggle')) t.closest('.lw-toggle').classList.toggle('is-on', t.checked);
    const fk = t.dataset.focus;
    if (fk) {
        if (fk === 'idea' || fk === 'person') ui.focus[fk] = t.value;
        else ui.focus[fk] = t.checked;
        if (fk !== 'idea') render();
        return;
    }
    const f = t.dataset.field;
    if (f === 'cast' || f === 'brief') { st[f] = t.value; saveState(); }
    if (f === 'holdOverride') { st.holdOverride = t.value; commit(); }
    if (f === 'historyBook') { st.historyBook = t.value; saveState(); }
    const rk = t.dataset.r;
    if (rk) {
        const r = st.toRecord?.[Number(t.closest('[data-rec]')?.dataset.rec)];
        if (r && rk === 'line') r.line = t.value;
        if (r && rk === 'keys') r.keys = t.value.split(',').map(k => k.trim()).filter(Boolean);
        saveState();
    }
}

/** For Lorekeeper's "Living World" button and the old API: open a book's settings. */
export async function editBook(book) {
    await openWorkspace('books', { book, mode: settings.ui.mode === 'float' && !isPhone() ? 'float' : 'full' });
    return true;
}

// ───────────────────────────── Tracker Styles: the Scene tab ─────────────────────────────

/** Ask Tracker Styles to redraw its dock (it only does when the signature below changes). */
export function refreshDock() {
    try { window.TrackerStyles?.refresh?.(); } catch { /* not installed */ }
}

/** Changes whenever what the Scene tab section shows changes. */
export function sceneSig() {
    if (!settings.enabled || !settings.trackerScene || !hasChat()) return '';
    const st = getState();
    return JSON.stringify([
        st.active.map(e => [e.id, e.title, e.stage, e.left, e.pulled, e.edited, e.effects, e.savedTo, e.text?.breaking]),
        (st.pending ?? []).map(e => [e.id, e.title]),
        ui.editingId, isGenerating(), st.paused, st.catchUp?.until,
        (p => p && [p.step, p.note, p.done, p.msg])(getProgress()),
    ]);
}

/**
 * The "Off-screen" section for Tracker Styles' Scene tab: the same cards as the workspace,
 * with the same buttons. Clicks are handled by the document listener below.
 */
export function sceneHtml() {
    if (!settings.enabled || !settings.trackerScene || !hasChat()) return '';
    const st = getState();
    const pending = st.pending ?? [];
    const n = st.active.length + pending.length;
    const prog = progressCard();
    const body = (prog || '') + (n
        ? [...pending.map(ev => eventCard(ev, { pending: true })), ...st.active.map(ev => eventCard(ev))].join('')
        : prog ? '' : `<p class="lw-dock-empty">Nothing is happening off-screen right now.</p>`);
    return `
        <section class="tks-dkc-sec lw-skin lw-in-dock" aria-label="Off-screen">
            <h4 class="tks-dk-h lw-dock-h"><span>Off-screen · ${n}</span>
                <button type="button" class="lw-dock-open" data-act="lw-open" title="Open Living World">${icon('fa-earth-europe')} Living World</button></h4>
            ${body}
        </section>`;
}

document.addEventListener('click', e => {
    const scope = e.target.closest?.('.lw-in-dock');
    if (!scope) return;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.act === 'lw-open') { openWorkspace('now'); return; }
    onClick(e, scope).then(() => refreshDock()).catch(err => { console.error(LOG, err); toastr.error(String(err.message ?? err), 'Living World'); });
}, true);
