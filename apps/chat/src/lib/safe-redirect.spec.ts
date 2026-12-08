/// <reference types="jest" />
import { safeRedirectPath } from './safe-redirect';

// RNX-345: the login page sends the user to safeRedirectPath(redirect) after signing in; proxy.ts puts the
// email-change confirm page there with its token.
it('keeps a same-origin path with its query string (the email-change confirm page and its token)', () => {
  const inputRedirect = '/settings/confirm-email?token=rnx345.made-up.token';

  const actual = safeRedirectPath(inputRedirect);

  expect(actual).toBe(inputRedirect);
});

it.each([
  'https://evil.example/settings/confirm-email?token=x',
  '//evil.example/settings/confirm-email?token=x',
  '/\\evil.example/settings/confirm-email?token=x',
  '/\t/evil.example/settings/confirm-email?token=x',
  'javascript:alert(1)',
  '',
  null,
])('never leaves the site: %p becomes "/"', (inputRedirect) => {
  const actual = safeRedirectPath(inputRedirect);

  expect(actual).toBe('/');
});
