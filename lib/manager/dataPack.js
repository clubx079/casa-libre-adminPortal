// Admin Manager — the weekly DATA PACK: every number the report is built on, collected by
// code (not by Claude reading screens), for the 7 days before the run and the 7 days before
// that. Team / test accounts are left out the same way the rest of the admin does
// (lib/internalTraffic + internalAudience). Each section fails on its own: a broken source
// becomes { error } in the pack and the agent is told, the rest still runs. Server-only.
import { dbFor } from '../db.js';
import { selectAll } from '../selectAll.js';
import { hogql, posthogConfigured } from '../posthogHogql.js';
import { UKEY, SOURCE_EXPR, GEO_BASE, CONTACT_IN } from '../posthogSql.js';
import { siteClause } from '../analyticsSite.js';
import { isInternalEmail, isInternalContact, HIDDEN_EMAIL_TYPES } from '../internalTraffic.js';
import { internalEmails } from '../internalAudience.js';
import { HIDE_DELETED_USERS } from '../userInsights.js';
import { countryEmails } from '../resendEmails.js';
import { summarize, emailType, trackingFor } from '../emailStats.js';
import { googleSetup } from '../googleApi.js';
import { rangeFor, outcomes } from '../marketingReport.js';
import { adsAll } from '../marketingFetch.js';
import { paidConfig, PAID_LISTINGS_ID } from '../paidListingsAdmin.js';
import { countryInfo } from '../automationAdmin.js';
import { PHONE_PREFIX } from '../paidListingsAdmin.js';
import { loadIssues } from '../openIssuesStore.js';
import { readWatch, activeBlocks, blockedCountries } from '../securityWatch.js';
import { isStorageRow } from '../openIssuesDays.js';
import { cleanRow } from './tools.js';
import { botReason } from '../feedbackBot.js';
import { FEEDBACK_STATUS_ROW, statusMap } from '../feedbackStatusCore.js';
import { isPaymentClaim, claimFacts, botFeedback, botAccounts, listingDataFlags, messageTiming } from './checks.js';
import {
  periods, inPeriod, change, countBy, pct, followUpResults, feedbackSummary,
  signupSummary, listingSummary, paymentSummary,
} from './packMath.js';
import { campaignResults, recipientRef } from '../waCampaigns.js';
import { batchClicks, formulaClicks } from '../waCampaignClicks.js';

const WA_MARKETING_USD = 0.07;   // about what one WhatsApp marketing message costs
// the template's header → the A/B format (cl_publica_gif_v2 → GIF)
// the A/B variable of a batch. Nov 2026 templates: cl_<audience>_mascota (US mascot GIF) / _estadisticas (analytics GIF)
const formatOf = (template) => (/_mascota$/i.test(template) ? 'GIF · US mascot' : /_estadisticas$/i.test(template) ? 'GIF · analytics'
  : /gif/i.test(template) ? 'GIF' : /video/i.test(template) ? 'Video' : /imag/i.test(template) ? 'Image' : 'Text');
const ADS_COUNTRIES = ['py'];   // the one Google Ads account advertises Paraguay only
const UTC_OFFSET = { py: -3, bo: -4, uy: -3, ve: -4, sv: -6 };   // local time, for "sent at what hour"
const enc = encodeURIComponent;
const LIVE = 'is_delisted=eq.false&admin_status=eq.active';   // what the website shows
const flat = (rows) => (rows || []).map((r) => (Array.isArray(r) ? r : Object.values(r)));
const cut = (s, n = 500) => { const v = String(s || ''); return v.length > n ? `${v.slice(0, n)}…` : v; };
// email_log rows that are not automation messages: campaigns, the Inbox assistant's own log, the team's Open-issue sends
const NOT_AUTOMATION = ['wa_campaign', 'inbox_ai', 'inbox_ai_person', 'open_issue', 'manager_views'];   // (the AI's message sorts live in the automations row 'wa_msg_kinds', not here)

