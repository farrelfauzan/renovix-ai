# Landing: static export and its CloudFront headers

The landing page is a Next.js static export (`output: 'export'`, RNX-405). It is served from S3 behind CloudFront (D533), and no Node server runs it.

## Build

`NEXT_PUBLIC_CHAT_URL` is required at build time. It is the chat portal's URL, inlined into the sign-in link (`<url>/login`) and the Get Started and Start Free buttons (`<url>`). A build without it fails with an error that names the variable: the root layout checks it while the pages are prerendered (`src/lib/assert-chat-url.ts`). `next.config.js` can't throw there, because Nx loads that file to build its project graph. Only `nx dev` and Jest fall back to `http://localhost:4300`.

- Locally: `cd apps/landing && NEXT_PUBLIC_CHAT_URL=https://chat.renovix.id npx next build` writes the site to `apps/landing/out/`.
- With Docker: `docker build -f apps/landing/Dockerfile --build-arg NEXT_PUBLIC_CHAT_URL=https://chat.renovix.id --output type=local,dest=out .` writes the same files to `./out`. The image's last stage is `scratch` and holds only the exported files; nothing in it runs.

Uploading `out/` to S3 is RNX-414.

## Headers the CloudFront response-headers policy must set (RNX-412)

A static export serves no `headers()` from `next.config.js`, so these headers moved to CloudFront. They are copied unchanged from the `headers()` block that `apps/landing/next.config.js` had before RNX-405, and apply to every path (`/(.*)`).

| Header | Value |
|---|---|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `X-XSS-Protection` | `1; mode=block` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://cdn.renovix.id; font-src 'self'; connect-src 'self' https://api.renovix.id; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains; preload` |

Notes for the policy:

- The old config also set `poweredByHeader: false`. S3 and CloudFront add no `X-Powered-By` header, so nothing is needed for it.
- Response compression (`compress: true` before) is a CloudFront cache-behaviour setting ("Compress objects automatically"), not a header.
