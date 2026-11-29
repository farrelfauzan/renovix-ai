//@ts-check

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { composePlugins, withNx } = require('@nx/next');

/**
 * Returns the origin the screens call the API at (RNX-382): NEXT_PUBLIC_API_URL as baked in at build time, or the
 * local default the API client falls back to. The CSP's `connect-src` allows exactly this origin.
 * @returns {string}
 */
function buildApiSource() {
  return new URL(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').origin;
}

/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  nx: {},

  // The Docker image runs the standalone server (apps/back-office/Dockerfile).
  output: 'standalone',

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data:",
              "font-src 'self'",
              `connect-src 'self' ${buildApiSource()}`,
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
        ],
      },
    ];
  },

  // RNX-315: the platform settings moved into a tab of /packages-and-credits. Redirected before any page renders, as chat
  // does (a redirect() inside a page races with the client session gate); the tab still needs settings:read.
  async redirects() {
    return [{ source: '/settings', destination: '/packages-and-credits?tab=platform-settings', permanent: false }];
  },

  poweredByHeader: false,
  compress: true,
  reactStrictMode: true,
};

module.exports = composePlugins(withNx)(nextConfig);
