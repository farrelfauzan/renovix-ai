/// <reference types="jest" />
import { render, screen, cleanup } from '@testing-library/react';
import { AgentDeploymentsTab } from './agent-deployments-tab';

// RNX-430 AC4: the WhatsApp deployment option is shown only while GET /entitlements/me says WhatsApp is on.
let mockEntitlements: { data?: { whatsappEnabled: boolean } } = {};
jest.mock('@/hooks/use-my-entitlements', () => ({ useMyEntitlements: () => mockEntitlements }));

const inputAgent = { channels: [] };

afterEach(cleanup);

it('WhatsApp off: no WhatsApp option, web and api still offered', () => {
  mockEntitlements = { data: { whatsappEnabled: false } };
  render(<AgentDeploymentsTab agent={inputAgent} />);
  expect(screen.queryByRole('button', { name: /whatsapp/i })).toBeNull();
  expect(screen.getByRole('button', { name: 'web' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'api' })).toBeTruthy();
});

it('entitlements not loaded yet: no WhatsApp option', () => {
  mockEntitlements = { data: undefined };
  render(<AgentDeploymentsTab agent={inputAgent} />);
  expect(screen.queryByRole('button', { name: /whatsapp/i })).toBeNull();
});

it('control: WhatsApp on: the WhatsApp option is shown', () => {
  mockEntitlements = { data: { whatsappEnabled: true } };
  render(<AgentDeploymentsTab agent={inputAgent} />);
  expect(screen.getByRole('button', { name: 'whatsapp' })).toBeTruthy();
});
