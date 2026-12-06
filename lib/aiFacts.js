// The AI reply's fact sheet about ONE person (Inbox → AI assistant): what we know about them
// on this country's site, the links that fit, and which situation they are in — so the reply
// can be specific ("your draft is missing the price — continue here: <link>") instead of
// generic. Built by the admin from read-only queries (lib/aiContext.js); the AI never touches
// the database and never sees anyone else. Pure — test/aiFacts.test.js.

import { SITE_PAGES } from './aiLinks.js';
import { buildRecentActivity, listingEdits } from './aiActivity.js';
import { promoText } from './promoPrices.js';
const DAY = 86400000;
const iso10 = (s) => (s ? String(s).slice(0, 10) : null);
const TYPE = { casa: 'house', departamento: 'apartment', duplex: 'duplex', terreno: 'land', local: 'commercial space', oficina: 'office' };

// Which photos failed the photo check and why (the website's moderation record), in words.
const PHOTO_WHY = { text: 'text written on the photo', logo: 'a logo / watermark', watermark: 'a logo / watermark', screenshot: 'a screenshot', people: 'people in the photo', not_property: 'not a photo of the property', low_quality: 'too blurry or dark', duplicate: 'the same photo twice', format: "a photo format that can't be shown (an iPhone HEIC photo) — they upload it again as JPG (on iPhone: Settings › Camera › Formats › Most Compatible)" };
export function photoProblem(p) {
  const photos = Array.isArray(p?.raw_data?.moderation?.photos) ? p.raw_data.moderation.photos : [];
  const failed = photos.filter((x) => x.verdict === 'fail');
  if (!failed.length) return 'some photos did not pass the photo check';
  const why = [...new Set(failed.map((x) => PHOTO_WHY[x.category] || x.category).filter(Boolean))];
  return `${failed.length} of ${photos.length} photos rejected${why.length ? ` (${why.join(', ')})` : ''} — they change those photos and the listing is checked again and published`;
}
const nameOf = (l) => [TYPE[String(l.property_type || '').toLowerCase()] || l.property_type, l.neighborhood || l.city].filter(Boolean).join(' · ') || 'a listing';
const listingName = (listings, id) => { const l = listings.find((x) => String(x.id) === String(id)); return l ? nameOf(l) : null; };

// The paid extras on a listing right now (website lib/billing.js: promotion_plan + promotion_expires_at).
export function promotionOf(p, now = new Date()) {
  const until = Date.parse(p?.promotion_expires_at || 0);
  if (!p?.promotion_plan || !(until > now.getTime())) return 'none (no Verified badge, not on the home page)';
  return `${p.promotion_plan === 'home' ? 'home page display + Verified badge' : 'Verified badge'} until ${iso10(p.promotion_expires_at)}`;
}

// Money in the last 7 days, from the payments rows: what was really charged, and checkouts left open.
const PAY_WHAT = (x) => (x.kind === 'listing' ? 'paid listing' : x.kind === 'listing_free' ? 'free listing (no charge)' : x.kind === 'listing_credit' ? 'free listing credit (gift, no charge)' : x.plan ? `promotion (${x.plan})` : x.kind || 'payment');
export function moneyLately(payments = [], listings = [], now = new Date()) {
  const recent = payments.filter((x) => now.getTime() - Date.parse(x.created_at || 0) < 7 * DAY);
  const line = (x) => `US$${Number(x.amount_usd || 0).toFixed(2)} on ${iso10(x.created_at)} — ${PAY_WHAT(x)}${listingName(listings, x.property_id) ? ` — ${listingName(listings, x.property_id)}` : ''}`;
  const charged = recent.filter((x) => x.status === 'succeeded' && Number(x.amount_usd) > 0).map(line);
  const open = recent.filter((x) => x.status === 'started').map(line);
  return { charged_last_7_days: charged.length ? charged : 'nothing — no charge was made', ...(open.length ? { payment_screens_opened_but_not_paid: open } : {}) };
}

// First day of this month at local midnight in the country's time zone (ISO) — as the website's
// lib/paidListings.js monthStartIso: free listings are counted per calendar month, local time.
export const COUNTRY_TZ = { py: 'America/Asuncion', bo: 'America/La_Paz', uy: 'America/Montevideo', ve: 'America/Caracas', sv: 'America/El_Salvador' };
export function monthStartIso(cc = 'py', now = new Date()) {
  const tz = COUNTRY_TZ[cc] || COUNTRY_TZ.py;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(+p.year, +p.month - 1, 1) - offset).toISOString();
}
// Free listings this person has LEFT this month (website lib/listingQuota.js, without the
// same-person links): the larger of their free listings created this month and the
// 'listing_free' ledger rows this month. null = unknown / paywall off.
export function freeLeftThisMonth({ paid, listings = [], ledgerThisMonth = 0, monthStart }) {
  if (!paid?.enabled || !monthStart) return null;
  const fromListings = listings.filter((p) => String(p.created_at || '') >= monthStart && p.status !== 'duplicate_review'
    && (!p.raw_data?.paid_listing || p.raw_data.paid_listing.from_free)).length;
  return Math.max(0, (Number(paid.freePerMonth) || 0) - Math.max(fromListings, Number(ledgerThisMonth) || 0));
}

