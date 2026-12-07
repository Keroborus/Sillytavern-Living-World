/**
 * Living World — off-screen events for SillyTavern.
 *
 * Events happen elsewhere while the story goes on. Each one has a tier
 * (News, Rumor, Cast, World with a severity, Cosmic) and a life:
 *   Breaking → Developing (optional) → Resolved → history.
 * Extras: scene sense (holds events during intimate or combat scenes), story hooks
 * (pull an event into the plot on purpose), a ticker, follow-up chains, story-clock
 * awareness from Tracker, a separate connection profile for generated events,
 * save-to-book, per-tag mixes and a per-book settings editor.
 *
 * This file is the UI and wiring; the engine is core.js.
 */

import {
    LOG, TIERS, SEVERITIES, TIER_LABEL, TIER_ICON, TIER_ALIAS, TIER_BRIEF, SEVERITY_BRIEF, DEFAULT_SURFACE, DEFAULT_KEYWORDS,
    ctx, settings, hooks, isGenerating, getProgress, getBookCfg, loadSettings, saveSettings,
    getState, saveState, hasChat, esc, cap, describeKind, castList, cardTags, activeTagProfile,
    storyNow, presentNames, sceneState, loadPool, startEvent, onReply, advance, finish, liveCount, pull,
    saveEventToBook, readBookSettings, writeBookSettings, buildInjection, updateInjection, commit,
    editEvent, writeEventToBook, bookRef, replyRounds, PROFILE_PRESET,
    approvePending, dropPending, rerollPending, recordHistory, resolveHistoryBook,
} from './core.js';
import { invalidateLore } from './lore.js';
import { openWorkspace, refreshWorkspace, editBook, closeWorkspace, sceneHtml, sceneSig, refreshDock } from './ws.js';
import { checkTimeSkip, applyTimeSkip, defaultsFor } from './core.js';
import { currentMeters } from './meters.js';

const openPopup = (section = null) => openWorkspace(typeof section === 'string' ? section : null);

const stageText = ev => (ev.stage === 'developing' ? ev.text.developing : ev.stage === 'resolved' ? ev.text.resolved : ev.text.breaking);

// ───────────────────────────── ticker ─────────────────────────────

function ensureTicker() {
    let el = document.getElementById('lw_ticker');
    if (el?.isConnected) return el;
    el = document.createElement('div');
    el.id = 'lw_ticker';
    el.title = 'Living World: click to open';
    el.addEventListener('click', openPopup);
    const top = document.getElementById('extensionTopBar');
    const chat = document.getElementById('chat');
    if (top?.parentElement) top.insertAdjacentElement('afterend', el);
    else if (chat?.parentElement) chat.parentElement.insertBefore(el, chat);
    else return null;
    return el;
}

/** The ticker's progress chip: what's being written, the step, and the time so far; or why it failed. */
function tickProgress(p) {
    if (!p || p.done === 'ok') return '';
    if (p.done) return `<span class="lw-tick lw-prog-fail" title="${esc(p.msg)}"><i class="fa-solid ${p.done === 'stopped' ? 'fa-circle-stop' : 'fa-triangle-exclamation'}"></i>${p.done === 'stopped' ? 'Stopped' : 'Couldn\'t write it'}</span>`;
    const step = p.steps.find(s => s.id === p.step)?.label ?? '';
    return `<span class="lw-tick lw-prog-tick" title="${esc(step)}${p.note ? ` · ${esc(p.note)}` : ''}"><i class="fa-solid fa-feather-pointed fa-beat-fade"></i>Writing ${esc(p.label)}… <small data-lw-since="${p.started}"></small></span>`;
}

// Tell other extensions (Yggdrasil's world band) that something changed: events, the writing progress,
// the chat, or a setting. Everything that changes goes through renderTicker, so this is the one place.
// Several changes in a row become one event.
let announceTimer = 0;
function announce() {
    if (announceTimer) return;
    announceTimer = setTimeout(() => { announceTimer = 0; document.dispatchEvent(new CustomEvent('livingworld:changed')); }, 50);
}

/** This chat's meters, [{ id, label, low, high, start, tension, value }]. [] when meters are off, there's
 *  no chat, or the event books for this chat haven't loaded yet (so a chat switch never shows the last chat's). */
function metersNow() {
    if (!settings.enabled || !settings.meters?.on || !hasChat()) return [];
    const cfg = getBookCfg();
    if (!cfg || cfg.chat !== ctx().getCurrentChatId?.()) return [];
    return currentMeters(cfg.meters ?? []).map(m => ({ id: m.id, label: m.label, low: m.low, high: m.high, start: m.start, tension: m.tension, value: m.value }));
}

