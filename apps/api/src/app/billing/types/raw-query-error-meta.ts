/**
 * RNX-56: the part of a raw query's Prisma error (P2010) that the pg driver adapter fills in (Prisma 7): the Postgres
 * error code of the failed statement, e.g. "23505" for a unique violation. Prisma types `meta` as a record of unknown,
 * so every field is optional.
 */
export interface RawQueryErrorMeta {
  readonly driverAdapterError?: {
    readonly cause?: {
      readonly originalCode?: string;
    };
  };
}
