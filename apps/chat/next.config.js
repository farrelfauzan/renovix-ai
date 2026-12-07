//@ts-check

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { composePlugins, withNx } = require('@nx/next');

/**
 * Returns the `img-src` entry for the AWS dev bucket (RNX-353), or '' when it must not be there: in a
 * production build, or when S3_BUCKET or S3_REGION is not set. Local presigned image URLs point at this host.
 * @returns {string}
 */
function buildDevBucketSource() {
  const { NODE_ENV, S3_BUCKET, S3_REGION } = process.env;
  if (NODE_ENV === 'production' || !S3_BUCKET || !S3_REGION) return '';
  return ` https://${S3_BUCKET}.s3.${S3_REGION}.amazonaws.com`;
}

/**
 * Returns the `connect-src` entries for the API (RNX-382): the origin of NEXT_PUBLIC_API_URL as baked in at build
 * time (or the local default the API client falls back to) and its websocket form (https to wss, http to ws).
 * @returns {string}
 */
function buildApiSources() {
  const apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').origin;
  return `${apiOrigin} ${apiOrigin.replace(/^http/, 'ws')}`;
}

/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  nx: {},

  output: 'standalone',

  // @performa-ai/ui (libs/ui) ships TypeScript source, not built files.
  transpilePackages: ['@performa-ai/ui'],

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              `img-src 'self' data: https://cdn.renovix.id https://lh3.googleusercontent.com https://avatars.githubusercontent.com https://www.gstatic.com https://github.com https://a.slack-edge.com https://www.notion.so https://linear.app https://brave.com https://d3s3b8zw1epdnj.cloudfront.net${buildDevBucketSource()}`,
              "font-src 'self'",
              `connect-src 'self' ${buildApiSources()}`,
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
      // RNX-345: the email-change confirm page carries the mail's token in its URL; no request it makes sends a
      // Referer. Listed after the catch-all, so its Referrer-Policy wins on this route only.
      {
        source: '/settings/confirm-email',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },

  // RNX-303/307: /settings, /profile and /top-up are redirected before any page renders. A redirect() in app/settings/page.tsx re-fired while
  // ProfileGate swapped the route tree for its spinner, which made Next's Router render a different hook count (React #310).
  async redirects() {
    return [
      { source: '/settings', destination: '/settings/general', permanent: false },
      { source: '/profile', destination: '/settings/general', permanent: false },
      { source: '/top-up', destination: '/settings/billing', permanent: false },
    ];
  },

  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'cdn.renovix.id',
      },
    ],
  },

  // RNX-345: `next dev` logs every request URL; the email-change confirm page, and /login with it as the redirect,
  // carry the mail's token in theirs. Production servers log no request URL.
  logging: { incomingRequests: { ignore: [/confirm-email/] } },

  poweredByHeader: false,
  compress: true,
  reactStrictMode: true,
};

const plugins = [
  // Add more Next.js plugins to this list if needed.
  withNx,
];

module.exports = composePlugins(...plugins)(nextConfig);

