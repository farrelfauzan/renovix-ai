import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { BILLING_RETURN_PATH } from "../config/billing-return-path";
import { DOKU_API } from "../config/doku-api";
import { DOKU_CANCELLED_ORDER_STATUS } from "../config/doku-cancelled-order-status";
import { DOKU_FIRST_STATUS_CHECK_AFTER_MS } from "../config/doku-first-status-check-after-ms";
import { DOKU_LIMITS } from "../config/doku-limits";
import { DOKU_NOTIFICATION_HEADER_NAMES } from "../config/doku-notification-header-names";
import { DOKU_NOTIFICATION_MAX_AGE_MS } from "../config/doku-notification-max-age-ms";
import { DOKU_TRANSACTION_STATES } from "../config/doku-transaction-states";
import { DokuCheckoutResponseDto } from "../dto/doku-checkout-response.dto";
import { DokuNotificationBodyDto } from "../dto/doku-notification-body.dto";
import { DokuStatusResponseDto } from "../dto/doku-status-response.dto";
import type { ChargeRequest } from "../types/charge-request";
import type { CreatedCharge } from "../types/created-charge";
import type { DokuCall } from "../types/doku-call";
import type { DokuConfig } from "../types/doku-config";
import type { DokuNotificationHeaders } from "../types/doku-notification-headers";
import type { DokuProviderOptions } from "../types/doku-provider-options";
import type { DokuResponse } from "../types/doku-response";
import type { DokuTransport } from "../types/doku-transport";
import type { PaymentProvider } from "../types/payment-provider";
import type { ProviderPaymentState } from "../types/provider-payment-state";
import type { ProviderPaymentStatus } from "../types/provider-payment-status";
import type { StatusCheckOptions } from "../types/status-check-options";
import type { WebhookRequest } from "../types/webhook-request";
import type { WebhookVerification } from "../types/webhook-verification";
import { buildDokuDigest } from "../utils/build-doku-digest";
import { buildDokuSignature } from "../utils/build-doku-signature";
import { errorNameOf } from "../utils/error-name-of";
import { isSameSignature } from "../utils/is-same-signature";
import { readDokuNotificationId } from "../utils/read-doku-notification-id";
import { toDokuTimestamp } from "../utils/to-doku-timestamp";

