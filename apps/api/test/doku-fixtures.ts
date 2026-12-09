import type { DokuConfig } from "../src/app/payments/types/doku-config";

/**
 * RNX-401: DOKU test values. No DOKU key exists for the tests and no test calls DOKU: the secret is a made-up test
 * value, every DOKU answer is scripted.
 *
 * The notification is DOKU's documented non-SNAP sample (developers.doku.com, "HTTP Notification Sample - Non SNAP",
 * the Credit Card transaction whose `additional_info.origin.product` is CHECKOUT: the page has no other Checkout
 * sample), body and header values exactly as published. The page does not publish the secret key its sample
 * Signature was made with, so that Signature cannot be verified; the specs sign the documented body and headers with
 * the test secret by the documented algorithm instead.
 */
export const dokuFixtures = {
  /** The test configuration (the docs' sample Client-Id; a made-up secret; the D554 method list). */
  config: {
    clientId: "MCH-0001-10791114622547",
    secretKey: "test-doku-secret-key-not-real",
    baseUrl: "https://api-sandbox.doku.com",
    returnBaseUrl: "https://chat.renovix.id",
    paymentMethodTypes: [
      "VIRTUAL_ACCOUNT_BCA",
      "VIRTUAL_ACCOUNT_BANK_MANDIRI",
      "VIRTUAL_ACCOUNT_BNI",
      "VIRTUAL_ACCOUNT_BRI",
      "QRIS",
      "EMONEY_OVO",
      "EMONEY_DANA",
      "EMONEY_SHOPEE_PAY",
    ],
    notificationPath: "/api/v1/webhooks/payments",
  } satisfies DokuConfig,
  notification: {
    /** The documented sample's headers (its Signature is not reproducible without DOKU's sample key). */
    headers: {
      clientId: "MCH-0001-10791114622547",
      requestId: "370c993c-e5ee-4dfc-9e47-0474b55c7b4b",
      requestTimestamp: "2020-08-11T08:45:42Z",
      publishedSignature: "HMACSHA256=vl9DBTX5KhEiXmnpOD0TSm8PYQknuHPdyHSTSc3W6Ps",
    },
    /** The documented sample body, byte for byte as published (two-space indent). */
    rawBody: `{
  "order": {
    "invoice_number": "INV-1781838439",
    "amount": 102
  },
  "customer": {
    "name": "Anton Budiman",
    "email": "anton@doku.com"
  },
  "transaction": {
    "type": "SALE",
    "status": "SUCCESS",
    "date": "2026-06-19T03:15:26Z",
    "original_request_id": "a7b6b92b-e553-4810-8b46-945270b732ea"
  },
  "service": {
    "id": "CREDIT_CARD"
  },
  "acquirer": {
    "id": "BANK_CIMB"
  },
  "channel": {
    "id": "CREDIT_CARD",
    "name": "Credit Card"
  },
  "additional_info": {
    "origin": {
      "source": "direct",
      "system": "mid-jokul-checkout-system",
      "product": "CHECKOUT",
      "apiFormat": "JOKUL"
    },
    "line_items": [
      {
        "name": "DOKU T-Shirt",
        "price": "102",
        "quantity": 1.0
      }
    ]
  },
  "authorize_id": "16920747459243358",
  "card_payment": {
    "masked_card_number": "539371******3085",
    "approval_code": "679870",
    "response_code": "00",
    "response_message": "Approved",
    "issuer": "PT BANK CENTRAL ASIA Tbk",
    "identifier": [
      {
        "name": "Acquirer",
        "value": "BANK_CIMB"
      },
      {
        "name": "MID",
        "value": "CN910090481"
      }
    ],
    "brand": "MASTER",
    "authentication_id": "fce40e9221ed8c263f0922f9efaad7c1562f409cc260418235ac5cc0975451dd",
    "three_d_secure_status": "TRUE",
    "cardholder_name": "Anton Budiman"
  },
  "verification": {
    "status": "APPROVE",
    "reason": "Decision BIN Indonesia & 3D Secure"
  }
}`,
  },
} as const;
