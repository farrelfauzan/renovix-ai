import { createApiClient } from "@/lib/api/create-api-client";
import { createProvidersApi } from "./providers-api";

/** Where the API runs when NEXT_PUBLIC_API_URL is not set (local development, `apps/api` on port 3000). */
const LOCAL_API_URL = "http://localhost:3000";

/** The provider, model and price diff routes on the API this build points at (RNX-433). */
export const defaultProvidersApi = createProvidersApi(createApiClient({ baseUrl: process.env.NEXT_PUBLIC_API_URL ?? LOCAL_API_URL }));
