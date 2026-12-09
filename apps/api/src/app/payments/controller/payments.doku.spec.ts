import { createHash, randomUUID } from "node:crypto";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../../prisma/prisma.service";
import { DokuProvider } from "../providers/doku.provider";
import { PaymentReconciliationService } from "../service/payment-reconciliation.service";
import { captureLogLines } from "../../../../test/capture-log-lines";
import { dokuFixtures as fx } from "../../../../test/doku-fixtures";
import { createUser } from "../../../../test/factories";
import { createPaymentsApp, givePackage, paidBalanceOf, paymentsHttp, seedPaymentCatalog, seedPaymentSettings, seedRate, sessionCookie, sessionFromCookie } from "../../../../test/payments";
import { ScriptedDokuTransport } from "../../../../test/scripted-doku-transport";
import { signDokuNotification } from "../../../../test/sign-doku-notification";
import { resetDatabase } from "../../../../test/test-database";

// RNX-401: the acceptance criteria through the DOKU adapter: real HTTP (Fastify inject, raw body kept as in main.ts),
// the real AccessGuard (better-auth's session lookup mocked), the real services and repositories on the test database,
// and DokuProvider over a scripted transport (no network: fetch is stubbed to fail and never called). The notification
// is DOKU's documented sample body with our invoice number and amount put in, signed with a made-up test secret.
const mockGetSession = jest.fn();
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: (...args: unknown[]) => mockGetSession(...args) } } }));

const MINUTE = 60_000;
const CHECKOUT = "/checkout/v1/payment";
const STATUS = "/orders/v1/status/";
/** $0.60 at the test rate (Rp16.500) is Rp9.900, rounded up to Rp10.000. */
const TEN_THOUSAND_CENTS = 60;
const PACK_CREDITS = "40";