// Why a user listing is or isn't on the site (same rules as the website's "Listing not published").
// freeLeft = free listings left this month: a held listing can use one ("Publicar gratis", lib/heldListingFree.js on the website).
export function listingState(p, now = new Date(), freeLeft = null) {
  const gift = p?.raw_data?.paid_listing?.gift;
  if (p.status === 'payment_pending') {
    if (gift?.offered_at && !gift.claimed_at && Date.parse(gift.expires_at || 0) > now.getTime()) return `waiting for payment — a FREE-listing gift is open until ${iso10(gift.expires_at)} (button in their email / My listings)`;
    if (freeLeft > 0) return `saved but NOT published (it was over the free listings of the month it was saved in) — they now have ${freeLeft} free listing${freeLeft === 1 ? '' : 's'} left THIS month: the "Publicar gratis" button on this listing in My listings publishes it FREE right now (its pay_link opens it), no payment`;
    return 'saved but NOT published: over the free listings of the month, waiting for payment';
  }
  if (p.status === 'rejected') return 'NOT published: some photos were rejected by the photo check — they must change them in My listings';
  if (p.status === 'scanning') return 'photos being checked — goes live in a moment';
  if (p.status === 'duplicate_review') return 'held as a possible duplicate of another of their listings';
  if (p.status === 'expired') return 'paid time ended — off the site until they extend it';
  if (p.admin_status && p.admin_status !== 'active') return 'paused by the Casa Libre team';
  if (p.is_complete === false) return 'NOT published: details missing';
  return 'LIVE on the site';
}

export function draftMissing(data = {}) {
  const miss = [];
  if (!data.price) miss.push('price');
  if (!data.area) miss.push('area');
  if (String(data.contact_phone || '').replace(/\D/g, '').length < 6) miss.push('WhatsApp number');
  if (!(Array.isArray(data.photos) && data.photos.length)) miss.push('photos');
  return miss;
}

// The situation, to steer the reply (most actionable first).
export function situationOf({ user, listings = [], drafts = [], codeRequested = false, freeLeft = null }) {
  if (!user) return codeRequested ? 'asked this site for a sign-up code but never finished signing up — invite them to finish (sign-in link)' : 'not a Casa Libre account — answer their question; invite them to publish if it fits';
  if (listings.some((p) => p.status === 'payment_pending') && freeLeft > 0) return `has a listing waiting for payment AND ${freeLeft} free listing${freeLeft === 1 ? '' : 's'} left this month — tell them to tap "Publicar gratis" on it in My listings (its pay_link): it publishes FREE now, no payment, no need for our team`;
  if (listings.some((p) => p.status === 'payment_pending')) return 'has a listing waiting for payment — help them publish it (My listings), mention the gift if one is open';
  if (listings.some((p) => p.status === 'rejected')) return 'a listing had photos rejected — tell them to change those photos in My listings';
  if (!listings.length && drafts.length) return 'started a listing (draft) but never published it — send the link that continues THAT draft and say what is missing';
  if (!listings.length) return 'has an account but has NOT listed any property yet — invite them to publish (publish link), it is free';
  return 'all set: their listings are live and nothing is pending — next step: invite them to publish ANOTHER property (publish link), it is quick';
}

