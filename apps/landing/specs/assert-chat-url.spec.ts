import { assertChatUrl } from '../src/lib/assert-chat-url';

// RNX-405 AC3: the build fails with a message naming the variable when NEXT_PUBLIC_CHAT_URL is missing.
describe('assertChatUrl (RNX-405)', () => {
  const originalChatUrl = process.env.NEXT_PUBLIC_CHAT_URL;
  afterEach(() => {
    process.env.NEXT_PUBLIC_CHAT_URL = originalChatUrl;
  });

  it.each([['unset', undefined], ['empty', '']])('throws, naming the variable, when it is %s', (_case, inputChatUrl) => {
    if (inputChatUrl === undefined) delete process.env.NEXT_PUBLIC_CHAT_URL;
    else process.env.NEXT_PUBLIC_CHAT_URL = inputChatUrl;

    expect(() => assertChatUrl()).toThrow('NEXT_PUBLIC_CHAT_URL is not set');
  });

  it('passes when it is set', () => {
    process.env.NEXT_PUBLIC_CHAT_URL = 'https://chat.example.test';

    expect(() => assertChatUrl()).not.toThrow();
  });
});
