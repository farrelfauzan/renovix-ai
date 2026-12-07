//@ts-check

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { composePlugins, withNx } = require('@nx/next');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PHASE_DEVELOPMENT_SERVER, PHASE_TEST } = require('next/constants');

/** The chat portal on `nx dev`, so the sign-in and sign-up links work locally without the variable. */
const DEV_CHAT_URL = 'http://localhost:4300';
/** The phases that may fall back to it: the dev server and Jest (next/jest loads this file too). Never a build. */
const LOCAL_PHASES = [PHASE_DEVELOPMENT_SERVER, PHASE_TEST];


/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  nx: {},
  // A static export for S3 + CloudFront (D533): no Node server. The security headers that next.config.js used to
  // set are now the CloudFront response-headers policy's job (RNX-412); docs/landing-static-export.md lists them.
  output: 'export',

  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cdn.renovix.id',
      },
    ],
  },

  poweredByHeader: false,
  compress: true,
  reactStrictMode: true,
};

const plugins = [
  // Add more Next.js plugins to this list if needed.
  withNx,
];

/**
 * The sign-in and sign-up links point at NEXT_PUBLIC_CHAT_URL, inlined at build time. Only `nx dev` and Jest fall
 * back to the local chat portal; a build without the variable fails in the root layout (src/lib/assert-chat-url.ts),
 * not here, because Nx loads this file with the build phase to read its project graph.
 */
module.exports = async (phase, context) => {
  const chatUrl = process.env.NEXT_PUBLIC_CHAT_URL || (LOCAL_PHASES.includes(phase) ? DEV_CHAT_URL : '');
  const config = chatUrl ? { ...nextConfig, env: { NEXT_PUBLIC_CHAT_URL: chatUrl } } : nextConfig;
  return composePlugins(...plugins)(config)(phase, context);
};
