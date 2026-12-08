/** RNX-453: the part of Better Auth's verify-email token the before hook reads: the email it was issued for. */
export interface EmailVerificationTokenPayload {
  readonly email?: string;
}
