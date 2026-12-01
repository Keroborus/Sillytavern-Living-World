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
    editEvent, writeEventToBook, bookRef, replyRounds,
    approvePending, dropPending, rerollPending, recordHistory, resolveHistoryBook,
} from './core.js';
import { invalidateLore } from './lore.js';
import { openWorkspace, refreshWorkspace, editBook, closeWorkspace, sceneHtml, sceneSig, refreshDock } from './ws.js';
import { checkTimeSkip, applyTimeSkip } from './core.js';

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

function renderTicker() {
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

function profileOptions() {
    let list = [];
    try { list = ctx().ConnectionManagerRequestService?.getSupportedProfiles?.() ?? []; } catch { list = []; }
    return [['', 'Same as the chat'], ...list.map(p => [p.id, p.name])];
}

function renderTagRows() {
    const tags = (ctx().tags ?? []).map(t => t.name).filter(Boolean).sort((a, b) => a.localeCompare(b));
    const rows = (settings.tagProfiles ?? []).map((p, i) => `
        <div class="lw-tagrow" data-i="${i}">
            <select class="text_pole" data-tp="tag"><option value="">Pick a tag…</option>${tags.map(t => `<option ${t === p.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
            <label class="lw-mini" title="A new event about once every … replies (empty = default)">every<input class="text_pole lw-num" type="number" min="1" max="200" data-tp="everyN" value="${esc(p.everyN ?? '')}"></label>
            ${TIERS.map(t => `<label class="lw-mini" title="${TIER_LABEL[t]} weight (empty = default)"><i class="fa-solid ${TIER_ICON[t]}"></i><input class="text_pole lw-num" type="number" min="0" max="100" data-tp="w.${t}" value="${esc(p.weights?.[t] ?? '')}"></label>`).join('')}
            <span class="lw-mini lw-muted" title="World severity weights (empty = default)">sev</span>
            ${SEVERITIES.map(sv => `<label class="lw-mini" title="${cap(sv)} weight (empty = default)">${sv[0].toUpperCase()}<input class="text_pole lw-num" type="number" min="0" max="100" data-tp="s.${sv}" value="${esc(p.severity?.[sv] ?? '')}"></label>`).join('')}
            <label class="checkbox_label lw-mini" title="No new events at all for cards with this tag"><input type="checkbox" data-tp="quiet" ${p.quiet ? 'checked' : ''}><span>quiet</span></label>
            <div class="menu_button fa-solid fa-trash-can" data-tp-del title="Remove"></div>
        </div>`).join('');
    $('#lw_tag_rows').html(rows || '<small class="lw-muted">No per-tag mixes yet.</small>');
}

function addSettingsPanel() {
    const tierRows = TIERS.map(t => `
        <div class="lw-row">
            <label class="checkbox_label"><input type="checkbox" data-lw="tiers.${t}.on"><span><i class="fa-solid ${TIER_ICON[t]}"></i> ${TIER_LABEL[t]}</span></label>
            <input class="text_pole lw-num" type="number" min="0" max="100" data-lw="tiers.${t}.weight" title="Weight: how often this tier is picked compared with the others">
        </div>`).join('');
    const sevRows = SEVERITIES.map(s => `
        <div class="lw-row"><span>${cap(s)}</span><input class="text_pole lw-num" type="number" min="0" max="100" data-lw="severity.${s}"></div>`).join('');
    const holdSel = k => `<select class="text_pole lw-sel" data-lw="hold.${k}"><option value="all">Hold all events</option><option value="light">News and Cast only</option><option value="off">Don't hold</option></select>`;
    const html = `
    <div class="lw-settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Living World</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <div class="menu_button menu_button_icon" id="lw_open"><i class="fa-solid fa-earth-europe"></i> Open for this chat</div>
                <label class="checkbox_label"><input type="checkbox" data-lw="enabled"><span>Enabled</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="ticker"><span>Show a ticker of current events above the chat</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="tickerMobile"><span>…on phones too</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="toast"><span>Pop-up when an event starts</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="trackerScene"><span>Show events in Tracker Styles' Scene tab</span></label>
                <div class="lw-row"><span>A new event about once every … replies</span><input class="text_pole lw-num" type="number" min="1" max="200" data-lw="everyN"></div>
                <div class="lw-row"><span>At least … replies between new events</span><input class="text_pole lw-num" type="number" min="0" max="100" data-lw="minGap"></div>
                <div class="lw-row" title="If this many replies go by with no new event, one starts for sure. 0 = no limit."><span>One for sure after … replies without one (0 = off)</span><input class="text_pole lw-num" type="number" min="0" max="300" data-lw="maxGap"></div>
                <div class="lw-row"><span>Background events at the same time (at most)</span><input class="text_pole lw-num" type="number" min="1" max="5" data-lw="maxActive"></div>
                <div class="lw-row"><span>Event length</span>
                    <select class="text_pole lw-sel" data-lw="length" data-type="number">
                        <option value="0.6">Short</option><option value="1">Normal</option><option value="1.6">Long</option>
                    </select>
                </div>

                <h4>Tiers <small class="lw-muted">(weight)</small></h4>
                ${tierRows}
                <div class="lw-row"><span>Replies between cosmic events (at least)</span><input class="text_pole lw-num" type="number" min="0" max="2000" data-lw="tiers.cosmic.minApart"></div>
                <h4>World event severity <small class="lw-muted">(weight)</small></h4>
                ${sevRows}
                <label class="checkbox_label"><input type="checkbox" data-lw="reachScene"><span>Let dangerous and cosmic events reach the scene on their own</span></label>

                <h4>Scene sense</h4>
                <small class="lw-muted">Holds new events (and hides current ones from the prompt) while a scene shouldn't be interrupted. Story hooks are never hidden.</small>
                <div class="lw-row"><span>Intimate scenes</span>${holdSel('intimate')}</div>
                <div class="lw-row"><span>Fights and danger</span>${holdSel('combat')}</div>
                <label class="checkbox_label"><input type="checkbox" data-lw="hold.hide"><span>Hide current background events from the prompt while held</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="hold.useTracker"><span>Use Tracker's state of dress as a sign of an intimate scene</span></label>
                <div class="lw-row"><span>Messages to look at</span><input class="text_pole lw-num" type="number" min="1" max="6" data-lw="hold.scan"></div>
                <div class="lw-row"><span>Keyword hits needed</span><input class="text_pole lw-num" type="number" min="1" max="20" data-lw="hold.minHits"></div>
                <details class="lw-details"><summary>Keywords</summary>
                    <label>Intimate (comma-separated; a word matches anything starting with it)</label>
                    <textarea class="text_pole" rows="3" data-lw="hold.keywords.intimate"></textarea>
                    <label>Fights and danger</label>
                    <textarea class="text_pole" rows="3" data-lw="hold.keywords.combat"></textarea>
                    <div class="menu_button menu_button_icon" id="lw_kw_reset"><i class="fa-solid fa-rotate-left"></i> Reset keywords</div>
                </details>

                <h4>Story awareness</h4>
                <label class="checkbox_label"><input type="checkbox" data-lw="timeAware"><span>Match the story's time, season and weather (from Tracker)</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="avoidPresent"><span>Keep events away from characters who are in the scene (from Tracker)</span></label>

                <h4>Time skips</h4>
                <label class="checkbox_label"><input type="checkbox" data-lw="timeSkip.on"><span>Move the world on when Tracker's clock jumps ahead</span></label>
                <div class="lw-row"><span>Counts as a skip from … hours</span><input class="text_pole lw-num" type="number" min="1" max="240" data-lw="timeSkip.minHours"></div>

                <h4>Follow-ups</h4>
                <div class="lw-row"><span>Chance an event leads to a follow-up (%)</span><input class="text_pole lw-num" type="number" min="0" max="100" data-lw="followChance"></div>
                <div class="lw-row"><span>Follow-up comes … to … replies later</span><span><input class="text_pole lw-num" type="number" min="1" max="200" data-lw="followMin"> <input class="text_pole lw-num" type="number" min="1" max="400" data-lw="followMax"></span></div>

                <h4>Your lorebooks</h4>
                <label class="checkbox_label"><input type="checkbox" data-lw="lore.on"><span>Give generated events people, groups and places from the chat's lorebooks</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="lore.recurring"><span>Remember who turns up, and let them come back</span></label>
                <div class="lw-row"><span>Cast events about your persona's own people (%)</span><input class="text_pole lw-num" type="number" min="0" max="100" data-lw="personaShare"></div>
                <small class="lw-muted">Book events can use <code>{{ally}}</code>, <code>{{enemy}}</code>, <code>{{person}}</code>, <code>{{org}}</code>, <code>{{place}}</code> and <code>{{close}}</code> (someone from a cast member's "Key people").</small>

                <h4>Lasting history</h4>
                <div class="lw-row"><span>When a big event ends</span>
                    <select class="text_pole lw-sel" data-lw="record.mode"><option value="ask">Offer to record it</option><option value="auto">Record it automatically</option><option value="off">Don't record</option></select></div>
                <div class="lw-row"><span>Counts as big from</span>
                    <select class="text_pole lw-sel" data-lw="record.min"><option value="moderate">World · Moderate</option><option value="dangerous">World · Dangerous</option></select></div>
                <small class="lw-muted">Cosmic events and story hooks always count. Recorded history becomes a keyword entry ("History · …") in the lorebook you choose.</small>

                <h4>World mood</h4>
                <label class="checkbox_label"><input type="checkbox" data-lw="meters.on"><span>Track world mood meters (set per event book)</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="meters.shape"><span>Let the mood shape the mix (tense = more World, Rumor and dangerous events)</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="meters.line"><span>Add a short "World mood" line to the prompt</span></label>
                <div class="lw-row"><span>Meters ease back 1 point every … rounds</span><input class="text_pole lw-num" type="number" min="1" max="50" data-lw="meters.driftEvery"></div>

                <h4>Generated events</h4>
                <div class="lw-row"><span>Approve events before the model sees them</span>
                    <select class="text_pole lw-sel" data-lw="approve"><option value="off">No</option><option value="generated">Generated ones</option><option value="all">All automatic ones</option></select></div>
                <label class="checkbox_label"><input type="checkbox" data-lw="repeatCheck"><span>Retry once when a generated event is too close to a recent one</span></label>
                <label class="checkbox_label"><input type="checkbox" data-lw="generation"><span>Let the model write new events (one short extra request per event)</span></label>
                <div class="lw-row"><span>Connection</span><select class="text_pole lw-sel" id="lw_profile" data-lw="genProfile"></select></div>
                <div class="lw-row"><span>Generated share when a book has events too (%)</span><input class="text_pole lw-num" type="number" min="0" max="100" data-lw="genShare"></div>
                <div class="lw-row"><span>Recent messages it reads</span><input class="text_pole lw-num" type="number" min="0" max="30" data-lw="genContext"></div>
                <div class="lw-row"><span>Max tokens for the request</span><input class="text_pole lw-num" type="number" min="100" max="4000" data-lw="genTokens"></div>

                <h4>Per-tag mix</h4>
                <small class="lw-muted">For cards with a tag: how often events come, tier weights, or no events at all. The first matching row wins; empty fields use the defaults above.</small>
                <div id="lw_tag_rows"></div>
                <div class="menu_button menu_button_icon" id="lw_tag_add"><i class="fa-solid fa-plus"></i> Add a tag</div>

                <h4>Prompt</h4>
                <div class="lw-row"><span>Injection depth</span><input class="text_pole lw-num" type="number" min="0" max="50" data-lw="depth"></div>
                <label class="checkbox_label"><input type="checkbox" data-lw="historyLine"><span>Remind the model of recent finished events (titles only)</span></label>
                <div class="lw-row"><span>How many</span><input class="text_pole lw-num" type="number" min="1" max="10" data-lw="historySize"></div>
                <small class="lw-muted">Book events: entries titled <code>Event · News · Title</code>, <code>Event · World · Moderate · Title</code> etc., with <code>Breaking:</code>, <code>Developing:</code>, <code>Resolved:</code> and optional <code>When:</code>, <code>Needs:</code>, <code>Not with:</code>, <code>Follow-up:</code>, <code>Follow-up only:</code> lines. See the README.</small>
            </div>
        </div>
    </div>`;
    $('#extensions_settings2').append(html);
    const root = $('.lw-settings');
    $('#lw_profile').html(profileOptions().map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''));
    const get = path => path.split('.').reduce((o, k) => o?.[k], settings);
    const set = (path, v) => { const ks = path.split('.'); const last = ks.pop(); ks.reduce((o, k) => o[k], settings)[last] = v; };
    const fill = () => root.find('[data-lw]').each(function () {
        const v = get(this.dataset.lw);
        if (this.type === 'checkbox') this.checked = !!v; else this.value = String(v ?? '');
    });
    fill();
    root.on('change', '[data-lw]', function () {
        const path = this.dataset.lw;
        let v;
        if (this.type === 'checkbox') v = this.checked;
        else if (this.type === 'number' || this.dataset.type === 'number') {
            v = Number(this.value);
            if (!Number.isFinite(v)) v = get(path);
            if (this.min !== '') v = Math.max(Number(this.min), v);
            if (this.max !== '') v = Math.min(Number(this.max), v);
            this.value = String(v);
        } else v = this.value;
        set(path, v);
        saveSettings();
        refresh();
    });
    $('#lw_kw_reset').on('click', () => { settings.hold.keywords = { ...DEFAULT_KEYWORDS }; saveSettings(); fill(); });
    $('#lw_open').on('click', openPopup);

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
    root.find('.inline-drawer-toggle').on('click', () => { $('#lw_profile').html(profileOptions().map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')).val(settings.genProfile); renderTagRows(); });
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
}

jQuery(async () => {
    try {
        loadSettings();
        hooks.changed = () => { updateMenuBadge(); renderTicker(); refreshWorkspace(); refreshDock(); };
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
        };
        console.log(LOG, 'ready');
    } catch (err) {
        console.error(LOG, 'failed to start', err);
    }
});
