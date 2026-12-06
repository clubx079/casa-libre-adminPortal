// GET /api/automations → the automations of the active country: "first listing → free
//                        home display" (settings, template choices, stats, latest runs),
//                        "listing getting views" and "unfinished draft reminders".
// PUT /api/automations → change settings / switch on-off (switching on stamps
//                        enabled_at). Body { id: 'listing_views_milestone' | 'draft_reminders', … }
//                        targets those two; no id = the first-listing automation.
//                        id 'no_listing_nudge' (signed up, never listed): the first save
//                        creates its row + two default emails (lib/noListingAdmin.js).
//                        id 'referral_promo' (promote the referral program): the first save
//                        creates its row + the default email (lib/referralPromoAdmin.js).
//                        id 'profile_personalization' (personalize your profile): the first
//                        save creates its row + two default emails (lib/profileNudgeAdmin.js).
//                        id 'profile_bonus' (complete your profile → +1 free listing): a save
//                        creates the row if missing; no default emails (lib/profileBonusAdmin.js).
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { dbFor } from '@/lib/db';
import { activeCountry } from '@/lib/adminCountry';
import { AUTOMATION_ID, VIEWS_AUTOMATION_ID, DRAFTS_AUTOMATION_ID, DUPLICATES_AUTOMATION_ID, DELETED_AUTOMATION_ID, validateSettings, validateViewsSettings, validateDraftSettings, validateDuplicateSettings, automationStats, draftStepCounts } from '@/lib/automationAdmin';
import { dbError, q, EMAIL_ONLY } from '@/lib/automationDb';
import { NO_LISTING_AUTOMATION_ID, noListingConfig, noListingStepCounts, saveNoListing } from '@/lib/noListingAdmin';
import { LISTING_HELD_ID, HELD_REASONS, listingHeldConfig, listingHeldCounts, saveListingHeld } from '@/lib/listingHeldAdmin';
import { SAVES_AUTOMATION_ID, savesConfig, saveSavesAutomation } from '@/lib/savesAdmin';
import { PAYMENT_FOLLOWUP_ID, paymentFollowupConfig, paymentFollowupCounts, savePaymentFollowup } from '@/lib/paymentFollowupAdmin';
import { PROMO_ID, PROMO_TEMPLATE, promoConfig, promoCounts, promoScheduleText, saveReferralPromo } from '@/lib/referralPromoAdmin';
import { REFERRALS_ID, referralConfig } from '@/lib/referrals/core';
import { selectAll } from '@/lib/selectAll';
import { PROFILE_NUDGE_ID, profileNudgeConfig, profileNudgeStepCounts, saveProfileNudge } from '@/lib/profileNudgeAdmin';
import { PROFILE_BONUS_ID, profileBonusConfig, profileBonusStats, saveProfileBonus } from '@/lib/profileBonusAdmin';
import { PHOTO_FACE_ID, PHOTO_WRONG_ID, photoFaceConfig, photoFaceStepCounts, photoWrongConfig, photoWrongCounts, savePhotoFace } from '@/lib/photoFaceAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const inList = (ids) => `in.(${ids.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',')})`;