// → plain JSON for the prompt. site = 'https://casa-libre.com.bo' etc.
// activity = { site: { visitors_last_7_days, … }, byListing: Map(listing id → { views_total, views_last_7_days, buyer_contacts }),
//   areaDemand: [{ city, listing_views_last_30_days, … }] }
// (lib/aiContext.js) — the real numbers the reply sells with.
// link(path) → the URL the reply uses (the Inbox assistant passes a tracked one, lib/aiLinks.js).
export function buildFactSheet({ cc, countryName, site, user = null, listings = [], drafts = [], paid = null, recent = [], codeRequested = false, activity = null, now = new Date(), link = null, payments = [], history = [], photoCounts = null, personEvents = null, tracking = 'ok', freeLeft = null }) {
  // photoCounts: Map(listing id → photos on it now); personEvents: what they did on the site / app
  // (lib/aiActivity.js rowsToEvents), or null when the click tracking didn't answer (tracking says why)
  const recentActivity = user ? buildRecentActivity({ events: personEvents, listings, nameOf, now: now.getTime(), tracking }) : null;
  const base = String(site || '').replace(/\/$/, '');
  const L = link || ((path) => (path === '/' ? base : `${base}${path}`));
  const links = Object.fromEntries(Object.entries(SITE_PAGES).map(([k, path]) => [k, L(path)]));
  return {
    site: { country: countryName, url: base },
    situation: situationOf({ user, listings, drafts, codeRequested, freeLeft }),
    account: user ? {
      name: user.full_name || null, email: user.email || null,
      signed_up: iso10(user.created_at), signed_up_with: user.auth_provider || null,
      whatsapp_verified: !!user.phone_verified_at,
      days_since_sign_up: user.created_at ? Math.floor((now.getTime() - Date.parse(user.created_at)) / DAY) : null,
    } : null,
    listings: listings.slice(0, 10).map((p) => ({
      what: [TYPE[String(p.property_type || '').toLowerCase()] || p.property_type, p.listing_type === 'rent' ? 'for rent' : p.listing_type === 'sale' ? 'for sale' : '', p.neighborhood || p.city].filter(Boolean).join(' · '),
      price: p.price ? `${p.currency || ''} ${Number(p.price).toLocaleString('es')}`.trim() : null,
      listed_on: iso10(p.created_at),
      state: listingState(p, now, freeLeft),
      ...(photoCounts?.has(String(p.id)) ? { photos_on_it_now: photoCounts.get(String(p.id)) } : {}),
      promotion: promotionOf(p, now),
      ...(listingEdits(p, now.getTime()).length ? { saved_edits: listingEdits(p, now.getTime()) } : {}),
      // a listing that isn't live has no public page: My listings is where they act on it
      link: listingState(p, now) === 'LIVE on the site' ? L(`/propiedad/${p.slug || p.id}`) : L('/cuenta/publicaciones'),
      ...(p.status === 'payment_pending' ? { pay_link: L(`/cuenta/publicaciones?pay_listing=${p.id}`) } : {}),
      ...(p.status === 'rejected' ? { photo_problem: photoProblem(p), fix_link: L('/cuenta/publicaciones?tab=rechazadas') } : {}),
      ...(p.status === 'duplicate_review' || p.is_complete === false || p.status === 'expired' ? { fix_link: L('/cuenta/publicaciones') } : {}),
      ...(p.status === 'duplicate_review' && p.raw_data?.duplicate_of ? { duplicate_of: listingName(listings, p.raw_data.duplicate_of) || 'another of their listings', duplicate_same_photos: p.raw_data?.moderation?.same_photos || null } : {}),
      ...(activity?.byListing?.get(String(p.id)) || {}),
    })),
    drafts: drafts.slice(0, 5).map((d) => ({
      what: [TYPE[String(d.data?.ptype || '').toLowerCase()] || d.data?.ptype, d.data?.neighborhood || d.data?.city].filter(Boolean).join(' · ') || 'a property',
      last_edited: iso10(d.updated_at),
      missing: draftMissing(d.data || {}),
      continue_link: L(`/cuenta/publicaciones?tab=borradores&draft=${d.id}`),
    })),
    // what they paid (or tried to): Stripe payments of this account
    payments: payments.slice(0, 8).map((x) => ({ date: iso10(x.created_at), what: PAY_WHAT(x), amount: x.amount_usd != null ? `US$${Number(x.amount_usd).toFixed(2)}` : null, status: x.status === 'succeeded' ? 'PAID' : x.status === 'started' ? 'payment screen opened, NOT paid' : x.status, ...(x.failure_reason ? { failure: x.failure_reason } : {}), listing: listingName(listings, x.property_id) })),
    // what they themselves did lately on the site / app, and what was really saved and charged (lib/aiActivity.js)
    ...(user ? { recent_activity: { ...(recentActivity || { lines: [] }), ...moneyLately(payments, listings, now) } } : {}),
    // everything we did with them before, newest first (lib/aiHistory.js) — don't repeat it, build on it
    history,
    // all from this country's Paid features settings (lib/aiContext.js) and lib/promoPrices.js
    paid_listings: paid?.enabled ? { free_listings_per_month: paid.freePerMonth, ...(freeLeft != null ? { free_listings_left_this_month: freeLeft } : {}), price_of_an_extra_listing: paid.price, extra_listing_lasts_days: paid.days ?? null, extend_a_listing: paid.extendPrice ? `${paid.extendPrice} for ${paid.extendDays} more days` : null } : { note: 'every listing is free on this site' },
    optional_paid_extras: { verified_badge: promoText('verified'), home_page: promoText('home') },
    site_activity: activity?.site || null,
    area_demand: activity?.areaDemand || [],
    recent_messages_we_sent: recent.slice(0, 8).map((r) => `${iso10(r.created_at)} · ${r.channel === 'whatsapp' ? 'WhatsApp' : 'email'} · ${r.subject || r.automation_id || ''}`.trim()),
    links,
  };
}
