// Developer packages — Phase 1 SAMPLE DATA for the admin screens (/developers, /developers/accounts,
// /developers/plans). UI preview only: nothing here is read from or written to a database yet.
// Every name, email, phone number and tax ID below is invented.

export const SAMPLE_NOTE = 'Sample data — UI preview only, not connected to the database yet.';

export const COUNTRY_NAMES = { py: 'Paraguay', bo: 'Bolivia', uy: 'Uruguay', ve: 'Venezuela', sv: 'El Salvador' };
export const COUNTRY_CODES = ['py', 'bo', 'uy', 've', 'sv'];

// Local currency used for project price ranges.
export const LOCAL_CURRENCY = { py: '₲', bo: 'Bs ', uy: 'US$', ve: 'US$', sv: 'US$' };

export const fmtUsd = (n) => (n == null || n === '' ? '—' : `US$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
export const fmtLocal = (cc, n) => `${LOCAL_CURRENCY[cc] || 'US$'}${Number(n).toLocaleString('en-US')}`;
export const fmtRange = (cc, [lo, hi]) => `${fmtLocal(cc, lo)} – ${fmtLocal(cc, hi)}`;

// ── plans ──────────────────────────────────────────────────────────────────────────────────────
export const PLANS = [
  {
    code: 'proyecto', name: 'Proyecto', priceUsd: 149, minMonths: 1, maxProjects: 1, maxUnitsPerProject: 50,
    maxWhatsapp: 1, zonesPerProject: 0, includesCarousel: false, pushPerMonth: 0, adSpendIncludedUsd: 0, phase: 1,
  },
  {
    code: 'destacado', name: 'Destacado', priceUsd: 399, minMonths: 3, maxProjects: 3, maxUnitsPerProject: 150,
    maxWhatsapp: 3, zonesPerProject: 1, includesCarousel: true, pushPerMonth: 1, adSpendIncludedUsd: 0, phase: 1,
  },
  {
    code: 'lanzamiento', name: 'Lanzamiento', priceUsd: 999, minMonths: 3, maxProjects: 5, maxUnitsPerProject: 400,
    maxWhatsapp: 5, zonesPerProject: 2, includesCarousel: true, pushPerMonth: 4, adSpendIncludedUsd: 300, phase: 2,
  },
];
export const planByCode = (code) => PLANS.find((p) => p.code === code) || null;

export const ADDONS = [
  { code: 'extra_project', label: 'Extra project', priceUsd: 75, unit: 'per month' },
  { code: 'carousel', label: 'Home carousel slot', priceUsd: 300, unit: 'per week' },
  { code: 'hero', label: 'Home hero banner', priceUsd: 600, unit: 'per week' },
  { code: 'push', label: 'Push notification', priceUsd: 150, unit: 'each' },
  { code: 'extra_zone', label: 'Extra zone', priceUsd: 100, unit: 'per zone per month' },
  { code: 'extra_country', label: 'Extra country', pct: 50, unit: '% of the plan price' },
];

export const PREPAY = [
  { months: 6, discountPct: 10 },
  { months: 12, discountPct: 15 },
];

// ── coupons ────────────────────────────────────────────────────────────────────────────────────
export const COUPONS = [
  {
    code: 'FUNDADOR', label: 'Founding developer', pctOff: 50, months: 3, minTermMonths: 6, maxPerCountry: 10,
    locksPriceMonths: 12, badgeMonths: 12, active: true,
    redemptions: { py: 3, bo: 1, uy: 0, ve: 0, sv: 0 },
    note: '50% off for 3 months on a 6-month term. Price locked 12 months, "Founding developer" badge 12 months.',
  },
  {
    code: 'EXPO2026', label: 'Real-estate fair 2026', pctOff: 20, months: 1, minTermMonths: 3, maxPerCountry: 25,
    locksPriceMonths: 0, badgeMonths: 0, active: true,
    redemptions: { py: 4, bo: 0, uy: 1, ve: 0, sv: 0 },
    note: '20% off the first month on a 3-month term.',
  },
];

// ── developers ─────────────────────────────────────────────────────────────────────────────────
// status: pending | approved | suspended | rejected
// subscription.status: active | past_due | cancelled (null while not approved)
export const DEVELOPERS = [
  {
    id: 'dev_01', country: 'py', status: 'approved', brand: 'Torre Lapacho', legalName: 'Lapacho Desarrollos S.A.',
    taxId: '80012345-6', ownerName: 'Marcos Benítez', ownerEmail: 'ventas@lapacho-example.com',
    whatsapp: ['+595 981 100 201', '+595 981 100 202'], submittedAt: '2026-10-02T13:20:00Z', founding: true,
    website: 'lapacho-example.com', address: 'Av. Mariscal López 1234, Asunción',
    plan: 'destacado',
    subscription: { status: 'active', startedAt: '2026-10-05', renewsAt: '2026-12-05', minTermEnd: '2027-04-05', prepayMonths: 6, coupon: 'FUNDADOR', mrrUsd: 199.5 },
    clicks30d: 184,
    payments: [
      { id: 'inv_1001', date: '2026-10-05', desc: 'Destacado · 6 months prepaid · FUNDADOR', amountUsd: 1556.1, method: 'Card', status: 'Paid' },
    ],
  },
  {
    id: 'dev_02', country: 'py', status: 'approved', brand: 'Viento Norte', legalName: 'Viento Norte Inmobiliaria S.R.L.',
    taxId: '80098765-1', ownerName: 'Lucía Giménez', ownerEmail: 'contacto@vientonorte-example.com',
    whatsapp: ['+595 971 220 330'], submittedAt: '2026-10-11T09:05:00Z', founding: true,
    website: 'vientonorte-example.com', address: 'Calle Palma 455, Asunción',
    plan: 'proyecto',
    subscription: { status: 'active', startedAt: '2026-10-14', renewsAt: '2026-12-14', minTermEnd: '2027-04-14', prepayMonths: 0, coupon: 'FUNDADOR', mrrUsd: 74.5 },
    clicks30d: 63,
    payments: [
      { id: 'inv_1002', date: '2026-10-14', desc: 'Proyecto · 1 month · FUNDADOR', amountUsd: 74.5, method: 'Card', status: 'Paid' },
      { id: 'inv_1015', date: '2026-11-14', desc: 'Proyecto · 1 month · FUNDADOR', amountUsd: 74.5, method: 'Card', status: 'Paid' },
    ],
  },
  {
    id: 'dev_03', country: 'py', status: 'approved', brand: 'Altos del Ykua', legalName: 'Ykua Construcciones S.A.',
    taxId: '80044556-3', ownerName: 'Diego Ramírez', ownerEmail: 'info@ykua-example.com',
    whatsapp: ['+595 982 440 551', '+595 982 440 552', '+595 982 440 553'], submittedAt: '2026-09-28T16:40:00Z', founding: true,
    website: 'ykua-example.com', address: 'Ruta Luque–San Bernardino km 8, Luque',
    plan: 'destacado',
    subscription: { status: 'past_due', startedAt: '2026-09-30', renewsAt: '2026-11-30', minTermEnd: '2027-03-30', prepayMonths: 0, coupon: 'FUNDADOR', mrrUsd: 199.5 },
    clicks30d: 241,
    payments: [
      { id: 'inv_0990', date: '2026-09-30', desc: 'Destacado · 1 month · FUNDADOR', amountUsd: 199.5, method: 'Bank transfer', status: 'Paid' },
      { id: 'inv_1009', date: '2026-10-30', desc: 'Destacado · 1 month · FUNDADOR', amountUsd: 199.5, method: 'Bank transfer', status: 'Overdue' },
    ],
  },
  {
    id: 'dev_04', country: 'py', status: 'pending', brand: 'Patio Guaraní', legalName: 'Patio Guaraní Desarrollos S.A.',
    taxId: '80077881-0', ownerName: 'Ana Ortiz', ownerEmail: 'ventas@patioguarani-example.com',
    whatsapp: ['+595 991 330 120'], submittedAt: '2026-11-23T11:15:00Z', founding: false,
    website: '', address: 'Av. España 2100, Asunción',
    plan: 'proyecto', subscription: null, clicks30d: 0, payments: [],
  },
  {
    id: 'dev_05', country: 'py', status: 'suspended', brand: 'Costanera Living', legalName: 'CL Living Group S.R.L.',
    taxId: '80033221-9', ownerName: 'Pablo Duarte', ownerEmail: 'hola@cllivinggroup-example.com',
    whatsapp: ['+595 984 777 010'], submittedAt: '2026-08-19T10:00:00Z', founding: false,
    website: 'cllivinggroup-example.com', address: 'Costanera Norte s/n, Asunción',
    plan: 'proyecto',
    subscription: { status: 'cancelled', startedAt: '2026-08-21', renewsAt: null, minTermEnd: '2026-09-21', prepayMonths: 0, coupon: null, mrrUsd: 0 },
    clicks30d: 4, suspendReason: 'Payment not received for two months.',
    payments: [
      { id: 'inv_0950', date: '2026-08-21', desc: 'Proyecto · 1 month', amountUsd: 149, method: 'Card', status: 'Paid' },
      { id: 'inv_0971', date: '2026-09-21', desc: 'Proyecto · 1 month', amountUsd: 149, method: 'Card', status: 'Failed' },
    ],
  },
  {
    id: 'dev_06', country: 'bo', status: 'approved', brand: 'Urbano Equipetrol', legalName: 'Urbano Inversiones S.R.L.',
    taxId: '1023456789', ownerName: 'Carla Suárez', ownerEmail: 'ventas@urbano-example.com',
    whatsapp: ['+591 7 100 2030', '+591 7 100 2031'], submittedAt: '2026-10-20T14:30:00Z', founding: true,
    website: 'urbano-example.com', address: 'Av. San Martín 300, Santa Cruz de la Sierra',
    plan: 'destacado',
    subscription: { status: 'active', startedAt: '2026-10-22', renewsAt: '2026-11-22', minTermEnd: '2027-04-22', prepayMonths: 12, coupon: null, mrrUsd: 339.15 },
    clicks30d: 97,
    payments: [
      { id: 'inv_1012', date: '2026-10-22', desc: 'Destacado · 12 months prepaid (−15%)', amountUsd: 4069.8, method: 'Bank transfer', status: 'Paid' },
    ],
  },
  {
    id: 'dev_07', country: 'bo', status: 'pending', brand: 'Mirador Sopocachi', legalName: 'Mirador Andino S.A.',
    taxId: '2034567810', ownerName: 'Jorge Mamani', ownerEmail: 'proyectos@miradorandino-example.com',
    whatsapp: ['+591 7 220 4455'], submittedAt: '2026-11-24T08:50:00Z', founding: false,
    website: '', address: 'Calle Belisario Salinas 520, La Paz',
    plan: 'destacado', subscription: null, clicks30d: 0, payments: [],
  },
  {
    id: 'dev_08', country: 'uy', status: 'rejected', brand: 'Rambla Sur Homes', legalName: 'RS Homes S.A.S.',
    taxId: '217654320018', ownerName: 'Martín Pereira', ownerEmail: 'info@rshomes-example.com',
    whatsapp: ['+598 99 123 456'], submittedAt: '2026-11-10T17:25:00Z', founding: false,
    website: '', address: 'Montevideo',
    plan: 'proyecto', subscription: null, clicks30d: 0, payments: [],
    rejectReason: 'Tax ID does not match the legal name.',
  },
];

// ── projects ───────────────────────────────────────────────────────────────────────────────────
// stage: presale | construction | ready
// approval: pending | live | rejected | changes
// flag: null, or a short note when the content looks misleading
export const PROJECTS = [
  {
    id: 'prj_01', developerId: 'dev_01', name: 'Torre Lapacho I', city: 'Asunción', zone: 'Villa Morra', stage: 'construction',
    priceRange: [650000000, 1450000000], units: 72, approval: 'live', submittedAt: '2026-10-06T10:00:00Z', clicks30d: 121, flag: null,
    description: 'Two- and three-bedroom apartments with pool and co-working floor. Delivery planned for the second half of 2027.',
  },
  {
    id: 'prj_02', developerId: 'dev_01', name: 'Torre Lapacho II', city: 'Asunción', zone: 'Las Lomas', stage: 'presale',
    priceRange: [720000000, 1800000000], units: 48, approval: 'pending', submittedAt: '2026-11-22T15:10:00Z', clicks30d: 0,
    flag: 'Says "guaranteed 12% yearly return" — not something we can verify.',
    description: 'Presale with guaranteed 12% yearly return. Studios and one-bedroom units next to the shopping area.',
  },
  {
    id: 'prj_03', developerId: 'dev_02', name: 'Viento Norte Residences', city: 'Asunción', zone: 'Carmelitas', stage: 'presale',
    priceRange: [540000000, 980000000], units: 36, approval: 'live', submittedAt: '2026-10-15T09:30:00Z', clicks30d: 63, flag: null,
    description: 'Boutique building with 36 units, rooftop terrace and two parking levels.',
  },
  {
    id: 'prj_04', developerId: 'dev_03', name: 'Altos del Ykua — Etapa 1', city: 'Luque', zone: 'Ykua Karanda', stage: 'ready',
    priceRange: [380000000, 620000000], units: 40, approval: 'live', submittedAt: '2026-10-01T12:00:00Z', clicks30d: 158, flag: null,
    description: 'Ready-to-move houses in a gated community, 3 bedrooms, garden and garage.',
  },
  {
    id: 'prj_05', developerId: 'dev_03', name: 'Altos del Ykua — Etapa 2', city: 'Luque', zone: 'Ykua Karanda', stage: 'construction',
    priceRange: [420000000, 700000000], units: 60, approval: 'changes', submittedAt: '2026-11-12T18:20:00Z', clicks30d: 83,
    flag: null, changesNote: 'Photos show Etapa 1; please upload renders or site photos of Etapa 2.',
    description: 'Second stage of the gated community, 60 houses, clubhouse and sports field.',
  },
  {
    id: 'prj_06', developerId: 'dev_04', name: 'Patio Guaraní', city: 'Asunción', zone: 'Recoleta', stage: 'presale',
    priceRange: [495000000, 890000000], units: 28, approval: 'pending', submittedAt: '2026-11-23T11:40:00Z', clicks30d: 0, flag: null,
    description: 'Low-rise building with inner patio, 28 apartments of one and two bedrooms.',
  },
  {
    id: 'prj_07', developerId: 'dev_06', name: 'Urbano Equipetrol', city: 'Santa Cruz de la Sierra', zone: 'Equipetrol', stage: 'construction',
    priceRange: [620000, 1350000], units: 110, approval: 'live', submittedAt: '2026-10-23T13:00:00Z', clicks30d: 97, flag: null,
    description: 'Mixed-use tower with apartments from 45 to 120 m², gym and pool.',
  },
  {
    id: 'prj_08', developerId: 'dev_07', name: 'Mirador Sopocachi', city: 'La Paz', zone: 'Sopocachi', stage: 'presale',
    priceRange: [480000, 990000], units: 54, approval: 'pending', submittedAt: '2026-11-24T09:05:00Z', clicks30d: 0,
    flag: 'Photo looks like a stock image of another city.',
    description: 'Apartments with mountain views, 54 units, delivery 2028.',
  },
  {
    id: 'prj_09', developerId: 'dev_08', name: 'Rambla Sur', city: 'Montevideo', zone: 'Punta Carretas', stage: 'presale',
    priceRange: [145000, 390000], units: 30, approval: 'rejected', submittedAt: '2026-11-10T17:40:00Z', clicks30d: 0, flag: null,
    rejectReason: 'Developer account rejected.',
    description: 'Apartments near the coast, one to three bedrooms.',
  },
  {
    id: 'prj_10', developerId: 'dev_05', name: 'Costanera Living', city: 'Asunción', zone: 'Costanera', stage: 'construction',
    priceRange: [810000000, 2100000000], units: 90, approval: 'live', submittedAt: '2026-08-22T10:00:00Z', clicks30d: 4, flag: null,
    description: 'River-view apartments. Hidden while the developer is suspended.',
  },
];

export const STAGE_LABEL = { presale: 'Presale', construction: 'Under construction', ready: 'Ready' };
export const DEV_STATUS = { pending: ['warning', 'Pending'], approved: ['success', 'Approved'], suspended: ['danger', 'Suspended'], rejected: ['neutral', 'Rejected'] };
export const PROJECT_STATUS = { pending: ['warning', 'Pending review'], live: ['success', 'Live'], rejected: ['neutral', 'Rejected'], changes: ['info', 'Needs changes'], removed: ['danger', 'Removed'] };
export const SUB_STATUS = { active: ['success', 'Active'], past_due: ['warning', 'Past due'], cancelled: ['neutral', 'Cancelled'] };