async function payload(db) {
  const [[automation], templates, runs] = await Promise.all([
    db.select('automations', `select=*&id=eq.${AUTOMATION_ID}&limit=1`),
    db.select('email_templates', 'select=id,name,key,subject,is_active&order=created_at.asc'),
    db.select('automation_runs', `select=*&automation_id=eq.${AUTOMATION_ID}&order=created_at.desc&limit=2000`),
  ]);
  if (!automation) return { missing: true };
  // "Listing getting views" (migration 006). Missing → the page explains how to add it.
  let views = null;
  try {
    const [va] = await db.select('automations', `select=*&id=eq.${VIEWS_AUTOMATION_ID}&limit=1`);
    if (va && 'milestones' in va) {
      const sent = await db.selectWithCount('email_log', `select=id&automation_id=eq.${VIEWS_AUTOMATION_ID}&status=eq.sent&limit=1&${EMAIL_ONLY}`).catch(() => ({ count: 0 }));
      views = { automation: va, sent: sent.count || 0 };
    }
  } catch { views = null; }
  // "Unfinished draft reminders" (migrations/013_draft_reminders.sql). Missing → the page explains it.
  let drafts = null;
  try {
    const [da] = await db.select('automations', `select=*&id=eq.${DRAFTS_AUTOMATION_ID}&limit=1`);
    if (da && 'milestones' in da) {
      const [sent, logs, waiting] = await Promise.all([
        db.selectWithCount('email_log', `select=id&automation_id=eq.${DRAFTS_AUTOMATION_ID}&status=eq.sent&limit=1&${EMAIL_ONLY}`).catch(() => ({ count: 0 })),
        db.select('email_log', `select=dedupe_key&automation_id=eq.${DRAFTS_AUTOMATION_ID}&status=eq.sent&order=created_at.desc&limit=5000&${EMAIL_ONLY}`).catch(() => []),
        db.selectWithCount('listing_drafts', 'select=id&limit=1').catch(() => null),
      ]);
      drafts = { automation: da, sent: sent.count || 0, perStep: draftStepCounts(logs), waiting: waiting ? waiting.count || 0 : null };
    }
  } catch { drafts = null; }
  // "Same property listed twice" (row seeded per country, like the draft reminders).
  let duplicates = null;
  try {
    const [xa] = await db.select('automations', `select=*&id=eq.${DUPLICATES_AUTOMATION_ID}&limit=1`);
    if (xa) {
      const sent = await db.selectWithCount('email_log', `select=id&automation_id=eq.${DUPLICATES_AUTOMATION_ID}&status=eq.sent&limit=1&${EMAIL_ONLY}`).catch(() => ({ count: 0 }));
      duplicates = { automation: xa, sent: sent.count || 0 };
    }
  } catch { duplicates = null; }
  // "Listing deleted → ask why" (row seeded per country, like the duplicates one).
  let deleted = null;
  try {
    const [la] = await db.select('automations', `select=*&id=eq.${DELETED_AUTOMATION_ID}&limit=1`);
    if (la) {
      const [sent, events] = await Promise.all([
        db.selectWithCount('email_log', `select=id&automation_id=eq.${DELETED_AUTOMATION_ID}&status=eq.sent&limit=1&${EMAIL_ONLY}`).catch(() => ({ count: 0 })),
        db.selectWithCount('email_log', 'select=id&automation_id=eq.event_listing_deleted&limit=1').catch(() => ({ count: 0 })),
      ]);
      deleted = { automation: la, sent: sent.count || 0, deletions: events.count || 0 };
    }
  } catch { deleted = null; }
  // "Signed up but never listed" — no row until the first save on the card (defaults shown).
  let noListing = null;
  try {
    const [na] = await db.select('automations', `select=*&id=eq.${NO_LISTING_AUTOMATION_ID}&limit=1`);
    const logs = na ? await db.select('email_log', `select=dedupe_key&automation_id=eq.${NO_LISTING_AUTOMATION_ID}&status=eq.sent&order=created_at.desc&limit=10000&${EMAIL_ONLY}`).catch(() => []) : [];
    noListing = { setUp: !!na, settings: noListingConfig(na || null), sent: logs.length, perStep: noListingStepCounts(logs) };
  } catch { noListing = null; }
  // "Listing not published" — no row until the first save on the card (defaults shown).
  let listingHeld = null;
  try {
    const [ha] = await db.select('automations', `select=*&id=eq.${LISTING_HELD_ID}&limit=1`);
    const logs = ha ? await db.select('email_log', `select=dedupe_key&automation_id=eq.${LISTING_HELD_ID}&status=in.(sent,delivered,read)&order=created_at.desc&limit=10000`).catch(() => []) : [];
    const byKey = new Map(templates.map((t) => [t.key, t]));
    listingHeld = {
      setUp: !!ha, settings: listingHeldConfig(ha || null), perReason: listingHeldCounts(logs), sent: logs.length,
      reasons: HELD_REASONS.map((r) => ({ ...r, template: byKey.get(r.key) || null })),
    };
  } catch { listingHeld = null; }
  // "Waiting for payment → free listing" — no row until the first save on the card.
  let paymentFollowup = null;
  try {
    const [pa] = await db.select('automations', `select=*&id=eq.${PAYMENT_FOLLOWUP_ID}&limit=1`);
    const [logs, waiting, userListings] = await Promise.all([
      pa ? db.select('email_log', `select=dedupe_key&automation_id=eq.${PAYMENT_FOLLOWUP_ID}&status=in.(sent,delivered,read)&order=created_at.desc&limit=10000`).catch(() => []) : [],
      db.selectWithCount('properties', 'select=id&origin=eq.user&status=eq.payment_pending&limit=1').catch(() => ({ count: null })),
      // AiroBase can't filter inside raw_data: the gift records are picked out here
      pa ? db.select('properties', 'select=id,raw_data&origin=eq.user&order=created_at.desc&limit=5000').catch(() => []) : [],
    ]);
    const gifted = userListings.map((p) => p.raw_data?.paid_listing?.gift).filter((g) => g?.offered_at);
    const claimed = gifted.filter((g) => g.claimed_at).length;
    paymentFollowup = { setUp: !!pa, settings: paymentFollowupConfig(pa || null), ...paymentFollowupCounts(logs), waiting: waiting.count, offered: gifted.length, claimed };
  } catch { paymentFollowup = null; }
  // "Listing getting saved" — no row until the first save on the card (defaults shown).
  let saves = null;
  try {
    const [sa] = await db.select('automations', `select=*&id=eq.${SAVES_AUTOMATION_ID}&limit=1`);
    const sent = sa ? await db.selectWithCount('email_log', `select=id&automation_id=eq.${SAVES_AUTOMATION_ID}&status=in.(sent,delivered,read)&limit=1`).catch(() => ({ count: 0 })) : { count: 0 };
    saves = { setUp: !!sa, settings: savesConfig(sa || null), sent: sent.count || 0 };
  } catch { saves = null; }
  // "Promote the referral program" — no row until the first save (or the seed script).
  let referralPromo = null;
  try {
    const [[ra], [rr]] = await Promise.all([
      db.select('automations', `select=*&id=eq.${PROMO_ID}&limit=1`),
      db.select('automations', `select=*&id=eq.${REFERRALS_ID}&limit=1`).catch(() => [null]),
    ]);
    const logs = ra ? await selectAll(db, 'email_log', `select=id,dedupe_key,status,subject&automation_id=eq.${PROMO_ID}&order=id.asc`).catch(() => []) : [];
    const settings = promoConfig(ra || null);
    const ref = referralConfig(rr || null);
    referralPromo = {
      setUp: !!ra, settings, schedule: promoScheduleText(settings), ...promoCounts(logs),
      program: { setUp: !!rr, enabled: ref.enabled, referrerReward: ref.referrer.enabled, milestone: ref.milestone.enabled, requireListing: ref.requireReferrerListing },
      defaultTemplate: templates.find((t) => t.key === PROMO_TEMPLATE.key) || null,
    };
  } catch { referralPromo = null; }
  // "Personalize your profile" — no row until the first save on the card (defaults shown).
  let profileNudge = null;
  try {
    const [pa] = await db.select('automations', `select=*&id=eq.${PROFILE_NUDGE_ID}&limit=1`);
    const logs = pa ? await db.select('email_log', `select=dedupe_key&automation_id=eq.${PROFILE_NUDGE_ID}&status=in.(sent,delivered,read)&order=created_at.desc&limit=10000&${EMAIL_ONLY}`).catch(() => []) : [];
    profileNudge = { setUp: !!pa, settings: profileNudgeConfig(pa || null), sent: logs.length, perStep: profileNudgeStepCounts(logs) };
  } catch { profileNudge = null; }
  // "Complete your profile → +1 free listing" — the row is seeded per DB; defaults shown if missing.
  let profileBonus = null;
  try {
    const [ba] = await db.select('automations', `select=*&id=eq.${PROFILE_BONUS_ID}&limit=1`);
    const [bRuns, bLogs] = ba ? await Promise.all([
      selectAll(db, 'automation_runs', `select=id,status,skip_reason&automation_id=eq.${PROFILE_BONUS_ID}&order=id.asc`).catch(() => []),
      selectAll(db, 'email_log', `select=id,dedupe_key&automation_id=eq.${PROFILE_BONUS_ID}&status=in.(sent,delivered,read)&order=id.asc&${EMAIL_ONLY}`).catch(() => []),
    ]) : [[], []];
    profileBonus = { setUp: !!ba, settings: profileBonusConfig(ba || null), ...profileBonusStats(bRuns, bLogs) };
  } catch { profileBonus = null; }
  // "Show your face" (lib/photoFaceAdmin.js): logo / text photo → emails until it's a real photo
  let photoFace = null;
  try {
    const [fa] = await db.select('automations', `select=*&id=eq.${PHOTO_FACE_ID}&limit=1`);
    const logs = fa ? await db.select('email_log', `select=dedupe_key&automation_id=eq.${PHOTO_FACE_ID}&status=in.(sent,delivered,read)&order=created_at.desc&limit=10000&${EMAIL_ONLY}`).catch(() => []) : [];
    const perStep = photoFaceStepCounts(logs);
    // the wrong-photo part (row PHOTO_WRONG_ID, same card): turned-down uploads and the "?" photos
    const [wa] = await db.select('automations', `select=*&id=eq.${PHOTO_WRONG_ID}&limit=1`).catch(() => []);
    photoFace = {
      setUp: !!fa, settings: photoFaceConfig(fa || null), sent: Object.values(perStep).reduce((x, y) => x + y, 0), perStep,
      wrong: { settings: photoWrongConfig(wa || null), ...photoWrongCounts(logs) },
    };
  } catch { photoFace = null; }
  const convertedIds = runs.filter((r) => r.status === 'converted').map((r) => r.property_id).filter(Boolean);
  const payments = convertedIds.length
    ? await db.select('payments', `select=property_id,amount_usd,created_at,status&status=eq.succeeded&property_id=${inList(convertedIds)}`).catch(() => [])
    : [];
  const recent = runs.slice(0, 20);
  const userIds = [...new Set(recent.map((r) => r.user_id))];
  const propIds = [...new Set(recent.map((r) => r.property_id).filter(Boolean))];
  const [users, props] = await Promise.all([
    userIds.length ? db.select('users', `select=id,email,full_name&id=${inList(userIds)}`).catch(() => []) : [],
    propIds.length ? db.select('properties', `select=id,property_type,neighborhood,city&id=${inList(propIds)}`).catch(() => []) : [],
  ]);
  const uById = new Map(users.map((u) => [String(u.id), u]));
  const pById = new Map(props.map((p) => [String(p.id), p]));
  return {
    automation,
    views,
    drafts,
    duplicates,
    deleted,
    noListing,
    listingHeld,
    paymentFollowup,
    saves,
    referralPromo,
    profileNudge,
    profileBonus,
    photoFace,
    templates,
    stats: automationStats(runs, payments),
    recent: recent.map((r) => {
      const u = uById.get(String(r.user_id)) || {};
      const p = pById.get(String(r.property_id)) || {};
      return {
        id: r.id, status: r.status, skip_reason: r.skip_reason, last_error: r.last_error,
        gifted_at: r.gifted_at, free_until: r.free_until, reminded_at: r.reminded_at, converted_at: r.converted_at, created_at: r.created_at,
        user: u.full_name || u.email || String(r.user_id).slice(0, 8), email: u.email || null,
        property_id: r.property_id,
        property: [p.property_type, p.neighborhood || p.city].filter(Boolean).join(' · ') || (r.property_id ? String(r.property_id).slice(0, 8) : '—'),
      };
    }),
  };
}

