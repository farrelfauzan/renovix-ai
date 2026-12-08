import type { ApiClient } from "@/lib/api/api-client";

type RecordedRequest = { readonly method: string; readonly path: string; readonly body: unknown };
type Answer = { readonly status: number; readonly body?: unknown };

/**
 * An ApiClient double for fire-and-assert specs: records every request's method, path and parsed JSON body, and answers
 * each with `respond`. `writes()` is every request but the GETs, in the order sent.
 */
export function createRecordingClient(respond: (request: RecordedRequest) => Answer) {
  const requests: RecordedRequest[] = [];
  const client: ApiClient = {
    request: async (path, init) => {
      const request = { method: init?.method ?? "GET", path, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) };
      requests.push(request);
      const answer = respond(request);
      return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body } as Response;
    },
  };
  const writes = () => requests.filter((request) => request.method !== "GET");
  const reads = (path: string) => requests.filter((request) => request.method === "GET" && request.path === path);
  return { client, requests, writes, reads };
}
