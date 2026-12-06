import { describe, it, expect, beforeEach, vi } from 'vitest';
import { freePin, namedAs, spread, km, _resetFreePinCache } from '../lib/freePin.js';

// fake Nominatim: answers by query text
function fakeFetch(table) {
  const calls = [];
  const fn = vi.fn(async (url) => {
    const q = decodeURIComponent(new URL(url).searchParams.get('q'));
    calls.push(q);
    const hit = table[q];
    return { ok: true, json: async () => (hit ? [hit] : []) };
  });
  fn.calls = calls;
  return fn;
}
const LUQUE = { lat: '-25.27', lon: '-57.48', boundingbox: ['-25.35', '-25.20', '-57.55', '-57.40'], addresstype: 'city', display_name: 'Luque, Departamento de Central, Paraguay' };
const ITA = { lat: '-25.25', lon: '-57.47', boundingbox: ['-25.26', '-25.24', '-57.48', '-57.46'], addresstype: 'suburb', display_name: 'Itá Angu\'á, Luque, Central, Paraguay' };

describe('freePin (free OpenStreetMap pin for scraped listings without one)', () => {
  beforeEach(() => _resetFreePinCache());

  it('pins inside the town when only the town is known, same point every time', async () => {
    const f = fakeFetch({ 'Luque, Paraguay': LUQUE });
    const a = await freePin({ id: 'src/1', city: 'Luque', country: 'py', fetchImpl: f });
    const b = await freePin({ id: 'src/1', city: 'Luque', country: 'py', fetchImpl: f });
    expect(a).toEqual(b);
    expect(km({ lat: a.latitude, lng: a.longitude }, { lat: -25.27, lng: -57.48 })).toBeLessThanOrEqual(1.51);
    expect(f.calls.filter((q) => q === 'Luque, Paraguay')).toHaveLength(1);   // cached
  });

  it('uses the neighbourhood when it is a real area near the town', async () => {
    const f = fakeFetch({ 'Luque, Paraguay': LUQUE, "Itá Angu'á, Luque, Paraguay": ITA });
    const p = await freePin({ id: 'src/2', city: 'Luque', neighborhood: "Itá Angu'á", country: 'py', fetchImpl: f });
    expect(km({ lat: p.latitude, lng: p.longitude }, { lat: -25.25, lng: -57.47 })).toBeLessThanOrEqual(1.2);
  });

  it('gives no pin when the town is not found or is a different place', async () => {
    const f = fakeFetch({ 'Asunción, Paraguay': { ...LUQUE, display_name: 'Itauguá, Central, Paraguay' } });
    expect(await freePin({ id: 'x', city: 'Asunción', country: 'py', fetchImpl: f })).toBeNull();
    expect(await freePin({ id: 'x', city: '', country: 'py', fetchImpl: f })).toBeNull();
    expect(await freePin({ id: 'x', city: 'Luque', country: 'zz', fetchImpl: f })).toBeNull();
  });

  it('never throws when the free service fails', async () => {
    const f = vi.fn(async () => { throw new Error('down'); });
    expect(await freePin({ id: 'x', city: 'Luque', country: 'py', fetchImpl: f })).toBeNull();
  });

  it('name check and spread helpers', () => {
    expect(namedAs('Distrito de paraguarí, Departamento de Paraguarí', 'Paraguarí')).toBe(true);
    expect(namedAs('Nueva Asunción, Luque', 'Luque')).toBe(false);
    const p = spread('id', { lat: -25, lng: -57 }, [-25.001, -24.999, -57.001, -56.999], 5);
    expect(p.lat).toBeGreaterThanOrEqual(-25.001); expect(p.lat).toBeLessThanOrEqual(-24.999);
  });
});
