// Venezuela WordPress real-estate themes that publish the listing fields in their own public
// WP REST record (Houzez "property_meta" fave_*, RealHomes REAL_HOMES_*) — site_ve_wpmeta.
// e.g. the Rentahouse office sites (rentahouselaboyera.com, rentahousemaracaibo.com, rentahousecol.com),
// tumundobienesraices.com (Houzez) and fercainmuebles.com (RealHomes), 2026-12-01.
// Index: GET /wp-json/wp/v2/<post_type>?_fields=id&orderby=id&order=asc (stable order, X-WP-Total).
// Window: the records by ?include=<ids>, their taxonomy term names (?include=) and photos
// (/wp/v2/media?include=<attachment ids>, or the theme's own image objects).
// config: base_url, post_type ('properties' | 'propiedad' | …), contact_phone (office WhatsApp —
//   the Rentahouse sites show one office number on every listing), detail_phone (true = read the
//   WhatsApp/agent number from each listing page), default_currency ('USD': prices are referential US$),
//   ua (short UA when the server refuses the full one).
import { siteRow, http, getJson, cached, baseOf, wpUrl, text, textBlock, num, int, uniq, decode, opOf, typeOf, labelMap, landM2, fullSize, phonesOf, pickMobile, finish, pool, VE_STATES, deburr } from './ve_core.js';

async function idIndex(config) {
  const base = baseOf(config);
  return cached(`ve_wpmeta:${base}:${config.post_type}`, async () => {
    const ids = [];
    let tp = 1;
    for (let page = 1; page <= tp && page <= 400; page++) {
      const r = await getJson(wpUrl(base, `wp/v2/${config.post_type}`, { per_page: 100, page, orderby: 'id', order: 'asc', _fields: 'id' }), { ua: config.ua, timeoutMs: 60000 });
      if (!Array.isArray(r.json)) { if (page === 1) throw new Error(`ve_wpmeta: WP REST ${config.post_type} HTTP ${r.status || r.error}`); break; }
      tp = +r.headers['x-wp-totalpages'] || tp;
      ids.push(...r.json.map((x) => x.id));
      if (r.json.length < 100 && !r.headers['x-wp-totalpages']) break;
    }
    return uniq(ids);
  });
}

const mv = (v) => (Array.isArray(v) ? (v.length === 1 ? v[0] : v) : v);
function metaFields(m0) {
  const e = Object.entries(m0 || {}).map(([k, v]) => [k, mv(v)]);
  const pick = (re, not) => { for (const [k, v] of e) if (re.test(k) && !(not && not.test(k)) && v !== '' && v != null && typeof v !== 'object') return v; return undefined; };
  const locE = e.find(([k]) => /(property_location|_location$|latlng)/i.test(k));
  const loc = locE ? locE[1] : undefined;
  let [lat, lng] = typeof loc === 'string' && /-?\d+\.\d+\s*,\s*-?\d+\.\d+/.test(loc) ? loc.split(',').map((x) => x.trim()) : [];
  if (loc && typeof loc === 'object' && !Array.isArray(loc)) { lat = loc.latitude ?? loc.lat; lng = loc.longitude ?? loc.lng; }
  const imgs = e.filter(([k]) => /property_images$|gallery_images?$|_gallery$|gallery_ids$/i.test(k)).flatMap(([, v]) => (typeof v === 'string' && /^[0-9, ]+$/.test(v) ? v.split(',') : [].concat(v))).map((x) => (typeof x === 'string' ? x.trim() : x));
  return {
    price: pick(/(^|_)property_price$|(^|_)price$|(^|_)precio$/i, /old|prefix|postfix|label|sec_/i),
    secPrice: pick(/sec_price|price_label|price_prefix|moneda/i),
    operation: pick(/operacion|operation|listing_type/i),
    bedrooms: pick(/bedrooms?$|habitaciones$|dormitorios$/i),
    bathrooms: pick(/bathrooms?$|banos$/i),
    parking: pick(/garage$|_garages?$|parking$|pound-sp-de-sp-puestos$|puestos$|estacionamientos?$/i, /size|postfix/i),
    area: pick(/(^|_)area_total$|(^|_)area_construida$|(^|_)metros$/i) ?? pick(/property_size$/i),
    land: pick(/property_land$|lot_size$/i),
    lat: pick(/geolocation_lat$|(^|_)lat(itude)?$/i) ?? lat,
    lng: pick(/geolocation_long$|(^|_)(lng|long(itude)?)$/i) ?? lng,
    address: pick(/property_address$|map_address$/i),
    zone: pick(/subdivision-name$/i),
    ref: pick(/property_id$|listingid2?$|(^|_)codigo$/i),
    status: pick(/^_?estado$|^_?status$/i),
    imgs,
  };
}