function renderTicker() {
    announce();
    const st = hasChat() ? getState() : null;
    const prog = getProgress();
    const show = settings.enabled && settings.ticker && st && (st.active.length || st.pending?.length || isGenerating() || (prog?.done && prog.done !== 'ok'));
    const el = show ? ensureTicker() : document.getElementById('lw_ticker');
    if (!el) return;
    if (!show) { el.style.display = 'none'; return; }
    const scene = sceneState();
    const items = st.active.map(ev => `
        <span class="lw-tick lw-${ev.tier}${ev.pulled ? ' lw-pulled' : ''}${ev.stage === 'resolved' ? ' lw-over' : ''}" title="${esc(describeKind(ev))} · ${esc(cap(ev.stage))}: ${esc(stageText(ev))}">
            <i class="fa-solid ${ev.pulled ? 'fa-flag' : TIER_ICON[ev.tier]}"></i>${esc(ev.title)}${ev.stage === 'resolved' ? ' <small>(over)</small>' : ''}
        </span>`).join('');
    const pend = (st.pending ?? []).map(ev => `<span class="lw-tick lw-${ev.tier} lw-pending" title="Waiting for your OK: ${esc(ev.text.breaking)}"><i class="fa-solid fa-circle-question"></i>${esc(ev.title)}</span>`).join('');
    document.body.classList.toggle('lw-ticker-no-mobile', !settings.tickerMobile);
    el.innerHTML = `<i class="fa-solid fa-earth-europe lw-tick-globe"></i>${pend}${items}${tickProgress(prog)}${scene.held ? `<span class="lw-tick lw-held" title="${esc(scene.why)}"><i class="fa-solid fa-pause"></i>held</span>` : ''}`;
    el.style.display = '';
}

// ───────────────────────────── status popup ─────────────────────────────

// ───────────────────────────── menu & settings panel ─────────────────────────────

function updateMenuBadge() {
    const st = hasChat() ? getState() : null;
    const n = st?.active.length ?? 0;
    $('#lw_menu_count').text(isGenerating() ? '…' : n ? String(n) : '').toggle(isGenerating() || n > 0);
}

function addMenuItem() {
    const menu = $('#extensionsMenu');
    if (!menu.length) return;
    menu.append(`
        <div id="lw_menu" class="list-group-item flex-container flexGap5 interactable" tabindex="0">
            <div class="fa-solid fa-earth-europe extensionsMenuExtensionButton"></div>
            <span>Living World</span>
            <span id="lw_menu_count" class="lw-badge" style="display:none"></span>
        </div>`);
    $('#lw_menu').on('click', openPopup);
}

/** Connection profiles as [id, label, why-not-usable]. Profiles SillyTavern won't send through are listed but disabled, with the reason. */
function profileOptions() {
    const c = ctx();
    const svc = c.ConnectionManagerRequestService;
    let all = [];
    try { all = c.extensionSettings?.connectionManager?.profiles ?? []; } catch { all = []; }
    if (!svc || c.extensionSettings?.disabledExtensions?.includes('connection-manager')) return [['', 'Same as the chat']];
    const rows = all.map(p => {
        let why = '';
        try { if (!svc.isProfileSupported?.(p)) why = !p.api ? 'no API saved' : 'API not supported'; } catch { why = 'not usable'; }
        return [p.id, p.name || '(unnamed)', why];
    }).sort((a, b) => (!!a[2] - !!b[2]) || a[1].localeCompare(b[1]));
    return [['', 'Same as the chat'], ...rows];
}

/** The chosen connection profile, the kind of completion it uses, and the presets available for that kind. */
function connectionInfo(profileId) {
    const c = ctx();
    if (!profileId) return null;
    const prof = c.extensionSettings?.connectionManager?.profiles?.find(p => p.id === profileId);
    if (!prof) return { missing: true };
    const type = c.CONNECT_API_MAP?.[prof.api]?.selected ?? '';
    let names = [];
    try { names = c.getPresetManager?.(type)?.getAllPresets?.() ?? []; } catch { names = []; }
    names = [...new Set(names.filter(n => n && n !== '<None>'))];
    const kind = type === 'openai' ? 'Chat completion' : type === 'textgenerationwebui' ? 'Text completion' : '';
    return { prof, type, kind, names };
}

