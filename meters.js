/**
 * Living World — world mood meters.
 *
 * Event books define meters in metadata.livingWorld.meters:
 *   [{ id, label, low, high, start, tension }]   (tension: 1 = high means trouble, -1 = high means calm, 0 = neither)
 * Each chat keeps its own values (state.meters, 0–100). Events move them:
 *   - book events with an "Effects: Hydra activity +10, Public trust -5" line;
 *   - generated events, which answer an EFFECTS line.
 * Meters drift slowly back toward their start value, feed the generator, can add a short
 * "World mood" line to the prompt, and (if on) tilt the event mix: higher tension means more
 * World, Rumor and dangerous events; low tension means more Cast and minor ones.
 */

import { settings, getState, cap } from './core.js';

const clamp = v => Math.max(0, Math.min(100, Math.round(v)));
const slug = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Normalise one meter definition from a book. */
export function normMeter(m) {
    const label = String(m?.label ?? '').trim();
    if (!label) return null;
    return {
        id: slug(m.id || label),
        label,
        low: String(m.low ?? 'low').trim() || 'low',
        high: String(m.high ?? 'high').trim() || 'high',
        start: clamp(Number.isFinite(Number(m.start)) ? Number(m.start) : 50),
        tension: [1, -1, 0].includes(Number(m.tension)) ? Number(m.tension) : 0,
    };
}

/** The meters for this chat (definitions from the event books), with current values. */
export function currentMeters(defs) {
    const st = getState();
    if (!st) return [];
    st.meters = st.meters ?? {};
    return (defs ?? []).map(d => {
        if (!Number.isFinite(st.meters[d.id])) st.meters[d.id] = d.start;
        return { ...d, value: st.meters[d.id] };
    });
}

export function describeMeter(m) {
    const v = m.value;
    if (v < 15) return `very ${m.low}`;
    if (v < 38) return m.low;
    if (v <= 62) return 'steady';
    if (v <= 85) return m.high;
    return `very ${m.high}`;
}

/** Overall tension, -1 (calm) … +1 (fraught). */
export function tension(defs) {
    const ms = currentMeters(defs).filter(m => m.tension);
    if (!ms.length) return 0;
    return ms.reduce((n, m) => n + m.tension * (m.value - 50) / 50, 0) / ms.length;
}

/** Parse "Hydra activity +10, Public trust -5" into [{id, delta}] for the given meters. */
export function parseEffects(text, defs) {
    const out = [];
    for (const part of String(text ?? '').split(/[;,\n]/)) {
        const m = part.match(/^\s*(.+?)\s*([+-−]\s*\d{1,3})\s*$/);
        if (!m) continue;
        const name = m[1].toLowerCase().replace(/^the\s+/, '');
        const delta = Number(m[2].replace(/[−\s]/g, s => (s === '−' ? '-' : '')));
        const def = defs.find(d => d.label.toLowerCase() === name || d.id === slug(name))
            ?? defs.find(d => d.label.toLowerCase().startsWith(name) || name.startsWith(d.label.toLowerCase()))
            ?? defs.find(d => d.label.toLowerCase().split(/\s+/)[0] === name.split(/\s+/)[0]);
        if (def && Number.isFinite(delta) && delta) out.push({ id: def.id, delta: Math.max(-30, Math.min(30, delta)) });
    }
    return out;
}

/** Apply effects to this chat's meters. Returns a short description like "Hydra activity +10". */
export function applyEffects(effects, defs) {
    const st = getState();
    if (!st || !effects?.length) return '';
    st.meters = st.meters ?? {};
    const done = [];
    for (const { id, delta } of effects) {
        const d = defs.find(x => x.id === id);
        if (!d) continue;
        const before = Number.isFinite(st.meters[id]) ? st.meters[id] : d.start;
        st.meters[id] = clamp(before + delta);
        done.push(`${d.label} ${delta > 0 ? '+' : ''}${delta}`);
    }
    return done.join(', ');
}

/** Every few replies, each meter moves one point back toward where it started. */
export function drift(defs) {
    const st = getState();
    if (!st || !settings.meters?.on) return;
    if (st.turn % Math.max(1, Number(settings.meters.driftEvery) || 4)) return;
    for (const d of defs ?? []) {
        const v = st.meters?.[d.id];
        if (!Number.isFinite(v) || v === d.start) continue;
        st.meters[d.id] = v + (v < d.start ? 1 : -1);
    }
}

/** Tilt tier and severity weights by tension. */
export function tiltTier(tier, w, defs) {
    if (!settings.meters?.on || !settings.meters.shape) return w;
    const t = tension(defs);
    const f = { world: 1 + 0.6 * t, rumor: 1 + 0.3 * t, cast: 1 - 0.4 * t, news: 1, cosmic: 1 }[tier] ?? 1;
    return Math.max(0, w * f);
}
export function tiltSeverity(sev, w, defs) {
    if (!settings.meters?.on || !settings.meters.shape) return w;
    const t = tension(defs);
    const f = { minor: 1 - 0.6 * t, moderate: 1 + 0.2 * t, dangerous: 1 + 1.2 * t }[sev] ?? 1;
    return Math.max(0, w * f);
}

/** "World mood: Hydra activity surging; public trust in heroes steady." (only meters away from the middle) */
export function moodLine(defs, { all = false } = {}) {
    const ms = currentMeters(defs).filter(m => all || Math.abs(m.value - 50) >= 15);
    if (!ms.length) return '';
    return ms.map(m => `${cap(m.label)} ${describeMeter(m)}`).join('; ');
}

/** For the generator: the meters, their state, and how to answer EFFECTS. */
export function meterPrompt(defs) {
    const ms = currentMeters(defs);
    if (!ms.length) return '';
    return `World mood right now (0–100): ${ms.map(m => `${m.label} ${m.value} (${describeMeter(m)}; low = ${m.low}, high = ${m.high})`).join('; ')}. Let the event fit this mood.`;
}
