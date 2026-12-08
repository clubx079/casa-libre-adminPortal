// New development leads (owner 2026-12-06) — pure shaping for /developers/leads.
// Rows come from the country DB (lib/devLeads.js):
//   dev_leads  = people who typed their name + phone on a project page before WhatsApp ("whatsapp")
//                or asked to be called ("callback"); migration 037 adds who / where / device / first visit.
//   dev_clicks = every WhatsApp open and every developer website / Instagram / Facebook visit (migration 037).
// No server-only imports here so the tests can load it.

export const LEAD_KIND = { whatsapp: 'Before WhatsApp', callback: 'Asked to be called' };
export const CLICK_KIND = {
  whatsapp: 'WhatsApp opened', website: 'Website', instagram: 'Instagram', facebook: 'Facebook', brochure: 'Brochure',
  // the first tap on the page's button, which opens the name + phone form (buyer migration 038)
  whatsapp_tap: 'Tapped WhatsApp', callback_tap: 'Tapped "contact me"',
  // a visit through a shared project link (/l/<code>; buyer migration 041) — the network is in "Came from"
  share: 'Shared link visit',
};
export const TAP_KINDS = ['whatsapp_tap', 'callback_tap'];
const isTap = (k) => TAP_KINDS.includes(k);
export const SOURCE_LABEL = {
  form: 'Lead form', card: 'Project page', web: 'Project page', bar: 'Phone bottom bar', map: 'Map', listing: 'Listing', app: 'Mobile app',
};