/** Fill the preset dropdown for the chosen profile, and the line saying what generated events will use. */
function renderConnection() {
    const sel = $('#lw_preset');
    if (!sel.length) return;
    const profiles = profileOptions();
    $('#lw_profile').html(profiles.map(([v, l, why]) => `<option value="${esc(v)}"${why && v !== settings.genProfile ? ' disabled' : ''}>${esc(l)}${why ? ` (${why})` : ''}</option>`).join(''));
    if (settings.genProfile && !profiles.some(([v]) => v === settings.genProfile)) {
        $('#lw_profile').append(`<option value="${esc(settings.genProfile)}">(missing profile)</option>`);
    }
    $('#lw_profile').val(settings.genProfile);

    const info = connectionInfo(settings.genProfile);
    const cur = settings.genPreset ?? '';
    const opts = [['', 'None: API defaults']];
    if (info && !info.missing) {
        opts.push([PROFILE_PRESET, `The profile's own${info.prof.preset ? ` (${info.prof.preset})` : ' (none set)'}`]);
        for (const n of info.names) opts.push([n, n]);
        if (cur && cur !== PROFILE_PRESET && !info.names.includes(cur)) opts.push([cur, `${cur} (not found)`]);
    }
    sel.html(opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''));
    sel.val(opts.some(([v]) => v === cur) ? cur : '');
    sel.prop('disabled', !info || info.missing);
    $('#lw_preset_row').toggleClass('is-disabled', !info || info.missing);

    let line;
    if (!info) line = 'Using the chat\'s own connection and settings. Pick a profile to give generated events their own model and preset.';
    else if (info.missing) line = 'That connection profile no longer exists; generated events will fail until you pick another.';
    else {
        const p = cur === PROFILE_PRESET ? (info.prof.preset || 'none') : cur || 'API defaults';
        line = `${info.kind || 'Unknown API'}${info.prof.model ? ` · ${info.prof.model}` : ''} · preset: ${p}`;
        if (info.kind === 'Chat completion' && cur) line += '. Only its generation settings (temperature and the like) are used, not its prompts.';
    }
    const chosen = profiles.find(([v]) => v === settings.genProfile);
    if (chosen?.[2]) line = `"${chosen[1]}" can't be used: ${chosen[2]}. In Connection Profiles, select it, tick API in the fields to save, and update it.`;
    else if (profiles.some(([, , why]) => why === 'no API saved')) line += ' Greyed-out profiles were saved without their API; re-save them with API ticked to use them here.';
    $('#lw_conn_note').text(line);
}

