import { describe, it, expect } from 'vitest';
import { toBusinessRow, businessDetails, businessCounts, filterBusinesses, isBusinessLead, waLink, businessCsv } from '../lib/businessLeads.js';

const RAW = {
  country: 'PY', city: 'Asunción', category: 'cleaning; maintenance', business_name: 'Limpio SA', contact_person: 'Ana',
  whatsapp: '+595981111111', phone: '+595211234567; +595982222222', email: 'Info@Limpio.com.py', website: 'https://limpio.com.py',
  instagram: '', facebook: 'https://facebook.com/limpio', address: 'Av. España 1', description: 'Limpieza de casas', source_url: 'https://guia.com.py/limpieza',
};

describe('business leads (Admin → Leads → Businesses)', () => {
  it('CSV row → potential_leads row with a business category and details in notes', () => {
    const r = toBusinessRow(RAW);
    expect(r).toMatchObject({ name: 'Limpio SA', category: 'business:cleaning', phone: '+595211234567', whatsapp: '+595981111111', email: 'info@limpio.com.py', location: 'Asunción', source: 'guia.com.py' });
    expect(r.source_url).toBe('https://guia.com.py/limpieza#biz-limpio-sa');
    const d = businessDetails(r);
    expect(d.services).toEqual(['cleaning', 'maintenance']);
    expect(d).toMatchObject({ website: 'https://limpio.com.py', facebook: 'https://facebook.com/limpio', contactPerson: 'Ana', otherPhones: '+595982222222', address: 'Av. España 1' });
    expect(isBusinessLead(r)).toBe(true);
    expect(isBusinessLead({ category: 'agency' })).toBe(false);
  });
  it('rejects rows without a name, page or known type', () => {
    expect(toBusinessRow({ ...RAW, business_name: '' })).toBeNull();
    expect(toBusinessRow({ ...RAW, source_url: 'guia' })).toBeNull();
    expect(toBusinessRow({ ...RAW, category: 'bakery' })).toBeNull();
  });
  it('counts phone / email / both and filters by type + contact', () => {
    const rows = [
      toBusinessRow(RAW),
      toBusinessRow({ ...RAW, business_name: 'Elec', category: 'electrician', whatsapp: '', phone: '+59171234567', email: '' }),
      toBusinessRow({ ...RAW, business_name: 'Mail only', category: 'plumber', whatsapp: '', phone: '', email: 'a@b.co' }),
      toBusinessRow({ ...RAW, business_name: 'Nothing', category: 'hvac', whatsapp: '', phone: '', email: '' }),
    ];
    const c = businessCounts(rows);
    expect(c).toMatchObject({ total: 4, phone: 2, whatsapp: 1, email: 2, both: 1, phoneOnly: 1, emailOnly: 1, any: 3, none: 1 });
    expect(c.byType).toMatchObject({ cleaning: 1, maintenance: 1, electrician: 1, plumber: 1, hvac: 1 });
    expect(filterBusinesses(rows, { type: 'maintenance' }).map((r) => r.name)).toEqual(['Limpio SA']);
    expect(filterBusinesses(rows, { contact: 'both' }).map((r) => r.name)).toEqual(['Limpio SA']);
    expect(filterBusinesses(rows, { contact: 'none' }).map((r) => r.name)).toEqual(['Nothing']);
    expect(filterBusinesses(rows, { q: 'elec' }).map((r) => r.name)).toEqual(['Elec']);
  });
  it('wa.me keeps the country code; CSV has the services and the plain source page', () => {
    expect(waLink('+591 712 34567')).toBe('https://wa.me/59171234567');
    const csv = businessCsv([toBusinessRow(RAW)]);
    expect(csv).toContain('Cleaning, Maintenance / handyman');
    expect(csv).toContain('"https://guia.com.py/limpieza"');
  });
  it('splits contacts separated by | as well as ;', () => {
    const r = toBusinessRow({ business_name: 'Pro', category: 'cleaning', phone: '+50325004235 | +50325004288', email: 'A@x.com | b@x.com', source_url: 'https://x.sv/p' });
    expect(r.phone).toBe('+50325004235');
    expect(r.email).toBe('a@x.com');
    expect(r.notes).toContain('Other phones: +50325004288');
    expect(r.notes).toContain('Other emails: b@x.com');
  });
});
