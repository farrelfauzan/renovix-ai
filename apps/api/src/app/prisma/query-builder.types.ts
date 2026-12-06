import type { Prisma } from "@generated/prisma/client.js";

// RNX-143: the types of QueryBuilder (query-builder.ts), each read from the generated types of the model delegate
// the builder was made from, so a query keeps Prisma's own checks and its rows keep their types. Like the builder,
// only repositories and the Prisma module import this file (scripts/check-prisma-imports.ts).

/** A model delegate of the client or of an open transaction (`this.prisma.usageLog`, `tx.conversation`). */
export type QueryDelegate = { readonly findMany: unknown; readonly count: unknown };

/** The two calls the builder makes on a delegate, as it makes them (its public methods type their results). */
export type RuntimeDelegate = {
  findMany(args: object): Promise<unknown>;
  count(args: object): Promise<number>;
};

/** One key of the delegate's `findMany` arguments, without undefined. */
type FindManyArg<D, K extends string> =
  Prisma.Args<D, "findMany"> extends { [P in K]?: infer V } ? NonNullable<V> : never;

/** A condition of the delegate's model (its `where` input). */
export type WhereOf<D> = FindManyArg<D, "where">;

/** An order of the delegate's model (its `orderBy` input). */
export type OrderByOf<D> = FindManyArg<D, "orderBy">;

/** A `select` of the delegate's model. */
export type SelectOf<D> = FindManyArg<D, "select">;

/** An `include` of the delegate's model. */
export type IncludeOf<D> = FindManyArg<D, "include">;

/** The rows a `findMany` of the delegate returns for the arguments `A` (its `select` or `include`). */
export type RowsOf<D, A> = Prisma.Result<D, A, "findMany">;

/**
 * The required scope of a query: the columns every row must equal, each a plain value (`{ userId }`,
 * `{ knowledgeBaseId }`), or `"none"` for a query of every row, which an admin-wide list asks for by name. A filter
 * object is not a scope (QueryBuilder.of refuses one at run time too).
 */
export type QueryScope<D> = Readonly<{ [K in keyof WhereOf<D>]?: string | number }> | "none";

/** The page a list asks for: `limit` rows after skipping `offset`. */
export type PageRequest = { readonly limit: number; readonly offset: number };
