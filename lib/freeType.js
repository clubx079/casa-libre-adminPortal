// Free property-type detection for scraped listings (no AI, no paid API).
// Owner rule 2026-12-04: Casa Libre scrapers use NO paid API at all — the Groq type
// classifier is gone from the scrape pipeline. This reads the source's own type label
// first, then the title, and picks the type whose keyword appears EARLIEST in the text
// ("Departamento en edificio X" → Departamento, "Casa en barrio cerrado" → Casa).
// Returns one of the canonical TYPES (lib/aiClassifyCore.js) or null (caller keeps the
// source's own type, exactly as when the AI was unreachable before).

const RULES = [
  ['Loteamiento', /\blote(amiento|os)\b|\blotes? en cuotas\b|\bloteo\b/],
  ['Dúplex', /\bduplex\b|\btriplex\b/],
  ['Departamento', /\bdepartamentos?\b|\bdeptos?\b|\bdptos?\b|\bapartamentos?\b|\bapto?s?\b|\bmonoambientes?\b|\bpent ?house\b|\bloft\b|\bflat\b|\bapartment\b|\bestudio\b/],
  ['Condominio', /\bcondominios?\b/],
  ['Oficina', /\boficinas?\b|\boffice\b|\bconsultorios?\b/],
  ['Depósito', /\bdepositos?\b|\bgalpon(es)?\b|\bbodegas?\b|\bnaves? industrial(es)?\b|\bwarehouse\b|\bindustrial\b/],
  ['Local comercial', /\blocal(es)?( comercial(es)?)?\b|\bsalon(es)? comercial(es)?\b|\btiendas?\b|\bcomercial\b|\bshop\b|\bretail\b/],
  ['Edificio', /\bedificios?\b|\bbuilding\b/],
  ['Campo', /\bcampos?\b|\bestancias?\b|\bchacras?\b|\bfincas?\b|\bhacienda\b|\bhectareas?\b|\bha\b|\bfarm\b|\branch\b|\brural\b/],
  ['Terreno', /\bterrenos?\b|\blotes?\b|\bsolar(es)?\b|\bparcelas?\b|\bland\b|\bplot\b/],
  ['Casa', /\bcasas?\b|\bchalets?\b|\bresidencias?\b|\bviviendas?\b|\bquintas?\b|\bhouse\b|\bhome\b|\bvilla\b/],
];

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Earliest-keyword match in one text; ties go to the rule listed first.
export function typeFromText(text) {
  const t = fold(text);
  if (!t.trim()) return null;
  let best = null;
  for (const [type, re] of RULES) {
    const m = re.exec(t);
    if (m && (best === null || m.index < best.index)) best = { type, index: m.index };
  }
  return best ? best.type : null;
}

// The listing row's own type label first, then its title, then the start of its description.
export function freePropertyType(row) {
  const r = row || {};
  return typeFromText(r.property_type)
    || typeFromText(r.seo_title || r.title)
    || typeFromText(String(r.description || '').slice(0, 300))
    || null;
}
