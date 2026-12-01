import { test } from 'vitest';
import assert from 'node:assert/strict';
import { normalizePhone, parseWasiPrice, parseWasiDetail } from '../lib/adapters/wasi.js';

test('Venezuelan numbers as Wasi shows them → 58 + number', () => {
  assert.equal(normalizePhone('5804241727210', '58'), '584241727210');
  assert.equal(normalizePhone('04241727210', '58'), '584241727210');
  assert.equal(normalizePhone('+58 412 4224828', '58'), '584124224828');
  assert.equal(normalizePhone('4241727210', '58'), '584241727210');
  assert.equal(normalizePhone('123', '58'), null);
});

test('prices: US$, cents, bolívares, "Consultar"', () => {
  const blk = (t) => `<div class="blq_precio"> Precio de venta <p class="pr1">${t}</p></div>`;
  assert.deepEqual(parseWasiPrice(blk('US$140,000')), { price: 140000, currency: 'USD' });
  assert.deepEqual(parseWasiPrice(blk('US$ 1.250.000,00')), { price: 1250000, currency: 'USD' });
  assert.deepEqual(parseWasiPrice(blk('Bs 3.500.000'), 'VES'), { price: 3500000, currency: 'VES' });
  assert.deepEqual(parseWasiPrice(blk('Consultar')), { price: null, currency: null });
});

test('a Venezuelan RE/MAX Wasi page: labels, state + city, pin, WhatsApp', () => {
  const html = `<div class="blq_precio"> Precio de venta <p class="pr1">US$140,000</p> Dólares Americanos</div>
  <ul><li><strong>País:</strong> Venezuela</li><li><strong>Municipio:</strong> Miranda - Dtto. Capital</li><li><strong>Municipio:</strong> Caracas</li>
  <li><strong>Urbanización:</strong> El Cafetal</li><li><strong>Estado:</strong> Usado</li><li><strong>Área Construida:</strong> 123 m&sup2;</li>
  <li><strong>Habitaciones:</strong> 3</li><li><strong>Baños:</strong> 2</li><li><strong>Estacionamiento:</strong> 1</li>
  <li><strong>Tipo de inmueble:</strong> Apartamento</li><li><strong>Tipo de negocio:</strong> Venta</li></ul>
  <a href="https://wa.me/5804241727210">WhatsApp</a> {"latitude":"10.4716827","longitude":"-66.8292078","telephone":"+582127504610 +584241727210"}`;
  const d = parseWasiDetail(html, { phone_prefix: '58', local_currency: 'VES' });
  assert.equal(d.price, 140000); assert.equal(d.currency, 'USD');
  assert.equal(d.bedrooms, 3); assert.equal(d.parking, 1);
  assert.equal(d.neighborhood, 'El Cafetal'); assert.equal(d.city, 'Caracas'); assert.equal(d.province, 'Miranda - Dtto. Capital');
  assert.equal(d.latitude, 10.4716827); assert.equal(d.longitude, -66.8292078);
  assert.equal(d.contactPhone, '584241727210');
  assert.equal(d.isRent, false);
});

test('no pin on the page → no pin (never a 0,0 point)', () => {
  const d = parseWasiDetail('<div class="blq_precio"><p class="pr1">US$1</p></div> {"latitude":"0","longitude":"0"}', { phone_prefix: '58' });
  assert.equal(d.latitude, null);
});

test('the same Wasi property on two offices\' sites carries one "same listing" key', async () => {
  const { default: wasi } = await import('../lib/adapters/wasi.js');
  const it = { id: '10620815', slug: 'oficina-venta-san-bernardino-caracas', price: null, images: [] };
  const a = wasi.mapListing(it, { source: { id: 'a', key: 'remax_altitud_ve' }, config: { base_url: 'https://remaxaltitud.inmo.co' } });
  const b = wasi.mapListing(it, { source: { id: 'b', key: 'remax_atlas_ve' }, config: { base_url: 'https://remax-atlas.com' } });
  assert.equal(a.row.raw_data.same_as, 'wasi:10620815');
  assert.equal(a.row.raw_data.same_as, b.row.raw_data.same_as);
});
