import { it, expect } from 'vitest';
import { outreachContacts, outreachSummary, paymentLabel } from '../lib/devpackAdmin.js';

it('outreachContacts: cleans the stored contacts, falls back to the account website', () => {
  const c = outreachContacts({ website: 'https://a.com.py', outreach_contacts: { emails: [{ value: ' ventas@a.com.py ', kind: 'sales', source_url: 'https://a.com.py/contacto' }, { value: '' }, 'info@a.com.py'], whatsapp: [{ value: '+595981000000' }], note: 'ok' } });
  expect(c.emails.map((x) => x.value)).toEqual(['ventas@a.com.py', 'info@a.com.py']);
  expect(c.emails[0].source_url).toBe('https://a.com.py/contacto');
  expect(c.whatsapp).toHaveLength(1);
  expect(c.phones).toEqual([]);
  expect(c.website).toBe('https://a.com.py');
  expect(outreachContacts({}).emails).toEqual([]);
  expect(outreachContacts(null).website).toBe(null);
});

it('outreachSummary: first email, WhatsApp before phone, how many more', () => {
  const d = { outreach_contacts: { emails: [{ value: 'a@x.com' }, { value: 'b@x.com' }], phones: [{ value: '+59521000' }], whatsapp: [{ value: '+595981' }] } };
  expect(outreachSummary(d)).toEqual({ email: 'a@x.com', phone: '+595981', phoneIsWhatsapp: true, more: 2, none: false });
  expect(outreachSummary({ outreach_contacts: { phones: [{ value: '+59521000' }] } })).toMatchObject({ email: null, phone: '+59521000', phoneIsWhatsapp: false, more: 0 });
  expect(outreachSummary({}).none).toBe(true);
});

it('imported developers (both imports) show Free', () => {
  expect(paymentLabel({ payment_method: 'bank' }, { review_note: 'Imported from public developer pages (not claimed yet)' })).toBe('Free');
  expect(paymentLabel({ payment_method: 'bank' }, { review_note: 'Imported from Tu Lugar (not claimed yet)' })).toBe('Free');
});
