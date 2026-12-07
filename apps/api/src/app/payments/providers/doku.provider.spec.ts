import { createHash, createHmac } from "node:crypto";
import { Logger } from "@nestjs/common";
import { dokuFixtures as fx } from "../../../../test/doku-fixtures";
import { ScriptedDokuTransport } from "../../../../test/scripted-doku-transport";
import { signDokuNotification } from "../../../../test/sign-doku-notification";
import type { DokuRequest } from "../types/doku-request";
import { DokuProvider } from "./doku.provider";

// RNX-401: the DOKU adapter over a scripted transport (no network, a made-up secret). Signatures are recomputed here
// with node:crypto by DOKU's documented algorithm, independently of the adapter's own signing code.
const ORDER_ID = "6f1c2d3e-4a5b-4c6d-8e7f-001122334455";
const MINUTE = 60_000;
const STATUS = "/orders/v1/status/";

/** The documented non-SNAP signature of a recorded request, computed here (not by the adapter's code). */
function recomputeSignature(call: DokuRequest): string {
  const lines = [`Client-Id:${fx.config.clientId}`, `Request-Id:${call.requestId}`, `Request-Timestamp:${call.requestTimestamp}`, `Request-Target:${call.path}`];
  if (call.body !== null) lines.push(`Digest:${createHash("sha256").update(call.body).digest("base64")}`);
  return `HMACSHA256=${createHmac("sha256", fx.config.secretKey).update(lines.join("\n")).digest("base64")}`;
}