let regionNames = null;
export function countryName(cc) {
  const c = String(cc || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return null;
  try {
    regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(c) || c;
  } catch { return c; }
}

// "Asunción, Paraguay" / "Paraguay" / null
export function placeOf(r) {
  const country = countryName(r?.country);
  const city = r?.city ? String(r.city) : null;
  return [city, country].filter(Boolean).join(', ') || null;
}

// { source, medium, campaign, content, term } → "facebook / cpc / launch" (null when empty)
export function utmText(u) {
  if (!u || typeof u !== 'object') return null;
  const parts = [u.source, u.medium, u.campaign].filter(Boolean);
  const extra = [u.content && `content: ${u.content}`, u.term && `term: ${u.term}`].filter(Boolean);
  const s = [parts.join(' / '), ...extra].filter(Boolean).join(' · ');
  return s || null;
}

// How the person first came to the site (cl_ft cookie): "google / cpc (brand)" / "instagram / referral"
export function firstVisitText(ft) {
  if (!ft || typeof ft !== 'object' || !ft.source) return null;
  return `${ft.source}${ft.medium ? ` / ${ft.medium}` : ''}${ft.campaign ? ` (${ft.campaign})` : ''}`;
}

export function projectUrl(origin, p) {
  // the website's project page: /proyecto/<id>, like /propiedad/<id> (owner 2026-12-08)
  if (!p?.id) return null;
  return `${String(origin || '').replace(/\/+$/, '')}/proyecto/${encodeURIComponent(p.id)}`;
}

const emptyTally = () => ({ leads: 0, leadsWa: 0, leadsCallback: 0, waOpened: 0, whatsapp: 0, website: 0, instagram: 0, facebook: 0, brochure: 0, share: 0, whatsapp_tap: 0, callback_tap: 0, tapsFilled: 0 });
const pct = (n, d) => (d ? Math.round((100 * n) / d) : null);

// Everything the page shows, newest first.
// Our own team's visits never COUNT (owner rule: Pakistan = us testing) — same rule as the ads (lib/adsAdmin.js).
// Their leads come back separately as teamLeads (marked team: true); the page lists them, marked
// "Team test", with a Hide button (owner 2026-12-08: "I entered my name and phone … nothing appeared in the admin").
// leads, totals, funnel, per-project numbers and the Clicks tab stay team-free.
export const TEAM_COUNTRIES = ['PK'];
export const notTeam = (r) => !TEAM_COUNTRIES.includes(String(r?.country || '').trim().toUpperCase());

export function buildLeadsView({ leads: allLeads = [], clicks: allClicks = [], projects = [], developers = [], users = [], units = [], origin = '', now = Date.now() } = {}) {
  const leads = allLeads;
  const clicks = allClicks.filter(notTeam);
  const prj = new Map(projects.map((p) => [p.id, p]));
  const dev = new Map(developers.map((d) => [d.id, d]));
  const usr = new Map(users.map((u) => [u.id, u]));
  const unit = new Map(units.map((u) => [u.id, u]));
  const clicksByLead = new Map();
  for (const c of allClicks) if (c.lead_id) clicksByLead.set(c.lead_id, [...(clicksByLead.get(c.lead_id) || []), c]);

  const who = (r) => {
    const u = r.user_id ? usr.get(r.user_id) : null;
    return u ? { id: u.id, email: u.email || null, name: u.full_name || [u.first_name, u.last_name].filter(Boolean).join(' ') || null, phone: u.phone || null } : null;
  };
  const projectOf = (r) => {
    const p = prj.get(r.project_id);
    return p ? { id: p.id, name: p.name, city: p.city || null, url: projectUrl(origin, p) } : { id: r.project_id, name: 'Removed project', city: null, url: null };
  };
  const common = (r) => ({
    project: projectOf(r),
    developer: dev.get(r.developer_id)?.brand || dev.get(prj.get(r.project_id)?.developer_id)?.brand || null,
    unit: r.property_id ? (unit.get(r.property_id)?.unit_label || 'Unit') : null,
    user: who(r),
    place: placeOf(r), country: r.country || null, city: r.city || null, ip: r.ip || null,
    device: r.device || null, browser: r.browser || null,
    utm: r.utm || null, utmText: utmText(r.utm), firstVisit: firstVisitText(r.first_touch),
    pageUrl: r.page_url || null, referrer: r.referrer || null, phId: r.ph_distinct_id || null,
    platform: r.platform || 'web', source: r.source || null, sourceLabel: SOURCE_LABEL[r.source] || r.source || null,
    created_at: r.created_at,
  });

  const leadRows = leads.map((l) => {
    const mine = clicksByLead.get(l.id) || [];
    const waAt = l.whatsapp_opened_at || mine.filter((c) => c.kind === 'whatsapp').map((c) => c.created_at).sort()[0] || null;
    const tapAt = mine.filter((c) => isTap(c.kind)).map((c) => c.created_at).sort()[0] || null;
    return {
      id: l.id, kind: l.kind, kindLabel: LEAD_KIND[l.kind] || l.kind, name: l.name, phone: l.phone, email: l.email || null, message: l.message || null,
      team: !notTeam(l),
      whatsappOpenedAt: waAt, tappedAt: tapAt, clicks: mine.map((c) => ({ id: c.id, kind: c.kind, kindLabel: CLICK_KIND[c.kind] || c.kind, created_at: c.created_at })),
      ...common(l),
    };
  }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  const realLeads = leadRows.filter((l) => !l.team);   // what the numbers count
  const leadById = new Map(leadRows.map((l) => [l.id, l]));
  const clickRows = clicks.map((c) => ({
    id: c.id, kind: c.kind, kindLabel: CLICK_KIND[c.kind] || c.kind, target: c.target_url || null,
    lead: c.lead_id && leadById.get(c.lead_id) ? { id: c.lead_id, name: leadById.get(c.lead_id).name, phone: leadById.get(c.lead_id).phone } : null,
    isTap: isTap(c.kind),
    // a tap whose form was never sent: the visitor left the form
    leftForm: isTap(c.kind) && !(c.lead_id && leadById.get(c.lead_id)),
    ...common(c),
  })).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  // per project
  const tally = new Map();
  const t = (id) => { if (!tally.has(id)) tally.set(id, emptyTally()); return tally.get(id); };
  for (const l of realLeads) {
    const x = t(l.project.id);
    x.leads += 1;
    if (l.kind === 'callback') x.leadsCallback += 1; else x.leadsWa += 1;
    if (l.whatsappOpenedAt) x.waOpened += 1;
  }
  for (const c of clickRows) {
    const x = t(c.project.id);
    if (c.kind in x) x[c.kind] += 1;
    if (c.kind === 'whatsapp_tap' && c.lead) x.tapsFilled += 1;
  }
  const byProject = [...tally.entries()].map(([id, x]) => {
    const p = prj.get(id);
    return { id, name: p?.name || 'Removed project', city: p?.city || null, developer: dev.get(p?.developer_id)?.brand || null, url: projectUrl(origin, p), ...x, tapToForm: pct(x.tapsFilled, x.whatsapp_tap) };
  }).sort((a, b) => (b.whatsapp_tap + b.leads + b.whatsapp + b.website) - (a.whatsapp_tap + a.leads + a.whatsapp + a.website) || a.name.localeCompare(b.name));

  // The WhatsApp funnel (Roland 2026-12-02): tapped WhatsApp → filled the form → opened WhatsApp.
  // Counted from the taps, so leads saved before tap tracking started don't skew it.
  const waTaps = clickRows.filter((c) => c.kind === 'whatsapp_tap');
  const tapLeads = waTaps.map((c) => c.lead && leadById.get(c.lead.id)).filter((l) => l && !l.team);
  const funnel = {
    tapped: waTaps.length,
    filled: tapLeads.length,
    opened: tapLeads.filter((l) => l.whatsappOpenedAt).length,
    left: waTaps.length - tapLeads.length,
  };
  funnel.filledPct = pct(funnel.filled, funnel.tapped);
  funnel.openedPct = pct(funnel.opened, funnel.tapped);
  const cbTaps = clickRows.filter((c) => c.kind === 'callback_tap');
  funnel.callbackTapped = cbTaps.length;
  funnel.callbackFilled = cbTaps.filter((c) => c.lead).length;

  const week = now - 7 * 864e5;
  const totals = {
    leads: realLeads.length,
    leads7: realLeads.filter((l) => Date.parse(l.created_at) >= week).length,
    waOpened: realLeads.filter((l) => l.whatsappOpenedAt).length,
    callbacks: realLeads.filter((l) => l.kind === 'callback').length,
    whatsapp: clickRows.filter((c) => c.kind === 'whatsapp').length,
    taps: clickRows.filter((c) => c.isTap).length,
    website: clickRows.filter((c) => c.kind === 'website').length,
    social: clickRows.filter((c) => c.kind === 'instagram' || c.kind === 'facebook').length,
    brochure: clickRows.filter((c) => c.kind === 'brochure').length,
    share: clickRows.filter((c) => c.kind === 'share').length,
    signedIn: realLeads.filter((l) => l.user).length,
    teamTests: leadRows.length - realLeads.length,
  };
  return { leads: realLeads, teamLeads: leadRows.filter((l) => l.team), clicks: clickRows, byProject, totals, funnel };
}

// CSV of the leads (the page's Download button).
export function leadsCsv(rows) {
  const head = ['Date', 'Name', 'Phone', 'Email', 'Team test', 'Type', 'Project', 'Developer', 'Unit', 'Message', 'WhatsApp opened', 'Account email', 'Location', 'IP', 'Device', 'Browser', 'Came from (UTM)', 'First visit', 'Page'];
  const cell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((l) => [
    l.created_at, l.name, l.phone, l.email, l.team ? 'yes' : '', l.kindLabel, l.project?.name, l.developer, l.unit, l.message, l.whatsappOpenedAt || '',
    l.user?.email, l.place, l.ip, l.device, l.browser, l.utmText, l.firstVisit, l.pageUrl,
  ].map(cell).join(','));
  return [head.join(','), ...lines].join('\n');
}
