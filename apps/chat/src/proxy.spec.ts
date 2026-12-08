/** @jest-environment node */
/// <reference types="jest" />
import { config, proxy } from './proxy';
import { NextRequest } from 'next/server';

it.each(['/agents', '/settings', '/profile', '/top-up', '/knowledge', '/memory', '/onboarding'])('keeps %s protected and redirects missing sessions to login', (path) => {
  expect(config.matcher).toContain(`${path}/:path*`);
  const result = proxy(new NextRequest(`http://localhost:4300${path}`));
  expect(result.status).toBe(307);
  const location = new URL(result.headers.get('location')!);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('redirect')).toBe(path);
});

it.each(['better-auth.session_token', '__Secure-better-auth.session_token'])('allows navigation with %s', (cookie) => {
  const result = proxy(new NextRequest('http://localhost:4300/settings', { headers: { cookie: `${cookie}=test-only-session` } }));
  expect(result.headers.get('location')).toBeNull();
  expect(result.headers.get('x-middleware-next')).toBe('1');
});

it('RNX-345 AC2: a browser with no session on the email-change confirm page goes to /login with the page and its token as redirect', () => {
  const inputUrl = 'http://localhost:4300/settings/confirm-email?token=rnx345.made-up.token';

  const actual = proxy(new NextRequest(inputUrl));

  expect(actual.status).toBe(307);
  const location = new URL(actual.headers.get('location')!);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('redirect')).toBe('/settings/confirm-email?token=rnx345.made-up.token');
});

it('RNX-345: every other page keeps the path only in the redirect, never its query string', () => {
  const inputUrl = 'http://localhost:4300/settings/general?token=rnx345.made-up.token';

  const actual = proxy(new NextRequest(inputUrl));

  expect(new URL(actual.headers.get('location')!).searchParams.get('redirect')).toBe('/settings/general');
});

it('RNX-345: with a session cookie the confirm page is served, not redirected', () => {
  const actual = proxy(new NextRequest('http://localhost:4300/settings/confirm-email?token=rnx345.made-up.token', { headers: { cookie: 'better-auth.session_token=test-only-session' } }));

  expect(actual.headers.get('location')).toBeNull();
  expect(actual.headers.get('x-middleware-next')).toBe('1');
});
