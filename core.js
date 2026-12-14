/**
 * Living World — core: settings, per-chat state, scene sense, event pool,
 * generation, lifecycle, follow-ups and the prompt injection.
 * The UI lives in index.js and listens through `hooks.changed`.
 */

import { world_info, selected_world_info, createWorldInfoEntry } from '../../../world-info.js';
import { loreIndex, loreFor, fillLorePlaceholders, rememberPeople, recurringLines, restingNames, invalidateLore } from './lore.js';
import { normMeter, parseEffects, applyEffects, drift, tiltTier, tiltSeverity, meterPrompt, moodLine } from './meters.js';

export const MODULE = 'LivingWorld';
export const LOG = '[Living World]';
const PROMPT_KEY = 'living_world';
const IN_CHAT = 1;

export const TIERS = ['news', 'rumor', 'cast', 'world', 'cosmic'];
export const SEVERITIES = ['minor', 'moderate', 'dangerous'];
export const TIER_LABEL = { news: 'News', rumor: 'Rumor', cast: 'Cast', world: 'World', cosmic: 'Cosmic' };
export const TIER_ICON = { news: 'fa-newspaper', rumor: 'fa-comment-dots', cast: 'fa-people-group', world: 'fa-earth-americas', cosmic: 'fa-star' };
export const TIER_ALIAS = { news: 'news', rumor: 'rumor', rumour: 'rumor', rumors: 'rumor', cast: 'cast', npc: 'cast', npcs: 'cast', world: 'world', hero: 'world', cosmic: 'cosmic' };

export const TIER_BRIEF = {
    news: 'Public news: a headline, a TV segment, a news alert or something trending. Everyday, odd or funny; rarely about the cast directly.',
    rumor: 'An unconfirmed rumor: gossip, a whisper in the halls, online speculation, a tip from a contact. It may turn out true, false or to be nothing.',
    cast: 'A small, character-driven moment among the cast and the people around them, happening off-scene: a bet is placed, someone calls a movie night, a prank, a squabble over the last coffee, a gift, a cooking disaster, a group-chat argument. In keeping with who they are.',
    world: 'An event in the wider world involving other heroes, teams, agencies or governments.',
    cosmic: 'A cosmic-scale event: something in the sky, another realm or dimension, a signal from deep space, a ripple in reality. Felt or seen everywhere, understood by almost no one.',
};
export const SEVERITY_BRIEF = {
    minor: 'Severity: minor. Others are handling it; it is a talking point at most.',
    moderate: 'Severity: moderate. It may need a phone call, an expert opinion or a small team, but nobody in the scene has to drop what they are doing.',
    dangerous: 'Severity: dangerous. Real stakes somewhere else; someone close to the cast who is not in the scene might be called away to help.',
};
export const DEFAULT_SURFACE = 'a news alert, a buzzing phone, a TV in the corner, an overheard remark or someone briefly called away';

export const DEFAULT_KEYWORDS = {
    intimate: 'kissing, kissed her, kissed him, kissed them, moan, undress, naked, nude, unbutton, unzip, straddl, thrust, climax, arous, caress, grind against, nipple, bare skin, tangled sheets, lips on her, lips on his, between her thighs, between his thighs',
    combat: 'punch, gunfire, gunshot, opened fire, bullet, stab, slash, explosion, explod, grenade, ambush, attacked, fighting, bleeding, blood, parry, dodg, swung at, lunged, repulsor, arrow',
};

const DEFAULTS = Object.freeze({
    enabled: true,
    everyN: 8,
    minGap: 3,
    /** an event is guaranteed once this many rounds pass without one (0 = no limit) */
    maxGap: 25,
    maxActive: 2,
    length: 1,
    depth: 4,
    toast: true,
    historyLine: true,
    historySize: 4,
    reachScene: false,
    generation: true,
    genShare: 50,
    genContext: 10,
    genTokens: 400,
    genProfile: '',
    /** completion preset for generated events: '' = none (API defaults), PROFILE_PRESET = the profile's own, else a preset name */
    genPreset: '',
    ticker: true,
    timeAware: true,
    avoidPresent: true,
    followChance: 50,
    followMin: 6,
    followMax: 20,
    hold: {
        intimate: 'all',
        combat: 'all',
        hide: true,
        useTracker: true,
        scan: 2,
        minHits: 3,
        keywords: { ...DEFAULT_KEYWORDS },
    },
    tiers: {
        news: { on: true, weight: 34 },
        rumor: { on: true, weight: 24 },
        cast: { on: true, weight: 26 },
        world: { on: true, weight: 14 },
        cosmic: { on: true, weight: 2, minApart: 120 },
    },
    severity: { minor: 55, moderate: 30, dangerous: 15 },
    /** [{ tag, everyN, weights: {news..cosmic}, severity: {minor..dangerous}, quiet }] — first matching tag on the card wins */
    tagProfiles: [],
    tonePresetsSeeded: false,
    lore: { on: true, recurring: true },
    personaShare: 25,
    approve: 'off',
    tickerMobile: true,
    repeatCheck: true,
    record: { mode: 'ask', min: 'dangerous' },
    meters: { on: true, shape: true, line: true, driftEvery: 4 },
    timeSkip: { on: true, minHours: 6 },
    /** show the events in Tracker Styles' Scene tab */
    trackerScene: true,
    /** shared worlds: { [name]: { meters, history, npcs, recorded, clock, chats } } */
    worlds: {},
    /** window: mode 'full' | 'float', last section, floating position and size */
    ui: { mode: 'full', section: 'now', x: null, y: null, w: 440, h: 620 },
});

/** Starting mixes for the user's tone tags (seeded once; editable in Per-tag mix). */
const TONE_PRESETS = [
    { tag: 'Tone · Captivity', everyN: 24, weights: { news: 0, rumor: 60, cast: 40, world: 0, cosmic: 0 }, severity: {}, quiet: false },
    { tag: 'Tone · War & Action', everyN: 6, weights: { news: 20, rumor: 20, cast: 15, world: 40, cosmic: 5 }, severity: { minor: 25, moderate: 40, dangerous: 35 }, quiet: false },
    { tag: 'Tone · Court Intrigue', everyN: 8, weights: { news: 20, rumor: 45, cast: 25, world: 10, cosmic: 0 }, severity: {}, quiet: false },
    { tag: 'Tone · Investigation', everyN: '', weights: { news: 25, rumor: 40, cast: 15, world: 20, cosmic: 0 }, severity: {}, quiet: false },
    { tag: 'Tone · Romance', everyN: 10, weights: { news: 30, rumor: 20, cast: 45, world: 5, cosmic: 0 }, severity: { minor: 80, moderate: 20, dangerous: 0 }, quiet: false },
];

/** replies spent in each stage: [breaking, developing, resolved] */
const DURATIONS = {
    news: [3, 2, 1],
    rumor: [3, 2, 1],
    cast: [4, 2, 1],
    'world:minor': [3, 2, 1],
    'world:moderate': [4, 3, 1],
    'world:dangerous': [5, 4, 2],
    cosmic: [6, 5, 2],
};

export const ctx = () => SillyTavern.getContext();
export let settings = structuredClone(DEFAULTS);
export const hooks = { changed: () => {}, started: () => {} };
let generating = false;
export const isGenerating = () => generating;

/**
 * What the model is writing right now, for the progress card:
 * { label, step, steps: [{id, label}], started, manual, stopped } — or a short-lived { done: 'ok'|'fail'|'stopped', msg }.
 */
let progress = null;
/** The run in progress (kept after the card turns into a done/stopped notice). */
let run = null;
let progressTimer = null;
export const getProgress = () => progress;
const GEN_STEPS = [
    { id: 'lore', label: 'Reading your lore and the scene' },
    { id: 'write', label: 'Writing it' },
    { id: 'check', label: 'Checking it against recent events' },
];
function setStep(id, extra = '') {
    if (!progress || progress.done) return;
    progress.step = id;
    progress.note = extra;
    hooks.changed();
}
function finishProgress(done, msg = '') {
    if (!progress) return;
    progress = { done, msg, label: progress.label, manual: progress.manual };
    hooks.changed();
    clearTimeout(progressTimer);
    progressTimer = setTimeout(() => { if (progress?.done) { progress = null; hooks.changed(); } }, done === 'ok' ? 2500 : 7000);
}
/** Stop waiting for the model: whatever it sends back is thrown away. */
export function stopGenerating() {
    if (!progress || progress.done) return;
    progress.stopped = true;
    progress.stopResolve?.();
}

/** Per-book overrides from the event books' metadata.livingWorld, cached for the open chat. */
let bookCfg = { chat: null, off: new Set(), briefs: {}, severity: {}, surface: '', books: [], groups: [], meters: [], historyBook: '', exclude: [] };
export const getBookCfg = () => bookCfg;

// ───────────────────────────── settings ─────────────────────────────

function merge(base, over) {
    if (!over || typeof over !== 'object') return base;
    for (const [k, v] of Object.entries(over)) {
        if (Array.isArray(base[k])) { if (Array.isArray(v)) base[k] = v; continue; }
        if (k === 'worlds') { if (v && typeof v === 'object') base[k] = v; continue; }
        if (v && typeof v === 'object' && base[k] && typeof base[k] === 'object') merge(base[k], v);
        else if (k in base) base[k] = v;
    }
    return base;
}

export function loadSettings() {
    const all = ctx().extensionSettings;
    settings = merge(structuredClone(DEFAULTS), all[MODULE]);
    if (!settings.tonePresetsSeeded) {
        const have = new Set(settings.tagProfiles.map(p => String(p.tag).toLowerCase()));
        for (const p of TONE_PRESETS) if (!have.has(p.tag.toLowerCase())) settings.tagProfiles.push(structuredClone(p));
        settings.tonePresetsSeeded = true;
    }
    all[MODULE] = settings;
}

