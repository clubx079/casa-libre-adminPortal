// Businesses (Admin → Leads → Businesses, owner 2026-12-08): home-service businesses we found ourselves
// (electricians, plumbers, HVAC, maintenance, cleaning, property managers, rental / Airbnb management)
// as prospects for the Advertisers product. Stored in each country's potential_leads with
// category 'business:<type>' so every existing reader keeps seeing only agents / agencies /
// developers (Leads "All types", WhatsApp campaign audiences — see isBusinessLead).
// The extra details live in notes, one "Key: value" per line (Services, Website, Instagram, …).
// Pure: the page, the API and the importer (scripts/import-business-leads.mjs) share it.

export const BUSINESS_PREFIX = 'business:';
export const BUSINESS_TYPES = [
  ['electrician', 'Electricians'],
  ['plumber', 'Plumbers'],
  ['hvac', 'Air conditioning (HVAC)'],
  ['maintenance', 'Maintenance / handyman'],
  ['cleaning', 'Cleaning'],
  ['property_manager', 'Property managers'],
  ['rental_management', 'Rental / Airbnb management'],
];
export const BUSINESS_TYPE_LABEL = Object.fromEntries(BUSINESS_TYPES.map(([k, l]) => [k, l]));
const TYPE_KEYS = new Set(BUSINESS_TYPES.map(([k]) => k));

export const isBusinessLead = (r) => String(r?.category || '').startsWith(BUSINESS_PREFIX);
export const businessCategory = (type) => `${BUSINESS_PREFIX}${type}`;

const clean = (v, max = 300) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
// the research CSV separates several values with ';' or ' | '
const list = (v) => String(v ?? '').split(/\s*[;|]\s*/).map((x) => x.trim()).filter(Boolean);
const slug = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const NOTE_KEYS = ['Services', 'Contact person', 'Other phones', 'Other emails', 'Website', 'Instagram', 'Facebook', 'Address', 'About'];

