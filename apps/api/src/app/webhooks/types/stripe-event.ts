import type Stripe from "stripe";

/** RNX-387: a Stripe event as `webhooks.constructEvent` returns it once the signature is verified. */
export type StripeEvent = ReturnType<Stripe.Stripe["webhooks"]["constructEvent"]>;
