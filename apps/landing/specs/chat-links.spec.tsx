import React from 'react';
import { render, screen } from '@testing-library/react';
import Page from '../src/app/page';

// RNX-405 AC2: every sign-in and sign-up link points at NEXT_PUBLIC_CHAT_URL, and none renders "undefined". A build
// inlines the variable; under Jest the components read process.env, so the spec sets it.
const CHAT_URL = 'https://chat.example.test';

describe('Landing chat links (RNX-405)', () => {
  const originalChatUrl = process.env.NEXT_PUBLIC_CHAT_URL;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CHAT_URL = CHAT_URL;
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_CHAT_URL = originalChatUrl;
  });

  it('points the Get Started and Start Free buttons at the chat portal, and Sign In at its login page', () => {
    const expectedChatUrl = CHAT_URL;

    render(<Page />);

    const actualHrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '');
    const actualChatHrefs = actualHrefs.filter((href) => href.startsWith(expectedChatUrl));
    expect(actualChatHrefs).toContain(`${expectedChatUrl}/login`);
    expect(actualChatHrefs.filter((href) => href === expectedChatUrl).length).toBeGreaterThanOrEqual(3);
    expect(actualHrefs.filter((href) => href.includes('undefined'))).toEqual([]);
  });
});