const NOT_VERIFIED: WebhookVerification = { isVerified: false };
const UNKNOWN_STATUS: ProviderPaymentStatus = { state: "unknown", amountRupiah: null, paidAt: null };
const MINUTE_MS = 60_000;
const DOKU_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * The DOKU Checkout adapter (RNX-401, docs/payments.md): a hosted payment page per order (POST /checkout/v1/payment,
 * `payment.url` is the payment code) offering the configured methods, with our order id as the invoice number (and as
 * the create call's Request-Id, so a cancel can name it) and the buyer's return to `<return base>/billing/return/<id>`.
 * Every call is signed with the non-SNAP HMACSHA256 headers. The status (GET /orders/v1/status/{invoice}) is decided by
 * `transaction.status` only; `order.status` is read only to see a cancel with no transaction, and `transaction.date`
 * never. DOKU asks for 60 s before the first status check (`firstStatusCheckAfterMs`). Notifications are verified on
 * the raw body by DOKU's documented signature, with a ±10 min timestamp window. Never logs the secret, a signature,
 * a notification id or the payment URL; a failed call throws an error naming only the path, the HTTP status or the
 * error's class.
 */
export class DokuProvider implements PaymentProvider {
  readonly name = "doku";
  readonly minAmountRupiah = DOKU_LIMITS.minAmountRupiah;
  readonly maxAmountRupiah = DOKU_LIMITS.maxAmountRupiah;
  readonly firstStatusCheckAfterMs = DOKU_FIRST_STATUS_CHECK_AFTER_MS;
  private readonly config: DokuConfig;
  private readonly transport: DokuTransport;
  private readonly logger = new Logger(DokuProvider.name);

  constructor(options: DokuProviderOptions) {
    this.config = options.config;
    this.transport = options.transport;
  }

  /**
   * A Checkout payment for the order: refused before any call outside the amount limits; throws on any answer that is
   * not a 2xx with an https `response.payment.url`. The page's due date is the minutes left until our `expiresAt`.
   */
  async createCharge(request: ChargeRequest): Promise<CreatedCharge> {
    if (request.amountRupiah < this.minAmountRupiah || request.amountRupiah > this.maxAmountRupiah) {
      throw new Error(`DOKU ${DOKU_API.checkoutPath}: the amount is outside Rp${this.minAmountRupiah} to Rp${this.maxAmountRupiah} (not sent)`);
    }
    const body = {
      order: {
        invoice_number: request.orderId,
        amount: String(request.amountRupiah),
        callback_url: `${this.config.returnBaseUrl}${BILLING_RETURN_PATH}${encodeURIComponent(request.orderId)}`,
        auto_redirect: true,
      },
      payment: {
        payment_due_date: Math.max(1, Math.round((request.expiresAt.getTime() - Date.now()) / MINUTE_MS)),
        payment_method_types: [...this.config.paymentMethodTypes],
      },
    };
    const response = await this.send({ method: "POST", path: DOKU_API.checkoutPath, body, requestId: request.orderId, timeoutMs: DOKU_API.totalTimeoutMs });
    const parsed = DokuCheckoutResponseDto.safeParse(response.body);
    if (!this.isSuccess(response) || !parsed.success) throw this.refusal(DOKU_API.checkoutPath, response);
    return { providerRef: request.orderId, paymentCode: parsed.data.response.payment.url, expiresAt: request.expiresAt };
  }

  /**
   * The payment's state by invoice number, within `timeoutMs` (10 s by default): `transaction.status` mapped by
   * DOKU_TRANSACTION_STATES; with no transaction, cancelled when `order.status` is CANCELLED, else pending. Unknown for
   * a body it cannot read, or a paid answer without an amount; throws on a non-2xx answer or a failed call.
   */
  async getStatus(providerRef: string, options: StatusCheckOptions = {}): Promise<ProviderPaymentStatus> {
    const path = `${DOKU_API.statusPathPrefix}${encodeURIComponent(providerRef)}`;
    const response = await this.send({ method: "GET", path, body: null, requestId: randomUUID(), timeoutMs: options.timeoutMs ?? DOKU_API.totalTimeoutMs });
    if (!this.isSuccess(response)) throw this.refusal(DOKU_API.statusPathPrefix, response);
    const parsed = DokuStatusResponseDto.safeParse(response.body);
    if (!parsed.success) return UNKNOWN_STATUS;
    const transactionStatus = parsed.data.transaction?.status;
    const state = transactionStatus ? this.stateOf(transactionStatus) : this.stateWithoutTransaction(parsed.data.order?.status);
    const amountRupiah = parsed.data.order?.amount ?? null;
    if (state === "paid" && amountRupiah === null) return UNKNOWN_STATUS;
    return { state, amountRupiah, paidAt: null };
  }

  /**
   * Cancels the checkout (POST /checkout/v3/cancellations, naming the invoice and the create call's Request-Id, both
   * our order id). DOKU cancels only an unpaid order (and not after some methods were chosen): a refusal is a no-op,
   * logged with its HTTP status only; the order then relies on its expiry and the status check. A failed call throws.
   */
  async cancel(providerRef: string): Promise<void> {
    const body = { order: { invoice_number: providerRef }, payment: { original_request_id: providerRef }, note: DOKU_API.cancelNote };
    const response = await this.send({ method: "POST", path: DOKU_API.cancelPath, body, requestId: randomUUID(), timeoutMs: DOKU_API.totalTimeoutMs });
    if (!this.isSuccess(response)) this.logger.warn(`DOKU ${DOKU_API.cancelPath}: refused (HTTP ${response.status}); the order relies on its expiry and the status check`);
  }

  /**
   * Verifies a DOKU notification: the Client-Id, Request-Id (readDokuNotificationId), Request-Timestamp and Signature
   * headers present, the client id ours, the timestamp within DOKU_NOTIFICATION_MAX_AGE_MS of now, and the signature
   * recomputed over the configured notification path and the Digest of the raw body, compared in constant time. Then
   * reads the invoice number, amount and `transaction.status` (unknown when absent).
   */
  async verifyWebhook(request: WebhookRequest): Promise<WebhookVerification> {
    const headers = this.readNotificationHeaders(request.headers);
    if (!headers || headers.clientId !== this.config.clientId || !this.isFresh(headers.requestTimestamp)) return NOT_VERIFIED;
    const expected = buildDokuSignature({
      clientId: this.config.clientId,
      requestId: headers.requestId,
      requestTimestamp: headers.requestTimestamp,
      requestTarget: this.config.notificationPath,
      digest: buildDokuDigest(request.rawBody),
      secretKey: this.config.secretKey,
    });
    if (!isSameSignature(headers.signature, expected)) return NOT_VERIFIED;
    const parsed = DokuNotificationBodyDto.safeParse(this.parseJson(request.rawBody));
    if (!parsed.success) {
      this.logger.warn("DOKU notification: the signature is valid but the body is not the expected shape (not recorded)");
      return NOT_VERIFIED;
    }
    const { order, transaction } = parsed.data;
    const reportedState = transaction?.status ? this.stateOf(transaction.status) : "unknown";
    return { isVerified: true, providerRef: order.invoice_number, reportedState, reportedAmountRupiah: order.amount ?? null };
  }

  /** Signs and sends one call; a transport failure is rethrown with only the path and the error's class. */
  private async send(call: DokuCall): Promise<DokuResponse> {
    const body = call.body === null ? null : JSON.stringify(call.body);
    const digest = body === null ? null : buildDokuDigest(Buffer.from(body));
    const requestTimestamp = toDokuTimestamp(new Date());
    const { clientId, secretKey } = this.config;
    const signature = buildDokuSignature({ clientId, requestId: call.requestId, requestTimestamp, requestTarget: call.path, digest, secretKey });
    try {
      return await this.transport.send({ method: call.method, path: call.path, clientId, requestId: call.requestId, requestTimestamp, signature, digest, body, timeoutMs: call.timeoutMs });
    } catch (err) {
      throw new Error(`DOKU ${call.method} ${call.path}: the request failed (${errorNameOf(err)})`);
    }
  }

  /** The four notification headers, each a single non-empty value; null when one is missing or repeated. */
  private readNotificationHeaders(headers: WebhookRequest["headers"]): DokuNotificationHeaders | null {
    const single = (name: string): string | null => {
      const value = headers[name];
      return typeof value === "string" && value.length > 0 ? value : null;
    };
    const requestId = readDokuNotificationId(headers);
    const clientId = single(DOKU_NOTIFICATION_HEADER_NAMES.clientId);
    const requestTimestamp = single(DOKU_NOTIFICATION_HEADER_NAMES.requestTimestamp);
    const signature = single(DOKU_NOTIFICATION_HEADER_NAMES.signature);
    return requestId && clientId && requestTimestamp && signature ? { clientId, requestId, requestTimestamp, signature } : null;
  }

  /** True for a UTC ISO 8601 timestamp within DOKU_NOTIFICATION_MAX_AGE_MS of now, either way. */
  private isFresh(requestTimestamp: string): boolean {
    return DOKU_TIMESTAMP.test(requestTimestamp) && Math.abs(Date.now() - Date.parse(requestTimestamp)) <= DOKU_NOTIFICATION_MAX_AGE_MS;
  }

  private stateOf(transactionStatus: string): ProviderPaymentState {
    return Object.hasOwn(DOKU_TRANSACTION_STATES, transactionStatus) ? DOKU_TRANSACTION_STATES[transactionStatus] : "unknown";
  }

  /** No transaction yet: a checkout cancelled by API shows only as order.status CANCELLED; otherwise it waits for payment. */
  private stateWithoutTransaction(orderStatus: string | null | undefined): ProviderPaymentState {
    return orderStatus === DOKU_CANCELLED_ORDER_STATUS ? "cancelled" : "pending";
  }

  private isSuccess(response: DokuResponse): boolean {
    return response.status >= 200 && response.status < 300;
  }

  private refusal(path: string, response: DokuResponse): Error {
    return new Error(`DOKU ${path}: unexpected answer (HTTP ${response.status})`);
  }

  private parseJson(rawBody: Buffer): unknown {
    try {
      return JSON.parse(rawBody.toString("utf8"));
    } catch {
      return undefined;
    }
  }
}
