/** What a caller gives `EmailJobService.enqueue`: the job's type, its recipient and the payload its mail is built from. */
export interface EnqueueEmailJobParams {
  type: string;
  recipientEmail: string;
  payload: Record<string, unknown>;
}