export function saveSettings() {
    ctx().extensionSettings[MODULE] = settings;
    ctx().saveSettingsDebounced();
}

export const defaultsFor = path => path.split('.').reduce((o, k) => o?.[k], DEFAULTS);

// ───────────────────────────── chat state ─────────────────────────────

function blankState() {
    return {
        v: 3, turn: 0, lastCount: null, lastStart: -999, lastCosmic: -9999,
        paused: false, holdOverride: 'auto',
        active: [], history: [], bags: {}, followUps: [], pending: [],
        npcs: {}, meters: {}, toRecord: [], recorded: [], historyBook: '',
        lastClock: null, catchUp: null, shared: '',
        cast: '', brief: '',
    };
}

export function getState() {
    const md = ctx().chatMetadata;
    if (!md) return null;
    if (!md.livingWorld || typeof md.livingWorld !== 'object') md.livingWorld = blankState();
    const s = md.livingWorld;
    for (const [k, v] of Object.entries(blankState())) if (!(k in s)) s[k] = v;
    if ((s.v ?? 1) < 3) { s.v = 3; s.lastCount = null; } // replies are now counted in rounds
    pullShared(s);
    return s;
}

export function saveState() {
    ctx().saveMetadataDebounced?.();
}

export function hasChat() {
    const c = ctx();
    return !!c.getCurrentChatId?.() && (c.characterId !== undefined || !!c.groupId);
}

// ───────────────────────────── helpers ─────────────────────────────

export const rand = n => Math.floor(Math.random() * n);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const reEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function weighted(pairs) {
    const total = pairs.reduce((n, [, w]) => n + Math.max(0, Number(w) || 0), 0);
    if (total <= 0) return null;
    let r = Math.random() * total;
    for (const [item, w] of pairs) {
        r -= Math.max(0, Number(w) || 0);
        if (r < 0) return item;
    }
    return pairs[pairs.length - 1][0];
}

