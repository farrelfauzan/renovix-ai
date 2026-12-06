import type { Paginated } from "./paginated";
import type {
  IncludeOf,
  OrderByOf,
  PageRequest,
  QueryDelegate,
  QueryScope,
  RowsOf,
  RuntimeDelegate,
  SelectOf,
  WhereOf,
} from "./query-builder.types";

/** The values that leave a key of a required scope unset. */
const MISSING_SCOPE_VALUES: readonly unknown[] = [undefined, null, ""];

/**
 * Whether a scope value cannot be trusted to narrow the rows: unset, empty, or an object. An object (a filter such as
 * `{ equals: undefined }`) is refused because Prisma drops a nested undefined and the scope would match every row.
 */
const isUnusableScopeValue = (value: unknown): boolean => MISSING_SCOPE_VALUES.includes(value) || typeof value === "object";

/**
 * Throws unless the scope is `"none"` or has at least one key and every key a plain value (not undefined, null, "" or
 * an object). The message names the key, never a value.
 */
function assertScope(scope: object | "none"): void {
  if (scope === "none") return;
  const entries = Object.entries(scope);
  if (entries.length === 0) {
    throw new Error('QueryBuilder: the scope has no key; a query of every row passes { scope: "none" }.');
  }
  const missing = entries.find(([, value]) => isUnusableScopeValue(value));
  if (missing) {
    throw new Error(`QueryBuilder: the required scope "${missing[0]}" is missing or not a plain value (undefined, null, empty or an object).`);
  }
}

/**
 * RNX-143: builds one read query of one model, for a repository's list with optional filters or a page. Made per
 * call from a model delegate of `this.prisma` or of `tx`, so it joins an open transaction and keeps PrismaService's
 * default filter for soft-deleted rows. Only repositories and the Prisma module import it (`bun run check`, step
 * "prisma imports").
 *
 * The scope is required: `QueryBuilder.of(delegate, { scope: { userId } })` throws, before any query, when a scope
 * value is undefined, null, "" or an object, or the scope has no key; an admin-wide list asks for `{ scope: "none" }`. A `where`
 * whose condition is falsy adds nothing; the scope and every condition are ANDed.
 * `A` is the `select` or `include` chosen so far, so the rows keep their types.
 */
export class QueryBuilder<D extends QueryDelegate, A extends object = Record<never, never>> {
  private readonly conditions: WhereOf<D>[] = [];
  private order: OrderByOf<D> | undefined;
  private shape: { select?: SelectOf<D>; include?: IncludeOf<D> } = {};

  private constructor(
    private readonly delegate: D,
    private readonly scope: QueryScope<D>,
  ) {}

  /** Starts a query of the delegate's model; throws when a scope value is missing (see the class comment). */
  static of<D extends QueryDelegate>(delegate: D, options: { readonly scope: QueryScope<D> }): QueryBuilder<D> {
    assertScope(options.scope);
    return new QueryBuilder(delegate, options.scope);
  }

  /** Adds a condition, ANDed with the scope and the others. A falsy one (undefined, null, false, "") adds nothing. */
  where(condition: WhereOf<D> | undefined | null | false | ""): this {
    if (condition) this.conditions.push(condition);
    return this;
  }

  /** Sets the order of the rows. */
  orderBy(order: OrderByOf<D>): this {
    this.order = order;
    return this;
  }

  /** Returns only these fields (replaces an earlier select or include). */
  select<S extends SelectOf<D>>(select: S): QueryBuilder<D, { select: S }> {
    this.shape = { select };
    // Only the type parameter changes: the rows now have the selected fields.
    return this as unknown as QueryBuilder<D, { select: S }>;
  }

  /** Loads these relations with the rows (replaces an earlier select or include). */
  include<I extends IncludeOf<D>>(include: I): QueryBuilder<D, { include: I }> {
    this.shape = { include };
    // Only the type parameter changes: the rows now carry the included relations.
    return this as unknown as QueryBuilder<D, { include: I }>;
  }

  /** Every matching row. */
  findAll(): Promise<RowsOf<D, A>> {
    return this.calls().findMany(this.buildArgs()) as Promise<RowsOf<D, A>>;
  }

  /** How many rows match. */
  count(): Promise<number> {
    const where = this.buildWhere();
    return this.calls().count(where ? { where } : {});
  }

  /** One page of the matching rows and the total of all of them, read at the same time. */
  async paginate(page: PageRequest): Promise<Paginated<RowsOf<D, A>>> {
    const [data, total] = await Promise.all([
      this.calls().findMany({ ...this.buildArgs(), take: page.limit, skip: page.offset }) as Promise<RowsOf<D, A>>,
      this.count(),
    ]);
    return { data, total, limit: page.limit, offset: page.offset };
  }

  /** The delegate with the two calls the builder makes. */
  private calls(): RuntimeDelegate {
    // TypeScript cannot call a method of a delegate given as a type parameter; each public method types its result.
    return this.delegate as unknown as RuntimeDelegate;
  }

  /** The scope and the conditions: none, the one, or all of them under AND (so two conditions on one column both apply). */
  private buildWhere(): WhereOf<D> | undefined {
    const parts: WhereOf<D>[] = this.scope === "none" ? this.conditions : [this.scope as WhereOf<D>, ...this.conditions];
    if (parts.length <= 1) return parts[0];
    // Every model's where input has AND; TypeScript cannot see it on a delegate given as a type parameter.
    return { AND: parts } as unknown as WhereOf<D>;
  }

  /** The `findMany` arguments without the page; a part left unset is left out. */
  private buildArgs(): object {
    const where = this.buildWhere();
    return { ...(where && { where }), ...(this.order && { orderBy: this.order }), ...this.shape };
  }
}
