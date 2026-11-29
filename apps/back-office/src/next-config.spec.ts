/** @jest-environment node */
/// <reference types="jest" />
// eslint-disable-next-line @typescript-eslint/no-require-imports
const loadConfig = require('../next.config.js') as (phase: string, context: { defaultConfig: object }) => Promise<{ redirects: () => Promise<object[]>; headers: () => Promise<{ headers: { key: string; value: string }[] }[]> }>;

it('redirects /settings to the Platform settings tab of /packages-and-credits before any page renders (RNX-315 AC4)', async () => {
  const config = await loadConfig('phase-production-build', { defaultConfig: {} });
  expect(await config.redirects()).toEqual([{ source: '/settings', destination: '/packages-and-credits?tab=platform-settings', permanent: false }]);
});

// RNX-382: the CSP's connect-src holds the API origin from NEXT_PUBLIC_API_URL, not a fixed list.
describe('back-office CSP connect-src (RNX-382)', () => {
  async function readConnectSources(env: Record<string, string>): Promise<string[]> {
    jest.replaceProperty(process, 'env', env as NodeJS.ProcessEnv);
    const config = await loadConfig('phase-production-build', { defaultConfig: {} });
    const policy = (await config.headers()).flatMap((rule) => rule.headers).find((header) => header.key === 'Content-Security-Policy');
    const directive = policy?.value.split('; ').find((part) => part.startsWith('connect-src '));
    return directive?.split(' ').slice(1) ?? [];
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('allows the API address from NEXT_PUBLIC_API_URL, and not the fixed production host (AC1)', async () => {
    const actualSources = await readConnectSources({ NEXT_PUBLIC_API_URL: 'https://staging-api.example.test' });
    expect(actualSources).toEqual(["'self'", 'https://staging-api.example.test']);
  });

  it('allows only the local API when NEXT_PUBLIC_API_URL is unset (AC3)', async () => {
    const actualSources = await readConnectSources({});
    expect(actualSources).toEqual(["'self'", 'http://localhost:3000']);
  });

  it('allows the origin only when NEXT_PUBLIC_API_URL carries a path', async () => {
    const actualSources = await readConnectSources({ NEXT_PUBLIC_API_URL: 'https://staging-api.example.test/api/v1' });
    expect(actualSources).toEqual(["'self'", 'https://staging-api.example.test']);
  });
});