export function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
        const j = rand(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

export const bucketOf = (tier, severity) => (tier === 'world' ? `world:${severity || 'minor'}` : tier);
export function describeKind(ev) {
    return ev.tier === 'world' ? `World · ${cap(ev.severity || 'minor')}` : TIER_LABEL[ev.tier];
}

/**
 * Story rounds so far: AI messages that follow a user message (or the start).
 * In a group chat every member's reply to one user message is one round; swipes and
 * continues never add one.
 */
export function replyRounds() {
    let n = 0;
    let open = true;
    for (const m of ctx().chat ?? []) {
        if (!m || m.is_system) continue;
        if (m.is_user) { open = true; continue; }
        if (open) { n++; open = false; }
    }
    return n;
}

// ───────────────────────────── characters, tags, books ─────────────────────────────

export function avatarBase(a) { return String(a ?? '').replace(/\.[^/.]+$/, ''); }

export function chatMembers() {
    const c = ctx();
    const chars = c.characters ?? [];
    if (c.groupId) {
        const g = (c.groups ?? []).find(x => x.id === c.groupId);
        const off = new Set(g?.disabled_members ?? []);
        return (g?.members ?? []).filter(a => !off.has(a)).map(a => chars.find(ch => ch?.avatar === a)).filter(Boolean);
    }
    const ch = chars[c.characterId];
    return ch ? [ch] : [];
}

/** The cast: this chat's own list, else the Author's Note "Main characters:" line, else the card names. Never the user. */
export function castList() {
    const c = ctx();
    const st = getState();
    const user = String(c.name1 || '').toLowerCase();
    let raw = st?.cast?.trim();
    if (!raw) {
        const note = String(c.chatMetadata?.note_prompt ?? '');
        const m = note.match(/main characters?\s*:\s*([^\n}]+)/i);
        if (m) raw = m[1];
    }
    if (!raw) raw = chatMembers().map(ch => ch.name).join(', ');
    return [...new Set(String(raw).split(/,|\band\b|&|\//i).map(s => s.trim()).filter(Boolean))]
        .filter(n => n.toLowerCase() !== user);
}

export function linkedBooks() {
    const c = ctx();
    const out = new Set();
    for (const ch of chatMembers()) {
        if (ch?.data?.extensions?.world) out.add(ch.data.extensions.world);
        const extra = (world_info?.charLore ?? []).find(l => l.name === avatarBase(ch.avatar));
        for (const b of extra?.extraBooks ?? []) out.add(b);
    }
    if (c.chatMetadata?.world_info) out.add(c.chatMetadata.world_info);
    const pu = c.powerUserSettings ?? {};
    if (pu.persona_description_lorebook) out.add(pu.persona_description_lorebook);
    for (const b of selected_world_info ?? []) out.add(b);
    return [...out];
}

/** Names of the tags on the open card(s). */
export function cardTags() {
    const c = ctx();
    const tags = c.tags ?? [];
    const map = c.tagMap ?? {};
    const names = new Set();
    for (const ch of chatMembers()) {
        for (const id of map[ch.avatar] ?? []) {
            const t = tags.find(x => x.id === id);
            if (t?.name) names.add(t.name);
        }
    }
    return [...names];
}

/** The first per-tag profile that matches the card, if any. */
export function activeTagProfile() {
    const have = cardTags().map(t => t.toLowerCase());
    return (settings.tagProfiles ?? []).find(p => p?.tag && have.includes(String(p.tag).toLowerCase())) ?? null;
}

function effectiveEveryN() {
    const p = activeTagProfile();
    return Math.max(1, Number(p?.everyN) || Number(settings.everyN) || 8);
}

function tierWeight(t) {
    const p = activeTagProfile();
    const w = p?.weights?.[t];
    return w === '' || w === null || w === undefined || Number.isNaN(Number(w)) ? settings.tiers[t].weight : Number(w);
}

// ───────────────────────────── Tracker: time, place, who's present ─────────────────────────────

function latestTracker() {
    const chat = ctx().chat ?? [];
    for (let i = chat.length - 1; i >= 0 && i >= chat.length - 12; i--) {
        const t = chat[i]?.tracker;
        if (t && typeof t === 'object' && Object.keys(t).length) return t;
    }
    return null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const SEASON_OF = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];

/** What the story's clock and weather say right now, from Tracker. */
export function storyNow() {
    const t = latestTracker();
    if (!t) return null;
    const time = String(t.Time ?? t.time ?? '').trim();
    const location = String(t.Location ?? t.location ?? '').trim();
    const weather = String(t.Weather ?? t.weather ?? '').trim();
    const tokens = new Set();
    const low = time.toLowerCase();
    const mi = MONTHS.findIndex(m => low.includes(m));
    if (mi >= 0) {
        tokens.add(MONTHS[mi]);
        tokens.add(SEASON_OF[mi]);
        if (SEASON_OF[mi] === 'autumn') tokens.add('fall');
    }
    for (const d of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']) {
        if (low.includes(d)) { tokens.add(d); tokens.add(d === 'saturday' || d === 'sunday' ? 'weekend' : 'weekday'); }
    }
    const hm = low.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/);
    if (hm) {
        let h = Number(hm[1]) % 12;
        if (hm[3] === 'pm') h += 12;
        if (!hm[3] && Number(hm[1]) >= 12) h = Number(hm[1]);
        tokens.add(h >= 5 && h < 12 ? 'morning' : h < 17 && h >= 12 ? 'afternoon' : h >= 17 && h < 21 ? 'evening' : 'night');
        if (h >= 6 && h < 20) tokens.add('day');
    }
    for (const w of ['snow', 'rain', 'storm', 'sun', 'clear', 'fog', 'heat', 'cold', 'hot']) if (weather.toLowerCase().includes(w)) tokens.add(w);
    return { time, location, weather, tokens, known: tokens.size > 0 };
}

/** First names of the characters in the current scene (from Tracker), never the user. */
export function presentNames() {
    const t = latestTracker();
    let list = t?.CharactersPresent ?? t?.charactersPresent ?? [];
    if (typeof list === 'string') list = list.replace(/[[\]"]/g, '').split(',');
    const user = String(ctx().name1 || '').toLowerCase();
    return [...new Set((Array.isArray(list) ? list : []).map(s => String(s).trim()).filter(s => s.length > 1 && s.toLowerCase() !== user))];
}

// ───────────────────────────── scene sense ─────────────────────────────

function countHits(text, list) {
    const words = String(list ?? '').split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    let n = 0;
    const hits = [];
    for (const w of words) {
        const m = text.match(new RegExp(`\\b${reEsc(w.toLowerCase())}`, 'g'));
        if (m) { n += m.length; hits.push(w); }
    }
    return { n, hits };
}

const TRACKER_INTIMATE = /\b(naked|nude|topless|undress|unclothed|in (?:her|his|their) underwear|shirt (?:off|removed)|bra (?:off|removed))/i;

/**
 * Is the current scene one that shouldn't be interrupted?
 * → { held, mode: 'all'|'light'|null, kind: 'intimate'|'combat'|'tag'|'manual'|null, why }
 */
export function sceneState() {
    const st = hasChat() ? getState() : null;
    if (st?.holdOverride === 'off') return { held: false, mode: null, kind: null, why: 'Scene sense is off for this chat' };
    if (st?.holdOverride === 'on') return { held: true, mode: 'all', kind: 'manual', why: 'Held by hand for this chat' };
    const prof = activeTagProfile();
    if (prof?.quiet) return { held: true, mode: 'all', kind: 'tag', why: `Card tag "${prof.tag}" is set to quiet` };
    const h = settings.hold;
    const chat = (ctx().chat ?? []).filter(m => m && !m.is_system).slice(-Math.max(1, Number(h.scan) || 2));
    const text = chat.map(m => String(m.mes ?? '')).join('\n').toLowerCase();
    const results = [];
    for (const kind of ['intimate', 'combat']) {
        if (h[kind] === 'off') continue;
        const { n, hits } = countHits(text, h.keywords?.[kind]);
        let score = n;
        let trackerHit = false;
        if (kind === 'intimate' && h.useTracker) {
            const t = latestTracker();
            const dress = Object.values(t?.Characters ?? {}).map(c => c?.StateOfDress ?? '').join(' ');
            if (TRACKER_INTIMATE.test(dress)) { score += Number(h.minHits) || 3; trackerHit = true; }
        }
        if (score >= (Number(h.minHits) || 3)) results.push({ kind, score, hits, trackerHit });
    }
    if (!results.length) return { held: false, mode: null, kind: null, why: '' };
    results.sort((a, b) => (h[a.kind] === 'all' ? 0 : 1) - (h[b.kind] === 'all' ? 0 : 1) || b.score - a.score);
    const r = results[0];
    const why = `${cap(r.kind === 'intimate' ? 'intimate' : 'combat')} scene (${[...r.hits.slice(0, 4), r.trackerHit ? 'Tracker: state of dress' : ''].filter(Boolean).join(', ')})`;
    return { held: true, mode: h[r.kind] === 'light' ? 'light' : 'all', kind: r.kind, why };
}

// ───────────────────────────── book events ─────────────────────────────

const TITLE_RE = /^\s*event\s*[·•|:\-–—]\s*/i;

export function parseTitle(comment) {
    if (!TITLE_RE.test(comment ?? '')) return null;
    const parts = comment.replace(TITLE_RE, '').split(/\s*[·•|]\s*/).filter(Boolean);
    const tier = TIER_ALIAS[(parts[0] ?? '').toLowerCase()];
    if (!tier) return null;
    parts.shift();
    let severity = null;
    if (tier === 'world') {
        const s = (parts[0] ?? '').toLowerCase();
        if (SEVERITIES.includes(s)) { severity = s; parts.shift(); } else severity = 'minor';
    }
    return { tier, severity, title: parts.join(' · ') || 'Untitled event' };
}

const LIST_FIELDS = { needs: 'needs', 'not with': 'notWith', when: 'when' };

export function parseStages(content) {
    const out = { breaking: '', developing: '', resolved: '', needs: [], notWith: [], when: [], followUp: '', followOnly: false, effects: '' };
    let cur = 'breaking';
    for (const line of String(content ?? '').split('\n')) {
        const meta = line.match(/^\s*(needs|not with|when|follow-up|follow up|followup|follow-up only|effects)\s*:\s*(.*)$/i);
        if (meta) {
            const k = meta[1].toLowerCase().replace(/follow[\s-]?up/, 'follow-up');
            if (k === 'effects') { out.effects = meta[2].trim(); continue; }
            if (LIST_FIELDS[k]) out[LIST_FIELDS[k]].push(...meta[2].split(/\s*[;,]\s*/).filter(Boolean));
            else if (k === 'follow-up only') out.followOnly = /^(yes|true|1)/i.test(meta[2].trim());
            else out.followUp = meta[2].trim();
            continue;
        }
        const m = line.match(/^\s*(breaking|developing|resolved)\s*:\s*(.*)$/i);
        if (m) { cur = m[1].toLowerCase(); if (m[2]) out[cur] += (out[cur] ? ' ' : '') + m[2].trim(); continue; }
        const t = line.trim();
        if (!t || (/^\[.*\]$/.test(t) && cur === 'breaking' && !out.breaking)) continue;
        out[cur] += (out[cur] ? ' ' : '') + t;
    }
    return out;
}

function mentionsAny(text, names) {
    const low = String(text).toLowerCase();
    return names.some(n => new RegExp(`\\b${reEsc(n.toLowerCase())}\\b`).test(low));
}

/**
 * Every usable book event in the chat's linked books.
 * Filters: Needs / Not with, When (against the story clock), and events naming someone in the scene.
 */
export async function loadPool({ forFollowUp = false } = {}) {
    const pool = [];
    const notes = [];
    const books = [];
    const cfg = { off: new Set(), briefs: {}, severity: {}, surface: '', groups: [], meters: [], historyBook: '', exclude: [] };
    const linked = linkedBooks();
    const isLinked = b => linked.some(x => x.toLowerCase() === b.toLowerCase());
    const now = settings.timeAware ? storyNow() : null;
    const present = settings.avoidPresent ? presentNames() : [];
    for (const name of linked) {
        let data;
        try { data = await ctx().loadWorldInfo(name); } catch { continue; }
        if (!data?.entries) continue;
        let found = 0;
        for (const e of Object.values(data.entries)) {
            if (!e) continue;
            const t = parseTitle(e.comment);
            if (!t) continue;
            found++;
            if (e.disable) continue;
            const { needs, notWith, when, followUp, followOnly, effects, ...text } = parseStages(e.content);
            if (!text.breaking) continue;
            if (!needs.every(isLinked) || notWith.some(isLinked)) continue;
            const timeOk = !when.length || !now?.known || when.some(w => now.tokens.has(w.toLowerCase()));
            const presentOk = t.tier === 'cast' || !present.length || !mentionsAny(`${text.breaking} ${text.developing}`, present);
            pool.push({ key: `${name}#${e.uid}`, book: name, ...t, text, followUp, followOnly, effects, usable: timeOk && presentOk && (forFollowUp || !followOnly) });
        }
        if (!found) continue;
        books.push(name);
        if (data.metadata?.notes) notes.push(String(data.metadata.notes).trim());
        const lw = data.metadata?.livingWorld;
        if (lw && typeof lw === 'object') {
            for (const t of lw.off ?? []) if (TIER_ALIAS[String(t).toLowerCase()]) cfg.off.add(TIER_ALIAS[String(t).toLowerCase()]);
            for (const [t, b] of Object.entries(lw.tiers ?? {})) { const k = TIER_ALIAS[t.toLowerCase()]; if (k && b && !cfg.briefs[k]) cfg.briefs[k] = String(b); }
            for (const [sv, b] of Object.entries(lw.severity ?? {})) if (SEVERITIES.includes(sv) && b && !cfg.severity[sv]) cfg.severity[sv] = String(b);
            if (lw.surface && !cfg.surface) cfg.surface = String(lw.surface);
            for (const g of lw.groups ?? []) if (g && !cfg.groups.includes(g)) cfg.groups.push(String(g));
            for (const m of lw.meters ?? []) { const d = normMeter(m); if (d && !cfg.meters.some(x => x.id === d.id)) cfg.meters.push(d); }
            if (lw.historyBook && !cfg.historyBook) cfg.historyBook = String(lw.historyBook);
            for (const x of lw.exclude ?? []) if (x && !cfg.exclude.includes(x)) cfg.exclude.push(String(x));
        }
    }
    bookCfg = { chat: ctx().getCurrentChatId?.(), books, ...cfg };
    return { pool, notes, cfg, books };
}

function takeFromBag(st, bucket, pool) {
    const all = pool.filter(p => bucketOf(p.tier, p.severity) === bucket && !p.followOnly);
    const keys = all.map(p => p.key);
    const usable = new Set(all.filter(p => p.usable).map(p => p.key));
    if (!usable.size) return null;
    let bag = (st.bags[bucket] ?? []).filter(k => keys.includes(k));
    if (!bag.some(k => usable.has(k))) {
        const recent = new Set([...st.active.map(a => a.key), ...st.history.slice(0, 3).map(h => h.key)]);
        bag = shuffle(keys.filter(k => !recent.has(k)));
        if (!bag.some(k => usable.has(k))) bag = shuffle([...keys]);
    }
    // take the first usable key; unusable ones (wrong season, someone present) stay in the bag for later
    const i = bag.findIndex(k => usable.has(k));
    const [key] = bag.splice(i, 1);
    st.bags[bucket] = bag;
    return pool.find(p => p.key === key);
}

/** Fill {{cast}}/{{cast2}}/{{cast3}} (preferring people not in the scene) and resolve {{random}} etc. once. */
function fillTemplate(text) {
    const present = new Set(presentNames().map(n => n.toLowerCase()));
    const all = shuffle(castList());
    const away = all.filter(n => !present.has(n.split(/\s+/)[0].toLowerCase()) && !present.has(n.toLowerCase()));
    const cast = away.length >= 3 || away.length >= all.length ? away : [...away, ...all.filter(n => !away.includes(n))];
    const castUsed = [];
    const join = '\u0001';
    let s = [text.breaking, text.developing, text.resolved].join(join);
    s = s.replace(/\{\{cast(\d?)\}\}/gi, (_m, n) => {
        const v = cast[(Number(n) || 1) - 1] ?? cast[0] ?? 'someone on the team';
        if (!castUsed.includes(v)) castUsed.push(v);
        return v;
    });
    try {
        s = s.replace(/\{\{(random|pick|roll)[\s\S]*?\}\}/gi, m => ctx().substituteParams(m));
    } catch { /* leave as-is */ }
    const [breaking, developing, resolved] = s.split(join);
    return { text: { breaking, developing, resolved }, castUsed };
}

/** Book text with every placeholder filled: cast, random, and lore ({{ally}}, {{enemy}}, {{org}}, {{place}}, {{person}}, {{close}}). */
async function prepareBookText(src, cfg) {
    const { text, castUsed } = fillTemplate(src.text);
    try {
        const lore = await fillLorePlaceholders(text, cfg, castUsed);
        return { text: lore.text, names: lore.names };
    } catch (err) {
        console.warn(LOG, 'Lore placeholders failed', err);
        return { text, names: [] };
    }
}

// ───────────────────────────── generated events ─────────────────────────────

function recentStory(n) {
    const c = ctx();
    return (c.chat ?? []).filter(m => m && !m.is_system).slice(-n)
        .map(m => `${m.is_user ? c.name1 : m.name}: ${String(m.mes ?? '').replace(/\s+/g, ' ').slice(0, 700)}`)
        .join('\n');
}

/** genPreset value meaning "use the preset saved in the connection profile". */
export const PROFILE_PRESET = '@profile';

async function callModel(systemPrompt, prompt) {
    const c = ctx();
    const profileId = settings.genProfile;
    if (profileId && c.ConnectionManagerRequestService) {
        const preset = settings.genPreset ?? '';
        const opts = { includePreset: !!preset, stream: false, extractData: true };
        const send = () => c.ConnectionManagerRequestService.sendRequest(profileId, `${systemPrompt}\n\n${prompt}`, settings.genTokens, opts);
        let pending;
        const list = c.extensionSettings?.connectionManager?.profiles;
        const i = preset && preset !== PROFILE_PRESET && Array.isArray(list) ? list.findIndex(p => p.id === profileId) : -1;
        if (i >= 0) {
            // sendRequest reads the profile synchronously before its first await, so a copy carrying our preset
            // is swapped in for that moment only and the saved profile is put straight back.
            const real = list[i];
            list[i] = { ...real, preset };
            try { pending = send(); } finally { list[i] = real; }
        } else pending = send();
        const res = await pending;
        return typeof res === 'string' ? res : (res?.content ?? res?.text ?? '');
    }
    return c.generateRaw({ prompt, systemPrompt, responseLength: settings.genTokens, trimNames: false });
}

const STOP = new Set('the a an and or of to in on at for with from by is are was were be been has have had it its this that these those their there they them his her he she as into over after before about new more most very just than then out up down off again'.split(' '));
const wordsOf = s => new Set(String(s).toLowerCase().match(/[a-z][a-z'-]{3,}/g)?.filter(w => !STOP.has(w)) ?? []);
function similarity(a, b) {
    const A = wordsOf(a), B = wordsOf(b);
    if (!A.size || !B.size) return 0;
    let n = 0;
    for (const w of A) if (B.has(w)) n++;
    return n / (A.size + B.size - n);
}
/** The closest recent event to this text, if it's too close. */
function tooSimilar(st, title, breaking) {
    const items = [...st.active, ...(st.pending ?? []), ...st.history.slice(0, 15)];
    for (const it of items) {
        const t = wordsOf(title), u = wordsOf(it.title);
        let shared = 0;
        for (const w of t) if (u.has(w)) shared++;
        const body = similarity(`${title} ${breaking}`, `${it.title} ${it.text?.breaking ?? it.outcome ?? ''}`);
        if (shared >= 2 || body >= 0.3) return it.title;
    }
    return null;
}

/**
 * Write one event with the model.
 * seed  = { from: {title, outcome}, idea } for follow-ups.
 * focus = { cast, place, time, scene, persona, person, personRole, idea } to build the event around the current story.
 */
export async function generateEvent(tier, severity, notes, cfg = bookCfg, seed = null, focus = null, avoid = null) {
    const c = ctx();
    const st = getState();
    const f = focus ?? {};
    const present = settings.avoidPresent || f.scene || f.cast ? presentNames() : [];
    const cast = castList();
    const now = settings.timeAware || f.place || f.time ? storyNow() : null;
    const away = cast.filter(n => !present.some(p => n.toLowerCase().startsWith(p.toLowerCase()) || p.toLowerCase().startsWith(n.toLowerCase())));
    const lore = await loreFor(tier, severity, cfg, f).catch(err => { console.warn(LOG, 'Lore pick failed', err); return { lines: [], names: [] }; });
    const focusLines = [];
    if (f.cast) focusLines.push(`Build it around the cast: one or more of them should be at the heart of it${away.length && !f.scene ? `, ideally people who aren't in the scene (${away.join(', ')})` : ''}. Keep it true to who they are.`);
    if (f.person) focusLines.push(`Build it around ${f.person} (see their notes below).`);
    if (f.personRole) focusLines.push(`Build it around the ${f.personRole} named in the notes below.`);
    if (f.persona) focusLines.push(`Build it around ${c.name1}'s own people: their family and circle (see the notes below), somewhere else. ${c.name1} may hear of it later, but never decide what ${c.name1} does, says or feels.`);
    if (f.place) focusLines.push(now?.location ? `Set it close to where the scene is (${now.location}): nearby, just out of sight, or somewhere connected to it.` : 'Set it close to where the scene is taking place.');
    if (f.time) focusLines.push(now?.known ? `Tie it to this exact moment: ${[now.time, now.weather].filter(Boolean).join(', ')}. It should only make sense at this time of day, in this season and weather.` : 'Tie it to the current time of day and season.');
    if (f.scene) focusLines.push(`It reaches this scene now: the characters present${present.length ? ` (${present.join(', ')})` : ''} hear of it or are touched by it directly, through a call, a message, a visitor, a sound outside or something arriving. Give them something to react to, but leave every choice ${c.name1} makes to the user.`);
    if (f.idea) focusLines.push(`The user's idea for it: ${f.idea}`);
    const brief = (st.brief || notes.join('\n') || chatMembers().map(ch => String(ch.scenario || ch.data?.scenario || '').slice(0, 500)).join('\n')).slice(0, 1500);
    const recent = [...st.active, ...(st.pending ?? []), ...st.history.slice(0, 8)].map(e => e.title).filter(Boolean);
    const recurring = settings.lore?.recurring ? recurringLines(st, 6, { rested: true }) : [];
    // people used in recent events rest, unless the user asked for them by name
    const resting = restingNames(st).filter(n => n !== f.person && !lore.names.includes(n));
    const meterDefs = settings.meters?.on ? (cfg.meters ?? []) : [];
    const mood = meterDefs.length ? meterPrompt(meterDefs) : '';
    const kind = tier === 'world' ? `World event (${severity})` : TIER_LABEL[tier];
    const userRule = f.scene
        ? `${c.name1} is the user's character and may be present, but never decide what ${c.name1} does, says or feels.`
        : f.persona
            ? `${c.name1} is the user's character. The event concerns their people, not them: ${c.name1} takes no part in it and nothing is decided for them.`
            : `${c.name1} is the user's character. Never involve, mention or target ${c.name1}.`;
    const story = recentStory(settings.genContext);
    const loose = tier === 'news' || tier === 'cosmic';
    const storyRule = !story ? ''
        : f.scene ? 'The event must follow from what is happening in the story above.'
        : loose ? 'Where you can, tie the event to the story above: something it mentions, a consequence of it, or something the cast would care about. It still happens elsewhere.'
        : 'The event must grow out of the story above: a consequence of something that just happened, or about a person, place, group or thing it mentions, or something that will matter to the cast soon. It still happens elsewhere, off-screen.';
    const task = `TASK: Write one new ${f.scene ? '' : 'off-screen '}event for this story. Type: ${kind}. ${cfg.briefs?.[tier] || TIER_BRIEF[tier]}${tier === 'world' ? ' ' + (cfg.severity?.[severity] || SEVERITY_BRIEF[severity]) : ''}`;
    const prompt = [
        task,
        brief ? `Setting:\n${brief}` : '',
        cast.length ? `Cast (they may appear in the event): ${cast.join(', ')}` : '',
        present.length && !f.scene && !f.cast ? `In the current scene right now: ${present.join(', ')}. Keep them out of this event; it happens elsewhere, among other people.` : '',
        present.length && (f.scene || f.cast) ? `In the current scene right now: ${present.join(', ')}.` : '',
        userRule,
        `Lorebook titles, for era and setting only (do not take characters from these titles): ${linkedBooks().join(', ')}`,
        now?.known ? `Story time now: ${now.time}${now.location ? `. Place: ${now.location}` : ''}${now.weather ? `. Weather: ${now.weather}` : ''}. Fit the event to the season and time of day.` : '',
        mood,
        lore.lines.length ? `People and places to use (at most two of them; keep them true to these notes). Prefer these over famous characters you know:\n${lore.lines.join('\n')}` : '',
        recurring.length ? `People from earlier events who may return if it fits naturally (don't contradict what happened): ${recurring.join('; ')}` : '',
        resting.length ? `Do NOT use these people; they were in recent events: ${resting.join(', ')}` : '',
        recent.length ? `Already happened recently; don't repeat or continue these: ${recent.join('; ')}` : '',
        avoid ? `Your last idea was too close to "${avoid}". Write something clearly different in subject, place and people.` : '',
        seed ? `This is a FOLLOW-UP to an earlier event, "${seed.from.title}": ${seed.from.outcome}${seed.idea ? `\nIdea for the follow-up: ${seed.idea}` : ''}` : '',
        focusLines.length ? `Focus:\n- ${focusLines.join('\n- ')}` : '',
        `What is happening in the story right now (most recent last):\n${story || '(nothing yet)'}`,
        storyRule,
        task,
        f.scene ? 'Rules: present tense; one or two sentences per line; concrete names and places that fit the setting; leave room for the characters to respond.' : 'Rules: present tense; one or two sentences per line; concrete names and places that fit the setting; nothing the cast must drop everything to solve; do not mention the user\'s character.',
        'Answer in exactly this format and nothing else:\nTITLE: <2 to 5 words>\nBREAKING: <what is happening right now>\nDEVELOPING: <how it moves on a little later, or NONE>\nRESOLVED: <how it ends, is settled, or fizzles out, in one sentence>\nFOLLOW-UP: <a type (News, Rumor, Cast, World or Cosmic) and a one-sentence idea for a related event that could happen later, or NONE>'
            + (meterDefs.length ? `\nEFFECTS: <how this event moves the world mood, e.g. "${meterDefs[0].label} +10", using only these names: ${meterDefs.map(d => d.label).join(', ')}; changes of 5 to 15, or NONE>` : ''),
    ].filter(Boolean).join('\n\n');
    const systemPrompt = 'You write short background events for an ongoing story. Follow the requested format exactly.';
    setStep('write', avoid ? `Too close to "${avoid}", writing a different one` : '');
    const myRun = run;
    const raw = await callModel(systemPrompt, prompt);
    if (myRun?.stopped) throw new Stopped();
    setStep('check');
    const text = String(raw ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '');
    const grab = label => (text.match(new RegExp(`^\\s*\\**${label}\\**\\s*:\\s*(.+)$`, 'im'))?.[1] ?? '').replace(/\*+/g, '').trim();
    const title = grab('TITLE');
    const breaking = grab('BREAKING');
    if (!title || !breaking) { failNote('The model\'s reply wasn\'t in the expected format.'); throw new Error('The reply was not in the expected format.'); }
    // too close to something recent? one more try, then accept
    if (settings.repeatCheck && !avoid && !seed) {
        const close = tooSimilar(st, title, breaking);
        if (close) return generateEvent(tier, severity, notes, cfg, seed, focus, close);
    }
    let developing = grab('DEVELOPING');
    if (/^none\.?$/i.test(developing)) developing = '';
    let followIdea = grab('FOLLOW-?UP');
    if (/^none\.?$/i.test(followIdea)) followIdea = '';
    let effects = grab('EFFECTS');
    if (/^none\.?$/i.test(effects)) effects = '';
    return { key: `gen:${Date.now()}`, book: null, tier, severity, title, followIdea, effects, loreNames: lore.names, text: { breaking, developing, resolved: grab('RESOLVED') } };
}

// ───────────────────────────── lifecycle ─────────────────────────────

function durationsFor(ev) {
    const d = DURATIONS[bucketOf(ev.tier, ev.severity)] ?? [3, 2, 1];
    return d.map(n => Math.max(1, Math.round(n * (Number(settings.length) || 1))));
}

/** Build an event object (not yet live). `prepared` = { text, names } for book events. */
function makeEvent(st, src, source, extra = {}, prepared = null) {
    const ev = {
        id: `${Date.now().toString(36)}${rand(1e6).toString(36)}`,
        key: src.key, book: src.book, tier: src.tier, severity: src.severity,
        title: src.title, text: prepared?.text ?? src.text,
        source, stage: 'breaking', startedTurn: st.turn, pulled: false,
        followUp: src.followUp || '', followIdea: src.followIdea || '',
        effectsText: src.effects || '',
        loreNames: [...(prepared?.names ?? []), ...(src.loreNames ?? [])],
        templated: source === 'book' && /\{\{/.test(Object.values(src.text).join(' ')),
        ...extra,
    };
    ev.left = durationsFor(ev)[0];
    return ev;
}

/** Make an event live: slot, meters, recurring people, toast. */
function goLive(st, ev) {
    ev.startedTurn = st.turn;
    ev.left = durationsFor(ev)[0];
    st.active.push(ev);
    st.lastStart = st.turn;
    if (ev.tier === 'cosmic') st.lastCosmic = st.turn;
    if (ev.pulled) ev.wasPulled = true;
    if (settings.meters?.on && ev.effectsText) {
        const defs = bookCfg.meters ?? [];
        ev.effects = applyEffects(parseEffects(ev.effectsText, defs), defs);
    }
    if (settings.lore?.recurring) rememberPeople(st, ev, ev.loreNames).then(() => saveState()).catch(() => {});
    if (settings.toast) toastr.info(`${describeKind(ev)}: ${ev.title}${ev.effects ? ` (${ev.effects})` : ''}`, ev.followOf ? 'Living World · follow-up' : 'Living World', { timeOut: 4000 });
    hooks.started(ev);
    return ev;
}

/** Live now, or waiting for approval (auto-started events, depending on the setting). */
function activateOrHold(st, ev, { auto = false } = {}) {
    const mode = settings.approve;
    if (auto && (mode === 'all' || (mode === 'generated' && ev.source === 'generated'))) {
        st.pending = st.pending ?? [];
        st.pending.push(ev);
        st.lastStart = st.turn;
        if (settings.toast) toastr.info(`Waiting for your OK: ${describeKind(ev)}: ${ev.title}`, 'Living World', { timeOut: 5000 });
        hooks.started(ev);
        return ev;
    }
    return goLive(st, ev);
}

export function approvePending(st, id) {
    const ev = (st.pending ?? []).find(p => p.id === id);
    if (!ev) return null;
    st.pending = st.pending.filter(p => p.id !== id);
    goLive(st, ev);
    commit();
    return ev;
}
export function dropPending(st, id) {
    st.pending = (st.pending ?? []).filter(p => p.id !== id);
    commit();
}
export async function rerollPending(st, id) {
    const ev = (st.pending ?? []).find(p => p.id === id);
    if (!ev) return null;
    st.pending = st.pending.filter(p => p.id !== id);
    commit();
    return startEvent({ tier: ev.tier, severity: ev.severity }, ev.source === 'book' ? 'auto' : 'generate', { holdForApproval: true });
}

/** Parse "World (dangerous): idea" / "Rumor — idea" into a kind + idea. */
function parseFollowIdea(s) {
    const m = String(s).match(/^\s*\(?\s*(news|rumou?r|cast|world|cosmic)\b(?:\s*[·(,-]?\s*(minor|moderate|dangerous))?\)?\s*[:\-–—.)]?\s*(.*)$/i);
    if (!m) return { tier: null, severity: null, idea: s };
    const tier = TIER_ALIAS[m[1].toLowerCase()];
    return { tier, severity: tier === 'world' ? (m[2]?.toLowerCase() || 'minor') : null, idea: m[3] || s };
}

const SEV_RANK = { minor: 1, moderate: 2, dangerous: 3 };
function worthRecording(ev) {
    const r = settings.record;
    if (!r || r.mode === 'off') return false;
    if (ev.tier === 'cosmic' || ev.wasPulled) return true;
    return ev.tier === 'world' && (SEV_RANK[ev.severity] ?? 1) >= (SEV_RANK[r.min] ?? 3);
}

export function finish(st, ev) {
    st.active = st.active.filter(a => a.id !== ev.id);
    st.history.unshift({
        key: ev.key, tier: ev.tier, severity: ev.severity, title: ev.title, source: ev.source, turn: st.turn, wturn: worldTurn(st),
        where: st.shared ? (ctx().name2 || '') : undefined,
        outcome: ev.text.resolved || ev.text.breaking, book: ev.book, savedTo: ev.savedTo,
        text: ev.source === 'generated' ? ev.text : undefined, people: ev.people,
    });
    st.history = st.history.slice(0, 30);
    // maybe queue a follow-up
    if ((ev.followUp || ev.followIdea) && Math.random() * 100 < (Number(settings.followChance) || 0)) {
        const lo = Math.max(1, Number(settings.followMin) || 6);
        const hi = Math.max(lo, Number(settings.followMax) || 20);
        const due = st.turn + lo + rand(hi - lo + 1);
        const from = { title: ev.title, outcome: ev.text.resolved || ev.text.breaking };
        if (ev.followUp) st.followUps.push({ due, bookTitle: ev.followUp, book: ev.book, from });
        else {
            const p = parseFollowIdea(ev.followIdea);
            st.followUps.push({ due, tier: p.tier || ev.tier, severity: p.severity ?? (p.tier ? null : ev.severity), idea: p.idea, from });
        }
    }
    // lasting consequences
    if (worthRecording(ev)) {
        const item = historyItem(ev);
        if (settings.record.mode === 'auto' && resolveHistoryBook(st)) {
            recordHistory(st, item, resolveHistoryBook(st)).then(() => saveState()).catch(err => { console.warn(LOG, err); st.toRecord.push(item); });
        } else {
            st.toRecord = st.toRecord ?? [];
            st.toRecord.push(item);
            if (settings.toast) toastr.info(`"${ev.title}" is over. Record it as lasting history? (Living World window)`, 'Living World', { timeOut: 6000 });
        }
    }
}

export function advance(st, ev) {
    const [, dev, res] = durationsFor(ev);
    if (ev.stage === 'breaking' && ev.text.developing) { ev.stage = 'developing'; ev.left = dev; return; }
    if (ev.stage !== 'resolved' && ev.text.resolved) { ev.stage = 'resolved'; ev.left = res; return; }
    finish(st, ev);
}

export function liveCount(st) { return st.active.filter(a => a.stage !== 'resolved' && !a.pulled).length + (st.pending?.length ?? 0); }

function pickKind(st, cfg = bookCfg, allowed = null) {
    const defs = cfg.meters ?? [];
    const prof = activeTagProfile();
    const pairs = TIERS.filter(t => settings.tiers[t]?.on && !cfg.off.has(t) && (!allowed || allowed.includes(t)))
        .filter(t => t !== 'cosmic' || st.turn - st.lastCosmic >= (Number(settings.tiers.cosmic.minApart) || 0))
        .map(t => [t, tiltTier(t, tierWeight(t), defs)]);
    const tier = weighted(pairs);
    if (!tier) return null;
    const sevW = s => {
        const w = prof?.severity?.[s];
        return tiltSeverity(s, w === '' || w === null || w === undefined || Number.isNaN(Number(w)) ? settings.severity[s] : Number(w), defs);
    };
    const severity = tier === 'world' ? (weighted(SEVERITIES.map(s => [s, sevW(s)])) ?? 'minor') : null;
    return { tier, severity };
}

class Stopped extends Error { constructor() { super('Stopped'); this.stopped = true; } }

/**
 * Run one generation with a visible progress card. label = what is being written ("World · Moderate").
 * The card shows each step and the time so far; Stop throws the result away.
 */
async function withGenerating(fn, label = 'Event', { manual = false } = {}) {
    if (generating) {
        if (manual) toastr.info('Already writing an event. It will be ready in a moment.', 'Living World', { timeOut: 3000 });
        return null;
    }
    generating = true;
    clearTimeout(progressTimer);
    let stopResolve;
    const stopped = new Promise(res => { stopResolve = res; });
    progress = { label, step: 'lore', note: '', steps: GEN_STEPS, started: Date.now(), manual, stopped: false, stopResolve };
    hooks.changed();
    const mine = progress;
    run = mine;
    let ok = false;
    try {
        const out = await Promise.race([fn(), stopped.then(() => { throw new Stopped(); })]);
        ok = !!out;
        return out;
    } catch (err) {
        if (err?.stopped) return null;
        throw err;
    } finally {
        generating = false;
        if (progress === mine) {
            if (mine.stopped) finishProgress('stopped', 'Stopped. Nothing was added.');
            else if (ok) finishProgress('ok', '');
            else finishProgress('fail', mine.failMsg || 'The model\'s reply couldn\'t be used.');
        }
        hooks.changed();
    }
}
/** Mark the running generation as failed with a reason shown on the card. */
function failNote(msg) { if (run && !run.stopped) run.failMsg = msg; }

const isFocused = f => !!f && (f.cast || f.place || f.time || f.scene || f.persona || f.person || f.personRole || !!f.idea?.trim());

/**
 * Start one event. kind = {tier, severity} or null for a weighted pick.
 * source: 'auto' | 'book' | 'generate'. allowed: restrict the weighted pick to these tiers.
 * auto: started by the scheduler (may wait for approval). holdForApproval: same, for rerolls of pending events.
 */
export async function startEvent(kind = null, source = 'auto', { quiet = false, allowed = null, focus = null, auto = false, holdForApproval = false, report = null } = {}) {
    const st = getState();
    if (!st) return null;
    const { pool, notes, cfg } = await loadPool();
    kind = kind ?? pickKind(st, cfg, allowed);
    if (!kind) return null;
    if (report) report.tier = kind.tier;
    // some auto Cast events are about the persona's own people
    if (!focus && kind.tier === 'cast' && source !== 'book' && settings.generation && Math.random() * 100 < (Number(settings.personaShare) || 0)) {
        const idx = await loreIndex().catch(() => null);
        if (idx?.persona?.length) focus = { persona: true };
    }
    const focused = isFocused(focus);
    if (focused) source = 'generate';
    const bucket = bucketOf(kind.tier, kind.severity);
    const hasBook = pool.some(p => bucketOf(p.tier, p.severity) === bucket && p.usable && !p.followOnly);
    const canGen = (typeof ctx().generateRaw === 'function' || !!settings.genProfile) && (source === 'generate' || (source === 'auto' && settings.generation));
    const useGen = canGen && (source === 'generate' || !hasBook || Math.random() * 100 < settings.genShare);
    const hold = auto || holdForApproval;

    if (useGen) {
        const out = await withGenerating(async () => {
            try {
                const g = await generateEvent(kind.tier, kind.severity, notes, cfg, null, focused ? focus : null);
                if (getState() !== st || run?.stopped) return null; // chat changed, or the user stopped it
                const extra = focused ? { focus: Object.keys(focus).filter(k => focus[k] && k !== 'idea' && k !== 'person' && k !== 'personRole').concat(focus.person || focus.personRole ? ['person'] : []) } : {};
                const ev = makeEvent(st, g, 'generated', extra);
                if (focus?.scene) ev.pulled = true;
                return activateOrHold(st, ev, { auto: hold });
            } catch (err) {
                if (err?.stopped) throw err;
                console.warn(LOG, 'Generation failed', err);
                failNote(`Couldn't write it: ${err.message}${hasBook && !focused ? ' Used a book event instead.' : ''}`);
                if ((focused || !hasBook) && !quiet) toastr.warning(`Couldn't generate an event: ${err.message}`, 'Living World');
                return null;
            }
        }, describeKind(kind), { manual: !quiet });
        if (run?.stopped) { if (report) report.stopped = true; return null; }
        if (out) { commit(); return out; }
        if (!hasBook || focused) return null;
    }
    const src = takeFromBag(st, bucket, pool);
    if (!src) {
        if (!quiet) toastr.warning(`No ${describeKind({ tier: kind.tier, severity: kind.severity })} events fit right now in this chat's books${settings.generation ? '' : ', and generation is off'}.`, 'Living World');
        return null;
    }
    const prepared = await prepareBookText(src, cfg);
    const out = activateOrHold(st, makeEvent(st, src, 'book', {}, prepared), { auto: hold });
    commit();
    return out;
}

/** Start a queued follow-up. Returns the event, or null if it can't run (it is dropped). */
async function startFollowUp(st, fu) {
    st.followUps = st.followUps.filter(f => f !== fu);
    if (fu.bookTitle) {
        const { pool, cfg } = await loadPool({ forFollowUp: true });
        const want = fu.bookTitle.toLowerCase();
        const src = pool.find(p => p.title.toLowerCase() === want && p.usable && (!fu.book || p.book === fu.book))
            ?? pool.find(p => p.title.toLowerCase() === want && p.usable);
        if (!src) return null;
        const prepared = await prepareBookText(src, cfg);
        const out = activateOrHold(st, makeEvent(st, src, 'book', { followOf: fu.from.title }, prepared), { auto: true });
        commit();
        return out;
    }
    if (!settings.generation) return null;
    const { notes, cfg } = await loadPool();
    const tier = cfg.off.has(fu.tier) ? 'news' : fu.tier;
    const out = await withGenerating(async () => {
        try {
            const g = await generateEvent(tier, tier === 'world' ? (fu.severity || 'minor') : null, notes, cfg, { from: fu.from, idea: fu.idea });
            if (getState() !== st || run?.stopped) return null;
            return activateOrHold(st, makeEvent(st, g, 'generated', { followOf: fu.from.title }), { auto: true });
        } catch (err) {
            if (err?.stopped) throw err;
            console.warn(LOG, 'Follow-up generation failed', err);
            failNote(`Couldn't write the follow-up: ${err.message}`);
            return null;
        }
    }, `Follow-up to ${fu.from.title}`);
    commit();
    return out;
}

/** Called after every new AI reply. */
export async function onReply() {
    if (!settings.enabled || !hasChat()) return;
    const st = getState();
    if (!st) return;
    const count = replyRounds();
    if (st.lastCount === null || count < st.lastCount) { st.lastCount = count; commit(); return; }
    if (count === st.lastCount) return; // swipe, regenerate, continue, or another group member in the same round
    st.lastCount = count;
    st.turn++;
    if (st.shared && settings.worlds?.[st.shared]) settings.worlds[st.shared].clock = (settings.worlds[st.shared].clock ?? 0) + 1;
    if (st.catchUp && st.turn > st.catchUp.until) st.catchUp = null;
    await checkTimeSkip().catch(err => console.warn(LOG, 'Time skip check failed', err));

    for (const ev of [...st.active]) {
        if (ev.pulled) continue;
        ev.left--;
        if (ev.left <= 0) advance(st, ev);
    }
    drift(bookCfg.meters ?? []);
    commit();

    if (st.paused) return;
    const scene = sceneState();
    if (scene.held && scene.mode === 'all') return;
    if (liveCount(st) >= Math.max(1, settings.maxActive)) return;
    if (st.turn - st.lastStart < settings.minGap) return;

    // a due follow-up goes first
    const due = st.followUps.filter(f => f.due <= st.turn).sort((a, b) => a.due - b.due)[0];
    if (due && !(scene.held && scene.mode === 'light' && !['news', 'cast'].includes(due.tier ?? 'news'))) {
        startFollowUp(st, due).catch(err => console.error(LOG, err));
        return;
    }
    if (!isOverdue(st) && Math.random() >= 1 / effectiveEveryN()) return;
    rollWithRetry(st, scene.held ? ['news', 'cast'] : null).catch(err => console.error(LOG, err));
}

/** No event for maxGap rounds (counted from the start of the chat at the earliest): one is due now. */
export function isOverdue(st) {
    const max = Number(settings.maxGap) || 0;
    return max > 0 && st.turn - Math.max(0, st.lastStart) >= max;
}

/**
 * A roll that came up with nothing (generation failed and no book event fits that tier)
 * tries other tiers, up to three in all, instead of wasting the round.
 */
async function rollWithRetry(st, allowed) {
    const tried = new Set();
    for (let i = 0; i < 3; i++) {
        const left = (allowed ?? TIERS).filter(t => !tried.has(t));
        if (!left.length) return null;
        const report = {};
        const ev = await startEvent(null, 'auto', { quiet: true, auto: true, allowed: left, report });
        if (ev || !report.tier || report.stopped || getState() !== st) return ev;
        tried.add(report.tier);
        console.info(LOG, `Nothing fit for ${report.tier}; trying another tier`);
    }
    return null;
}

// ───────────────────────────── lasting consequences ─────────────────────────────

const TITLE_STOP = new Set('the a an and of in on at to for with from over after under into new old big small'.split(' '));

function historyItem(ev) {
    const now = storyNow();
    const when = now?.time?.match(/(january|february|march|april|may|june|july|august|september|october|november|december)[^,]*?(\d{3,4})/i)?.[0]
        ?? now?.time?.match(/(january|february|march|april|may|june|july|august|september|october|november|december)/i)?.[0]
        ?? 'Recently';
    // keys: the title itself, the people involved, and proper nouns from the text (places, groups) — not generic words
    const body = [ev.text.breaking, ev.text.developing, ev.text.resolved].join(' ');
    const proper = (body.match(/(?<![.!?]\s)(?<!^)\b[A-Z][a-zA-Z'’-]{3,}(?:\s+[A-Z][a-zA-Z'’-]+)*/g) ?? [])
        .map(w => w.trim()).filter(w => !TITLE_STOP.has(w.toLowerCase()) && !/^(The|This|That|These|Those|Everyone|Nobody|Someone|Several|Some|Most|Two|Three|Four|One)$/.test(w));
    const keys = [...new Set([ev.title, ...(ev.people ?? []), ...proper])].slice(0, 7);
    return {
        id: ev.id, title: ev.title, tier: ev.tier, severity: ev.severity,
        line: `${cap(when.trim())}: ${ev.title}. ${ev.text.resolved || ev.text.breaking}`,
        keys,
    };
}

/** Where lasting history goes: the event book's choice, else this chat's choice. */
export function resolveHistoryBook(st) {
    return bookCfg.historyBook || st?.historyBook || '';
}

export async function recordHistory(st, item, book) {
    const c = ctx();
    const data = structuredClone(await c.loadWorldInfo(book));
    if (!data?.entries) throw new Error(`Couldn't open ${book}`);
    const e = createWorldInfoEntry(book, data);
    if (!e) throw new Error('Couldn\'t create the entry');
    Object.assign(e, {
        comment: `History · ${item.title}`,
        content: `[Off-screen history] ${item.line}`,
        key: item.keys, keysecondary: [], constant: false, selective: true, disable: false, addMemo: true,
    });
    await c.saveWorldInfo(book, data, true);
    st.toRecord = (st.toRecord ?? []).filter(r => r.id !== item.id);
    st.recorded = [{ title: item.title, book, uid: e.uid, turn: st.turn }, ...(st.recorded ?? [])].slice(0, 30);
    invalidateLore();
    return e;
}

// ───────────────────────────── editing ─────────────────────────────

const META_LINE = /^\s*(needs|not with|when|follow-up|follow up|followup|follow-up only|effects)\s*:/i;

export function bookRef(item) {
    const m = String(item?.key ?? '').match(/^(.*)#(\d+)$/);
    return item?.book && m ? { book: m[1], uid: Number(m[2]) } : null;
}

/** Apply edits to a live event. v = { title, tier, severity, stage, left, breaking, developing, resolved } */
export function editEvent(st, ev, v) {
    ev.title = v.title.trim() || ev.title;
    if (TIERS.includes(v.tier)) ev.tier = v.tier;
    ev.severity = ev.tier === 'world' ? (SEVERITIES.includes(v.severity) ? v.severity : (ev.severity || 'minor')) : null;
    ev.text = { breaking: v.breaking.trim(), developing: v.developing.trim(), resolved: v.resolved.trim() };
    if (!ev.text.breaking) ev.text.breaking = ev.text.developing || ev.text.resolved || '…';
    const stage = ['breaking', 'developing', 'resolved'].includes(v.stage) ? v.stage : ev.stage;
    ev.stage = stage === 'developing' && !ev.text.developing ? 'breaking' : stage === 'resolved' && !ev.text.resolved ? 'breaking' : stage;
    ev.left = Math.max(1, Math.round(Number(v.left) || ev.left || 1));
    ev.edited = true;
}

/** Write an event's current wording back to its book entry, keeping the entry's When/Needs/Follow-up lines. */
export async function writeEventToBook(ev) {
    const ref = bookRef(ev);
    if (!ref) throw new Error('This event isn\'t from a book.');
    const c = ctx();
    const data = structuredClone(await c.loadWorldInfo(ref.book));
    const e = data?.entries?.[ref.uid];
    if (!e) throw new Error(`The entry is no longer in ${ref.book}.`);
    const meta = String(e.content ?? '').split('\n').filter(l => META_LINE.test(l));
    e.comment = `Event · ${TIER_LABEL[ev.tier]}${ev.tier === 'world' ? ` · ${cap(ev.severity || 'minor')}` : ''} · ${ev.title}`;
    e.content = [eventContent(ev), ...meta].join('\n');
    await c.saveWorldInfo(ref.book, data, true);
}

// ───────────────────────────── pull into story ─────────────────────────────

export function pull(st, ev, on = true) {
    ev.pulled = on;
    if (!on) ev.left = Math.max(1, ev.left);
}

// ───────────────────────────── save a generated event to a book ─────────────────────────────

export function eventContent(ev) {
    const lines = [`Breaking: ${ev.text.breaking}`];
    if (ev.text.developing) lines.push(`Developing: ${ev.text.developing}`);
    if (ev.text.resolved) lines.push(`Resolved: ${ev.text.resolved}`);
    return lines.join('\n');
}

export async function saveEventToBook(ev, book) {
    const c = ctx();
    const data = structuredClone(await c.loadWorldInfo(book));
    if (!data?.entries) throw new Error(`Couldn't open ${book}`);
    const e = createWorldInfoEntry(book, data);
    if (!e) throw new Error('Couldn\'t create the entry');
    Object.assign(e, {
        comment: `Event · ${TIER_LABEL[ev.tier]}${ev.tier === 'world' ? ` · ${cap(ev.severity || 'minor')}` : ''} · ${ev.title}`,
        content: eventContent(ev),
        key: [], keysecondary: [], constant: false, selective: true, disable: false,
        order: 900, position: 4, depth: 4, addMemo: true, preventRecursion: true,
        probability: 100, useProbability: false,
    });
    await c.saveWorldInfo(book, data, true);
    ev.savedTo = book;
    return e;
}

// ───────────────────────────── book settings ─────────────────────────────

export async function readBookSettings(book) {
    const data = await ctx().loadWorldInfo(book);
    const lw = data?.metadata?.livingWorld ?? {};
    return {
        notes: String(data?.metadata?.notes ?? ''),
        off: (lw.off ?? []).map(t => TIER_ALIAS[String(t).toLowerCase()]).filter(Boolean),
        surface: String(lw.surface ?? ''),
        tiers: Object.fromEntries(TIERS.map(t => [t, String(lw.tiers?.[t] ?? '')])),
        severity: Object.fromEntries(SEVERITIES.map(s => [s, String(lw.severity?.[s] ?? '')])),
        groups: (lw.groups ?? []).map(String),
        meters: (lw.meters ?? []).map(normMeter).filter(Boolean),
        historyBook: String(lw.historyBook ?? ''),
        exclude: (lw.exclude ?? []).map(String),
        events: Object.values(data?.entries ?? {}).filter(e => parseTitle(e?.comment)).length,
    };
}

export async function writeBookSettings(book, v) {
    const c = ctx();
    const data = structuredClone(await c.loadWorldInfo(book));
    data.metadata = data.metadata ?? {};
    data.metadata.notes = v.notes.trim();
    const lw = {};
    if (v.off.length) lw.off = v.off;
    if (v.surface.trim()) lw.surface = v.surface.trim();
    const tiers = Object.fromEntries(Object.entries(v.tiers).filter(([, b]) => b.trim()).map(([t, b]) => [t, b.trim()]));
    if (Object.keys(tiers).length) lw.tiers = tiers;
    const sev = Object.fromEntries(Object.entries(v.severity).filter(([, b]) => b.trim()).map(([s, b]) => [s, b.trim()]));
    if (Object.keys(sev).length) lw.severity = sev;
    if (v.groups?.length) lw.groups = v.groups;
    const meters = (v.meters ?? []).map(normMeter).filter(Boolean);
    if (meters.length) lw.meters = meters;
    if (v.historyBook?.trim()) lw.historyBook = v.historyBook.trim();
    if (v.exclude?.length) lw.exclude = v.exclude;
    if (Object.keys(lw).length) data.metadata.livingWorld = lw; else delete data.metadata.livingWorld;
    if (!data.metadata.notes) delete data.metadata.notes;
    await c.saveWorldInfo(book, data, true);
    if (bookCfg.books.includes(book)) await loadPool();
}

// ───────────────────────────── injection ─────────────────────────────

export function buildInjection(st, scene = sceneState()) {
    if (!settings.enabled || !st) return '';
    const hidden = scene.held && scene.mode === 'all' && settings.hold.hide;
    const background = [];
    const hooksOut = [];
    for (const ev of st.active) {
        const text = ev.stage === 'developing' ? ev.text.developing : ev.stage === 'resolved' ? ev.text.resolved : ev.text.breaking;
        if (ev.pulled) {
            hooksOut.push(`- (${describeKind(ev)}) ${ev.title}: ${text}`);
            continue;
        }
        if (hidden) continue;
        if (ev.stage === 'resolved') { background.push(`- (Now over) ${text}`); continue; }
        let tag = describeKind(ev);
        if (ev.tier === 'cast') tag = 'Among the cast, off-scene';
        let line = `- (${tag}) ${text}`;
        if (ev.tier === 'rumor') line += ' (Unconfirmed.)';
        if (ev.tier === 'cast') line += ' Anyone present may have heard about it.';
        if (settings.reachScene && (ev.severity === 'dangerous' || ev.tier === 'cosmic')) line += ' This one may reach the scene if it fits the story, but {{user}} is never its cause or target.';
        background.push(line);
    }
    const past = settings.historyLine && !hidden ? st.history.slice(0, settings.historySize).map(h => h.title).filter(Boolean) : [];
    const mood = settings.meters?.on && settings.meters.line && !hidden && bookCfg.chat === ctx().getCurrentChatId?.() ? moodLine(bookCfg.meters ?? []) : '';
    const out = [];
    if (background.length || past.length || mood) {
        const surface = (bookCfg.chat === ctx().getCurrentChatId?.() && bookCfg.surface) || DEFAULT_SURFACE;
        out.push(`[Off-screen world: things happening elsewhere right now. Background only. They can surface as ${surface}, or go unmentioned. Don't make them the focus of the scene, don't involve {{user}}, and don't add mysteries or follow-ups beyond what is written here. Anything marked "Now over" is finished: past tense only.]`);
        out.push(...background);
        if (past.length) out.push(`Recently, and now over: ${past.join('; ')}.`);
        if (mood) out.push(`World mood: ${mood}.`);
    }
    if (st.catchUp && st.turn <= st.catchUp.until && !hidden) {
        const cu = st.catchUp;
        const lines = [
            ...cu.ended.map(e => `- Over: ${e.title}. ${e.text}`),
            ...cu.moved.map(e => `- Still going: ${e.title}. ${e.text}`),
            ...cu.started.map(e => `- New: ${e.title}. ${e.text}`),
        ];
        if (lines.length) {
            out.push(`[Time has passed off-screen (about ${describeHours(cu.hours)}). Meanwhile, elsewhere: characters can catch up on this naturally, as people do after time away; none of it needs to be the focus.]`);
            out.push(...lines);
        }
    }
    if (hooksOut.length) {
        out.push('[Story hooks: these events have become part of the story. Let them reach the scene naturally over the next replies, through people who would plausibly hear of them or be involved. {{user}} chooses whether to get involved; never decide that for them.]');
        out.push(...hooksOut);
    }
    return out.join('\n');
}

export function updateInjection() {
    const text = hasChat() ? buildInjection(getState()) : '';
    ctx().setExtensionPrompt(PROMPT_KEY, text, IN_CHAT, Number(settings.depth) || 4, false, 0);
}

export function commit() {
    const st = hasChat() ? getState() : null;
    if (st) pushShared(st);
    updateInjection();
    saveState();
    hooks.changed();
}

// ───────────────────────────── shared worlds ─────────────────────────────

const SHARED_KEYS = ['meters', 'history', 'npcs', 'recorded'];
const blankWorld = () => ({ meters: {}, history: [], npcs: {}, recorded: [], clock: 0, chats: [] });

/** In a shared world, a few parts of the chat state live in the extension settings and are the same for every chat that joins. */
function pullShared(st) {
    if (!st?.shared) return;
    settings.worlds = settings.worlds ?? {};
    const W = settings.worlds[st.shared] ?? (settings.worlds[st.shared] = blankWorld());
    for (const k of SHARED_KEYS) st[k] = W[k] ?? (W[k] = blankWorld()[k]);
}
function pushShared(st) {
    if (!st?.shared) return;
    const W = settings.worlds?.[st.shared];
    if (!W) return;
    let changed = false;
    for (const k of SHARED_KEYS) if (W[k] !== st[k]) { W[k] = st[k]; changed = true; }
    const chat = ctx().getCurrentChatId?.();
    if (chat && !W.chats.includes(chat)) { W.chats.push(chat); W.chats = W.chats.slice(-50); changed = true; }
    if (changed) saveSettings(); else ctx().saveSettingsDebounced();
}

/** The round counter used for "how long ago": the world's clock when shared, else the chat's own. */
export function worldTurn(st) {
    return st?.shared ? (settings.worlds?.[st.shared]?.clock ?? 0) : (st?.turn ?? 0);
}

export function worldNames() { return Object.keys(settings.worlds ?? {}).sort((a, b) => a.localeCompare(b)); }

/** Join (or create) a shared world. A new world starts from this chat's own meters, history and people. */
export function joinWorld(st, name) {
    name = String(name ?? '').trim();
    if (!name) return;
    settings.worlds = settings.worlds ?? {};
    if (!settings.worlds[name]) {
        const W = blankWorld();
        for (const k of SHARED_KEYS) W[k] = structuredClone(st[k] ?? W[k]);
        W.clock = st.turn;
        settings.worlds[name] = W;
    }
    st.shared = name;
    pullShared(st);
    saveSettings();
    commit();
}

/** Leave the shared world: this chat keeps a copy of how things stood. */
export function leaveWorld(st) {
    if (!st.shared) return;
    for (const k of SHARED_KEYS) st[k] = structuredClone(st[k]);
    st.shared = '';
    commit();
}

export function deleteWorld(name) {
    if (settings.worlds?.[name]) { delete settings.worlds[name]; saveSettings(); }
}

/** A name to suggest: the card's "Setting ·" tag, else the first event book. */
export function suggestWorldName() {
    const tag = cardTags().find(t => /^setting\s*·/i.test(t));
    if (tag) return tag.replace(/^setting\s*·\s*/i, '').trim();
    return (bookCfg.books[0] ?? 'My world').replace(/\s*·\s*Off-Screen.*$/i, '').trim() || 'My world';
}

// ───────────────────────────── time skips ─────────────────────────────

const MONTH_IX = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };

/** "Monday, March 10, 2025, 9:35 AM" → a comparable number (ms), or null. */
export function parseStoryTime(str) {
    const s = String(str ?? '').toLowerCase();
    const m = s.match(/(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{3,4})/);
    if (!m) return null;
    let h = 0, min = 0;
    const t = s.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/);
    if (t) {
        h = Number(t[1]) % 12;
        if (t[3] === 'pm') h += 12;
        if (!t[3]) h = Number(t[1]);
        min = Number(t[2]);
    }
    return Date.UTC(Number(m[3]), MONTH_IX[m[1]], Number(m[2]), h, min);
}

export function describeHours(h) {
    if (h < 10) return 'a few hours';
    if (h < 20) return 'overnight';
    if (h < 36) return 'a day';
    if (h < 24 * 6) return `${Math.round(h / 24)} days`;
    if (h < 24 * 25) return `${Math.round(h / 24 / 7)} week${Math.round(h / 24 / 7) > 1 ? 's' : ''}`;
    return `${Math.max(1, Math.round(h / 24 / 30))} month${Math.round(h / 24 / 30) > 1 ? 's' : ''}`;
}

/** Look at Tracker's clock; if the story jumped ahead, fast-forward the world. */
export async function checkTimeSkip() {
    if (!settings.enabled || !settings.timeSkip?.on || !hasChat()) return null;
    const st = getState();
    const now = parseStoryTime(storyNow()?.time);
    if (now === null) return null;
    if (st.lastClock === null || now < st.lastClock) { st.lastClock = now; saveState(); return null; }
    const hours = (now - st.lastClock) / 3_600_000;
    st.lastClock = now;
    if (hours < (Number(settings.timeSkip.minHours) || 6)) { saveState(); return null; }
    return applyTimeSkip(st, hours);
}

/**
 * Fast-forward: active events move on (one stage per few hours, more for longer gaps), follow-ups come due sooner,
 * meters settle, a few new things happen, and the next replies get a "while time passed" note.
 */
export async function applyTimeSkip(st, hours, { manual = false } = {}) {
    const steps = hours < 12 ? 1 : hours < 48 ? 2 : hours < 24 * 7 ? 3 : 5;
    const ended = [];
    const moved = [];
    for (const ev of [...st.active]) {
        if (ev.pulled) continue;
        for (let i = 0; i < steps && st.active.includes(ev); i++) advance(st, ev);
        if (st.active.includes(ev)) moved.push({ title: ev.title, text: ev.stage === 'developing' ? ev.text.developing : ev.stage === 'resolved' ? ev.text.resolved : ev.text.breaking });
        else ended.push({ title: ev.title, text: ev.text.resolved || ev.text.breaking });
    }
    const roundsWorth = Math.min(60, Math.round(hours / 2));
    for (const f of st.followUps) f.due = Math.max(st.turn, f.due - roundsWorth);
    const defs = bookCfg.meters ?? [];
    for (let i = 0; i < steps * 3; i++) for (const d of defs) {
        const v = st.meters?.[d.id];
        if (Number.isFinite(v) && v !== d.start) st.meters[d.id] = v + (v < d.start ? 1 : -1);
    }
    const cu = { hours, ended, moved, started: [], until: st.turn + 2 };
    st.catchUp = cu;
    commit();
    if (settings.toast) toastr.info(`${manual ? 'Skipped' : 'Time skip:'} ${describeHours(hours)}. ${ended.length} ended, ${moved.length} moved on.`, 'Living World', { timeOut: 5000 });
    // new things that happened meanwhile: started in the background so nothing waits on the model
    const fresh = hours >= 24 ? Math.min(3, Math.floor(hours / 24)) : 1;
    const done = (async () => {
        if (st.paused) return;
        for (let i = 0; i < fresh; i++) {
            const ev = await startEvent(null, 'auto', { quiet: true, auto: true }).catch(() => null);
            if (ev && getState() === st) { cu.started.push({ title: ev.title, text: ev.text.breaking }); commit(); }
        }
    })();
    if (manual) await done;
    return cu;
}
