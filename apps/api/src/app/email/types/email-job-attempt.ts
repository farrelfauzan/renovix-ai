/** One failed try of an email job (EmailJobService.markFailed): its attempt count and the error it ended with. */
export interface EmailJobAttempt {
  readonly attempts: number;
  readonly lastError: string;
}
