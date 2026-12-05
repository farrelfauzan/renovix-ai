import type { StripeEvent } from "./stripe-event";

/** RNX-387: the Checkout Session a `checkout.session.completed` event carries in `data.object`. */
export type StripeCheckoutSession = Extract<StripeEvent, { type: "checkout.session.completed" }>["data"]["object"];
