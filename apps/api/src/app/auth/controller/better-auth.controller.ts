import { Controller, All, Req, Res, VERSION_NEUTRAL } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { auth } from "../../../lib/auth";
import { Access } from "../../../common/decorators/access.decorator";
import { resolveApiPublicUrl } from "../../../common/utils/resolve-api-public-url";

/**
 * Forwards all /api/auth/better/* requests to Better Auth handler.
 * Version-neutral so it lives outside the /api/v1/ prefix.
 */
@Controller({ path: "auth/better", version: VERSION_NEUTRAL })
export class BetterAuthController {
  @All("*")
  @Access({ public: true, reason: "better-auth's own endpoints (sign-in, OAuth callbacks, session); better-auth checks the session itself" })
  async handleAuth(@Req() req: FastifyRequest, @Res() res: FastifyReply) {
    // RNX-445: the canonical URL comes from API_PUBLIC_URL only, never from the Host header
    const path = req.url; // e.g. /api/auth/better/callback/google?code=...
    const url = `${resolveApiPublicUrl()}${path}`;

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value) {
        headers.set(
          key,
          Array.isArray(value) ? value.join(", ") : String(value),
        );
      }
    }

    const webRequest = new Request(url, {
      method: req.method,
      headers,
      body:
        req.method !== "GET" && req.method !== "HEAD"
          ? JSON.stringify(req.body)
          : undefined,
    });

    const response = await auth.handler(webRequest);

    // Convert Web Response back to Fastify response
    res.status(response.status);

    // Handle Set-Cookie headers separately — forEach merges them into a
    // single comma-separated value which browsers cannot parse correctly.
    const setCookieHeaders = response.headers.getSetCookie();
    if (setCookieHeaders.length > 0) {
      res.header("set-cookie", setCookieHeaders);
    }
    response.headers.forEach((value: string, key: string) => {
      if (key.toLowerCase() !== "set-cookie") {
        res.header(key, value);
      }
    });

    const body = await response.text();
    res.send(body);
  }
}
