import { test } from 'vitest';
import assert from 'node:assert/strict';
import { normalizePhone, parseWasiPrice, parseWasiDetail, parseSearchCards } from '../lib/adapters/wasi.js';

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

test('other countries: pesos uruguayos, bolivianos, guaraníes, U$S, Gs.', () => {
  const blk = (t) => `<div class="blq_precio precio mb-3"> Precio de alquiler <p class="pr1">${t}</p></div>`;
  assert.deepEqual(parseWasiPrice(blk('$26,000<span class="type-rent"> Mensual</span></p> Pesos Uruguayos'), 'UYU'), { price: 26000, currency: 'UYU' });
  assert.deepEqual(parseWasiPrice(blk('U$S 150.000</p> Dólares Americanos'), 'UYU'), { price: 150000, currency: 'USD' });
  assert.deepEqual(parseWasiPrice(blk('$U 12.000'), 'UYU'), { price: 12000, currency: 'UYU' });
  assert.deepEqual(parseWasiPrice(blk('Bs 700.000</p> Bolivianos'), 'BOB'), { price: 700000, currency: 'BOB' });
  assert.deepEqual(parseWasiPrice(blk('Bs 3.500</p>'), 'BOB'), { price: 3500, currency: 'BOB' });
  assert.deepEqual(parseWasiPrice(blk('Gs. 850.000.000</p> Guaraníes'), 'PYG'), { price: 850000000, currency: 'PYG' });
  assert.deepEqual(parseWasiPrice(blk('$185,000</p> Dólares Americanos'), 'USD'), { price: 185000, currency: 'USD' });
});

test('an Uruguayan Wasi page: Estado / Departamento is the city, Barrio the neighbourhood, a 09 mobile', () => {
  const html = `<div class="blq_precio precio mb-3"> Precio de alquiler <p class="pr1">$26,000<span class="type-rent"> Mensual</span></p> Pesos Uruguayos </div>
  <ul><li><strong>País:</strong> Uruguay</li><li><strong>Estado / Departamento:</strong> Montevideo</li><li><strong>Barrio:</strong> Cordón</li>
  <li><strong>Dormitorios:</strong> 1</li><li><strong>Baño:</strong> 1</li><li><strong>Tipo de inmueble:</strong> Apartamento</li><li><strong>Tipo de negocio:</strong> Alquiler</li></ul>
  <a href="https://wa.me/598097751724">WhatsApp</a> {"telephone":"+59824192343 095097809","latitude":"-34.9049833","longitude":"-56.1754"}`;
  const d = parseWasiDetail(html, { phone_prefix: '598', local_currency: 'UYU' });
  assert.equal(d.price, 26000); assert.equal(d.currency, 'UYU');
  assert.equal(d.city, 'Montevideo'); assert.equal(d.neighborhood, 'Cordón'); assert.equal(d.province, 'Montevideo');
  assert.equal(d.bedrooms, 1); assert.equal(d.bathrooms, 1);
  assert.equal(d.contactPhone, '59897751724');
  assert.equal(d.isRent, true);
});

test('search result cards: this site\'s /<slug>/<id> links in page order, once each', () => {
  const html = `<a href="https://www.site.com/casa-venta-centro/10624117">x</a><a href="https://site.com/casa-venta-centro/10624117">y</a>
  <a href="/apartamento-alquiler-norte/1351436">z</a><a href="https://other.com/casa-venta-x/10000001">no</a><a href="https://site.com/blog/1234567">no</a>`;
  const cards = parseSearchCards(html, 'https://site.com');
  assert.deepEqual(cards.map((c) => c.id), ['10624117', '1351436']);
  assert.equal(cards[1].url, 'https://site.com/apartamento-alquiler-norte/1351436');
});