function renderTagRows() {
    const tags = (ctx().tags ?? []).map(t => t.name).filter(Boolean).sort((a, b) => a.localeCompare(b));
    const rows = (settings.tagProfiles ?? []).map((p, i) => `
        <div class="lw-tagrow" data-i="${i}">
            <div class="lw-tagrow-head">
                <i class="fa-solid fa-tag lw-p-icon"></i>
                <select class="text_pole" data-tp="tag"><option value="">Pick a tag…</option>${tags.map(t => `<option ${t === p.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
                <label class="checkbox_label lw-mini" title="No new events at all for cards with this tag"><input type="checkbox" data-tp="quiet" ${p.quiet ? 'checked' : ''}><span>Quiet</span></label>
                <div class="menu_button lw-p-icon-btn" data-tp-del title="Remove"><i class="fa-solid fa-trash-can"></i></div>
            </div>
            <div class="lw-tagrow-fields">
                <label class="lw-mini" title="A new event about once every … replies (empty = default)">every<input class="text_pole lw-num" type="number" min="1" max="200" data-tp="everyN" value="${esc(p.everyN ?? '')}"></label>
                ${TIERS.map(t => `<label class="lw-mini" title="${TIER_LABEL[t]} weight (empty = default)"><i class="fa-solid ${TIER_ICON[t]}"></i><input class="text_pole lw-num" type="number" min="0" max="100" data-tp="w.${t}" value="${esc(p.weights?.[t] ?? '')}"></label>`).join('')}
                ${SEVERITIES.map(sv => `<label class="lw-mini" title="World severity: ${cap(sv)} weight (empty = default)">${sv[0].toUpperCase()}<input class="text_pole lw-num" type="number" min="0" max="100" data-tp="s.${sv}" value="${esc(p.severity?.[sv] ?? '')}"></label>`).join('')}
            </div>
        </div>`).join('');
    $('#lw_tag_rows').html(rows || '<div class="lw-p-empty">No per-tag mixes yet.</div>');
}

/** The status card at the top of the panel: on/off, what's running in this chat, and whether scene sense is holding. */
function renderPanelCard() {
    const card = $('#lw_p_card');
    if (!card.length) return;
    const on = !!settings.enabled;
    const st = hasChat() ? getState() : null;
    let held = false;
    try { held = !!(st && sceneState().held); } catch { held = false; }
    const gen = isGenerating();
    card.toggleClass('is-off', !on);
    $('#lw_p_badge')
        .text(!on ? 'Off' : held ? 'Held' : 'On')
        .toggleClass('is-off', !on)
        .toggleClass('is-held', on && held);
    const active = st?.active ?? [];
    const pending = st?.pending ?? [];
    const chips = [
        ...pending.map(ev => `<span class="lw-p-chip is-pending" title="Waiting for your OK"><i class="fa-solid fa-circle-question"></i>${esc(ev.title)}</span>`),
        ...active.map(ev => `<span class="lw-p-chip lw-${ev.tier}${ev.stage === 'resolved' ? ' is-over' : ''}" title="${esc(TIER_LABEL[ev.tier] ?? '')} · ${esc(cap(ev.stage))}"><i class="fa-solid ${ev.pulled ? 'fa-flag' : TIER_ICON[ev.tier]}"></i>${esc(ev.title)}</span>`),
    ];
    if (gen) chips.push('<span class="lw-p-chip is-writing"><i class="fa-solid fa-feather-pointed fa-beat-fade"></i>Writing…</span>');
    $('#lw_p_strip').html(chips.join('') || `<span class="lw-p-strip-empty">${st ? 'Nothing happening in the background yet' : 'Open a chat to see its events'}</span>`);
    const parts = [];
    if (!st) parts.push('No chat open');
    else {
        parts.push(`${active.length} running`);
        if (pending.length) parts.push(`${pending.length} waiting for your OK`);
        parts.push(`about one every ${settings.everyN} replies`);
        if (held) parts.push('scene sense is holding new events');
    }
    $('#lw_p_line').text(parts.join(' · '));
    $('#lw_open').toggleClass('disabled', !st);
}

/** One collapsible group in the panel, styled like Mode Switcher's cards. */
const group = (id, icon, title, sub, body, open = false) => `
    <details class="lw-p-group" data-g="${id}"${open ? ' open' : ''}>
        <summary class="lw-p-group-head">
            <i class="fa-solid ${icon} lw-p-icon"></i>
            <span class="lw-p-group-text"><span class="lw-p-group-name">${title}</span><span class="lw-p-group-sub">${sub}</span></span>
            <i class="fa-solid fa-chevron-down lw-p-caret"></i>
        </summary>
        <div class="lw-p-list">${body}</div>
    </details>`;

/** A labelled row with a control on the right. */
const row = (label, control, title = '') => `<div class="lw-p-row"${title ? ` title="${title}"` : ''}><span class="lw-p-label">${label}</span>${control}</div>`;
/** A checkbox row. */
const check = (path, label, title = '') => `<label class="lw-p-row lw-p-check"${title ? ` title="${title}"` : ''}><input type="checkbox" data-lw="${path}"><span class="lw-p-label">${label}</span></label>`;
const num = (path, min, max, title = '') => `<input class="text_pole lw-num" type="number" min="${min}" max="${max}" data-lw="${path}"${title ? ` title="${title}"` : ''}>`;
const note = html => `<div class="lw-p-note">${html}</div>`;
const sub = text => `<div class="lw-p-sub">${text}</div>`;

function addSettingsPanel() {
    const tierRows = TIERS.map(t => `
        <div class="lw-p-row lw-p-tier lw-${t}">
            <label class="lw-p-check-inline"><input type="checkbox" data-lw="tiers.${t}.on"><i class="fa-solid ${TIER_ICON[t]}"></i><span>${TIER_LABEL[t]}</span></label>
            ${num(`tiers.${t}.weight`, 0, 100, 'Weight: how often this tier is picked compared with the others')}
        </div>`).join('');
    const sevRows = SEVERITIES.map(s => row(cap(s), num(`severity.${s}`, 0, 100))).join('');
    const holdSel = k => `<select class="text_pole lw-sel" data-lw="hold.${k}"><option value="all">Hold all events</option><option value="light">News and Cast only</option><option value="off">Don't hold</option></select>`;

    const html = `
    <div class="lw-settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b><i class="fa-solid fa-earth-europe"></i> Living World</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="checkbox_label lw-p-master"><input type="checkbox" data-lw="enabled"><span>Enabled</span></label>

                <div class="lw-p-card" id="lw_p_card">
                    <div class="lw-p-card-head">
                        <i class="fa-solid fa-earth-europe lw-p-card-icon"></i>
                        <span class="lw-p-card-name">This chat</span>
                        <span class="lw-p-badge" id="lw_p_badge"></span>
                    </div>
                    <div class="lw-p-strip" id="lw_p_strip"></div>
                    <div class="lw-p-card-line" id="lw_p_line"></div>
                    <div class="lw-p-card-actions">
                        <div class="menu_button lw-p-primary" id="lw_open"><i class="fa-solid fa-up-right-from-square"></i><span>Open for this chat</span></div>
                    </div>
                </div>

                <div class="lw-p-groups">
                ${group('show', 'fa-display', 'Display', 'Ticker and pop-ups', `
                    ${check('ticker', 'Ticker of current events above the chat')}
                    ${check('tickerMobile', '…on phones too')}
                    ${check('toast', 'Pop-up when an event starts')}
                    ${check('trackerScene', "Show events in Tracker Styles' Scene tab")}
                `)}
                ${group('pace', 'fa-gauge-high', 'Pacing', 'How often events come and how long they last', `
                    ${row('A new event about once every … replies', num('everyN', 1, 200))}
                    ${row('At least … replies between new events', num('minGap', 0, 100))}
                    ${row('One for sure after … replies without one (0 = off)', num('maxGap', 0, 300), 'If this many replies go by with no new event, one starts for sure. 0 = no limit.')}
                    ${row('Background events at the same time (at most)', num('maxActive', 1, 5))}
                    ${row('Event length', `<select class="text_pole lw-sel" data-lw="length" data-type="number"><option value="0.6">Short</option><option value="1">Normal</option><option value="1.6">Long</option></select>`)}
                `)}
                ${group('mix', 'fa-layer-group', 'Event mix', 'Tiers, weights and world severity', `
                    ${sub('Tiers · weight')}
                    ${tierRows}
                    ${row('Replies between cosmic events (at least)', num('tiers.cosmic.minApart', 0, 2000))}
                    ${sub('World event severity · weight')}
                    ${sevRows}
                    ${check('reachScene', 'Let dangerous and cosmic events reach the scene on their own')}
                `)}
                ${group('hold', 'fa-pause', 'Scene sense', "Hold events while a scene shouldn't be interrupted", `
                    ${note('Holds new events (and hides current ones from the prompt) while a scene shouldn\'t be interrupted. Story hooks are never hidden.')}
                    ${row('Intimate scenes', holdSel('intimate'))}
                    ${row('Fights and danger', holdSel('combat'))}
                    ${check('hold.hide', 'Hide current background events from the prompt while held')}
                    ${check('hold.useTracker', "Use Tracker's state of dress as a sign of an intimate scene")}
                    ${row('Messages to look at', num('hold.scan', 1, 6))}
                    ${row('Keyword hits needed', num('hold.minHits', 1, 20))}
                    <details class="lw-p-keywords"><summary>Keywords</summary>
                        <label>Intimate (comma-separated; a word matches anything starting with it)</label>
                        <textarea class="text_pole" rows="3" data-lw="hold.keywords.intimate"></textarea>
                        <label>Fights and danger</label>
                        <textarea class="text_pole" rows="3" data-lw="hold.keywords.combat"></textarea>
                        <div class="lw-p-tools"><span class="lw-p-link" id="lw_kw_reset"><i class="fa-solid fa-rotate-left"></i> Reset keywords</span></div>
                    </details>
                `)}
                ${group('story', 'fa-clock', 'Story and time', 'Tracker awareness, time skips, follow-ups', `
                    ${check('timeAware', "Match the story's time, season and weather (from Tracker)")}
                    ${check('avoidPresent', 'Keep events away from characters who are in the scene (from Tracker)')}
                    ${sub('Time skips')}
                    ${check('timeSkip.on', "Move the world on when Tracker's clock jumps ahead")}
                    ${row('Counts as a skip from … hours', num('timeSkip.minHours', 1, 240))}
                    ${sub('Follow-ups')}
                    ${row('Chance an event leads to a follow-up (%)', num('followChance', 0, 100))}
                    ${row('Follow-up comes … to … replies later', `<span class="lw-p-pair">${num('followMin', 1, 200)}${num('followMax', 1, 400)}</span>`)}
                `)}
                ${group('lore', 'fa-book', 'Lorebooks and history', 'Cast from your books; recording big events', `
                    ${check('lore.on', "Give generated events people, groups and places from the chat's lorebooks")}
                    ${check('lore.recurring', 'Remember who turns up, and let them come back')}
                    ${row("Cast events about your persona's own people (%)", num('personaShare', 0, 100))}
                    ${note('Book events can use <code>{{ally}}</code>, <code>{{enemy}}</code>, <code>{{person}}</code>, <code>{{org}}</code>, <code>{{place}}</code> and <code>{{close}}</code> (someone from a cast member\'s "Key people").')}
                    ${sub('Lasting history')}
                    ${row('When a big event ends', `<select class="text_pole lw-sel" data-lw="record.mode"><option value="ask">Offer to record it</option><option value="auto">Record it automatically</option><option value="off">Don't record</option></select>`)}
                    ${row('Counts as big from', `<select class="text_pole lw-sel" data-lw="record.min"><option value="moderate">World · Moderate</option><option value="dangerous">World · Dangerous</option></select>`)}
                    ${note('Cosmic events and story hooks always count. Recorded history becomes a keyword entry ("History · …") in the lorebook you choose.')}
                `)}
                ${group('mood', 'fa-temperature-half', 'World mood', 'Meters set per event book', `
                    ${check('meters.on', 'Track world mood meters (set per event book)')}
                    ${check('meters.shape', 'Let the mood shape the mix (tense = more World, Rumor and dangerous events)')}
                    ${check('meters.line', 'Add a short "World mood" line to the prompt')}
                    ${row('Meters ease back 1 point every … rounds', num('meters.driftEvery', 1, 50))}
                `)}
                ${group('conn', 'fa-plug', 'Connection', 'Profile and completion preset for generated events', `
                    ${row('Connection profile', '<select class="text_pole lw-sel" id="lw_profile" data-lw="genProfile"></select>')}
                    <div class="lw-p-row" id="lw_preset_row"><span class="lw-p-label">Completion preset</span><select class="text_pole lw-sel" id="lw_preset" data-lw="genPreset"></select></div>
                    <div class="lw-p-note" id="lw_conn_note"></div>
                `)}
                ${group('gen', 'fa-feather-pointed', 'Generated events', 'Let the model write new events', `
                    ${check('generation', 'Let the model write new events (one short extra request per event)')}
                    ${row('Approve events before the model sees them', `<select class="text_pole lw-sel" data-lw="approve"><option value="off">No</option><option value="generated">Generated ones</option><option value="all">All automatic ones</option></select>`)}
                    ${check('repeatCheck', 'Retry once when a generated event is too close to a recent one')}
                    ${row('Generated share when a book has events too (%)', num('genShare', 0, 100))}
                    ${row('Recent messages it reads', num('genContext', 0, 30))}
                    ${row('Max tokens for the request', num('genTokens', 100, 4000))}
                `)}
                ${group('tags', 'fa-tags', 'Per-tag mix', 'Different pacing or tiers for tagged cards', `
                    ${note('For cards with a tag: how often events come, tier weights, or no events at all. The first matching row wins; empty fields use the defaults.')}
                    <div id="lw_tag_rows"></div>
                    <div class="lw-p-row lw-p-add"><div class="menu_button lw-p-new" id="lw_tag_add"><i class="fa-solid fa-plus"></i><span>Add a tag</span></div></div>
                `)}
                ${group('prompt', 'fa-terminal', 'Prompt', 'Injection depth and recent history', `
                    ${row('Injection depth', num('depth', 0, 50))}
                    ${check('historyLine', 'Remind the model of recent finished events (titles only)')}
                    ${row('How many', num('historySize', 1, 10))}
                `)}
                </div>
                <div class="lw-p-hint">Open from the wand menu, the ticker, or <code>/lw</code>. Book events are entries titled <code>Event · News · Title</code> or <code>Event · World · Moderate · Title</code>; see the README for the <code>Breaking:</code> / <code>Developing:</code> / <code>Resolved:</code> lines.</div>
            </div>
        </div>
    </div>`;
    $('#extensions_settings2').append(html);
    const root = $('.lw-settings');
    renderConnection();
    const get = path => path.split('.').reduce((o, k) => o?.[k], settings);
    const set = (path, v) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((o, k) => o[k], settings)[last] = v; };
    const fill = () => root.find('[data-lw]').each(function () {
        const v = get(this.dataset.lw);
        if (this.type === 'checkbox') this.checked = !!v; else this.value = String(v ?? defaultsFor(this.dataset.lw) ?? '');
    });
    fill();
    root.on('change', '[data-lw]', function () {
        const path = this.dataset.lw;
        let v;
        if (this.type === 'checkbox') v = this.checked;
        else if (this.type === 'number' || this.dataset.type === 'number') {
            v = Number(this.value);
            if (!Number.isFinite(v)) v = get(path);
            if (this.type === 'number' && this.min !== '') v = Math.max(Number(this.min), v);
            if (this.type === 'number' && this.max !== '') v = Math.min(Number(this.max), v);
            this.value = String(v);
        } else v = this.value;
        set(path, v);
        saveSettings();
        refresh();
        renderPanelCard();
    });
    root.on('change', '#lw_profile, #lw_preset', function () {
        if (this.id === 'lw_profile') {
            const info = connectionInfo(settings.genProfile);
            const cur = settings.genPreset ?? '';
            if (cur && cur !== PROFILE_PRESET && !(info?.names ?? []).includes(cur)) { settings.genPreset = ''; saveSettings(); }
        }
        renderConnection();
    });
    $('#lw_kw_reset').on('click', () => { settings.hold.keywords = { ...DEFAULT_KEYWORDS }; saveSettings(); fill(); });
    $('#lw_open').on('click', () => { if (hasChat()) openPopup(); });
    renderPanelCard();

    renderTagRows();
    $('#lw_tag_add').on('click', () => { settings.tagProfiles.push({ tag: '', everyN: '', weights: {}, quiet: false }); saveSettings(); renderTagRows(); });
    $('#lw_tag_rows').on('change input', '[data-tp]', function () {
        const i = Number($(this).closest('.lw-tagrow').data('i'));
        const p = settings.tagProfiles[i];
        if (!p) return;
        const k = this.dataset.tp;
        if (k === 'quiet') p.quiet = this.checked;
        else if (k === 'tag') p.tag = this.value;
        else if (k === 'everyN') p.everyN = this.value === '' ? '' : Math.max(1, Number(this.value) || 1);
        else if (k.startsWith('w.')) { p.weights = p.weights ?? {}; p.weights[k.slice(2)] = this.value === '' ? '' : Math.max(0, Number(this.value) || 0); }
        else if (k.startsWith('s.')) { p.severity = p.severity ?? {}; p.severity[k.slice(2)] = this.value === '' ? '' : Math.max(0, Number(this.value) || 0); }
        saveSettings();
        refresh();
    });
    $('#lw_tag_rows').on('click', '[data-tp-del]', function () {
        settings.tagProfiles.splice(Number($(this).closest('.lw-tagrow').data('i')), 1);
        saveSettings();
        renderTagRows();
    });
    root.find('.inline-drawer-toggle').on('click', () => { renderConnection(); renderTagRows(); });
    root.find('.lw-p-group[data-g="conn"]').on('toggle', function () { if (this.open) renderConnection(); });
}

// ───────────────────────────── slash command ─────────────────────────────

function registerSlashCommand() {
    const { SlashCommandParser, SlashCommand } = ctx();
    if (!SlashCommandParser || !SlashCommand) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'livingworld',
        aliases: ['lw'],
        callback: async (_args, value) => {
            const [cmd, arg, src] = String(value ?? '').trim().toLowerCase().split(/\s+/);
            const st = hasChat() ? getState() : null;
            if (!cmd || cmd === 'open') { openPopup(); return ''; }
            if (!st) return '';
            if (cmd === 'pause' || cmd === 'resume') { st.paused = cmd === 'pause'; commit(); return ''; }
            if (cmd === 'hold') { st.holdOverride = ['on', 'off'].includes(arg) ? arg : 'auto'; commit(); return ''; }
            if (cmd === 'end') { st.active.forEach(ev => { ev.pulled = false; if (ev.text.resolved) { ev.stage = 'resolved'; ev.left = 1; } else finish(st, ev); }); commit(); return ''; }
            if (cmd === 'pull') {
                const ev = arg ? st.active.find(a => a.title.toLowerCase().includes(arg)) : st.active.find(a => !a.pulled);
                if (ev) { pull(st, ev, true); commit(); return ev.title; }
                return '';
            }
            if (cmd === 'roll') {
                let kind = null;
                if (arg && arg !== 'any') {
                    const [t, s] = arg.split(':');
                    const tier = TIER_ALIAS[t];
                    if (!tier) { toastr.warning(`Unknown tier "${t}"`, 'Living World'); return ''; }
                    kind = { tier, severity: tier === 'world' ? (SEVERITIES.includes(s) ? s : 'minor') : null };
                }
                const ev = await startEvent(kind, src === 'book' ? 'book' : src === 'gen' || src === 'generate' ? 'generate' : 'auto');
                return ev ? ev.title : '';
            }
            if (cmd === 'focus') {
                // /lw focus cast,place,time,scene [tier[:severity]] [| idea]
                const raw = String(value ?? '').trim().replace(/^focus\s*/i, '');
                const [head, ...ideaParts] = raw.split('|');
                const [keys = '', tierArg = ''] = head.trim().split(/\s+/);
                const want = keys.toLowerCase() === 'all' ? ['cast', 'place', 'time'] : keys.toLowerCase().split(',');
                const focus = { cast: want.includes('cast'), place: want.includes('place'), time: want.includes('time'), scene: want.includes('scene'), idea: ideaParts.join('|').trim() };
                let kind = null;
                if (tierArg) { const [t, sv] = tierArg.toLowerCase().split(':'); const tier = TIER_ALIAS[t]; if (tier) kind = { tier, severity: tier === 'world' ? (SEVERITIES.includes(sv) ? sv : 'minor') : null }; }
                const ev = await startEvent(kind, 'generate', { focus });
                return ev ? ev.title : '';
            }
            if (cmd === 'skip') {
                const h = { hours: 8, overnight: 14, day: 26, days: 72, week: 168, month: 720 }[arg] ?? (Number(arg) || 14);
                await applyTimeSkip(st, h, { manual: true });
                return '';
            }
            if (cmd === 'float' || cmd === 'pullout') { openWorkspace(null, { mode: 'float' }); return ''; }
            if (cmd === 'status') return buildInjection(st);
            return '';
        },
        helpString: 'Living World. <code>/lw</code> opens it. <code>/lw roll [news|rumor|cast|world:minor|world:moderate|world:dangerous|cosmic] [book|gen]</code> starts an event, <code>/lw pull [part of a title]</code> makes an event a story hook, <code>/lw focus cast,place,time,scene [tier] | idea</code> generates an event built around the current story, <code>/lw end</code> wraps up the active ones, <code>/lw hold on|off|auto</code> sets scene sense for this chat, <code>/lw pause</code> and <code>/lw resume</code>, <code>/lw skip [overnight|day|days|week|month|hours]</code> skips time ahead, <code>/lw float</code> opens it pulled out, <code>/lw status</code> returns what the model sees.',
    }));
}