describe("RNX-401 DOKU adapter (Fastify, test database, scripted transport)", () => {
  const transport = new ScriptedDokuTransport();
  const provider = new DokuProvider({ config: fx.config, transport });
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  let http: ReturnType<typeof paymentsHttp>;

  beforeAll(async () => {
    ({ moduleRef, prisma, app } = await createPaymentsApp(provider));
    http = paymentsHttp(app);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    transport.reset();
    mockGetSession.mockReset().mockImplementation(sessionFromCookie);
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("RNX-401 test: no network"));
    await seedPaymentCatalog(prisma);
    await seedRate(prisma);
    await seedPaymentSettings(prisma);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => app?.close());

  const reconcile = () => moduleRef.get(PaymentReconciliationService).reconcile();
  const orderOf = (id: string) => prisma.paymentOrder.findUniqueOrThrow({ where: { id } });
  const grants = () => prisma.creditLedgerEntry.findMany();
  /** A top-up pack at this USD price (40 credits). */
  const createPack = async (priceUsdCents: number) => {
    const pack = await prisma.topUpPack.create({ data: { name: `Pack-${randomUUID().slice(0, 6)}`, active: true } });
    await prisma.topUpPackVersion.create({ data: { packId: pack.id, versionNumber: 1, priceUsdCents, creditsGranted: 40, createdBy: "test", reason: "RNX-401 test" } });
    return pack.id;
  };
  /** A user with a package buys a top-up pack at this USD price through the real checkout. */
  const buyTopUp = async (priceUsdCents: number = TEN_THOUSAND_CENTS) => {
    const user = await createUser(prisma);
    await givePackage(prisma, user.id);
    const res = await http.checkout(user.id, { offer: "top_up_pack", packId: await createPack(priceUsdCents) });
    return { user, res };
  };
  /** A pending Rp10.000 top-up order, created more than DOKU's 60 s ago unless `isFresh`. */
  const pendingOrder = async (isFresh: boolean = false) => {
    const { user, res } = await buyTopUp();
    expect(res.statusCode).toBe(201);
    const orderId: string = res.json().orderId;
    if (!isFresh) await prisma.paymentOrder.update({ where: { id: orderId }, data: { createdAt: new Date(Date.now() - 2 * MINUTE) } });
    return { user, orderId };
  };
  /** DOKU's documented sample notification for our order: its invoice number, amount and transaction status put in. */
  const notificationFor = (orderId: string, amount: number = 10_000, status: string = "SUCCESS"): string =>
    fx.notification.rawBody.replace('"INV-1781838439"', JSON.stringify(orderId)).replace('"amount": 102', `"amount": ${amount}`).replace('"status": "SUCCESS"', `"status": ${JSON.stringify(status)}`);
  /** POST /webhooks/payments with these exact bytes and the headers (signed with the test secret by default). */
  const notify = (raw: string | Buffer, headers: Record<string, string> = signDokuNotification(raw)) =>
    app.inject({ method: "POST", url: "/webhooks/payments", headers: { "content-type": "application/json", ...headers }, payload: raw });

  it("AC1: a Rp10.000 top-up sends one DOKU Checkout request (methods, order id, expiry, return URL, signed headers); payment.url comes back as paymentCode", async () => {
    const { res } = await buyTopUp();

    expect(res.statusCode).toBe(201);
    const order = await prisma.paymentOrder.findFirstOrThrow();
    const calls = transport.callsTo(CHECKOUT);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].body as string)).toEqual({
      order: { invoice_number: order.id, amount: "10000", callback_url: `https://chat.renovix.id/billing/return/${order.id}`, auto_redirect: true },
      payment: { payment_due_date: 15, payment_method_types: fx.config.paymentMethodTypes },
    });
    const { clientId, requestId, requestTimestamp, signature, digest } = calls[0];
    expect({ clientId, requestId }).toEqual({ clientId: fx.config.clientId, requestId: order.id });
    expect(digest).toBe(createHash("sha256").update(calls[0].body as string).digest("base64"));
    expect(signature).toBe(signDokuNotification(calls[0].body as string, { requestId, requestTimestamp, target: CHECKOUT }).signature);
    expect(order).toMatchObject({ amountRupiah: 10_000, provider: "doku", providerRef: order.id, paymentCode: "https://sandbox.doku.test/checkout/token-1", status: "pending" });
    expect(res.json()).toMatchObject({ orderId: order.id, state: "pending", amountRupiah: 10_000, paymentCode: "https://sandbox.doku.test/checkout/token-1" });
    expect(await grants()).toHaveLength(0);
  });

  it.each([
    ["AC2: below DOKU's minimum (Rp9.000 < Rp10.000)", 50, {}, "below the payment provider's minimum"],
    ["AC2: above DOKU's maximum (Rp16.500.000 > Rp10.000.000)", 100_000, { paymentsMaxPerPaymentRupiah: 50_000_000, paymentsMaxPerAccountPerDayRupiah: 50_000_000, paymentsMaxPlatformPerDayRupiah: 100_000_000 }, "above the payment provider's maximum"],
  ])("%s: 422 naming it, zero DOKU calls, no order", async (_case, priceUsdCents, settings, message) => {
    await seedPaymentSettings(prisma, settings);

    const { res } = await buyTopUp(priceUsdCents);

    expect(res.statusCode).toBe(422);
    expect(res.json().message).toContain(message);
    expect(transport.calls).toHaveLength(0);
    expect(await prisma.paymentOrder.count()).toBe(0);
  });

  describe("AC3: the documented sample notification", () => {
    it("verifies (200), is recorded with the SHA-256 of its raw body, and the status check marks the order paid: one credit", async () => {
      const { user, orderId } = await pendingOrder();
      transport.setStatus(orderId, "SUCCESS", 10_000);
      const raw = notificationFor(orderId);

      const res = await notify(raw);

      expect(res.statusCode).toBe(200);
      expect(transport.callsTo(STATUS)).toHaveLength(1);
      expect(await orderOf(orderId)).toMatchObject({ status: "paid" });
      expect(await prisma.paymentWebhookEvent.findMany()).toEqual([expect.objectContaining({ provider: "doku", providerRef: orderId, orderId, reportedStatus: "paid", reportedAmountRupiah: 10_000, bodySha256: createHash("sha256").update(raw).digest("hex") })]);
      expect(await grants()).toEqual([expect.objectContaining({ type: "top_up", reference: orderId, idempotencyKey: `payment:doku:${orderId}` })]);
      expect(await paidBalanceOf(prisma, user.id)).toBe(PACK_CREDITS);
    });

    it("with one body byte changed after signing: 401, nothing recorded, no status check, the order stays pending, no credit", async () => {
      const { user, orderId } = await pendingOrder();
      transport.setStatus(orderId, "SUCCESS", 10_000);
      const raw = notificationFor(orderId);
      const headers = signDokuNotification(raw);
      const tampered = Buffer.from(raw);
      tampered[tampered.indexOf("10000")] = "2".charCodeAt(0);

      const res = await notify(tampered, headers);

      expect(res.statusCode).toBe(401);
      expect(await prisma.paymentWebhookEvent.count()).toBe(0);
      expect(transport.callsTo(STATUS)).toHaveLength(0);
      expect(await orderOf(orderId)).toMatchObject({ status: "pending", lastWebhookAt: null });
      expect(await paidBalanceOf(prisma, user.id)).toBe("0");
    });

    it("a stale timestamp (11 minutes old) or no Signature header: 401, no state change", async () => {
      const { orderId } = await pendingOrder();
      transport.setStatus(orderId, "SUCCESS", 10_000);
      const raw = notificationFor(orderId);
      const { signature: _signature, ...unsigned } = signDokuNotification(raw);

      const stale = await notify(raw, signDokuNotification(raw, { requestTimestamp: new Date(Date.now() - 11 * MINUTE).toISOString().replace(/\.\d{3}Z$/, "Z") }));
      const missing = await notify(raw, unsigned);

      expect([stale.statusCode, missing.statusCode]).toEqual([401, 401]);
      expect(await orderOf(orderId)).toMatchObject({ status: "pending" });
      expect(await grants()).toHaveLength(0);
    });
  });

  it("AC4: the same valid notification twice: both 200, the order paid once, one ledger credit", async () => {
    const { user, orderId } = await pendingOrder();
    transport.setStatus(orderId, "SUCCESS", 10_000);
    const raw = notificationFor(orderId);
    const headers = signDokuNotification(raw);

    const first = await notify(raw, headers);
    const second = await notify(raw, headers);

    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(await grants()).toEqual([expect.objectContaining({ idempotencyKey: `payment:doku:${orderId}` })]);
    expect(await prisma.paymentOrderChange.count({ where: { orderId, event: "paid" } })).toBe(1);
    expect(await orderOf(orderId)).toMatchObject({ status: "paid" });
    expect(await paidBalanceOf(prisma, user.id)).toBe(PACK_CREDITS);
  });

  describe("AC5: only transaction.status decides; only paid grants", () => {
    it.each([
      ["SUCCESS with order ORDER_GENERATED", "SUCCESS", "ORDER_GENERATED", "paid", 1],
      ["SUCCESS with order ORDER_EXPIRED", "SUCCESS", "ORDER_EXPIRED", "paid", 1],
      ["EXPIRED", "EXPIRED", "ORDER_EXPIRED", "expired", 0],
      ["FAILED", "FAILED", "ORDER_GENERATED", "cancelled", 0],
      ["no transaction, order CANCELLED", null, "CANCELLED", "cancelled", 0],
    ])("the status says %s (transaction %s, order %s): the order is %s with %s credit(s)", async (_case, transactionStatus, orderStatus, expectedStatus, expectedGrants) => {
      const { orderId } = await pendingOrder();
      transport.setStatus(orderId, transactionStatus, 10_000, orderStatus);

      const res = await notify(notificationFor(orderId));

      expect(res.statusCode).toBe(200);
      expect(await orderOf(orderId)).toMatchObject({ status: expectedStatus });
      expect(await grants()).toHaveLength(expectedGrants);
    });
  });

  it("FAILED, then SUCCESS on the same checkout: closed as cancelled with no credit, then granted exactly once through the late-grant path", async () => {
    const { user, orderId } = await pendingOrder();
    transport.setStatus(orderId, "FAILED", 10_000);
    await notify(notificationFor(orderId, 10_000, "FAILED"));
    expect(await orderOf(orderId)).toMatchObject({ status: "cancelled" });
    expect(await grants()).toHaveLength(0);
    transport.setStatus(orderId, "SUCCESS", 10_000);

    await notify(notificationFor(orderId));
    await notify(notificationFor(orderId));

    expect(await orderOf(orderId)).toMatchObject({ status: "paid" });
    expect(await prisma.paymentOrderChange.findMany({ where: { orderId, event: "paid" } })).toEqual([expect.objectContaining({ fromStatus: "cancelled", toStatus: "paid" })]);
    expect(await grants()).toHaveLength(1);
    expect(await paidBalanceOf(prisma, user.id)).toBe(PACK_CREDITS);
  });

  describe("DOKU's 60 s before the first status check", () => {
    it("a paid notification within 60 s of creation: 200, no status call, no grant, not flagged unconfirmed; after 60 s the job checks and grants once", async () => {
      const { user, orderId } = await pendingOrder(true);
      transport.setStatus(orderId, "SUCCESS", 10_000);

      const res = await notify(notificationFor(orderId));
      const early = await reconcile();

      expect(res.statusCode).toBe(200);
      expect(early.outcomes).toEqual({ pending: 1 });
      expect(transport.callsTo(STATUS)).toHaveLength(0);
      expect(await orderOf(orderId)).toMatchObject({ status: "pending", isUnconfirmed: false, unknownChecks: 0 });
      expect(await grants()).toHaveLength(0);
      await prisma.paymentOrder.update({ where: { id: orderId }, data: { createdAt: new Date(Date.now() - 2 * MINUTE), reconcileClaimedUntil: null } });
      expect(await reconcile()).toMatchObject({ claimed: 1, outcomes: { granted: 1 } });
      expect(transport.callsTo(STATUS)).toHaveLength(1);
      expect(await paidBalanceOf(prisma, user.id)).toBe(PACK_CREDITS);
    });
  });

  describe("AC6: the buyer's return never changes order state", () => {
    /** Every way a forged return parameter could reach the API: the return path (with and without the /api/v1 prefix, GET and POST) and the buyer's order read. */
    const sendForgedReturns = async (userId: string, orderId: string, outcome: string) => {
      const query = `status=${outcome}&transaction_status=${outcome}&result=${outcome}`;
      const cookie = sessionCookie(userId);
      return Promise.all([
        app.inject({ method: "GET", url: `/billing/return/${orderId}?${query}`, headers: { cookie } }),
        app.inject({ method: "GET", url: `/api/v1/billing/return/${orderId}?${query}`, headers: { cookie } }),
        app.inject({ method: "POST", url: `/billing/return/${orderId}?${query}`, headers: { cookie }, payload: { status: outcome } }),
        app.inject({ method: "GET", url: `/payments/orders/${orderId}?${query}`, headers: { cookie } }),
      ]);
    };

    it("no API route serves /billing/return (the return page is the portal's)", () => {
      const routes = app.getHttpAdapter().getInstance().printRoutes();

      expect(routes).toContain("webhooks/payments");
      expect(routes).not.toContain("billing");
      expect(routes).not.toContain("return");
    });

    it("a forged success parameter for an unpaid order: no credit, no status call, the order unchanged", async () => {
      const { user, orderId } = await pendingOrder();
      transport.setStatus(orderId, "SUCCESS", 10_000);
      const before = await orderOf(orderId);

      const answers = await sendForgedReturns(user.id, orderId, "SUCCESS");

      expect(answers.map((res) => res.statusCode)).toEqual([404, 404, 404, 200]);
      expect(answers[3].json()).toMatchObject({ orderId, state: "pending" });
      expect(transport.callsTo(STATUS)).toHaveLength(0);
      expect(await orderOf(orderId)).toEqual(before);
      expect(await prisma.paymentOrderChange.count({ where: { orderId } })).toBe(1);
      expect(await paidBalanceOf(prisma, user.id)).toBe("0");
    });

    it.each(["CANCELLED", "FAILED", "EXPIRED"])("a forged %s parameter for a paid order: it stays paid with its credit", async (outcome) => {
      const { user, orderId } = await pendingOrder();
      transport.setStatus(orderId, "SUCCESS", 10_000);
      await notify(notificationFor(orderId));
      const before = await orderOf(orderId);
      transport.setStatus(orderId, outcome, 10_000, outcome);

      const answers = await sendForgedReturns(user.id, orderId, outcome);

      expect(answers[3].json()).toMatchObject({ orderId, state: "paid" });
      expect(await orderOf(orderId)).toEqual(before);
      expect(await grants()).toHaveLength(1);
      expect(await paidBalanceOf(prisma, user.id)).toBe(PACK_CREDITS);
    });
  });

  it("AC8: a full DOKU run (checkout, a refused and a failing call carrying the secret, bad and good notifications, a refused cancel) logs no secret, signature, notification id or payment URL; control: a planted line is found", async () => {
    const { lines } = captureLogLines();
    const { orderId } = await pendingOrder();
    const paymentUrl = (await orderOf(orderId)).paymentCode as string;
    const raw = notificationFor(orderId);
    const good = signDokuNotification(raw, { requestId: "doku-notification-id-test-0001" });
    const signatures = [...transport.calls.map((call) => call.signature), good.signature];
    transport.answerNext(CHECKOUT, new TypeError(`fetch failed ${fx.config.secretKey} ${signatures[0]}`));
    await buyTopUp();
    transport.answerNext(STATUS, new Error(`refused ${fx.config.secretKey}`));
    await notify(raw, { ...good, signature: signDokuNotification(raw, { secretKey: "another-test-secret-not-real" }).signature });
    await notify(raw, good);
    transport.answerNext("/checkout/v3/cancellations", { status: 400, body: { error_messages: [fx.config.secretKey] } });
    await provider.cancel(orderId);
    const isLeaked = (text: string) =>
      [fx.config.secretKey, paymentUrl, "token-1", "HMACSHA256=", good["request-id"], ...signatures].some((secret) => text.includes(secret));

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter(isLeaked)).toEqual([]);
    console.warn(`planted ${fx.config.secretKey}`);
    expect(lines.filter(isLeaked)).toHaveLength(1);
  });
});