// one hierarchical "ubicacion"/"location" taxonomy (Venezuela › Estado › Ciudad › Urbanización):
// state = a VE state term, city = a term under a state, neighborhood = a top-level or deepest other term
function locationOf(r, names, parents) {
  const tx = Object.keys(r).find((k) => /^(ubicacion|ubicaciones|location|locations|localizacion|property_location)$/i.test(k) && Array.isArray(r[k]));
  if (!tx) return {};
  const terms = r[tx].map((id) => ({ id, name: names[`${tx}:${id}`], parent: parents[`${tx}:${id}`] || 0 })).filter((t) => t.name && !/^venezuela$/i.test(t.name));
  const states = terms.filter((t) => VE_STATES.test(deburr(t.name)));
  const stateIds = new Set(states.map((t) => t.id));
  const others = terms.filter((t) => !stateIds.has(t.id));
  const city = others.find((t) => stateIds.has(t.parent)) || null;
  const leafs = others.filter((t) => t !== city && !terms.some((u) => u.parent === t.id));
  const hood = others.find((t) => t !== city && t.parent === 0) || leafs[leafs.length - 1] || null;
  return { province: states[0]?.name || null, city: city?.name || (others.length === 1 ? others[0].name : null), neighborhood: hood?.name || null };
}

async function fetchPage(config, filters, skip, top) {
  const base = baseOf(config);
  const ids = await idIndex(config);
  const win = ids.slice(skip, skip + top);
  if (!win.length) return { total: ids.length, items: [] };
  const recs = [];
  for (let i = 0; i < win.length; i += 50) {
    const part = win.slice(i, i + 50);
    const r = await getJson(wpUrl(base, `wp/v2/${config.post_type}`, { include: part.join(','), per_page: 50, orderby: 'include' }), { ua: config.ua, timeoutMs: 90000 });
    if (Array.isArray(r.json)) recs.push(...r.json);
  }
  const byId = new Map(recs.map((r) => [r.id, r]));
  // taxonomy term names (only the ids this window uses)
  const taxes = uniq(recs.flatMap((r) => Object.keys(r).filter((k) => Array.isArray(r[k]) && r[k].length && typeof r[k][0] === 'number' && !/^(categories|tags)$/.test(k))));
  const names = {};
  const parents = {};
  for (const tx of taxes) {
    const tids = uniq(recs.flatMap((r) => r[tx] || []));
    for (let i = 0; i < tids.length; i += 100) {
      const r = await getJson(wpUrl(base, `wp/v2/${tx}`, { include: tids.slice(i, i + 100).join(','), per_page: 100, _fields: 'id,name,parent' }), { ua: config.ua });
      for (const x of (Array.isArray(r.json) ? r.json : [])) { names[`${tx}:${x.id}`] = decode(x.name); parents[`${tx}:${x.id}`] = x.parent || 0; }
    }
  }
  // photos: attachment ids → /wp/v2/media (first max_images per listing), or theme objects with a file path
  const maxImg = Number(config.max_images) || 15;
  const metas = new Map(recs.map((r) => [r.id, metaFields(r.property_meta || r.detalles || (Array.isArray(r.acf) ? null : r.acf) || r.meta)]));
  const attIds = uniq(recs.flatMap((r) => [r.featured_media, ...metas.get(r.id).imgs.filter((x) => /^\d+$/.test(String(x))).slice(0, maxImg)].filter((x) => x && /^\d+$/.test(String(x))).map(String)));
  const media = {};
  for (let i = 0; i < attIds.length; i += 100) {
    const r = await getJson(wpUrl(base, 'wp/v2/media', { include: attIds.slice(i, i + 100).join(','), per_page: 100, _fields: 'id,source_url' }), { ua: config.ua });
    for (const x of (Array.isArray(r.json) ? r.json : [])) media[String(x.id)] = x.source_url;
  }
  const uploads = config.uploads_url || `${base}/wp-content/uploads`;
  const items = await pool(win, 3, async (id) => {
    const r = byId.get(id);
    if (!r) return null;
    const m = metas.get(id);
    if (m.status && /vendid|alquilad|reservad|inactiv/i.test(m.status)) return null;   // no longer available
    const loc = locationOf(r, names, parents);
    const T = (re) => Object.keys(r).filter((k) => re.test(k)).flatMap((k) => (Array.isArray(r[k]) ? r[k] : []).map((t) => names[`${k}:${t}`]).filter(Boolean));
    const imgObj = (v) => (v && typeof v === 'object' ? (v.full_url || v.url || (v.file ? `${uploads}/${v.file}` : null)) : null);
    let images = uniq([
      ...m.imgs.map((x) => (/^\d+$/.test(String(x)) ? media[String(x)] : typeof x === 'string' ? x : imgObj(x))),
      media[String(r.featured_media)],
    ].filter(Boolean).map(fullSize));
    const title = text(r.title?.rendered || '');
    const content = r.content?.rendered || '';
    const L = labelMap(text(content));
    const price = num(m.price);
    let phone = null;
    // detail page: the agent's WhatsApp (detail_phone) and/or the photos the page really shows
    // (detail_gallery = regex whose group 1 is a full-size photo URL, e.g. 'data-full-url="([^"]+)"')
    if ((config.detail_phone || config.detail_gallery) && r.link) {
      const d = await http(r.link, { ua: config.ua });
      if (d.ok && config.detail_phone) phone = pickMobile(phonesOf(d.text, config.cc || 've'), config.cc || 've');
      if (d.ok && config.detail_gallery) {
        const pics = uniq([...d.text.matchAll(new RegExp(config.detail_gallery, 'gi'))].map((x) => decode(x[1])).filter((u) => /^https?:/i.test(u)).map(fullSize));
        if (pics.length) images = pics;
      }
    }
    const cls = (r.class_list || []).join(' ');
    return {
      id: String(id), url: r.link,
      f: {
        title, description: textBlock(content) || null,
        price: price && price >= 50 ? price : null, currency: null,
        listingType: opOf(m.operation, T(/status|estatus|operac/i).join(' '), cls.replace(/-/g, ' '), title, r.link),
        propertyType: T(/type|tipo/i)[0] || typeOf(title, r.link),
        bedrooms: int(m.bedrooms) ?? int(L.bedrooms), bathrooms: int(m.bathrooms) ?? int(L.bathrooms), parking: int(m.parking) ?? int(L.parking),
        coveredArea: num(m.area) ?? num(L.area), landArea: num(m.land) ?? landM2(L.land),
        city: T(/city|ciudad/i)[0] || loc.city || null,
        neighborhood: T(/(^|_)area$|zona|sector|neighbo/i)[0] || m.zone || loc.neighborhood || null,
        province: T(/state|estado/i)[0] || loc.province || null,
        address: m.address ? String(m.address).slice(0, 200) : null,
        lat: m.lat, lng: m.lng,
        phone, images, ref: m.ref || null,
      },
    };
  });
  return { total: ids.length, items: items.filter(Boolean) };
}

function mapListing(it, { source, config, pygPerUsd }) {
  const f = finish({ ...it.f, id: it.id, url: it.url }, { default_currency: 'USD', ...config });
  return siteRow(f, { source, config, pygPerUsd });
}

export default { fetchPage, mapListing };
