/**
 * RNX-127: one page of the soft-deleted rows of a table that are due for purge: deleted at or before `cutoff`, with an id
 * after `afterId` ("" for the first page), at most `limit` of them, in id order.
 */
export interface PurgePage {
  readonly cutoff: Date;
  readonly afterId: string;
  readonly limit: number;
}