// ───────────────────────────── boot ─────────────────────────────

function refresh() {
    updateInjection();
    updateMenuBadge();
    renderTicker();
    refreshWorkspace();
    renderPanelCard();
}

jQuery(async () => {
    try {
        loadSettings();
        hooks.changed = () => { updateMenuBadge(); renderTicker(); refreshWorkspace(); refreshDock(); renderPanelCard(); };
        addSettingsPanel();
        addMenuItem();
        registerSlashCommand();
        const { eventSource, event_types } = ctx();
        eventSource.on(event_types.MESSAGE_RECEIVED, () => { onReply().catch(err => console.error(LOG, err)); });
        if (event_types.WORLDINFO_UPDATED) eventSource.on(event_types.WORLDINFO_UPDATED, () => invalidateLore());
        eventSource.on(event_types.CHAT_CHANGED, () => {
            invalidateLore();
            const st = hasChat() ? getState() : null;
            if (st && st.lastCount === null) {
                st.lastCount = replyRounds();
                saveState();
            }
            refresh();
            if (st) loadPool().then(refresh).catch(() => {});
        });
        eventSource.on(event_types.MESSAGE_DELETED, () => {
            const st = hasChat() ? getState() : null;
            if (st) {
                const n = replyRounds();
                if (n < (st.lastCount ?? 0)) { st.lastCount = n; saveState(); }
            }
        });
        // Scene sense depends on the newest message (often the user's), so recheck right before each prompt is built.
        // Before each prompt: catch a time skip Tracker just recorded, and recheck scene sense (the user's newest message counts).
        if (event_types.GENERATION_AFTER_COMMANDS) eventSource.on(event_types.GENERATION_AFTER_COMMANDS, async (_type, _opts, dryRun) => {
            if (dryRun) return;
            try { await checkTimeSkip(); } catch { /* ignore */ }
            try { updateInjection(); renderTicker(); } catch { /* ignore */ }
        });
        eventSource.on(event_types.MESSAGE_SENT ?? 'message_sent', () => renderTicker());
        refresh();
        window.LivingWorld = {
            open: openPopup, roll: startEvent, editBook, state: getState, settings: () => settings,
            injection: () => buildInjection(getState()), scene: sceneState, now: storyNow, present: presentNames,
            sceneHtml, sceneSig,
            // for Yggdrasil's world band
            meters: metersNow, generating: () => isGenerating(), progress: () => getProgress() ?? null,
        };
        console.log(LOG, 'ready');
    } catch (err) {
        console.error(LOG, 'failed to start', err);
    }
});