export async function GET() {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  try {
    const data = await payload(dbFor(activeCountry()));
    if (data.missing) return NextResponse.json({ pending: true, error: 'migration_pending' });
    return NextResponse.json({ ...data, country: activeCountry() });
  } catch (e) { return dbError(e); }
}

export async function PUT(req) {
  if (!getSession()) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const db = dbFor(activeCountry());
  const body = await req.json().catch(() => ({}));
  try {
    if (body.id === VIEWS_AUTOMATION_ID) {
      const [cur] = await db.select('automations', `select=*&id=eq.${VIEWS_AUTOMATION_ID}&limit=1`);
      if (!cur) return NextResponse.json({ pending: true, error: 'migration_pending' });
      const { id, ...patch } = body;
      const v = validateViewsSettings(patch, cur);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      await db.update('automations', `id=eq.${q(VIEWS_AUTOMATION_ID)}`, { ...v.value, updated_at: new Date().toISOString() }, { returning: 'minimal' });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === DRAFTS_AUTOMATION_ID) {
      const [cur] = await db.select('automations', `select=*&id=eq.${DRAFTS_AUTOMATION_ID}&limit=1`);
      if (!cur) return NextResponse.json({ pending: true, error: 'migration_pending' });
      const { id, ...patch } = body;
      const v = validateDraftSettings(patch, cur);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      await db.update('automations', `id=eq.${q(DRAFTS_AUTOMATION_ID)}`, { ...v.value, updated_at: new Date().toISOString() }, { returning: 'minimal' });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === DUPLICATES_AUTOMATION_ID) {
      const [cur] = await db.select('automations', `select=*&id=eq.${DUPLICATES_AUTOMATION_ID}&limit=1`);
      if (!cur) return NextResponse.json({ pending: true, error: 'migration_pending' });
      const { id, ...patch } = body;
      const v = validateDuplicateSettings(patch, cur);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      await db.update('automations', `id=eq.${q(DUPLICATES_AUTOMATION_ID)}`, { ...v.value, updated_at: new Date().toISOString() }, { returning: 'minimal' });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === DELETED_AUTOMATION_ID) {
      const [cur] = await db.select('automations', `select=*&id=eq.${DELETED_AUTOMATION_ID}&limit=1`);
      if (!cur) return NextResponse.json({ pending: true, error: 'not_set_up' });
      const { id, ...patch } = body;
      const v = validateDuplicateSettings(patch, cur);   // same shape: on/off + one template
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      await db.update('automations', `id=eq.${q(DELETED_AUTOMATION_ID)}`, { ...v.value, updated_at: new Date().toISOString() }, { returning: 'minimal' });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === LISTING_HELD_ID) {
      const { id, ...patch } = body;
      const v = await saveListingHeld(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === PAYMENT_FOLLOWUP_ID) {
      const { id, ...patch } = body;
      const v = await savePaymentFollowup(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === SAVES_AUTOMATION_ID) {
      const { id, ...patch } = body;
      const v = await saveSavesAutomation(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === PROMO_ID) {
      const { id, ...patch } = body;
      const v = await saveReferralPromo(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === PHOTO_FACE_ID) {
      const { id, ...patch } = body;
      const v = await savePhotoFace(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === PROFILE_NUDGE_ID) {
      const { id, ...patch } = body;
      const v = await saveProfileNudge(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === PROFILE_BONUS_ID) {
      const { id, ...patch } = body;
      const v = await saveProfileBonus(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    if (body.id === NO_LISTING_AUTOMATION_ID) {
      const { id, ...patch } = body;
      const v = await saveNoListing(db, patch);
      if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
      return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
    }
    const [current] = await db.select('automations', `select=*&id=eq.${AUTOMATION_ID}&limit=1`);
    if (!current) return NextResponse.json({ pending: true, error: 'migration_pending' });
    const v = validateSettings(body, current);
    if (!v.ok) return NextResponse.json({ error: 'invalid', errors: v.errors }, { status: 400 });
    // A step can't be switched on without a template to send.
    const next = { ...current, ...v.value };
    if (next.enabled && (!next.gift_template_id || !next.reminder_template_id)) {
      return NextResponse.json({ error: 'invalid', errors: { enabled: 'Pick a template for both emails before switching it on.' } }, { status: 400 });
    }
    // "Selected offer" mode (milestones set) also sends the confirmation email (template_id).
    if (next.enabled && Array.isArray(next.milestones) && !next.template_id) {
      return NextResponse.json({ error: 'invalid', errors: { enabled: 'Pick the confirmation email before switching on the selected offer.', template_id: 'Pick the confirmation email.' } }, { status: 400 });
    }
    await db.update('automations', `id=eq.${q(AUTOMATION_ID)}`, { ...v.value, updated_at: new Date().toISOString() }, { returning: 'minimal' });
    return NextResponse.json({ ...(await payload(db)), country: activeCountry() });
  } catch (e) { return dbError(e); }
}