// since: when the last scheduled report's period ended (lib/manager/run.js) → the period.
export async function buildDataPack(country, { now = new Date(), previous = null, since = null } = {}) {
  const db = dbFor(country);
  const P = periods(now, since);
  const site = countryInfo(country).site;
  const pack = {
    country,
    site,
    period: { ...P.cur, days: P.days },
    previousPeriod: P.prev,
    periodNote: `This report covers ${P.days} days (since the last report). Every "thisWeek" / "previousWeek" key means THIS PERIOD / the previous period of the same length — not calendar weeks. followUpsPreviousWeekFullResults = messages sent 7–14 days ago (full 7 days to act).`,
    generatedAt: new Date().toISOString(),
    notes: [],
  };
  const section = async (name, fn) => {
    try { pack[name] = await fn(); } catch (e) { pack[name] = { error: String(e?.message || e).slice(0, 300) }; }
  };

  // ── people: who is real (team / test accounts out) ──
  const extra = await internalEmails(country).catch(() => new Set());
  let users = [];
  try {
    users = await selectAll(db, 'users', `select=id,email,full_name,created_at,auth_provider,verified,last_login_at,phone_verified_at&${HIDE_DELETED_USERS}&order=id.asc`);
  } catch (e) { pack.notes.push(`users could not be read: ${String(e?.message || e).slice(0, 160)}`); }
  const internalIds = new Set(users.filter((u) => isInternalEmail(u.email, extra)).map((u) => String(u.id)));
  const real = users.filter((u) => !internalIds.has(String(u.id)));
  const isReal = (userId) => !internalIds.has(String(userId || ''));

  await section('users', async () => {
    const cur = signupSummary(real, P.cur), prev = signupSummary(real, P.prev);
    return {
      totalAccounts: real.length,
      signups: cur, signupsPrevious: prev, signupsChangePct: change(cur.total, prev.total),
      whatsappVerifiedThisWeek: real.filter((u) => inPeriod(u.phone_verified_at, P.cur)).length,
      activeThisWeek: real.filter((u) => inPeriod(u.last_login_at, P.cur)).length,
    };
  });

  // ── owner listings (what sellers published) + the whole catalog ──
  let ownerListings = [];
  await section('listings', async () => {
    ownerListings = (await selectAll(db, 'properties', 'select=id,created_by,created_at,property_type,listing_type,city,status,admin_status,is_complete,promotion_plan,is_delisted,image_status&origin=eq.user&order=id.asc'))
      .filter((l) => isReal(l.created_by));
    const cur = listingSummary(ownerListings, P.cur), prev = listingSummary(ownerListings, P.prev);
    const firstTime = (() => {
      const firstBy = new Map();
      for (const l of ownerListings) {
        const k = String(l.created_by);
        const t = Date.parse(l.created_at);
        if (!firstBy.has(k) || t < firstBy.get(k)) firstBy.set(k, t);
      }
      return [...firstBy.values()].filter((t) => inPeriod(new Date(t).toISOString(), P.cur)).length;
    })();
    return { newThisWeek: cur, newPreviousWeek: prev, changePct: change(cur.total, prev.total), firstTimeSellersThisWeek: firstTime, ownerListingsAllTime: ownerListings.length };
  });

  await section('catalog', async () => {
    // live = on the website: admin_status active (held / payment-pending / inactive are not)
    const count = async (filters) => (await db.selectWithCount('properties', `select=id&${LIVE}&${filters}&limit=1`)).count;
    const [ownerLive, scrapedLive, rentLive, saleLive] = await Promise.all([
      count('origin=eq.user'),
      count('origin=neq.user'),
      count('listing_type=eq.rent'),
      count('listing_type=eq.sale'),
    ]);
    const quarantinePending = await db.selectWithCount('ingest_quarantine', 'select=id&status=eq.pending&limit=1').then((r) => r.count).catch(() => null);
    return { liveOwnerListings: ownerLive, liveScrapedListings: scrapedLive, liveRent: rentLive, liveSale: saleLive, quarantinePending };
  });

  // ── unfinished drafts ──
  await section('drafts', async () => {
    const drafts = (await selectAll(db, 'listing_drafts', 'select=id,user_id,created_at,updated_at&order=id.asc')).filter((d) => isReal(d.user_id));
    const listedSince = new Map();
    for (const l of ownerListings) listedSince.set(String(l.created_by), Math.max(listedSince.get(String(l.created_by)) || 0, Date.parse(l.created_at)));
    const stuck = drafts.filter((d) => Date.parse(d.updated_at) < now.getTime() - 3 * 86400000 && !(listedSince.get(String(d.user_id)) > Date.parse(d.updated_at)));
    return {
      open: drafts.length,
      startedThisWeek: drafts.filter((d) => inPeriod(d.created_at, P.cur)).length,
      touchedThisWeek: drafts.filter((d) => inPeriod(d.updated_at, P.cur)).length,
      stuckOver3Days: stuck.length,
      stuckExamples: stuck.slice(0, 8).map((d) => ({ draft_id: d.id, user_id: d.user_id, last_edit: d.updated_at })),
    };
  });

  // ── automations + every message they sent (email and WhatsApp) ──
  const earliest = P.prev.start < P.matured.start ? P.prev.start : P.matured.start;
  let payments = [];
  try {
    payments = (await selectAll(db, 'payments', `select=id,user_id,property_id,kind,plan,amount_usd,status,failure_reason,stripe_payment_intent_id,created_at&created_at=gte.${enc(earliest)}&order=id.asc`)).filter((p) => isReal(p.user_id));
  } catch (e) { pack.notes.push(`payments could not be read: ${String(e?.message || e).slice(0, 160)}`); }

  await section('automations', async () => {
    const [config, messagesRaw, runs] = await Promise.all([
      db.select('automations', 'select=*&order=id.asc'),
      selectAll(db, 'email_log', `select=id,automation_id,template_key,subject,status,channel,to_email,created_at&created_at=gte.${enc(earliest)}&order=id.asc`),
      selectAll(db, 'automation_runs', `select=id,automation_id,status,skip_reason,created_at&created_at=gte.${enc(P.cur.start)}&order=id.asc`).catch(() => []),
    ]);
    const messages = messagesRaw.filter((m) => !isInternalEmail(m.to_email, extra) && !NOT_AUTOMATION.includes(m.automation_id));
    const base = { users: real, listings: ownerListings, payments, now: now.getTime() };
    const channelTotals = (p) => {
      const mine = messages.filter((m) => inPeriod(m.created_at, p) && !['test', 'skipped'].includes(String(m.status)));
      return { email: mine.filter((m) => m.channel !== 'whatsapp').length, whatsapp: mine.filter((m) => m.channel === 'whatsapp').length, failed: mine.filter((m) => m.status === 'failed').length };
    };
    return {
      settings: config.filter((c) => !isStorageRow(c.id)).map((c) => {
        const row = cleanRow(c);
        for (const k of Object.keys(row)) if (row[k] === null) delete row[k];
        return row;
      }),
      sentThisWeek: channelTotals(P.cur),
      sentPreviousWeek: channelTotals(P.prev),
      // last week's messages have had their full 7 days — the fair scorecard
      followUpsPreviousWeekFullResults: followUpResults({ ...base, messages, period: P.matured }),
      // this week's are still running (stillOpen = messages younger than 7 days)
      followUpsThisWeekSoFar: followUpResults({ ...base, messages, period: P.cur }),
      runsThisWeek: countBy(runs, (r) => `${r.automation_id} · ${r.status}${r.skip_reason ? ` (${r.skip_reason})` : ''}`, 25),
      howToRead: 'listed/paid/active = the person published a listing / paid / signed in within 7 days after the message (one person counts once per row). matched = messages whose address belongs to an account. There is no control group: compare rows and weeks, do not read a rate as the message\'s own effect.',
    };
  });

  // ── email engagement from Resend (opens / clicks per email type) ──
  await section('emailEngagement', async () => {
    const res = await countryEmails(country, Math.max(Math.ceil(P.days * 2) + 1, 29));
    if (!res) return { error: 'RESEND_READ_API_KEY not set' };
    const recipients = (e) => (Array.isArray(e.to) ? e.to : [e.to]).map((x) => String(x || '').toLowerCase());
    const mine = res.rows.filter((e) => !HIDDEN_EMAIL_TYPES.includes(emailType(e.subject)) && !recipients(e).some((x) => isInternalEmail(x, extra)));
    const tracking = trackingFor(country);
    const part = (p) => {
      const s = summarize(mine.filter((e) => inPeriod(e.created_at, p)), { trackingSince: tracking.since });
      return { totals: s.totals, byType: s.byType.slice(0, 15).map(({ type, sent, delivered, failed, openRate, clickRate }) => ({ type, sent, delivered, failed, openRate, clickRate })) };
    };
    // the click rate over the last 4 weeks (7-day windows ending now, oldest first) → is it going up?
    const trend = [3, 2, 1, 0].map((k) => {
      const end = now.getTime() - k * 7 * 86400000;
      const p = { start: new Date(end - 7 * 86400000).toISOString(), end: new Date(end).toISOString() };
      const t = summarize(mine.filter((e) => inPeriod(e.created_at, p)), { trackingSince: tracking.since }).totals;
      return { key: `week${4 - k}`, from: p.start.slice(0, 10), to: p.end.slice(0, 10), sent: t.sent, measured: t.measured, clicked: t.mClicked, clickRate: t.clickRate, openRate: t.openRate };
    });
    const t28 = summarize(mine.filter((e) => Date.parse(e.created_at) >= now.getTime() - 28 * 86400000), { trackingSince: tracking.since });
    return {
      thisWeek: part(P.cur), previousWeek: part(P.prev),
      clickTrend4Weeks: trend,
      last28Days: {
        totals: { sent: t28.totals.sent, measured: t28.totals.measured, clicked: t28.totals.mClicked, clickRate: t28.totals.clickRate, openRate: t28.totals.openRate },
        byType: t28.byType.slice(0, 15).map(({ type, sent, measured, mClicked, clickRate, openRate }) => ({ type, sent, measured, clicked: mClicked, clickRate, openRate })),
      },
      note: 'Open rates are inflated by Apple Mail privacy; clicks are the honest signal. Sign-in codes are left out of the rates. clickTrend4Weeks: week1 = oldest, week4 = the last 7 days.',
    };
  });

  // ── money ──
  await section('payments', async () => {
    const cfgRow = await db.select('automations', `select=*&id=eq.${PAID_LISTINGS_ID}&limit=1`).then((r) => r[0] || null).catch(() => null);
    const cur = paymentSummary(payments, P.cur, now.getTime()), prev = paymentSummary(payments, P.prev, now.getTime());
    return { thisWeek: cur, previousWeek: prev, paywall: cfgRow ? paidConfig(cfgRow) : { enabled: false, note: 'paid listings never saved in admin' } };
  });

  // Feedback the team marked Resolved / Not resolved in admin → Feedback (lib/feedbackStatusCore.js).
  // Resolved complaints are history: never reported as open, never re-checked as claims.
  const fbStatus = await db.select('automations', `select=id,free_tiers&id=eq.${FEEDBACK_STATUS_ROW}&limit=1`)
    .then((r) => statusMap(r[0])).catch(() => new Map());
  const statusOf = (r) => fbStatus.get(String(r.id)) || null;

  // ── what people told us ──
  await section('feedback', async () => {
    const all = (await db.select('feedback', `select=id,user_id,name,email,rating,message,source,created_at&created_at=gte.${enc(P.prev.start)}&order=created_at.desc&limit=500`))
      .filter((r) => !isInternalEmail(r.email, extra) && isReal(r.user_id));
    const rows = all.filter((r) => !botReason(r));   // bots (Play pre-launch robot …) never count in ratings
    const cur = rows.filter((r) => inPeriod(r.created_at, P.cur));
    return {
      botsLeftOut: all.length - rows.length,
      thisWeek: feedbackSummary(cur),
      previousWeek: feedbackSummary(rows.filter((r) => inPeriod(r.created_at, P.prev))),
      items: cur.slice(0, 40).map((r) => ({ id: r.id, user_id: r.user_id || null, first_name: String(r.name || '').split(/\s+/)[0] || null, rating: r.rating, source: r.source, message: cut(r.message), at: r.created_at,
        status: statusOf(r)?.resolved ? 'resolved' : 'not resolved', whatWasDone: statusOf(r)?.note || null })),
      resolvedByTeam: rows.filter((r) => statusOf(r)?.resolved).length,
      howToRead: 'status comes from admin → Feedback (Resolved / Not resolved). A resolved item is handled — never call it open or repeat it as a problem; whatWasDone says what the team did.',
    };
  });

  // ── checks: complaints vs the records, bots, impossible listing data (last 30 days) ──
  const since30 = new Date(now.getTime() - 30 * 86400000).toISOString();
  let fb30 = [];
  try {
    fb30 = (await db.select('feedback', `select=id,user_id,name,email,rating,message,source,created_at&created_at=gte.${enc(since30)}&order=created_at.desc&limit=1000`))
      .filter((r) => !isInternalEmail(r.email, extra) && isReal(r.user_id));
  } catch (e) { pack.notes.push(`feedback (30 days) could not be read: ${String(e?.message || e).slice(0, 160)}`); }
  const userById = new Map(users.map((u) => [String(u.id), u]));
  const userByEmail = new Map(users.filter((u) => u.email).map((u) => [String(u.email).toLowerCase(), u]));

  await section('claimChecks', async () => {
    const all = fb30.filter((r) => !botReason(r) && ((Number(r.rating) > 0 && Number(r.rating) <= 2) || isPaymentClaim(r.message)));
    const claims = all.filter((r) => !statusOf(r)?.resolved);   // resolved complaints are closed — not re-checked
    const resolved = all.filter((r) => statusOf(r)?.resolved).map((r) => ({ id: r.id, first_name: String(r.name || '').split(/\s+/)[0] || null, rating: r.rating, at: r.created_at, whatWasDone: statusOf(r)?.note || null }));
    const items = [];
    for (const fb of claims.slice(0, 15)) {
      const user = (fb.user_id && userById.get(String(fb.user_id))) || userByEmail.get(String(fb.email || '').toLowerCase()) || null;
      const email = String(user?.email || fb.email || '').toLowerCase();
      const uid = user ? enc(user.id) : null;
      const [pays, drafts, listings, messages] = await Promise.all([
        uid ? db.select('payments', `select=status,amount_usd,kind,plan,created_at&user_id=eq.${uid}&order=created_at.asc&limit=50`).catch(() => []) : [],
        uid ? db.select('listing_drafts', `select=id,created_at,updated_at&user_id=eq.${uid}&limit=20`).catch(() => []) : [],
        uid ? db.select('properties', `select=id,admin_status,is_delisted,created_at&created_by=eq.${uid}&limit=50`).catch(() => []) : [],
        email ? db.select('email_log', `select=automation_id,channel,status,created_at&to_email=eq.${enc(email)}&status=neq.test&order=created_at.asc&limit=100`).catch(() => []) : [],
      ]);
      items.push({ ...claimFacts(fb, { user, payments: pays, drafts, listings, messages }), status: 'not resolved', whatWasDoneSoFar: statusOf(fb)?.note || null });
    }
    return {
      window: 'feedback with 1–2 stars or a payment claim, last 30 days (bots left out); only items NOT marked resolved in admin → Feedback',
      items,
      alreadyResolved: resolved,
      howToRead: 'signals = what the records say about the claim. likelyFalseFlag = says they paid, but no completed payment and they never published. Decide the verdict yourself; check with the tools when unsure.',
    };
  });

  await section('suspicious', async () => {
    const live = (await selectAll(db, 'properties', `select=id,created_by,created_at,address,neighborhood,city,listing_type,property_type,price,currency,price_usd,description,admin_status&origin=eq.user&${LIVE}&created_at=gte.${enc(since30)}&order=id.asc`))
      .filter((l) => isReal(l.created_by));
    const STRONG = /mixed up|no price|same text|too short/;
    const listings = live.map((l) => ({ l, flags: listingDataFlags(l) })).filter((x) => x.flags.some((f) => STRONG.test(f))).slice(0, 20)
      .map(({ l, flags }) => ({
        property_id: l.id, user_id: l.created_by, seller_first_name: String(userById.get(String(l.created_by))?.full_name || '').split(/\s+/)[0] || null,
        created_at: l.created_at, status: l.admin_status, address: l.address, neighborhood: l.neighborhood, city: l.city,
        listing_type: l.listing_type, property_type: l.property_type, price: l.price, currency: l.currency, price_usd: l.price_usd,
        description: cut(l.description, 240), flags,
      }));
    return {
      botFeedback: botFeedback(fb30),
      botSignups: botAccounts(users.filter((u) => inPeriod(u.created_at, { start: since30, end: now.toISOString() }))),
      listingsWithImpossibleData: listings,
      howToRead: 'Bots are automated testers/crawlers (e.g. Google Play\'s pre-launch robot, crawlerrobo@gmail.com, random 6-letter names): flag them, never email them, leave them out of ratings. A listing with impossible data is usually a REAL person who made a mistake (e.g. rent vs sale): ask them to fix it.',
    };
  });

  await section('messageTiming', async () => {
    const [msgs, res, draftRows, pays30] = await Promise.all([
      selectAll(db, 'email_log', `select=automation_id,channel,status,to_email,created_at,resend_id,run_id&created_at=gte.${enc(since30)}&automation_id=not.is.null&order=id.asc`),
      countryEmails(country, 31).catch(() => null),
      selectAll(db, 'listing_drafts', 'select=id,created_at&order=id.asc').catch(() => []),
      db.select('payments', `select=user_id,status,created_at&created_at=gte.${enc(since30)}&limit=2000`).catch(() => []),
    ]);
    const mine = msgs.filter((m) => !isInternalEmail(m.to_email, extra) && !['newsletter', 'manager', ...NOT_AUTOMATION].includes(m.automation_id));
    return {
      window: 'messages sent by automations in the last 30 days',
      localTime: `UTC${UTC_OFFSET[country] ?? -3}`,
      emailTracking: res ? 'Resend opens/clicks' : 'Resend not readable: no email open/click data',
      rows: messageTiming({
        messages: mine,
        resend: new Map((res?.rows || []).map((e) => [e.id, e.last_event])),
        userByEmail, listings: ownerListings, payments: pays30,
        drafts: new Map(draftRows.map((d) => [String(d.id), d])),
        offsetH: UTC_OFFSET[country] ?? -3, now: now.getTime(),
      }),
      howToRead: 'Per automation and channel. Email: bounceRate/openRate/clickRate from Resend (opens are inflated by Apple Mail; clicks are honest). WhatsApp: readRate from Relay. bySendHourLocal = sent and clicked/read by the local hour it went out. actedAfter = how long people took to publish or pay after the message (within 7 days). draftAgeWhenRemindedHours = how old the draft was when the reminder went out. Small numbers: say so.',
    };
  });

  await section('listingReports', async () => {
    const rows = await db.select('listing_reports', `select=id,property_id,listing_ref,user_id,message,status,created_at&created_at=gte.${enc(P.prev.start)}&order=created_at.desc&limit=200`);
    const cur = rows.filter((r) => inPeriod(r.created_at, P.cur));
    return { thisWeek: cur.length, previousWeek: rows.length - cur.length, items: cur.slice(0, 25).map((r) => ({ ...r, message: cut(r.message, 300) })) };
  });

  // ── buyers contacting sellers (WhatsApp / call / copy number on a listing) ──
  await section('buyerContacts', async () => {
    const rows = (await selectAll(db, 'contact_link_clicks', `select=id,property_id,channel,status,opened_at,created_at,buyer_name,buyer_email,buyer_country&created_at=gte.${enc(P.prev.start)}&order=id.asc`))
      .filter((r) => !isInternalContact(r, extra));
    const part = (p) => {
      const mine = rows.filter((r) => inPeriod(r.created_at, p));
      return { contacts: mine.length, listingsContacted: new Set(mine.map((r) => r.property_id)).size, linkOpenedBySeller: mine.filter((r) => r.opened_at).length, byChannel: countBy(mine, (r) => r.channel, 5) };
    };
    const cur = part(P.cur), prev = part(P.prev);
    return {
      thisWeek: cur, previousWeek: prev, changePct: change(cur.contacts, prev.contacts),
      note: 'linkOpenedBySeller only counts sellers who tapped the listing link inside the buyer\'s WhatsApp message. Sellers who answer the buyer directly never open it, so a low number does NOT mean sellers ignore buyers.',
    };
  });

  // ── WhatsApp marketing campaigns: every live batch (the A/B test of formats) ──
  await section('whatsappCampaigns', async () => {
    const meta = (r) => { try { return JSON.parse(r?.error || '{}') || {}; } catch { return {}; } };
    const heads = (await db.select('email_log', 'select=id,subject,template_key,error,created_at&automation_id=eq.wa_campaign&channel=eq.wa_campaign&order=created_at.asc&limit=200'))
      .map((r) => ({ id: r.id, name: r.subject, template: r.template_key, created_at: r.created_at, ...meta(r) }))
      .filter((c) => c.mode !== 'test' && !c.demo && ['sent', 'sending'].includes(c.state));
    if (!heads.length) return { batches: [], byFormat: [], note: 'No live WhatsApp campaign batches yet.' };
    const rows = await selectAll(db, 'email_log', `select=id,run_id,to_phone,status,error&automation_id=eq.wa_campaign&channel=eq.whatsapp&run_id=in.(${heads.map((c) => c.id).join(',')})&order=id.asc`);
    // the reply links (SÍ / CARTERA / PROYECTO → /r/…?r=<person>) are counted per person, by their code
    const replyClicks = await formulaClicks().catch(() => new Map());
    const sentOf = new Map(heads.map((c) => [String(c.id), (Date.parse(c.sent_at || c.created_at) || 0) - 60_000]));
    const by = new Map();
    const refsOf = new Map();
    for (const r of rows) {
      const k = String(r.run_id); const m = meta(r);
      if (!by.has(k)) { by.set(k, []); refsOf.set(k, new Set()); }
      const ref = recipientRef(m.key || r.to_phone);
      refsOf.get(k).add(ref);
      const at = !m.clicked_at && replyClicks.get(ref);
      by.get(k).push({ status: r.status, meta: at && Date.parse(at) >= sentOf.get(k) ? { ...m, clicked_at: at } : m });
    }
    const { clicks, note } = await batchClicks(heads.map((c) => c.slug));
    // what the people who came from each batch did on the site afterwards (PostHog, by person)
    const outcome = new Map();
    const slugs = heads.map((c) => c.slug).filter((x) => /^[a-z0-9-]+$/.test(String(x || '')));
    if (slugs.length && posthogConfigured()) {
      const list = slugs.map((x) => `'${x}'`).join(',');
      try {
        const res = await hogql(`WITH landed AS (SELECT person_id, toString(properties.utm_campaign) AS slug, min(timestamp) AS t FROM events
            WHERE event = '$pageview' AND properties.utm_campaign IN (${list}) AND timestamp >= now() - INTERVAL 120 DAY GROUP BY person_id, slug),
          later AS (SELECT person_id, minIf(timestamp, event = 'user_signed_up') AS su, minIf(timestamp, event = 'listing_created') AS lc,
              minIf(timestamp, event = 'property_viewed') AS pv FROM events
            WHERE event IN ('user_signed_up', 'listing_created', 'property_viewed') AND timestamp >= now() - INTERVAL 120 DAY GROUP BY person_id)
          SELECT landed.slug AS slug, count() AS people, countIf(later.su >= landed.t) AS signed_up, countIf(later.lc >= landed.t) AS listed, countIf(later.pv >= landed.t) AS viewed
          FROM landed LEFT JOIN later ON later.person_id = landed.person_id GROUP BY slug`, { fresh: 60_000, stale: 0 });
        for (const [sl, people, su, lc, pv] of flat(res)) outcome.set(sl, { landed: Number(people) || 0, signedUp: Number(su) || 0, listed: Number(lc) || 0, viewedAProperty: Number(pv) || 0 });
      } catch { /* outcomes stay empty: the batch numbers still count */ }
      // + the people who came from a reply link (utm_medium mensaje, utm_term = their code), per batch
      try {
        const res = await hogql(`WITH landed AS (SELECT person_id, toString(properties.utm_term) AS ref, min(timestamp) AS t FROM events
            WHERE event = '$pageview' AND lower(coalesce(properties.utm_medium, '')) = 'mensaje' AND coalesce(properties.utm_term, '') != '' AND timestamp >= now() - INTERVAL 120 DAY GROUP BY person_id, ref),
          later AS (SELECT person_id, minIf(timestamp, event = 'user_signed_up') AS su, minIf(timestamp, event = 'listing_created') AS lc,
              minIf(timestamp, event = 'property_viewed') AS pv FROM events
            WHERE event IN ('user_signed_up', 'listing_created', 'property_viewed') AND timestamp >= now() - INTERVAL 120 DAY GROUP BY person_id)
          SELECT landed.ref AS ref, landed.t AS t, later.su >= landed.t AS su, later.lc >= landed.t AS lc, later.pv >= landed.t AS pv
          FROM landed LEFT JOIN later ON later.person_id = landed.person_id`, { fresh: 60_000, stale: 0 });
        const byRef = new Map();
        for (const [ref, t, su, lc, pv] of flat(res)) {
          const prev = byRef.get(ref) || { t: null, su: false, lc: false, pv: false };
          byRef.set(ref, { t: prev.t && prev.t < t ? prev.t : t, su: prev.su || !!Number(su), lc: prev.lc || !!Number(lc), pv: prev.pv || !!Number(pv) });
        }
        for (const c of heads) {
          const refs = refsOf.get(String(c.id)) || new Set();
          const o = { ...(outcome.get(c.slug) || { landed: 0, signedUp: 0, listed: 0, viewedAProperty: 0 }) };
          for (const ref of refs) {
            const x = byRef.get(ref);
            if (!x || Date.parse(String(x.t).replace(' ', 'T') + (/[zZ+]/.test(String(x.t)) ? '' : 'Z')) < sentOf.get(String(c.id))) continue;
            o.landed += 1; o.signedUp += x.su ? 1 : 0; o.listed += x.lc ? 1 : 0; o.viewedAProperty += x.pv ? 1 : 0;
          }
          outcome.set(c.slug, o);
        }
      } catch { /* reply-link outcomes stay out: the rest still counts */ }
    }
    const batches = heads.map((c) => {
      const r = campaignResults(by.get(String(c.id)) || [], clicks.get(c.slug) || 0);
      const o = outcome.get(c.slug) || { landed: 0, signedUp: 0, listed: 0, viewedAProperty: 0 };
      const range = c.audience_def?.range?.to ? `#${c.audience_def.range.from}-${c.audience_def.range.to}` : '';
      return {
        name: c.name, type: formatOf(c.template), template: c.template, sentAt: c.created_at,
        daysSinceSent: Math.round(((now.getTime() - Date.parse(c.created_at)) / 86400000) * 10) / 10,
        audience: [c.audience_def?.source, c.audience_def?.segment, range].filter(Boolean).join(' '),
        people: r.recipients, delivered: r.delivered, notDeliveredYet: r.pending, failed: r.failed, read: r.read, replied: r.replied, automaticRepliesOnly: r.robots, clicked: r.clicked,
        replyWords: { si: r.si, cartera: r.cartera, proyecto: r.proyecto, baja: r.baja },
        deliveredRate: r.deliveredRate, readRate: r.readRate, replyRate: r.replyRate, clickRate: r.clickRate,
        clickedOfRead: pct(Math.min(r.clicked, r.read), r.read),
        ...o,
        costUsdEstimate: Math.round(r.sent * WA_MARKETING_USD * 100) / 100,
      };
    });
    // the same numbers added up per format (Text / GIF / Image / Video)
    const byFormat = [...new Set(batches.map((b) => b.type))].map((type) => {
      const mine = batches.filter((b) => b.type === type);
      const sum = (k) => mine.reduce((t, b) => t + (Number(b[k]) || 0), 0);
      const delivered = sum('delivered'), read = sum('read'), clicked = sum('clicked'), replied = sum('replied');
      return {
        type, batches: mine.length, people: sum('people'), delivered, read, replied, automaticRepliesOnly: sum('automaticRepliesOnly'), clicked, landed: sum('landed'), signedUp: sum('signedUp'), listed: sum('listed'),
        readRate: pct(read, delivered), replyRate: pct(replied, delivered), clickRate: pct(Math.min(clicked, delivered), delivered),
        costUsdEstimate: Math.round(sum('costUsdEstimate') * 100) / 100,
      };
    });
    return {
      batches, byFormat, clicksNote: note,
      howToRead: 'Each batch = different people (nobody gets two batches). type = the template format (the A/B variable; from Nov 2026 the two GIF versions are compared: "GIF · US mascot" vs "GIF · analytics"). replied = REAL people only: agents\' automatic greetings, emojis and "gracias" are not replies (automaticRepliesOnly = people whose only answer was a robot). replyWords = the quick-reply buttons tapped (SÍ = wants to publish, CARTERA = agency portfolio migration, PROYECTO = developer project, BAJA = unsubscribed). Rates: delivered = of sent; read, replied, clicked = of delivered; clickedOfRead = clicked of read. read is a minimum (read receipts can be off). clicked = people who tapped the tracked button, or the link in our instant reply after SÍ / CARTERA / PROYECTO (the Nov 2026 templates have no link in the message itself: the reply carries it). landed / signedUp / listed / viewedAProperty = people who arrived on the site from that batch and then did it. failed (Meta 130472) = Meta held the marketing message, not our fault. Batches of about 50 are SMALL: a difference of 1-3 clicks is noise. Young batches (daysSinceSent < 2) are still collecting reads and clicks.',
    };
  });

  // ── website / app traffic (PostHog) ──
  await section('traffic', async () => {
    if (!posthogConfigured()) return { error: 'PostHog not configured' };
    const where = `${GEO_BASE}${siteClause(country)}`;
    // this period and the one before it, by seconds back from now (= the pack's end)
    const secs = Math.max(1, Math.round((Date.parse(P.cur.end) - Date.parse(P.cur.start)) / 1000));
    const lag = Math.max(0, Math.round((Date.now() - Date.parse(P.cur.end)) / 1000));
    const CUR = `timestamp >= now() - INTERVAL ${secs + lag} SECOND`;
    const PREV = `timestamp < now() - INTERVAL ${secs + lag} SECOND`;
    const step = (cond) => `uniqExactIf(${UKEY}, ${cond})`;
    const both = (cond) => `${step(`${CUR} AND ${cond}`)}, ${step(`${PREV} AND ${cond}`)}`;
    const [summary] = flat(await hogql(`SELECT ${both('1')}, ${both("event = 'search_applied'")}, ${both("event = 'property_viewed'")},
        ${both("event = 'property_saved'")}, ${both(CONTACT_IN)}, ${both("event = 'listing_created'")}, ${both("event = 'app_badge_clicked'")},
        countIf(${CUR} AND event = '$pageview'), countIf(${PREV} AND event = '$pageview')
      FROM events WHERE timestamp >= now() - INTERVAL ${2 * secs + lag} SECOND AND ${where}`));
    const v = (summary || []).map((x) => Number(x) || 0);
    const steps = ['Visited', 'Searched', 'Viewed a property', 'Saved a property', 'Contacted a seller', 'Listed a property', 'Clicked an app button'];
    const funnel = steps.map((s, i) => ({ step: s, thisWeek: v[i * 2], previousWeek: v[i * 2 + 1], changePct: change(v[i * 2], v[i * 2 + 1]) }));
    const [sources, devices, demand, cities, pages] = await Promise.all([
      hogql(`WITH first_touch AS (
          SELECT ${UKEY} AS idkey, argMin(${SOURCE_EXPR}, timestamp) AS source,
                 countIf(event = 'listing_created') AS listings, countIf(${CONTACT_IN}) AS contacts
          FROM events WHERE ${CUR} AND ${where} GROUP BY idkey)
        SELECT source, count() AS visitors, sum(listings), sum(contacts) FROM first_touch GROUP BY source ORDER BY visitors DESC LIMIT 15`),
      hogql(`SELECT coalesce(nullIf(properties.$device_type, ''), 'Unknown') AS d, count(DISTINCT ${UKEY}) FROM events WHERE ${CUR} AND ${where} GROUP BY d ORDER BY 2 DESC LIMIT 6`),
      hogql(`SELECT coalesce(nullIf(toString(properties.mode), ''), '?') AS mode, coalesce(nullIf(toString(properties.type), ''), '?') AS type, count() AS views, count(DISTINCT ${UKEY}) AS people
        FROM events WHERE event = 'property_viewed' AND ${CUR} AND ${where} GROUP BY mode, type ORDER BY views DESC LIMIT 20`),
      hogql(`SELECT coalesce(nullIf(toString(properties.city), ''), '?') AS city, count() AS views FROM events WHERE event = 'property_viewed' AND ${CUR} AND ${where} GROUP BY city ORDER BY views DESC LIMIT 10`),
      hogql(`SELECT coalesce(nullIf(properties.$pathname, ''), '/') AS page, count(DISTINCT ${UKEY}) AS people FROM events WHERE event = '$pageview' AND ${CUR} AND ${where} GROUP BY page ORDER BY people DESC LIMIT 12`),
    ]);
    const deviceRows = flat(devices).map((r) => ({ device: r[0], visitors: Number(r[1]) || 0 }));
    const totalDev = deviceRows.reduce((s, r) => s + r.visitors, 0);
    return {
      pageviews: { thisWeek: v[14], previousWeek: v[15], changePct: change(v[14], v[15]) },
      funnel,
      sourcesFirstTouch: flat(sources).map((r) => ({ source: r[0] || 'direct', visitors: Number(r[1]) || 0, listingsCreated: Number(r[2]) || 0, sellerContacts: Number(r[3]) || 0 })),
      devices: deviceRows.map((r) => ({ ...r, share: pct(r.visitors, totalDev) })),
      demandByOperationAndType: flat(demand).map((r) => ({ mode: r[0], type: r[1], views: Number(r[2]) || 0, people: Number(r[3]) || 0 })),
      demandByCity: flat(cities).map((r) => ({ city: r[0], views: Number(r[1]) || 0 })),
      topPages: flat(pages).map((r) => ({ page: r[0], people: Number(r[1]) || 0 })),
      howToRead: 'Visitors = unique people (signed-in by account, others by IP). Team traffic (Pakistan) is excluded. Sources are first touch in the week.',
    };
  });

  // ── security watch: scrapers, bots, number harvesting, fake accounts ──
  await section('security', async () => {
    const out = {};
    const ts = (iso) => `toDateTime('${iso.slice(0, 19).replace('T', ' ')}')`;
    if (posthogConfigured()) {
      const where = `${GEO_BASE}${siteClause(country)}`;
      const CUR = `timestamp >= ${ts(P.cur.start)} AND timestamp < ${ts(P.cur.end)}`;
      const PREV = `timestamp >= ${ts(P.prev.start)} AND timestamp < ${ts(P.prev.end)}`;
      const [countries, heavy] = await Promise.all([
        hogql(`SELECT coalesce(nullIf(properties.$geoip_country_name, ''), 'Unknown') AS c, uniqExactIf(${UKEY}, ${CUR}) AS now_v, uniqExactIf(${UKEY}, ${PREV}) AS prev_v, countIf(${CUR} AND event = 'property_viewed') AS views
          FROM events WHERE timestamp >= ${ts(P.prev.start)} AND ${where} GROUP BY c ORDER BY now_v DESC LIMIT 15`),
        // the busiest single visitors (one IP): a person reads a few dozen pages, a scraper hundreds
        hogql(`SELECT coalesce(nullIf(properties.$ip, ''), '?') AS ip, any(properties.$geoip_country_name) AS c, any(properties.$geoip_city_name) AS city, any(properties.$browser) AS browser,
            count() AS events, countIf(event = 'property_viewed') AS views, uniqExact(properties.$pathname) AS pages, uniqExact(toStartOfHour(timestamp)) AS hours
          FROM events WHERE ${CUR} AND ${where} GROUP BY ip ORDER BY events DESC LIMIT 10`),
      ]);
      const rows = flat(countries).map((r) => ({ country: r[0], visitors: Number(r[1]) || 0, previousVisitors: Number(r[2]) || 0, propertyViews: Number(r[3]) || 0 }));
      const total = rows.reduce((t, r) => t + r.visitors, 0);
      out.visitorsByCountry = rows.map((r) => ({ ...r, share: pct(r.visitors, total) }));
      out.busiestVisitors = flat(heavy).map((r) => ({ ip: r[0], country: r[1], city: r[2], browser: r[3], events: Number(r[4]) || 0, propertyViews: Number(r[5]) || 0, distinctPages: Number(r[6]) || 0, activeHours: Number(r[7]) || 0 }));
    } else out.traffic = { error: 'PostHog not configured' };
    // new accounts: foreign phone numbers, and several accounts from one IP (account farms)
    const prefix = PHONE_PREFIX[country] || '595';
    const since30 = new Date(now.getTime() - 30 * 86400000).toISOString();
    const recent = await selectAll(db, 'users', `select=id,full_name,phone,registration_ip,suspended,blocked,created_at,auth_provider&created_at=gte.${enc(since30)}&${HIDE_DELETED_USERS}&order=id.asc`).catch(() => []);
    const mine = recent.filter((u) => isReal(u.id));
    const digits = (p) => String(p || '').replace(/\D/g, '');
    const foreign = mine.filter((u) => digits(u.phone) && !digits(u.phone).startsWith(prefix) && !digits(u.phone).startsWith('92'));
    out.newAccountsForeignPhone = {
      last30Days: foreign.length, thisPeriod: foreign.filter((u) => inPeriod(u.created_at, P.cur)).length,
      byPhoneCountryCode: countBy(foreign, (u) => `+${digits(u.phone).slice(0, 3)}`, 10),
      examples: foreign.slice(-8).map((u) => ({ user_id: u.id, first_name: String(u.full_name || '').split(/\s+/)[0] || null, phone_code: `+${digits(u.phone).slice(0, 3)}`, created_at: u.created_at, auth: u.auth_provider, suspended: !!u.suspended || !!u.blocked })),
    };
    const byIp = new Map();
    for (const u of mine) if (u.registration_ip) { const k = String(u.registration_ip); byIp.set(k, [...(byIp.get(k) || []), u]); }
    out.sameIpSignups = [...byIp.entries()].filter(([, us]) => us.length >= 3).map(([ip, us]) => ({ ip, accounts: us.length, first: us[0].created_at, last: us[us.length - 1].created_at })).slice(0, 8);
    out.suspendedOrBlocked = { last30Days: mine.filter((u) => u.suspended || u.blocked).length };
    // the IP detector (Admin Manager → Security, lib/securityWatch.js): suspicious IPs blocked on
    // the website — new this period, still blocked, unblocked by an admin, requests turned away
    const watch = await readWatch(db).catch(() => ({ settings: {}, blocked_ips: [], suspensions: [] }));
    const nowMs = now.getTime();
    const newBlocks = watch.blocked_ips.filter((b) => inPeriod(b.at, P.cur) && !(b.unblocked && b.until === b.at));   // not the 'allowed by an admin' entries
    out.ipBlock = {
      limits: { eventsIn24hFromAbroad: watch.settings.abroadEvents, eventsIn24hFromHomeCountry: watch.settings.homeEvents, blockDays: watch.settings.blockDays },
      blockedThisPeriod: newBlocks.map((b) => ({ ip: b.ip, country: b.country || null, reason: b.reason, events: b.events ?? null, by: b.by, at: b.at, stillBlocked: !b.unblocked && Date.parse(b.until || 0) > nowMs })),
      blockedNow: activeBlocks(watch.blocked_ips, nowMs).length,
      unblockedByAdminThisPeriod: watch.blocked_ips.filter((b) => b.unblocked && inPeriod(b.unblocked_at, P.cur)).map((b) => ({ ip: b.ip, by: b.unblocked_by || null })),
    };
    if (posthogConfigured()) {
      const CURB = `timestamp >= ${ts(P.cur.start)} AND timestamp < ${ts(P.cur.end)}`;
      const turned = await hogql(`SELECT toString(properties.$ip) AS ip, count() AS requests FROM events WHERE event = 'ip_blocked' AND ${CURB} ${siteClause(country)} GROUP BY ip ORDER BY requests DESC LIMIT 15`).catch(() => []);
      out.ipBlock.requestsTurnedAway = flat(turned).map((r) => ({ ip: r[0], requests: Number(r[1]) || 0 }));
    }
    // the region block — off unless GEO_BLOCK is set (Africa was lifted on Nov 6 2026)
    const blockedSet = blockedCountries(process.env.GEO_BLOCK);
    out.regionBlock = { blocking: blockedSet.size ? (blockedSet.size >= 50 ? 'Africa' : [...blockedSet].join(', ')) : 'off (no country is blocked; only suspicious IPs are)' };
    if (blockedSet.size && posthogConfigured()) {
      const CURB = `timestamp >= ${ts(P.cur.start)} AND timestamp < ${ts(P.cur.end)}`;
      const blockedRows = await hogql(`SELECT toString(properties.blocked_country) AS c, count() AS requests, uniqExact(properties.$ip) AS ips FROM events WHERE event = 'geo_blocked' AND ${CURB} ${siteClause(country)} GROUP BY c ORDER BY requests DESC LIMIT 15`).catch(() => []);
      out.regionBlock.blockedThisPeriod = flat(blockedRows).map((r) => ({ country: r[0], requests: Number(r[1]) || 0, ips: Number(r[2]) || 0 }));
    }
    // accounts the security watch suspended by itself (hourly), and what the admins decided
    const sus = (watch.suspensions || []).filter((s) => inPeriod(s.at, P.cur));
    out.autoSuspended = { thisPeriod: sus.length, waitingForReview: sus.filter((s) => !s.reviewed).length, kept: sus.filter((s) => s.reviewed && !s.lifted).length, lifted: sus.filter((s) => s.lifted).length, examples: sus.slice(-6).map((s) => ({ name: s.name, reason: s.reason, reviewed: !!s.reviewed, lifted: !!s.lifted })) };
    out.homeCountryPhoneCode = `+${prefix}`;
    out.howToRead = 'ipBlock = the IP detector: every hour, one IP over the limit of events in 24 h (limits) that looks like one machine is blocked on the website for blockDays; blockedThisPeriod lists each one (why, how many events, still blocked or not), requestsTurnedAway = how often the website refused them. Name the blocked IPs with their country and reason. No country is blocked any more (regionBlock off) — only suspicious IPs. autoSuspended = new accounts that signed up from a blocked IP — the admins keep or lift each in Open issues. Judge, do not alarm: say plainly "nothing suspicious" when nothing stands out. Suspicious = visitors from countries with no reason to buy property here (e.g. Nigeria, India, Bangladesh, China, Russia) growing or large; one IP with hundreds of events / property views or active across many hours (a scraper); bursts of accounts from one IP; new accounts with foreign phone codes (number harvesting / scams); bots. Neighbouring countries, Spain, the US and Brazil are normal. Pakistan is the team and is already left out. Small numbers (1-3 visitors) mean nothing.';
    return out;
  });

  // ── views but no contacts: the sellers this manager emailed (lib/manager/viewsAdvice.js) and what happened next ──
  await section('viewsAdvice', async () => {
    const meta = (r) => { try { return JSON.parse(r?.error || '{}') || {}; } catch { return {}; } };
    const rows = (await db.select('email_log', `select=dedupe_key,to_email,error,created_at&automation_id=eq.manager_views&status=in.(sent,delivered,read)&created_at=gte.${enc(new Date(now.getTime() - 30 * 86400000).toISOString())}&order=created_at.asc&limit=1000`).catch(() => [])).map((r) => ({ ...r, m: meta(r) }));
    const ids = [...new Set(rows.map((r) => r.m.listing).filter(Boolean))];
    const clicks = ids.length ? await db.select('contact_link_clicks', `select=property_id,created_at&property_id=in.(${ids.map((x) => `"${x}"`).join(',')})&limit=10000`).catch(() => []) : [];
    const contactAfter = (r) => clicks.filter((c) => String(c.property_id) === String(r.m.listing) && Date.parse(c.created_at) > Date.parse(r.created_at)).length;
    const old = rows.filter((r) => now.getTime() - Date.parse(r.created_at) >= 7 * 86400000);
    return {
      emailedThisPeriod: rows.filter((r) => inPeriod(r.created_at, P.cur)).length,
      emailedPreviousPeriod: rows.filter((r) => inPeriod(r.created_at, P.prev)).length,
      after7Days: { emailed: old.length, gotABuyerContact: old.filter((r) => contactAfter(r) > 0).length, stillNoContact: old.filter((r) => contactAfter(r) === 0).length },
      recent: rows.slice(-8).map((r) => ({ views: r.m.views, contactsBefore: r.m.contacts, contactsSince: contactAfter(r), sent: r.created_at.slice(0, 10) })),
      howToRead: 'Every report run emails the sellers whose live listing got 20+ views in 14 days and (almost) no buyer contact: the numbers + Roland\'s advice (check the price, add photos), once per listing a month. after7Days = did a buyer write after the advice. stillNoContact listings appear in Open issues for a personal follow-up.',
    };
  });

  // ── the WhatsApp inbox: who wrote, what the assistant answered, what is still open (Open issues) ──
  await section('inbox', async () => {
    const meta = (r) => { try { return JSON.parse(r?.error || '{}') || {}; } catch { return {}; } };
    const [ai, data] = await Promise.all([
      selectAll(db, 'email_log', `select=automation_id,template_key,status,to_phone,subject,error,created_at&automation_id=in.(inbox_ai,inbox_ai_person,open_issue)&created_at=gte.${enc(P.prev.start)}&order=id.asc`).catch(() => []),
      loadIssues(country).catch((e) => ({ error: String(e?.message || e) })),
    ]);
    const cur = ai.filter((r) => inPeriod(r.created_at, P.cur)), prev = ai.filter((r) => inPeriod(r.created_at, P.prev));
    // the assistant's automatic sales messages (thanks → sales reply, window follow-up) are counted apart
    const SALES = ['ai_sale', 'ai_window'];
    const isSales = (r) => SALES.includes(r.template_key);
    const count = (rows, id) => rows.filter((r) => r.automation_id === id && !isSales(r)).length;
    const sales = (rows, k) => rows.filter((r) => r.template_key === k && ['sent', 'sending'].includes(r.status ?? 'sent')).length;
    const issues = data?.issues || [];
    const open = issues.filter((i) => i.status === 'open');
    const topics = countBy(cur.filter((r) => r.automation_id === 'inbox_ai' && !isSales(r)), (r) => r.subject || 'other', 10);
    const handled = issues.filter((i) => i.status !== 'open' && i.handled?.at && inPeriod(i.handled.at, P.cur));
    return {
      assistant: {
        answeredAutomatically: { thisWeek: count(cur, 'inbox_ai'), previousWeek: count(prev, 'inbox_ai') },
        handedToAPerson: { thisWeek: count(cur, 'inbox_ai_person'), previousWeek: count(prev, 'inbox_ai_person') },
        salesRepliesToThanks: { thisWeek: sales(cur, 'ai_sale'), previousWeek: sales(prev, 'ai_sale') },
        windowFollowUps: { thisWeek: sales(cur, 'ai_window'), previousWeek: sales(prev, 'ai_window') },
        topicsAnswered: topics,
        handOverReasons: cur.filter((r) => r.automation_id === 'inbox_ai_person').slice(-8).map((r) => ({ topic: r.subject, why: cut(meta(r).note || meta(r).reason || '', 160), question: cut(meta(r).question || '', 160) })),
      },
      teamActions: { thisWeek: count(cur, 'open_issue'), byKind: countBy(cur.filter((r) => r.automation_id === 'open_issue'), (r) => meta(r).action || 'other', 6) },
      openIssuesNow: {
        total: open.length, urgent: open.filter((i) => i.priority === 'urgent').length,
        byType: countBy(open, (i) => i.type, 8),
        list: open.slice(0, 25).map((i) => ({ type: i.type, priority: i.priority, who: i.person?.name || null, title: cut(i.title, 160), since: i.since, suggestion: cut(i.suggestion, 160),
          // was it handled, by whom, did it work, will more go out (lib/openIssuesHandling.js)
          ...(i.track ? { handled: i.track.handled, handledBy: i.track.by, lastActions: (i.track.items || []).slice(0, 3).map((x) => `${String(x.at).slice(0, 10)} ${x.by}: ${cut(x.what, 90)}`), theyDid: (i.track.their || []).map((x) => cut(x.what, 60)), goal: i.track.goal?.text, goalReached: !!i.track.goal?.reached, reminders: cut(i.track.reminders, 140) } : {}) })),
      },
      closedThisPeriod: { total: handled.length, byOutcome: countBy(handled, (i) => i.status, 8) },
      // did people do what the assistant's answer asked (publish, pay, finish a draft…)?
      assistantResults: { goalReached: issues.filter((i) => i.status === 'achieved').length, stillNotDone: open.filter((i) => i.type === 'followup').length, examples: issues.filter((i) => i.status === 'achieved').slice(0, 5).map((i) => cut(i.title, 160)) },
      chatsRead: data?.sources?.chats ?? null,
      ...(data?.error ? { error: data.error } : {}),
      howToRead: 'The front line: the Inbox assistant answers factual questions by itself (what Casa-Libre is, why a US number, why a listing waits for payment, views) and hands the rest to a person (handedToAPerson, with the reason). openIssuesNow = the Open issues page right now: real people waiting on us (unanswered, CARTERA/PROYECTO not followed up, listings waiting for payment from people who wrote → a gift suggested, views without contacts, unfinished drafts / checkouts, auto-suspended accounts). Name the people. Roland\'s rule: the first users must get a personal answer, the same day.',
    };
  });

  // ── Google Ads (Paraguay only) next to what it bought ──
  await section('googleAds', async () => {
    if (!ADS_COUNTRIES.includes(country)) return { skipped: 'No Google Ads for this country.' };
    const setup = googleSetup();
    if (!(setup.refreshToken && setup.clientId && setup.clientSecret && setup.developerToken && setup.customerId)) return { error: 'Google not connected' };
    // Google Ads reports whole days: the period's first day through today
    const day = (iso) => iso.slice(0, 10);
    const shift = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const cur = { start: day(P.cur.start), end: day(P.cur.end) };
    const n = Math.round((Date.parse(`${cur.end}T12:00:00Z`) - Date.parse(`${cur.start}T12:00:00Z`)) / 86400000) + 1;
    const prev = { start: shift(cur.start, -n), end: shift(cur.start, -1) };
    const [ads, adsPrev] = await Promise.all([
      adsAll({ ...rangeFor(7, now), ...cur }),
      adsAll({ ...rangeFor(7, now), ...prev }).catch(() => null),
    ]);
    const own = {
      signups: pack.users?.signups?.total || 0,
      verifiedSignups: pack.users?.signups?.verified || 0,
      listings: pack.listings?.newThisWeek?.total || 0,
      contacts: pack.buyerContacts?.thisWeek?.contacts || 0,
    };
    return {
      total: ads.total,
      days: { thisPeriod: cur, previousPeriod: prev },
      previousTotal: adsPrev?.total || null,
      campaigns: ads.campaigns.slice(0, 8).map(({ name, status, cost, clicks, conversions, cpc }) => ({ name, status, cost, clicks, conversions, cpc })),
      conversionActions: ads.conversionActions,
      googleAttributed: ads.acquisition?.total || null,
      searchTerms: ads.searchTerms.slice(0, 10).map(({ text, cost, clicks, conversions }) => ({ text, cost, clicks, conversions })),
      spendVsOurNumbers: outcomes(own, ads.total),
      note: 'conversionActions marked soft (page view etc.) inflate Google\'s own conversion count; realConversions excludes them. spendVsOurNumbers divides the week\'s spend by ALL sign-ups/listings/contacts, not only the ad-driven ones.',
    };
  });

  // ── Google: is the site ranking, and is Google indexing our pages (from the daily SEO runs) ──
  await section('googleSearch', async () => {
    const { searchHealth, SEARCH_HEALTH_HOW_TO_READ } = await import('../seo/searchHealth.js');
    return { howToRead: SEARCH_HEALTH_HOW_TO_READ, ...(await searchHealth(country)) };
  });

  // ── last week's report, so the agent can say what changed and what was done ──
  pack.previousReport = previous ? {
    period: previous.period_start ? { start: previous.period_start, end: previous.period_end } : null,
    headline: previous.report?.headline || null,
    negatives: (previous.report?.negatives || []).map((n) => n.title),
    recommendations: (previous.report?.recommendations || []).map((r) => r.title),
    adminFeedback: Object.values(previous.feedback || {}).filter((f) => f && (f.vote || f.note)).map((f) => ({ item: f.item, vote: f.vote, note: f.note || null })),
    draftsSent: (previous.actions || []).filter((a) => a.status === 'sent').length,
  } : null;

  // the deterministic headline numbers (also shown as the page's KPI tiles)
  pack.kpis = kpisFromPack(pack);
  return pack;
}

