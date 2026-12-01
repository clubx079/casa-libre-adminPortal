// py1_solana — Solana de Inmuebles S.A. (solanadeinmuebles.com.py), lot-subdivision seller. PHP/jQuery
// site; its own pages call these public AJAX endpoints (no key):
//   POST /php/abmLoteamientos.php  func=buscar (all loteamientos) → cards with
//        abrir_cerrar_ventanas_Loteamientos_Mapa("1","",<idfraccion>,<lng>,<lat>,<NAME>), city, cover image
//   POST /php/cargar_google_maps.php (multipart) func=buscar_coordenadas_y_lotes idfraccion=<id>
//        → every lot polygon {nombre(=lot code), lote_nro, manzana_nro, coordenadas[], strokeColor, medidas}
//   POST /php/cargar_google_maps.php func=buscar_detalles_lotes idlotes=<code> → popup: SUPERFICIE,
//        CANTIDAD CUOTA, PRECIO CUOTA, PRECIO CONTADO, status label (DISPONIBLE / RECUPERADO / VENDIDO…)
// Index = every lot not drawn red (red = sold), loteamiento order then lot order. One listing per lot;
// lots whose popup says VENDIDO / NO-DISPONIBLE (or is empty) are dropped from the window.
// Pin = centre of the lot polygon the site itself draws. Price = PRECIO CONTADO (PYG).
import { siteRow, fetchText, stripHtml, num } from './kit.js';
import { cached, windowed, oneLine, abs } from './py1_pages.js';

const baseOf = (config) => (config.base_url || 'https://solanadeinmuebles.com.py/').replace(/\/?$/, '/');
const XHR = { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*' };
const parseJ = (t) => { const i = t.indexOf('{"'); return JSON.parse(i >= 0 ? t.slice(i) : t); };
async function postForm(url, obj) {
  const f = new FormData();
  for (const [k, v] of Object.entries(obj)) f.append(k, String(v));
  return parseJ(await fetchText(url, { method: 'POST', body: f, headers: XHR, timeoutMs: 40000 }));
}
async function postUrl(url, obj) {
  return parseJ(await fetchText(url, { method: 'POST', body: new URLSearchParams(obj).toString(), headers: { ...XHR, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, timeoutMs: 40000 }));
}

async function indexList(config) {
  const base = baseOf(config);
  return cached('py1_solana:' + base, async () => {
    const idx = await postUrl(`${base}php/abmLoteamientos.php`, { buscar2: '', departamentos_cod: '', buscar: '', func: 'buscar' });
    const cards = String(idx?.['1'] || '').split(/class='mi-slide'/).slice(1);
    const fracs = [];
    for (const c of cards) {
      const m = c.match(/Mapa\(\\?"1\\?",\\?"\\?",\\?"(\d+)\\?",\\?"([-\d.]+)\\?",\\?"([-\d.]+)\\?",\\?"([^"\\]+)\\?"\)/);
      if (!m || fracs.some((f) => f.id === m[1])) continue;
      const img = (c.match(/<img src='([^']+)'/) || [])[1];
      fracs.push({ id: m[1], name: m[4].replace(/_/g, ' ').trim(), city: oneLine(stripHtml((c.match(/class='location'>([^<]+)</) || [])[1] || '')), img: img ? abs(img, base).replace(/([^:])\/\/+/g, '$1/') : null });
    }
    const out = [];
    for (const f of fracs) {
      let lots = [];
      try { lots = (await postForm(`${base}php/cargar_google_maps.php`, { func: 'buscar_coordenadas_y_lotes', idfraccion: f.id }))?.['1'] || []; } catch { lots = []; }
      for (const l of lots) {
        if (!l || l.strokeColor === 'red' || !l.nombre) continue;
        out.push({ id: String(l.nombre), frac: f, lot: { nombre: l.nombre, lote_nro: l.lote_nro, manzana_nro: l.manzana_nro, norte: l.norte, sur: l.sur, este: l.este, oeste: l.oeste, coords: l.coordenadas } });
      }
    }
    return out;
  }, 30 * 60 * 1000);
}

const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
function centroid(coords) {
  const pts = (Array.isArray(coords) ? coords : []).map((p) => [num(p.lat ?? p[0]), num(p.lng ?? p[1])]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (!pts.length) return [null, null];
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

async function detail(it, config) {
  const base = baseOf(config);
  const d = await postUrl(`${base}php/cargar_google_maps.php`, { idlotes: it.id, func: 'buscar_detalles_lotes' });
  const t = oneLine(stripHtml(d?.['2'] || '') || '');
  if (!t) return null;
  const g = (re) => (t.match(re) || [])[1] || '';
  const status = g(/PRECIO CONTADO:[\d.,]*\s*Gs\.?\s+([A-ZÁÉÍÓÚÑ -]+?)\s+CONSULTAR/) || g(/Gs\.\s+([A-ZÁÉÍÓÚÑ-]+)\s/);
  if (/VENDIDO|NO-DISPONIBLE|RESERVADO/i.test(status)) return null;
  const sup = g(/SUPERFICIE:\s*([\d.,]+)/), cuotas = g(/CANTIDAD CUOTA:\s*(\d+)/), cuota = g(/PRECIO CUOTA:\s*([\d.,]+)/), contado = g(/PRECIO CONTADO:\s*([\d.,]+)/);
  const { frac: f, lot: l } = it;
  const [lat, lng] = centroid(l.coords);
  const price = num(contado);
  return {
    id: it.id, url: `${base}#loteamiento-${f.id}-lote-${encodeURIComponent(it.id)}`,
    title: `Lote ${l.lote_nro} Manzana ${l.manzana_nro} – Loteamiento ${titleCase(f.name)}`,
    description: [`Loteamiento ${titleCase(f.name)}${f.city ? `, ${titleCase(f.city)}` : ''}.`, status ? `Estado: ${status}.` : null, sup ? `Superficie ${sup} m².` : null, cuotas && cuota ? `${cuotas} cuotas de Gs. ${cuota}.` : null, contado ? `Precio contado Gs. ${contado}.` : null, `Medidas: N ${l.norte} / S ${l.sur} / E ${l.este} / O ${l.oeste}.`].filter(Boolean).join(' '),
    price: price > 0 ? price : null, currency: price > 0 ? 'PYG' : null,
    listingType: 'sale', propertyType: 'terreno',
    landArea: num(sup),
    city: titleCase(f.city) || config.default_city || null,
    neighborhood: titleCase(f.name),
    lat, lng,
    images: f.img ? [f.img] : [],
    extra: { loteamiento_id: f.id, status: status || null, cuotas: num(cuotas), cuota: num(cuota) },
  };
}

export default {
  async fetchPage(config, filters = {}, skip = 0, top = 20) {
    const list = await indexList(config);
    return windowed(list, skip, top, (it) => detail(it, config), 2);
  },
  mapListing(item, ctx) {
    return siteRow(item, ctx);
  },
};
