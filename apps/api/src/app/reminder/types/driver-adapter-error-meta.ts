/**
 * The part of a Prisma known request error's `meta` that the pg driver adapter fills in (Prisma 7): the database
 * error as the adapter mapped it. For a missing table (P2021) `kind` is "TableDoesNotExist" and `table` is the
 * schema-qualified name, e.g. "public.reminders". Prisma types `meta` as a record of unknown, so every field is optional.
 */
export interface DriverAdapterErrorMeta {
  readonly driverAdapterError?: {
    readonly cause?: {
      readonly kind?: string;
      readonly table?: string;
    };
  };
}
