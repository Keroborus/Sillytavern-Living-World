/**
 * Living World — reading the chat's own lorebooks.
 *
 * Builds a small index of people, organizations and places from the books linked to the
 * chat (not the event books), with:
 *   - group  ("Avengers · Tony Stark" → Avengers), used to keep picks to the right setting;
 *   - role   ("Usually: ally / enemy / varies");
 *   - key people ("Key people: Steve (…), Sam (…)");
 *   - status (a "Status · Name" entry in a story book overrides the base profile);
 *   - the persona's circle (people entries in the persona's lorebook, or in a linked
 *     book that names the persona as a key).
 * It hands short excerpts to the event generator, fills {{ally}}/{{enemy}}/{{org}}/
 * {{place}}/{{person}}/{{close}} in book events, and remembers who has appeared (recurring characters).
 */

import { ctx, settings, getState, linkedBooks, presentNames, castList, parseTitle, rand, shuffle, worldTurn } from './core.js';

const PEOPLE_RE = /\b(people|characters|family|cast|npcs?|royal)\b/i;
const ORG_RE = /\b(teams|organi[sz]ations?|factions?|groups|companies)\b/i;
const PLACE_RE = /\b(places|locations|realms)\b/i;

let index = null; // { chat, at, people, orgs, places, persona, status }

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : s);
const firstSentence = s => (String(s).match(/^[^.!?]*[.!?]/)?.[0] ?? String(s)).trim();

function lineOf(content, label) {
    return String(content).split('\n').find(l => new RegExp(`^\\s*${label}\\s*:`, 'i').test(l))?.replace(/^[^:]*:\s*/, '').trim() ?? '';
}

function splitComment(comment) {
    const parts = String(comment ?? '').split(/\s+·\s+/).map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) return { group: parts[0], name: parts.slice(1).join(' · ') };
    return { group: null, name: parts[0] ?? '' };
}

function excerptPerson(e, name) {
    const c = String(e.content ?? '');
    const lines = c.split('\n').map(l => l.trim()).filter(Boolean);
    const head = lines[0] && !/^\[/.test(lines[0]) && lines[0].length < 120 ? lines[0] : name;
    const bits = [head];
    const usually = lineOf(c, 'Usually');
    if (usually) bits.push(firstSentence(usually));
    for (const label of ['Role', 'Title']) { const v = lineOf(c, label); if (v) bits.push(`${label}: ${v}`); }
    const pers = lineOf(c, 'Personality');
    if (pers) bits.push(firstSentence(pers));
    if (bits.length === 1) bits.push(lines.slice(1).join(' ').replace(/^\[.*?\]\s*/, ''));
    return clip(bits.join(' · ').replace(/\s+/g, ' '), 320);
}

function excerptPlain(e) {
    const c = String(e.content ?? '').replace(/^\[.*?\]\s*/m, '').replace(/\s+/g, ' ').trim();
    return clip(c, 260);
}

function parseKeyPeople(content) {
    const raw = lineOf(content, 'Key people');
    if (!raw) return [];
    return raw.replace(/\([^)]*\)/g, '').split(/,|;/).map(s => s.replace(/\band\b/g, '').trim()).filter(s => s && s.length < 40);
}

/**
 * A persona-book entry that describes a person (not an ability or a note): its text opens with a
 * name, maybe after a title, followed by ":" or "(" — "Njord: God of…", "Lord Njord (deceased)",
 * "Queen Freya (alive…". Ability entries ("Mara can…", "Inherited from…") don't.
 */
