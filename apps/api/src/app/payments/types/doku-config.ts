/**
 * The DOKU adapter's configuration (RNX-401), read from the environment and validated at boot (readDokuConfig): the
 * client id and secret key, the API base URL (one of DOKU's hosts), the portal base URL the buyer returns to, the
 * payment method codes the Checkout page offers, and the path DOKU signs as the notification's Request-Target.
 */
export type DokuConfig = {
  readonly clientId: string;
  readonly secretKey: string;
  readonly baseUrl: string;
  readonly returnBaseUrl: string;
  readonly paymentMethodTypes: readonly string[];
  readonly notificationPath: string;
};
