// Owner rule 2026-12-04/05: Casa Libre scrapers use NO paid API (no AI type classifier, no
// Google Vision, no LaMa watermark cleaning, no paid geocoding / translation / scraping
// proxies). This walks the real import graph of every scraper entry point (the job, the
// cron routes, the manual scrape route, quarantine release) and fails if any file in it
// imports a paid SDK, names a paid API host or reads a paid API key — so a paid call can't
// creep back into the scrape path unnoticed.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = [
  'lib/scrape.js',
  'app/api/cron/route.js',
  'app/api/cron/scrape-all/route.js',
  'app/api/cron/infocasas/route.js',
  'app/api/scrape/route.js',
  'app/api/quarantine/route.js',
  'app/api/quarantine/[id]/route.js',
];

function closure(entries) {
  const files = new Set();
  const pkgs = new Set();
  const resolve = (from, spec) => {
    let base;
    if (spec.startsWith('@/')) base = path.join(ROOT, spec.slice(2));
    else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
    else { pkgs.add(spec); return null; }
    for (const c of [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')]) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    return null;
  };
  const walk = (f) => {
    if (files.has(f)) return;
    files.add(f);
    const src = fs.readFileSync(f, 'utf8');
    const re = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|import\s+|export\s[^'"]*?from\s*)['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(src))) { const r = resolve(f, m[1]); if (r) walk(r); }
  };
  for (const e of entries) walk(path.join(ROOT, e));
  return { files: [...files].map((f) => path.relative(ROOT, f).split(path.sep).join('/')), pkgs: [...pkgs] };
}

const PAID_MODULES = ['lib/aiClassify.js', 'lib/aiClassifyCore.js', 'lib/watermarkRemover.js', 'lib/lamaClean.js',
  'lib/groqTranslate.js', 'lib/translate.js', 'lib/htmlTranslate.js', 'lib/aiTrack.js'];
const PAID_PACKAGES = /^(openai|@anthropic-ai\/|groq-sdk|@google-cloud\/|@google\/(generative-ai|genai)|replicate|deepl-node|apify-client|@googlemaps\/)/;
const PAID_HOSTS = /api\.openai\.com|api\.anthropic\.com|api\.groq\.com|generativelanguage\.googleapis\.com|vision\.googleapis\.com|maps\.googleapis\.com\/maps\/api|places\.googleapis\.com|translation\.googleapis\.com|api\.replicate\.com|api\.remove\.bg|lama-service|api\.scraperapi\.com|api\.zenrows\.com|brightdata|api\.apify\.com|scrapingbee\.com|api(-free)?\.deepl\.com/i;
const PAID_KEYS = /process\.env\.(GROQ_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GOOGLE_VISION_API_KEY|NEXT_PUBLIC_GOOGLE_VISION_API_KEY|GOOGLE_MAPS_API_KEY|GEMINI_API_KEY|LAMA_SERVICE_URL|REPLICATE_API_TOKEN|DEEPL_[A-Z_]*|SCRAPERAPI_[A-Z_]*|ZENROWS_[A-Z_]*|APIFY_[A-Z_]*)/;

describe('scrapers use no paid API', () => {
  const { files, pkgs } = closure(ENTRIES);

  it('walks the real scraper import graph (every adapter is in it)', () => {
    expect(files).toContain('lib/scrape.js');
    expect(files).toContain('lib/adapters/remax.js');
    expect(files).toContain('lib/adapters/wasi.js');
    expect(files).toContain('lib/adapters/sites/index.js');
    expect(files.filter((f) => f.startsWith('lib/adapters/')).length).toBeGreaterThan(50);
    expect(files).toContain('lib/imageScreen.js');
    expect(files).toContain('lib/scrapeImages.js');
  });

  it('imports none of the paid modules (AI type, Vision/LaMa cleaning, AI translation)', () => {
    expect(files.filter((f) => PAID_MODULES.includes(f))).toEqual([]);
  });

  it('imports no paid SDK package', () => {
    expect(pkgs.filter((p) => PAID_PACKAGES.test(p))).toEqual([]);
  });

  it('no file names a paid API host or reads a paid API key', () => {
    const hits = [];
    for (const f of files) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      const h = src.match(PAID_HOSTS); if (h) hits.push(`${f}: ${h[0]}`);
      const k = src.match(PAID_KEYS); if (k) hits.push(`${f}: ${k[0]}`);
    }
    expect(hits).toEqual([]);
  });

  it('the paid patterns do catch what they are meant to (self-check)', () => {
    const paidSrc = ['lib/aiClassifyCore.js', 'lib/lamaClean.js']
      .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
    expect(PAID_HOSTS.test(paidSrc) || PAID_KEYS.test(paidSrc)).toBe(true);
    expect(PAID_HOSTS.test('https://vision.googleapis.com/v1/images:annotate')).toBe(true);
    expect(PAID_PACKAGES.test('@anthropic-ai/sdk')).toBe(true);
  });
});
