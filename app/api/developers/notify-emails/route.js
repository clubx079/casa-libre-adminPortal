// GET /api/developers/notify-emails → { ready, emails, fallback, max, migration } — who gets the
//     "approval needed" emails of the active country (dev_package_config.notify_emails, migration 039).
//     ready: false = 039 not run in this country DB yet.
// PUT /api/developers/notify-emails { emails: [..] | 'a@x.com, b@y.com' } → validated, saved
//     → { ok, emails, … } | 400 { error: 'invalid', invalid: [..] } | 400 too_many | 409 migration_039
import { devpackRoute } from '@/lib/devpackHttp';
import { readNotifyEmails, saveNotifyEmails } from '@/lib/devpackData';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = devpackRoute(({ country }) => readNotifyEmails(country));
export const PUT = devpackRoute(({ country, body, by }) => saveNotifyEmails(country, body.emails, by));