const PERSON_HEAD = /^\s*(?:\[[^\]]*\]\s*)?(?:(?:Lord|Lady|Queen|King|Prince|Princess|Crown Princess|Crown Prince|Sir|Dame|Duke|Duchess|Jarl|Elder|Master|Mistress)\s+)?[A-ZÀ-Þ][\wÀ-ÿ'’-]+(?:\s+(?:and|&)\s+[A-ZÀ-Þ][\wÀ-ÿ'’-]+)?(?:\s+[A-ZÀ-Þ][\wÀ-ÿ'’-]+)?\s*[:(]/;
function looksLikePerson(e, personaName) {
    if (e.constant) return false;
    const key = String(e.key?.[0] ?? '');
    if (!/^[A-ZÀ-Þ]/.test(key)) return false;
    const content = String(e.content ?? '');
    if (!PERSON_HEAD.test(content)) return false;
    const first = (content.match(/[A-Za-zÀ-ÿ]+/)?.[0] ?? '').toLowerCase();
    const pn = String(personaName ?? '').toLowerCase();
    if (pn && first.length >= 3 && (pn.startsWith(first) || first.startsWith(pn))) return false;
    return true;
}

/** Rebuild (or reuse) the lore index for the open chat. */
export async function loreIndex({ force = false } = {}) {
    const c = ctx();
    const chat = c.getCurrentChatId?.();
    if (!force && index && index.chat === chat && Date.now() - index.at < 60_000) return index;
    const out = { chat, at: Date.now(), people: [], orgs: [], places: [], persona: [], status: new Map() };
    const personaName = String(c.name1 || '');
    const personaBook = c.powerUserSettings?.persona_description_lorebook || '';
    const books = linkedBooks();
    if (personaBook && !books.includes(personaBook)) books.push(personaBook);
    for (const name of books) {
        let data;
        try { data = await c.loadWorldInfo(name); } catch { continue; }
        const every = Object.values(data?.entries ?? {}).filter(Boolean);
        const entries = every.filter(e => !e.disable);
        if (!entries.length || entries.some(e => parseTitle(e.comment))) continue; // event books are not lore
        const isPersonaBook = name === personaBook;
        // a book that names the persona as a key (even in a switched-off entry) is the persona's family/circle
        const namesPersona = personaName && every.some(e => (e.key ?? []).some(k => String(k).toLowerCase() === personaName.toLowerCase()));
        for (const e of entries) {
            const { group, name: entryName } = splitComment(e.comment);
            if (/^status$/i.test(group ?? '')) {
                out.status.set(entryName.toLowerCase(), clip(String(e.content ?? '').replace(/^\[.*?\]\s*/m, '').split('\n').filter(l => l.trim()).slice(0, 3).join(' ').replace(/\s+/g, ' '), 300));
                continue;
            }
            if (isPersonaBook || namesPersona) {
                if (looksLikePerson(e, personaName) && !(e.key ?? []).some(k => String(k).toLowerCase() === personaName.toLowerCase())) {
                    out.persona.push({ name: entryName || String(e.key[0]), book: name, excerpt: excerptPlain(e) });
                }
                if (isPersonaBook) continue;
            }
            if (e.constant) continue;
            const usually = lineOf(e.content, 'Usually').toLowerCase();
            const role = /^enemy/.test(usually) ? 'enemy' : /^ally/.test(usually) ? 'ally' : /^varies/.test(usually) ? 'varies' : null;
            if (PEOPLE_RE.test(name) || role) {
                out.people.push({ name: entryName, book: name, group, role, keyPeople: parseKeyPeople(e.content), excerpt: excerptPerson(e, entryName) });
            } else if (ORG_RE.test(name)) {
                out.orgs.push({ name: entryName, book: name, group, role: /villain|hydra|rogue|enemy/i.test(`${group} ${entryName}`) ? 'enemy' : null, excerpt: excerptPlain(e) });
            } else if (PLACE_RE.test(name)) {
                out.places.push({ name: entryName, book: name, group, excerpt: excerptPlain(e) });
            }
        }
    }
    index = out;
    return out;
}

export function invalidateLore() { index = null; }

const lc = s => String(s ?? '').toLowerCase();
const firstName = n => lc(n).split(/[\s(]/)[0];

/** Which entries fit this chat: the event books' group list (if any), minus present people, the user and very recent repeats. */
function fits(item, cfg, { allowCast = false } = {}) {
    const groups = (cfg?.groups ?? []).map(lc);
    if (groups.length && item.group && !groups.includes(lc(item.group))) return false;
    const user = lc(ctx().name1);
    const n = lc(item.name);
    if ((cfg?.exclude ?? []).some(x => { const e = lc(x).trim(); return e && (n === e || n.startsWith(`${e} `) || n.includes(e)); })) return false;
    if (!n || n === user || n.startsWith(`${user} `)) return false;
    const present = presentNames().map(lc);
    if (present.some(p => n === p || firstName(n) === p || n.startsWith(`${p} `))) return false;
    if (!allowCast && castList().some(cn => lc(cn) === n || firstName(n) === lc(cn) || lc(cn).startsWith(firstName(n) + ' '))) return false;
    const st = getState();
    const mem = st?.npcs?.[item.name];
    if (mem && worldTurn(st) - mem.lastTurn < REST_ROUNDS) return false;
    return true;
}

function pickOne(list) { return list.length ? list[rand(list.length)] : null; }

/** A person for a role: 'ally' | 'enemy' | 'enemy-strict' | 'any'. */
export function pickPerson(idx, cfg, role = 'any') {
    const pool = idx.people.filter(p => fits(p, cfg));
    const want = role === 'enemy' ? ['enemy', 'varies'] : role === 'enemy-strict' ? ['enemy'] : role === 'ally' ? ['ally', null] : null;
    const list = want ? pool.filter(p => want.includes(p.role)) : pool;
    return pickOne(list);
}

const withStatus = (idx, p) => {
    const s = idx.status.get(lc(p.name));
    return s ? `${p.excerpt} · In this story now: ${s}` : p.excerpt;
};

/** Someone from a cast member's "Key people" line, as {cast, name, excerpt}. */
export function pickClose(idx, castMember) {
    const cm = lc(castMember);
    const prof = idx.people.find(p => lc(p.name) === cm || firstName(p.name) === firstName(cm));
    const names = shuffle([...(prof?.keyPeople ?? [])]);
    const present = presentNames().map(lc);
    for (const n of names) {
        if (present.includes(firstName(n)) || lc(n) === lc(ctx().name1)) continue;
        const p = idx.people.find(x => lc(x.name) === lc(n) || firstName(x.name) === firstName(n));
        return { cast: castMember, name: p?.name ?? n, excerpt: p ? withStatus(idx, p) : '' };
    }
    return null;
}

/**
 * Lore material for one generated event.
 * Returns { lines: string[], names: string[] } — excerpt lines for the prompt and the names used.
 */
export async function loreFor(tier, severity, cfg, focus = {}) {
    if (!settings.lore?.on) return { lines: [], names: [] };
    const idx = await loreIndex();
    const picks = [];
    const add = (label, item) => { if (item && !picks.some(p => p.item.name === item.name)) picks.push({ label, item }); };
    const person = role => pickPerson(idx, cfg, role);
    const org = (role = null) => pickOne(idx.orgs.filter(o => fits(o, cfg) && (!role || o.role === role))) ?? pickOne(idx.orgs.filter(o => fits(o, cfg)));
    const place = () => pickOne(idx.places.filter(p => fits(p, cfg)));

    if (focus.person) {
        const p = idx.people.find(x => x.name === focus.person) ?? idx.persona.find(x => x.name === focus.person);
        if (p) add('At the centre of it', p);
    }
    if (focus.personRole === 'ally' || focus.personRole === 'enemy') add(focus.personRole === 'ally' ? 'At the centre of it (an ally)' : 'At the centre of it (an enemy)', person(focus.personRole === 'enemy' ? 'enemy-strict' : 'ally'));

    if (focus.persona && idx.persona.length) {
        for (const p of shuffle([...idx.persona]).slice(0, 2)) add(`${ctx().name1}'s own people`, p);
    } else if (tier === 'cast') {
        const close = pickClose(idx, pickOne(castList()) ?? '');
        if (close) picks.push({ label: `Close to ${close.cast}`, item: { name: close.name, excerpt: close.excerpt || close.name } });
    } else if (tier === 'news') {
        if (Math.random() < 0.5) add('A public figure', person('ally'));
        if (Math.random() < 0.6) add('An organization', org());
        if (Math.random() < 0.4) add('A place', place());
    } else if (tier === 'rumor') {
        add('Someone rumours might concern', person(Math.random() < 0.6 ? 'enemy' : 'any'));
        if (Math.random() < 0.5) add('An organization', org());
    } else if (tier === 'world') {
        if (severity === 'dangerous') { add('A threat', person('enemy-strict') ?? org('enemy')); add('A place', place()); }
        else if (severity === 'moderate') { add(Math.random() < 0.5 ? 'A threat' : 'Someone involved', person(Math.random() < 0.5 ? 'enemy' : 'ally')); add('An organization', org()); }
        else { add('Someone involved', person('ally')); if (Math.random() < 0.5) add('A place', place()); }
    } else if (tier === 'cosmic') {
        add('Cosmic', pickOne(idx.people.filter(p => fits(p, cfg) && /cosmic/i.test(p.group ?? ''))) ?? org());
    }
    const lines = picks.filter(p => p.item).map(p => `- ${p.label}: ${p.item.name ? `${p.item.name} — ` : ''}${p.item.excerpt && idx.people.includes(p.item) ? withStatus(idx, p.item) : p.item.excerpt}`);
    const peopleNames = new Set([...idx.people, ...idx.persona].map(p => p.name));
    return { lines, names: picks.map(p => p.item?.name).filter(n => n && (peopleNames.has(n) || !idx.orgs.some(o => o.name === n) && !idx.places.some(pl => pl.name === n))) };
}

/** Fill {{ally}} {{enemy}} {{org}} {{place}} {{person}} {{close}} in book events. Returns { text, names }. */
export async function fillLorePlaceholders(text, cfg, castUsed = []) {
    const all = [text.breaking, text.developing, text.resolved].join('\u0001');
    if (!/\{\{(ally|enemy|org|place|person|close)\d?\}\}/i.test(all)) return { text, names: [] };
    const idx = await loreIndex();
    const used = new Map();
    const names = [];
    const fill = (kind, n) => {
        const k = `${kind}${n}`;
        if (used.has(k)) return used.get(k);
        let v = null;
        if (kind === 'ally') v = pickPerson(idx, cfg, 'ally')?.name;
        if (kind === 'enemy') v = pickPerson(idx, cfg, 'enemy')?.name;
        if (kind === 'person') v = pickPerson(idx, cfg, 'any')?.name;
        if (kind === 'org') v = pickOne(idx.orgs.filter(o => fits(o, cfg)))?.name;
        if (kind === 'place') v = pickOne(idx.places.filter(p => fits(p, cfg)))?.name;
        if (kind === 'close') v = pickClose(idx, castUsed[0] ?? pickOne(castList()) ?? '')?.name;
        const fallback = { ally: 'an old ally', enemy: 'an old enemy', person: 'someone well known', org: 'a local outfit', place: 'somewhere nearby', close: 'an old friend' }[kind];
        if (v && ['ally', 'enemy', 'person', 'close'].includes(kind)) names.push(v);
        used.set(k, v ?? fallback);
        return v ?? fallback;
    };
    const filled = all.replace(/\{\{(ally|enemy|org|place|person|close)(\d?)\}\}/gi, (_m, kind, n) => fill(kind.toLowerCase(), n));
    const [breaking, developing, resolved] = filled.split('\u0001');
    return { text: { breaking, developing, resolved }, names };
}

// ───────────────────────────── recurring characters ─────────────────────────────

/** Note which lore people an event involves (names passed in, plus any lore names found in its text). */
export async function rememberPeople(st, ev, extraNames = []) {
    let idx = index;
    try { idx = await loreIndex(); } catch { /* keep the old index */ }
    const text = lc(Object.values(ev.text ?? {}).join(' '));
    const found = new Set(extraNames);
    for (const p of [...(idx?.people ?? []), ...(idx?.persona ?? [])]) {
        const n = lc(p.name);
        if (n.length >= 4 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)) found.add(p.name);
    }
    st.npcs = st.npcs ?? {};
    for (const name of found) {
        const m = st.npcs[name] ?? { count: 0, titles: [] };
        m.count++;
        m.lastTurn = worldTurn(st);
        if (st.shared) m.where = ctx().name2 || '';
        m.titles = [ev.title, ...m.titles.filter(t => t !== ev.title)].slice(0, 3);
        st.npcs[name] = m;
    }
    ev.people = [...found];
}

/** "Wong (Hong Kong incursion, 12 replies ago)" for people seen in this chat's events. */
export const REST_ROUNDS = 12;

/** People who appeared in this chat's events within the last REST_ROUNDS rounds. They rest before they can return. */
export function restingNames(st, gap = REST_ROUNDS) {
    const now = worldTurn(st);
    return Object.entries(st?.npcs ?? {}).filter(([, m]) => now - m.lastTurn < gap).map(([name]) => name);
}

/** rested: only people whose rest is over (for the generator, so a fresh face isn't invited straight back). */
export function recurringLines(st, limit = 6, { rested = false } = {}) {
    const resting = rested ? new Set(restingNames(st)) : null;
    return Object.entries(st?.npcs ?? {})
        .filter(([name]) => !resting || !resting.has(name))
        .sort((a, b) => b[1].lastTurn - a[1].lastTurn)
        .slice(0, limit)
        .map(([name, m]) => { const ago = worldTurn(st) - m.lastTurn; return `${name} (${m.titles.join('; ')}${ago > 0 ? `, ${ago} rounds ago` : ', just now'}${m.where && st.shared ? `, with ${m.where}` : ''})`; });
}

/** Everyone the Focus picker can offer: lore people (grouped) and the persona's circle. */
export async function focusPeople(cfg) {
    const idx = await loreIndex();
    const groups = (cfg?.groups ?? []).map(lc);
    const people = idx.people.filter(p => !groups.length || !p.group || groups.includes(lc(p.group)))
        .sort((a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.name.localeCompare(b.name));
    return { people, persona: idx.persona, allGroups: [...new Set(idx.people.map(p => p.group).filter(Boolean))].sort() };
}
