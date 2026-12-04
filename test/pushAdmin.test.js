import { describe, it, expect } from 'vitest';
import { cleanCampaign, pickAudience } from '../lib/pushCampaigns.js';
import { mergeSettings, cleanSettingsPatch, PUSH_DEFAULTS } from '../lib/pushCatalog.js';
import { PUSH_KINDS } from '../lib/pushStats.js';

describe('Notifications → Send / Settings (admin copies of the buyer portal modules)', () => {
  it('every automatic kind in the settings has a label on the page', () => {
    for (const k of Object.keys(PUSH_DEFAULTS).filter((x) => x !== 'owner' && x !== 'buyer')) expect(PUSH_KINDS[k]?.label, k).toBeTruthy();
  });
  it('campaign validation and audiences', () => {
    expect(cleanCampaign({ title: 'Hola', body: 'Texto', url: '/(tabs)', audience: 'buyers' }).ok).toBe(true);
    expect(cleanCampaign({ title: 'Hola', body: 'Texto', url: 'https://x.com', audience: 'buyers' }).ok).toBe(false);
    const tokens = [{ token: 'a', user_id: null }, { token: 'b', user_id: 's' }, { token: 'c', user_id: 'u' }];
    const users = new Map([['s', { user_type: 'seller' }], ['u', { user_type: 'buyer' }]]);
    expect(pickAudience(tokens, 'buyers', { users }).map((t) => t.token)).toEqual(['a', 'c']);
    expect(pickAudience(tokens, 'sellers', { users }).map((t) => t.token)).toEqual(['b']);
  });
  it('settings: defaults merge, patch validation', () => {
    const s = mergeSettings([{ kind: 'views', enabled: false, title: 'Hola {listing}' }]);
    expect(s.views.enabled).toBe(false);
    expect(s.views.custom).toBe(true);
    expect(s.buyer.config.maxPerDay).toBe(1);
    expect(cleanSettingsPatch('views', { title: '{foo}' }).ok).toBe(false);
  });
});