describe("DokuProvider (RNX-401)", () => {
  const transport = new ScriptedDokuTransport();
  const provider = new DokuProvider({ config: fx.config, transport });

  beforeEach(() => transport.reset());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe("createCharge", () => {
    it("AC1: one signed Checkout request with the configured methods, our order id, the expiry in minutes and the return URL; payment.url is the payment code", async () => {
      const inputExpiresAt = new Date(Date.now() + 15 * MINUTE);

      const actual = await provider.createCharge({ orderId: ORDER_ID, amountRupiah: 10_000, expiresAt: inputExpiresAt, description: "Renovix AI Pack" });

      expect(transport.calls).toHaveLength(1);
      const [call] = transport.calls;
      expect(call).toMatchObject({ method: "POST", path: "/checkout/v1/payment", clientId: fx.config.clientId, requestId: ORDER_ID, timeoutMs: 10_000 });
      expect(JSON.parse(call.body as string)).toEqual({
        order: { invoice_number: ORDER_ID, amount: "10000", callback_url: `https://chat.renovix.id/billing/return/${ORDER_ID}`, auto_redirect: true },
        payment: { payment_due_date: 15, payment_method_types: fx.config.paymentMethodTypes },
      });
      expect(call.requestTimestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(call.digest).toBe(createHash("sha256").update(call.body as string).digest("base64"));
      expect(call.signature).toBe(recomputeSignature(call));
      expect(actual).toEqual({ providerRef: ORDER_ID, paymentCode: "https://sandbox.doku.test/checkout/token-1", expiresAt: inputExpiresAt });
    });

    it.each([
      ["below the minimum (Rp9.999)", 9_999],
      ["above the maximum (Rp10.000.001)", 10_000_001],
    ])("AC2: an amount %s is refused before any DOKU call", async (_case, amountRupiah) => {
      await expect(provider.createCharge({ orderId: ORDER_ID, amountRupiah, expiresAt: new Date(Date.now() + 15 * MINUTE), description: "x" })).rejects.toThrow("outside Rp10000 to Rp10000000");

      expect(transport.calls).toHaveLength(0);
    });

    it("AC2 control: the limits are Rp10.000 and Rp10.000.000, and both edges are sent", async () => {
      await provider.createCharge({ orderId: "a", amountRupiah: 10_000, expiresAt: new Date(Date.now() + MINUTE), description: "x" });
      await provider.createCharge({ orderId: "b", amountRupiah: 10_000_000, expiresAt: new Date(Date.now() + MINUTE), description: "x" });

      expect([provider.minAmountRupiah, provider.maxAmountRupiah]).toEqual([10_000, 10_000_000]);
      expect(transport.calls).toHaveLength(2);
    });

    it.each([
      ["an HTTP 400", { status: 400, body: { error_messages: ["invalid"] } }],
      ["a 200 without payment.url", { status: 200, body: { response: { payment: {} } } }],
      ["a payment URL that is not https", { status: 200, body: { response: { payment: { url: "http://sandbox.doku.test/x" } } } }],
    ])("throws on %s, naming only the path and the HTTP status", async (_case, answer) => {
      transport.answerNext("/checkout/v1/payment", answer);

      const actual = provider.createCharge({ orderId: ORDER_ID, amountRupiah: 10_000, expiresAt: new Date(Date.now() + MINUTE), description: "x" });

      await expect(actual).rejects.toThrow(`DOKU /checkout/v1/payment: unexpected answer (HTTP ${answer.status})`);
    });

    it("a failed call is rethrown with the path and the error's class only, not its message", async () => {
      transport.answerNext("/checkout/v1/payment", new TypeError(`fetch failed ${fx.config.secretKey}`));

      const actual = provider.createCharge({ orderId: ORDER_ID, amountRupiah: 10_000, expiresAt: new Date(Date.now() + MINUTE), description: "x" });

      await expect(actual).rejects.toThrow("DOKU POST /checkout/v1/payment: the request failed (TypeError)");
      await expect(actual).rejects.not.toThrow(fx.config.secretKey);
    });
  });

  describe("getStatus", () => {
    it.each([
      ["SUCCESS, order ORDER_GENERATED", "SUCCESS", "ORDER_GENERATED", "paid"],
      ["SUCCESS, order ORDER_EXPIRED", "SUCCESS", "ORDER_EXPIRED", "paid"],
      ["SUCCESS, order CANCELLED", "SUCCESS", "CANCELLED", "paid"],
      ["EXPIRED, order ORDER_EXPIRED", "EXPIRED", "ORDER_EXPIRED", "expired"],
      ["EXPIRED, order ORDER_GENERATED", "EXPIRED", "ORDER_GENERATED", "expired"],
      ["FAILED, order ORDER_GENERATED", "FAILED", "ORDER_GENERATED", "cancelled"],
      ["PENDING, order ORDER_EXPIRED", "PENDING", "ORDER_EXPIRED", "pending"],
      ["no transaction, order CANCELLED", null, "CANCELLED", "cancelled"],
      ["no transaction, order ORDER_GENERATED", null, "ORDER_GENERATED", "pending"],
      ["REFUNDED (not mapped)", "REFUNDED", "ORDER_GENERATED", "unknown"],
    ])("AC5: %s (transaction %s, order %s): %s", async (_case, transactionStatus, orderStatus, expectedState) => {
      transport.setStatus(ORDER_ID, transactionStatus, 10_000, orderStatus);

      const actual = await provider.getStatus(ORDER_ID);

      expect(actual).toEqual({ state: expectedState, amountRupiah: 10_000, paidAt: null });
    });

    it("AC5: the amount is read as a number (status) and as a string (create); transaction.date is never used as paidAt", async () => {
      transport.answerNext(STATUS, { status: 200, body: { order: { amount: "10000.00", status: "ORDER_GENERATED" }, transaction: { status: "SUCCESS", date: "2026-06-19T03:15:26Z" } } });

      expect(await provider.getStatus(ORDER_ID)).toEqual({ state: "paid", amountRupiah: 10_000, paidAt: null });
    });

    it("one signed GET to /orders/v1/status/<invoice> with no body and no Digest, within the given timeout", async () => {
      await provider.getStatus(ORDER_ID, { timeoutMs: 5_000 });

      const [call] = transport.callsTo(STATUS);
      expect(call).toMatchObject({ method: "GET", path: `${STATUS}${ORDER_ID}`, body: null, digest: null, timeoutMs: 5_000 });
      expect(call.requestId).not.toBe(ORDER_ID);
      expect(call.signature).toBe(recomputeSignature(call));
    });

    it.each([
      ["a paid answer without an amount", { status: 200, body: { order: { status: "ORDER_GENERATED" }, transaction: { status: "SUCCESS" } } }],
      ["a body it cannot read", { status: 200, body: { order: "nope" } }],
    ])("unknown for %s", async (_case, answer) => {
      transport.answerNext(STATUS, answer);

      expect(await provider.getStatus(ORDER_ID)).toEqual({ state: "unknown", amountRupiah: null, paidAt: null });
    });

    it("throws on a non-2xx answer", async () => {
      transport.answerNext(STATUS, { status: 404, body: {} });

      await expect(provider.getStatus(ORDER_ID)).rejects.toThrow("DOKU /orders/v1/status/: unexpected answer (HTTP 404)");
    });

    it("waits 60 s before the first status check (the settlement path reads firstStatusCheckAfterMs)", () => {
      expect(provider.firstStatusCheckAfterMs).toBe(60_000);
    });
  });

  describe("cancel", () => {
    it("POSTs /checkout/v3/cancellations naming the invoice and the create call's Request-Id (both our order id), signed", async () => {
      await provider.cancel(ORDER_ID);

      const [call] = transport.callsTo("/checkout/v3/cancellations");
      expect(JSON.parse(call.body as string)).toEqual({ order: { invoice_number: ORDER_ID }, payment: { original_request_id: ORDER_ID }, note: "Renovix AI order not used" });
      expect(call.signature).toBe(recomputeSignature(call));
    });

    it("a refusal is a no-op: it resolves and logs only the HTTP status", async () => {
      const mockWarn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      transport.answerNext("/checkout/v3/cancellations", { status: 400, body: { error_messages: ["order already paid"] } });

      await expect(provider.cancel(ORDER_ID)).resolves.toBeUndefined();

      expect(mockWarn).toHaveBeenCalledWith("DOKU /checkout/v3/cancellations: refused (HTTP 400); the order relies on its expiry and the status check");
    });
  });

  describe("verifyWebhook", () => {
    const raw = fx.notification.rawBody;
    const verify = (body: string | Buffer, headers: Record<string, string | string[] | undefined>) => provider.verifyWebhook({ rawBody: Buffer.isBuffer(body) ? body : Buffer.from(body), headers });

    it("AC3: DOKU's documented sample notification (its exact body and header values, at its timestamp) signed with the test secret verifies: invoice, SUCCESS as paid, amount", async () => {
      jest.useFakeTimers({ now: new Date(fx.notification.headers.requestTimestamp) });
      const headers = signDokuNotification(raw, { requestTimestamp: fx.notification.headers.requestTimestamp });

      const actual = await verify(raw, headers);

      expect(headers).toMatchObject({ "client-id": fx.notification.headers.clientId, "request-id": fx.notification.headers.requestId });
      expect(actual).toEqual({ isVerified: true, providerRef: "INV-1781838439", reportedState: "paid", reportedAmountRupiah: 102 });
    });

    it("AC3: the same sample with one body byte changed is rejected", async () => {
      const headers = signDokuNotification(raw);
      const tampered = Buffer.from(raw);
      tampered[tampered.indexOf("102")] = "9".charCodeAt(0);

      expect(await verify(raw, headers)).toMatchObject({ isVerified: true });
      expect(await verify(tampered, headers)).toEqual({ isVerified: false });
    });

    it("the published sample Signature does not verify under the test secret (DOKU does not publish its sample key)", async () => {
      jest.useFakeTimers({ now: new Date(fx.notification.headers.requestTimestamp) });
      const headers = { ...signDokuNotification(raw, { requestTimestamp: fx.notification.headers.requestTimestamp }), signature: fx.notification.headers.publishedSignature };

      expect(await verify(raw, headers)).toEqual({ isVerified: false });
    });

    it.each(["client-id", "request-id", "request-timestamp", "signature"])("a notification without the %s header is rejected", async (name) => {
      const headers: Record<string, string | undefined> = { ...signDokuNotification(raw), [name]: undefined };

      expect(await verify(raw, headers)).toEqual({ isVerified: false });
    });

    it("a repeated header (two values) is rejected", async () => {
      const headers = signDokuNotification(raw);

      expect(await verify(raw, { ...headers, signature: [headers.signature, headers.signature] })).toEqual({ isVerified: false });
    });

    it.each([
      ["11 minutes old", -11 * MINUTE, false],
      ["11 minutes ahead", 11 * MINUTE, false],
      ["9 minutes old", -9 * MINUTE, true],
      ["9 minutes ahead", 9 * MINUTE, true],
    ])("a timestamp %s: verified %s (window ±10 min)", async (_case, offsetMs, expected) => {
      const requestTimestamp = new Date(Date.now() + offsetMs).toISOString().replace(/\.\d{3}Z$/, "Z");

      const actual = await verify(raw, signDokuNotification(raw, { requestTimestamp }));

      expect(actual.isVerified).toBe(expected);
    });

    it.each([
      ["another secret", { secretKey: "another-test-secret-not-real" }],
      ["another client id", { clientId: "MCH-0002-00000000000000" }],
      ["another request target", { target: "/webhooks/payments" }],
      ["a timestamp that is not ISO 8601 UTC", { requestTimestamp: "11/08/2020 08:45:42" }],
    ])("signed with %s: rejected", async (_case, values) => {
      expect(await verify(raw, signDokuNotification(raw, values))).toEqual({ isVerified: false });
    });

    it("the signed Request-Target is the configured notification path (DOKU_NOTIFICATION_PATH), so AC 9 can change it without code", async () => {
      const other = new DokuProvider({ config: { ...fx.config, notificationPath: "/webhooks/payments" }, transport });
      const headers = signDokuNotification(raw, { target: "/webhooks/payments" });

      expect(await other.verifyWebhook({ rawBody: Buffer.from(raw), headers })).toMatchObject({ isVerified: true });
      expect(await verify(raw, headers)).toEqual({ isVerified: false });
    });

    it("a validly signed body without an invoice number is not verified, and the log line names no value", async () => {
      const mockWarn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const body = JSON.stringify({ transaction: { status: "SUCCESS" } });

      expect(await verify(body, signDokuNotification(body))).toEqual({ isVerified: false });
      expect(mockWarn).toHaveBeenCalledWith("DOKU notification: the signature is valid but the body is not the expected shape (not recorded)");
    });

    it("a notification with FAILED reports cancelled; without a transaction, unknown", async () => {
      const failed = raw.replace('"status": "SUCCESS"', '"status": "FAILED"');
      const none = JSON.stringify({ order: { invoice_number: ORDER_ID, amount: "10000" } });

      expect(await verify(failed, signDokuNotification(failed))).toMatchObject({ reportedState: "cancelled" });
      expect(await verify(none, signDokuNotification(none))).toEqual({ isVerified: true, providerRef: ORDER_ID, reportedState: "unknown", reportedAmountRupiah: 10_000 });
    });
  });
});