const kpi = (label, cur, prev, unit = '') => ({ label, value: cur ?? null, previous: prev ?? null, changePct: cur == null || prev == null ? null : change(cur, prev), unit });

export function kpisFromPack(p) {
  const f = (name) => (Array.isArray(p.traffic?.funnel) ? p.traffic.funnel.find((x) => x.step === name) : null);
  return [
    kpi('Visitors', f('Visited')?.thisWeek, f('Visited')?.previousWeek),
    kpi('Sign-ups', p.users?.signups?.total, p.users?.signupsPrevious?.total),
    kpi('New owner listings', p.listings?.newThisWeek?.total, p.listings?.newPreviousWeek?.total),
    kpi('Buyer → seller contacts', p.buyerContacts?.thisWeek?.contacts, p.buyerContacts?.previousWeek?.contacts),
    kpi('Revenue', p.payments?.thisWeek?.revenueUsd, p.payments?.previousWeek?.revenueUsd, 'US$'),
    kpi('Messages sent', p.automations?.sentThisWeek ? p.automations.sentThisWeek.email + p.automations.sentThisWeek.whatsapp : null, p.automations?.sentPreviousWeek ? p.automations.sentPreviousWeek.email + p.automations.sentPreviousWeek.whatsapp : null),
    kpi('Feedback (avg ★)', p.feedback?.thisWeek?.avgRating, p.feedback?.previousWeek?.avgRating),
    kpi('Google Ads spend', p.googleAds?.total?.cost, p.googleAds?.previousTotal?.cost, 'US$'),
  ];
}
