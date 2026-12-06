import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { passUrlFilter } from '../lib/imageScreen.js';

describe('free image URL filter (no paid Vision)', () => {
  it('drops icons, logos, maps and social buttons', () => {
    for (const u of [
      'https://x.test/img/logo.png', 'https://x.test/icons/whatsapp.png', 'https://x.test/whatsapp-icon.jpg',
      'https://maps.googleapis.com/maps/api/staticmap?center=1,2', 'https://x.test/share/fb.jpg', 'https://x.test/a.svg',
    ]) expect(passUrlFilter(u)).toBe(false);
  });
  it('keeps real photos sent through WhatsApp ("WhatsApp-Image-…")', () => {
    for (const u of [
      'https://images.remax-ccamls.com/002472041022/original/WhatsApp-Image-2024-09-09-at-10-50-41-AM_1a842c2d.jpg',
      'https://x.test/uploads/WhatsApp%20Image%202025-01-02.jpeg', 'https://x.test/uploads/whatsapp_image_123.jpg',
      'https://cdn.gryphtech.com/userimages/114/Large/abc.jpg',
    ]) expect(passUrlFilter(u)).toBe(true);
  });
});
