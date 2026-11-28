import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp(new Date(), undefined, { RATE_LIMIT_ENABLED: 'true' });
});
afterAll(() => t.close());

const get = (headers: Record<string, string> = {}) => t.app.inject({ url: '/v1/store/products', headers }).then((r) => r.statusCode);

describe('rate limits', () => {
  it('limit each visitor by their real address, but never throttle the storefront server itself', async () => {
    // A visitor (Nginx or Cloudflare always sets X-Forwarded-For): 300 reads a minute, then 429.
    const visitor = { 'x-forwarded-for': '203.0.113.50' };
    const codes: number[] = [];
    for (let i = 0; i < 305; i++) codes.push(await get(visitor));
    expect(codes.slice(0, 300).every((c) => c === 200)).toBe(true);
    expect(codes.slice(300)).toContain(429);

    // Another visitor is not affected by the first one's limit.
    expect(await get({ 'x-forwarded-for': '203.0.113.51' })).toBe(200);

    // The storefront server renders pages for many visitors from one private address with no X-Forwarded-For.
    // It must not run out of requests: 400 in a minute all succeed.
    const internal: number[] = [];
    for (let i = 0; i < 400; i++) internal.push(await get());
    expect(internal.every((c) => c === 200)).toBe(true);
  });
});