// One CSV row (L:/home-services-leads/ALL_home_services.csv) → a potential_leads row, or null.
// source_url is the unique key: the page we found it on + "#biz-<name>", so two businesses listed
// on the same directory page are two rows, and a re-import changes nothing.
export function toBusinessRow(raw) {
  const name = clean(raw?.business_name, 200);
  const page = clean(raw?.source_url, 450);
  const types = list(raw?.category).filter((t) => TYPE_KEYS.has(t));
  if (!name || !page || !/^https?:\/\//i.test(page) || !types.length) return null;
  const phones = list(raw.phone);
  const was = list(raw.whatsapp);
  const emails = list(raw.email).map((e) => e.toLowerCase());
  const notes = [
    ['Services', types.join(', ')],
    ['Contact person', clean(raw.contact_person, 120)],
    ['Other phones', [...phones.slice(1), ...was.slice(1)].join(', ') || null],
    ['Other emails', emails.slice(1).join(', ') || null],
    ['Website', clean(raw.website, 300)],
    ['Instagram', clean(raw.instagram, 300)],
    ['Facebook', clean(raw.facebook, 300)],
    ['Address', clean(raw.address, 300)],
    ['About', clean(raw.description, 600)],
  ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
  let host = 'research';
  try { host = new URL(page).hostname.replace(/^www\./, ''); } catch { /* keep */ }
  return {
    name,
    legal_name: null,
    category: businessCategory(types[0]),
    phone: phones[0] || null,
    whatsapp: was[0] || null,
    email: emails[0] || null,
    location: clean(raw.city, 200),
    source: host,
    source_url: `${page}#biz-${slug(name) || 'x'}`,
    notes: notes || null,
  };
}

// notes → { services: [...], website, instagram, facebook, address, about, contactPerson, otherPhones, otherEmails }
export function businessDetails(r) {
  const out = {};
  for (const line of String(r?.notes || '').split('\n')) {
    const i = line.indexOf(': ');
    if (i < 0) continue;
    const k = line.slice(0, i); const v = line.slice(i + 2).trim();
    if (NOTE_KEYS.includes(k) && v) out[k] = v;
  }
  const primary = String(r?.category || '').slice(BUSINESS_PREFIX.length);
  const services = (out.Services ? out.Services.split(/\s*,\s*/) : [primary]).filter((t) => TYPE_KEYS.has(t));
  return {
    services: services.length ? services : [primary].filter(Boolean),
    contactPerson: out['Contact person'] || null,
    otherPhones: out['Other phones'] || null,
    otherEmails: out['Other emails'] || null,
    website: out.Website || null, instagram: out.Instagram || null, facebook: out.Facebook || null,
    address: out.Address || null, about: out.About || null,
  };
}

const hasPhone = (r) => !!(r?.phone || r?.whatsapp);
const hasEmail = (r) => !!r?.email;

// The numbers at the top of the Businesses tab
export function businessCounts(rows = []) {
  const byType = Object.fromEntries(BUSINESS_TYPES.map(([k]) => [k, 0]));
  let phone = 0; let whatsapp = 0; let email = 0; let both = 0; let any = 0; let none = 0; let phoneOnly = 0; let emailOnly = 0;
  for (const r of rows) {
    for (const t of businessDetails(r).services) if (t in byType) byType[t] += 1;
    const p = hasPhone(r); const e = hasEmail(r);
    if (p) phone += 1;
    if (r.whatsapp) whatsapp += 1;
    if (e) email += 1;
    if (p && e) both += 1;
    if (p && !e) phoneOnly += 1;
    if (e && !p) emailOnly += 1;
    if (p || e) any += 1; else none += 1;
  }
  return { total: rows.length, phone, whatsapp, email, both, phoneOnly, emailOnly, any, none, byType };
}

export const BUSINESS_CONTACT_FILTERS = [
  ['all', 'All'], ['whatsapp', 'Has WhatsApp'], ['phone', 'Has phone'], ['email', 'Has email'],
  ['both', 'Phone + email'], ['any', 'Any contact'], ['none', 'No contact'],
];

export function filterBusinesses(rows = [], { q = '', type = 'all', contact = 'all' } = {}) {
  const n = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nq = n(q).trim();
  return rows.filter((r) => {
    const d = businessDetails(r);
    if (type !== 'all' && !d.services.includes(type)) return false;
    const p = hasPhone(r); const e = hasEmail(r);
    if (contact === 'whatsapp' && !r.whatsapp) return false;
    if (contact === 'phone' && !p) return false;
    if (contact === 'email' && !e) return false;
    if (contact === 'both' && !(p && e)) return false;
    if (contact === 'any' && !(p || e)) return false;
    if (contact === 'none' && (p || e)) return false;
    if (nq && !n([r.name, r.phone, r.whatsapp, r.email, r.location, r.notes].join(' ')).includes(nq)) return false;
    return true;
  });
}

// Phones are stored international (+591…, +598…, +58…, +503…, +595…): wa.me = the digits.
export const waLink = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 8 ? `https://wa.me/${d}` : null; };

export const BUSINESS_CSV_COLUMNS = ['Business', 'Services', 'Phone', 'WhatsApp', 'WhatsApp link', 'Email', 'City', 'Website', 'Instagram', 'Facebook', 'Address', 'Contact person', 'Other phones', 'About', 'Source page'];
export function businessCsv(rows = []) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map((r) => {
    const d = businessDetails(r);
    return [r.name, d.services.map((t) => BUSINESS_TYPE_LABEL[t] || t).join(', '), r.phone, r.whatsapp, waLink(r.whatsapp) || '', r.email, r.location,
      d.website, d.instagram, d.facebook, d.address, d.contactPerson, d.otherPhones, d.about, String(r.source_url || '').replace(/#biz-.*$/, '')].map(q).join(',');
  });
  return '\uFEFF' + [BUSINESS_CSV_COLUMNS.map(q).join(','), ...lines].join('\r\n') + '\r\n';
}