test('a foreign agent number (+1 407…) is not turned into a local one; a local mobile wins', () => {
  assert.equal(normalizePhone('+14074769272', '58'), null);
  assert.equal(normalizePhone('14074769272', '58'), null);
  const html = `{"telephone":" +14074769272"} <a href="tel:+14074769272">x</a> <a href="tel:+584141120403">y</a>`;
  assert.equal(parseWasiDetail(html, { phone_prefix: '58' }).contactPhone, '584141120403');
  assert.equal(parseWasiDetail(`{"telephone":" +14074769272"}`, { phone_prefix: '58' }).contactPhone, '14074769272');
});

test('areas in m², hectares and varas; English-language Wasi pages', async () => {
  const { areaOf } = await import('../lib/adapters/wasi.js');
  assert.equal(areaOf('123 m²'), 123); assert.equal(areaOf('1.500 m&sup2;'), 1500); assert.equal(areaOf('123,45 m2'), 123.45);
  assert.equal(areaOf('3 Hectares'), 30000); assert.equal(areaOf('183000 Varas'), 127862); assert.equal(areaOf('2 fanegadas'), null);
  const html = `<div class="blq_precio"> Price of sale <span class=" tachado">G230,000,000</span> Guarani </div>
  <ul><li><strong>Country:</strong> Paraguay</li><li><strong>State / Region:</strong> Cordillera</li><li><strong>City:</strong> Isla Pucú</li>
  <li><strong>Area Ground:</strong> 3 Hectares</li><li><strong>Property type:</strong> Fields, Chacras and Quintas </li><li><strong>Business type:</strong> Sale </li></ul>`;
  const d = parseWasiDetail(html, { phone_prefix: '595', local_currency: 'PYG' });
  assert.deepEqual([d.price, d.currency, d.city, d.province, d.areaTerreno, d.isRent, d.typeLabel], [230000000, 'PYG', 'Isla Pucú', 'Cordillera', 30000, false, 'Fields, Chacras and Quintas']);
});

test('property types the Habitamia canon does not know', async () => {
  const { wasiType } = await import('../lib/adapters/wasi.js');
  assert.equal(wasiType('Apartaestudio'), 'departamento'); assert.equal(wasiType('Apartment'), 'departamento');
  assert.equal(wasiType('Finca'), 'campo'); assert.equal(wasiType('Monte'), 'campo'); assert.equal(wasiType('Quinta'), 'casa');
  assert.equal(wasiType('House'), 'casa'); assert.equal(wasiType('Lot'), 'terreno'); assert.equal(wasiType('Apartamento'), 'departamento');
  assert.equal(wasiType('Casa'), 'casa'); assert.equal(wasiType('Bodega'), 'depósito');
});

test('renamed location labels (Ciudad / Municipio, No aplica, Urbannización) and the areaPrecio theme', () => {
  const a = parseWasiDetail(`<ul><li><strong>País:</strong> Venezuela</li><li><strong>Municipio:</strong> Miranda - Dtto. Capital</li>
  <li><strong>Ciudad / Municipio:</strong> Caracas</li><li><strong>No Aplica:</strong> Baruta</li><li><strong>Urbanización:</strong> Chuao</li><li><strong>Código:</strong> 1</li></ul>`, { phone_prefix: '58' });
  assert.deepEqual([a.province, a.city, a.neighborhood], ['Miranda - Dtto. Capital', 'Caracas', 'Chuao']);
  const b = parseWasiDetail(`<div class="areaPrecio"> <p class="precio">US$145,000</p> Dólares Americanos </div><ul><li><strong>País:</strong> Venezuela</li><li><strong>Estado:</strong> Miranda - Dtto. Capital</li>
  <li><strong>Ciudad - Municipio:</strong> Caracas</li><li><strong>No aplica:</strong> Baruta</li><li><strong>Urbannización:</strong> Chulavista</li><li><strong>Código:</strong> 1</li><li><strong>Estado:</strong> Usado</li></ul>`, { phone_prefix: '58' });
  assert.deepEqual([b.price, b.currency, b.province, b.city, b.neighborhood], [145000, 'USD', 'Miranda - Dtto. Capital', 'Caracas', 'Chulavista']);
});
