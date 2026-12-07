/** @jest-environment node */
/// <reference types="jest" />
// eslint-disable-next-line @typescript-eslint/no-require-imports
const loadConfig = require('../next.config.js') as (phase: string, context: { defaultConfig: object }) => Promise<{ redirects: () => Promise<object[]> }>;

it('redirects /settings to /settings/general before any page renders (RNX-303)', async () => {
  const config = await loadConfig('phase-production-build', { defaultConfig: {} });
  expect(await config.redirects()).toContainEqual({ source: '/settings', destination: '/settings/general', permanent: false });
});

it.each([['/profile', '/settings/general'], ['/top-up', '/settings/billing']])('redirects %s to %s before any page renders (RNX-307)', async (source, destination) => {
  const config = await loadConfig('phase-production-build', { defaultConfig: {} });
  expect(await config.redirects()).toContainEqual({ source, destination, permanent: false });
});

it('RNX-345: the email-change confirm page is sent with Referrer-Policy no-referrer, listed after the catch-all so it wins; other pages keep theirs', async () => {
  const config = (await loadConfig('phase-production-build', { defaultConfig: {} })) as unknown as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };

  const actual = await config.headers();

  const referrerPolicyOf = (source: string) => actual.find((entry) => entry.source === source)?.headers.find((header) => header.key === 'Referrer-Policy')?.value;
  expect(referrerPolicyOf('/settings/confirm-email')).toBe('no-referrer');
  expect(referrerPolicyOf('/(.*)')).toBe('strict-origin-when-cross-origin');
  expect(actual.findIndex((entry) => entry.source === '/settings/confirm-email')).toBeGreaterThan(actual.findIndex((entry) => entry.source === '/(.*)'));
});

it('RNX-345: next dev logs neither the confirm page URL nor /login with it as the redirect (both carry the token); other URLs are still logged', async () => {
  const config = (await loadConfig('phase-development-server', { defaultConfig: {} })) as unknown as { logging: { incomingRequests: { ignore: RegExp[] } } };
  const isIgnored = (url: string) => config.logging.incomingRequests.ignore.some((pattern) => pattern.test(url));

  const actual = [
    '/settings/confirm-email?token=rnx345.made-up.token',
    `/login?redirect=${encodeURIComponent('/settings/confirm-email?token=rnx345.made-up.token')}`,
    '/settings/general',
  ].map(isIgnored);

  expect(actual).toEqual([true, true, false]);
});
