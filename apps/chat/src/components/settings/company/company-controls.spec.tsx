/// <reference types="jest" />
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';
import type { CompanyView } from '@/lib/company-types';
import { CompanyControls } from './company-controls';

// RNX-56: the company card fires the right request for each control and is hidden for anyone who is neither the owner
// nor the second admin. Requests are recorded at the axios adapter; nothing leaves the test.
jest.mock('@/lib/stores', () => ({
  useHydrated: () => true,
  useAuthStore: () => ({ isLoggedIn: () => true }),
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
// The Radix select does not open in jsdom: each option is a button that chooses it, inside its field.
jest.mock('@performa-ai/ui/components/select', () => {
  const React = require('react');
  const SelectContext = React.createContext({ value: '', onValueChange: (_value: string) => undefined });
  return {
    Select: ({ value, onValueChange, children }: any) => React.createElement(SelectContext.Provider, { value: { value, onValueChange } }, children),
    SelectTrigger: ({ children, id }: any) => React.createElement('div', { id }, children),
    SelectValue: () => null,
    SelectContent: ({ children }: any) => React.createElement('div', null, children),
    SelectItem: ({ value, children }: any) => {
      const select = React.useContext(SelectContext);
      return React.createElement('button', { type: 'button', role: 'option', 'aria-selected': select.value === value, onClick: () => select.onValueChange(value) }, children);
    },
  };
});

const OWNER = { id: '11111111-1111-4111-8111-111111111111', name: 'Dewi Anggraini', email: 'dewi@example.test' };
const RUDI = { id: '22222222-2222-4222-8222-222222222222', name: 'Rudi Prasetyo', email: 'rudi@example.test' };
const SARI = { id: '33333333-3333-4333-8333-333333333333', name: null, email: 'sari@example.test' };
const OWNER_RIGHTS = { viewUsage: true, topUp: true, transfer: true, manageSecondAdmin: true };
const SECOND_ADMIN_RIGHTS = { viewUsage: false, topUp: true, transfer: true, manageSecondAdmin: false };

type Request = { method: string; url: string; data: unknown };
let requests: Request[];
let company: CompanyView | null;

const reply = (config: any, data: unknown) => Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config });

const renderCard = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CompanyControls /></QueryClientProvider>);
};
const writes = () => requests.filter((r) => r.method !== 'get');
const chooseIn = (fieldId: string, optionName: RegExp) => {
  const field = document.getElementById(fieldId)?.parentElement as HTMLElement;
  fireEvent.click(within(field).getByRole('option', { name: optionName }));
};

beforeEach(() => {
  jest.clearAllMocks();
  requests = [];
  company = { id: 'c1', rights: OWNER_RIGHTS, owner: OWNER, secondAdmin: null, members: [RUDI, SARI] };
  apiClient.defaults.adapter = (config: any) => {
    const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    requests.push({ method: config.method, url: config.url, data: body });
    if (config.method === 'get' && config.url === '/companies/me') return reply(config, { company });
    return reply(config, undefined);
  };
});
afterEach(cleanup);

it('is hidden for someone who is neither the owner nor the second admin (GET /companies/me answers null)', async () => {
  company = null;

  const { container } = renderCard();

  await waitFor(() => expect(requests).toEqual([{ method: 'get', url: '/companies/me', data: undefined }]));
  expect(container.innerHTML).toBe('');
});

it('the owner adds a second admin: PUT /companies/me/second-admin with the chosen member', async () => {
  renderCard();
  await screen.findByText('Dewi Anggraini');

  chooseIn('company-second-admin', /Rudi Prasetyo/);
  fireEvent.click(screen.getByRole('button', { name: 'Add second admin' }));

  await waitFor(() => expect(writes()).toEqual([{ method: 'put', url: '/companies/me/second-admin', data: { userId: RUDI.id } }]));
});

it('the owner removes the second admin: DELETE /companies/me/second-admin', async () => {
  company = { ...(company as CompanyView), secondAdmin: RUDI };
  renderCard();
  await screen.findByText('Rudi Prasetyo');

  expect(screen.queryByRole('button', { name: 'Add second admin' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

  await waitFor(() => expect(writes()).toEqual([{ method: 'delete', url: '/companies/me/second-admin', data: undefined }]));
});

it('transfer: nothing is sent until the dialog is confirmed; cancel sends nothing; confirm sends POST /companies/me/transfer', async () => {
  renderCard();
  await screen.findByText('Dewi Anggraini');
  chooseIn('company-new-owner', /sari@example\.test/);

  fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(within(dialog).getByText('Transfer ownership to sari@example.test?')).toBeTruthy();
  expect(within(dialog).getByText(/The current owner's own account goes back to their personal plan, or Free\./)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(writes()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Transfer ownership' }));

  await waitFor(() => expect(writes()).toEqual([{ method: 'post', url: '/companies/me/transfer', data: { toUserId: SARI.id } }]));
});

it('the second admin sees the transfer but cannot add or remove a second admin', async () => {
  company = { id: 'c1', rights: SECOND_ADMIN_RIGHTS, owner: OWNER, secondAdmin: RUDI, members: [RUDI, SARI] };

  renderCard();

  await screen.findByText('Rudi Prasetyo');
  expect(screen.getByRole('button', { name: 'Transfer ownership' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add second admin' })).toBeNull();
});
