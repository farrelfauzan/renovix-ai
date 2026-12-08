/// <reference types="jest" />
import { StrictMode, type ReactElement } from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ConfirmEmailPage from '@/app/settings/confirm-email/page';
import { ConfirmEmail } from './confirm-email';

// Better Auth's client is ESM-only; each of its calls the page makes is a mock that answers like Better Auth.
const mockAuthClient = { getSession: jest.fn(), verifyEmail: jest.fn() };
jest.mock('@/lib/auth-client', () => ({
  get authClient() {
    return mockAuthClient;
  },
}));
const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: mockReplace }) }));
const mockSetSessionAuth = jest.fn();
jest.mock('@/lib/stores', () => ({ useAuthStore: () => ({ setSessionAuth: mockSetSessionAuth }) }));

const TOKEN = 'rnx345.made-up.token';
const NEW_EMAIL = 'dewi@newmail.test';
const signedIn = { data: { user: { email: 'dewi@example.test' }, session: { id: 's1' } }, error: null };

beforeEach(() => {
  [mockAuthClient.getSession, mockAuthClient.verifyEmail, mockReplace, mockSetSessionAuth].forEach((mock) => mock.mockReset());
  mockAuthClient.getSession.mockResolvedValue(signedIn);
  mockAuthClient.verifyEmail.mockResolvedValue({ data: { status: true, user: { email: NEW_EMAIL, name: 'Dewi', image: null } }, error: null });
});
afterEach(cleanup);

const renderWithQueryClient = (ui: ReactElement) =>
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </StrictMode>,
  );
/** verify-email answering with Better Auth's refusal `code` (401, as the API answers it). */
const refuseWith = (code: string) => mockAuthClient.verifyEmail.mockResolvedValue({ data: null, error: { code, status: 401, statusText: 'Unauthorized' } });

it('AC3: signed in as the owner, the page sends verify-email once with the link\'s token, then shows the new email and links to Sign-in and security', async () => {
  const expectedRequest = { query: { token: TOKEN } };

  renderWithQueryClient(<ConfirmEmail token={TOKEN} />);

  const actualStatus = await screen.findByRole('status');
  expect(mockAuthClient.verifyEmail.mock.calls).toEqual([[expectedRequest]]);
  expect(actualStatus.textContent).toContain(NEW_EMAIL);
  expect(screen.getByRole('link', { name: 'Go to Sign-in and security' }).getAttribute('href')).toBe('/settings/sign-in-security');
  expect(mockSetSessionAuth).toHaveBeenCalledWith(NEW_EMAIL, 'Dewi', null);
  expect(mockReplace).not.toHaveBeenCalled();
});

it('AC3: the page route passes the token from the URL to the request', async () => {
  const inputSearchParams = Promise.resolve({ token: TOKEN });

  renderWithQueryClient(await ConfirmEmailPage({ searchParams: inputSearchParams }));

  await screen.findByRole('status');
  expect(mockAuthClient.verifyEmail).toHaveBeenCalledWith({ query: { token: TOKEN } });
});

it('AC4: signed in as another user, the refusal (INVALID_USER) is shown and nothing is stored', async () => {
  refuseWith('INVALID_USER');

  renderWithQueryClient(<ConfirmEmail token={TOKEN} />);

  const actualAlert = await screen.findByRole('alert');
  expect(actualAlert.textContent).toBe('This link is for another account. Sign in with the account that asked for the change, then open the link again.');
  expect(screen.getByRole('heading').textContent).toBe('Your email was not changed');
  expect(screen.queryByRole('status')).toBeNull();
  expect(mockSetSessionAuth).not.toHaveBeenCalled();
});

it.each([
  ['TOKEN_EXPIRED', 'The email change link has expired. Ask for a new one.'],
  ['INVALID_TOKEN', 'The email change link is not valid. Ask for a new one.'],
  ['USER_NOT_FOUND', 'The email change link is not valid. Ask for a new one.'],
])('AC5: a link refused with %s shows "%s" and nothing is stored', async (inputCode, expectedMessage) => {
  refuseWith(inputCode);

  renderWithQueryClient(<ConfirmEmail token={TOKEN} />);

  expect((await screen.findByRole('alert')).textContent).toBe(expectedMessage);
  expect(screen.queryByRole('status')).toBeNull();
  expect(mockSetSessionAuth).not.toHaveBeenCalled();
});

it('AC5: a link without a token shows the invalid-link error and sends nothing', async () => {
  renderWithQueryClient(<ConfirmEmail />);

  expect((await screen.findByRole('alert')).textContent).toBe('The email change link is not valid. Ask for a new one.');
  expect(mockAuthClient.getSession).not.toHaveBeenCalled();
  expect(mockAuthClient.verifyEmail).not.toHaveBeenCalled();
});

it('AC2: a session cookie without a live session never sends the token, and goes to /login with this page as the redirect', async () => {
  mockAuthClient.getSession.mockResolvedValue({ data: null, error: null });
  const expectedRedirect = '/settings/confirm-email?token=rnx345.made-up.token';

  renderWithQueryClient(<ConfirmEmail token={TOKEN} />);

  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  const actualLocation = new URL(mockReplace.mock.calls[0][0], 'http://localhost');
  expect(actualLocation.pathname).toBe('/login');
  expect(actualLocation.searchParams.get('redirect')).toBe(expectedRedirect);
  expect(mockAuthClient.verifyEmail).not.toHaveBeenCalled();
});
