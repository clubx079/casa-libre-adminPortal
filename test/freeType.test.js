import { describe, it, expect } from 'vitest';
import { typeFromText, freePropertyType } from '../lib/freeType.js';
import { remaxType, REMAX_TYPES } from '../lib/adapters/remax.js';
import { TYPES } from '../lib/aiClassifyCore.js';

describe('free property type (no AI, no paid API)', () => {
  it('maps source labels to canonical types', () => {
    expect(typeFromText('casa')).toBe('Casa');
    expect(typeFromText('Departamento')).toBe('Departamento');
    expect(typeFromText('local comercial')).toBe('Local comercial');
    expect(typeFromText('dúplex')).toBe('Dúplex');
    expect(typeFromText('Galpón industrial')).toBe('Depósito');
    expect(typeFromText('loteamiento')).toBe('Loteamiento');
    expect(typeFromText('Estancia de 500 ha')).toBe('Campo');
  });
  it('earliest keyword wins in a title', () => {
    expect(typeFromText('Departamento en edificio Torre Sol')).toBe('Departamento');
    expect(typeFromText('Casa en barrio cerrado con piscina')).toBe('Casa');
    expect(typeFromText('Terreno apto para edificio')).toBe('Terreno');
    expect(typeFromText('Oficina en edificio corporativo')).toBe('Oficina');
  });
  it('falls back from type to title to description, else null', () => {
    expect(freePropertyType({ property_type: 'casa' })).toBe('Casa');
    expect(freePropertyType({ property_type: '5553', seo_title: 'Local en Villa Morra' })).toBe('Local comercial');
    expect(freePropertyType({ property_type: null, description: 'Hermoso departamento de 2 dormitorios' })).toBe('Departamento');
    expect(freePropertyType({ property_type: '9999' })).toBe(null);
    expect(freePropertyType(null)).toBe(null);
  });
  it('only returns canonical types', () => {
    for (const t of ['casa', 'depto', 'oficina', 'galpon', 'chacra', 'condominio', 'edificio', 'solar']) {
      expect(TYPES).toContain(typeFromText(t));
    }
  });
});

describe('RE/MAX type numbers', () => {
  it('maps known numbers and keeps unknown ones', () => {
    expect(remaxType(194)).toBe('Departamento');
    expect(remaxType('202')).toBe('Casa');
    expect(remaxType(211)).toBe('Terreno');
    expect(remaxType(5553)).toBe('5553');
    expect(remaxType(null)).toBe(null);
    for (const v of Object.values(REMAX_TYPES)) expect(TYPES).toContain(v);
  });
});
