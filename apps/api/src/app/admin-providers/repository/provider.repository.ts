import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { ProviderKeyCryptoService } from "../service/provider-key-crypto.service";
import type { NewProvider } from "../types/new-provider";
import type { ProviderChanges } from "../types/provider-changes";
import type { ProviderConnection } from "../types/provider-connection";
import type { ProviderHealthCandidate } from "../types/provider-health-candidate";
import type { ProviderHealthConnection } from "../types/provider-health-connection";
import type { ProviderRecord } from "../types/provider-record";
import { toApiKeyHint } from "../utils/to-api-key-hint";
import { PROVIDER_TEST_RESULT } from "../config/provider-test-result";
import { PROVIDER_KEY_UNREADABLE } from "../config/provider-key-unreadable";

/** The columns a provider read returns: never the ciphertext. `_count` needs no deletedAt (models are not soft-deleted). */
const PROVIDER_FIELDS = {
  id: true,
  type: true,
  name: true,
  baseUrl: true,
  apiKeyHint: true,
  status: true,
  lastTestedAt: true,
  lastTestResult: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { models: true } },
} as const;
/** The columns a test reads: the base URL, the sealed key (opened here only) and the row version. */
const CONNECTION_FIELDS = { baseUrl: true, apiKeyCiphertext: true, updatedAt: true } as const;
const NAME_TAKEN = "A provider with this name already exists";

/**
 * The queries on `providers` (RX-177). Live rows only: PrismaService hides soft-deleted providers from
 * top-level reads (VISIBLE_ONLY); every write below names `deletedAt: null` itself. The key is sealed
 * and opened here only (ProviderKeyCryptoService) and never leaves except to `findConnection`,
 * `findHealthConnection` and `revealStoredKey` (RX-178: ModelRegistryService opens its cached ciphertext per chat call).
 */
@Injectable()
export class ProviderRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: ProviderKeyCryptoService,
  ) {}

  /** Every live provider, oldest first, with its model count. */
  findLive(tx?: DbTransaction): Promise<ProviderRecord[]> {
    return (tx ?? this.prisma).provider.findMany({ select: PROVIDER_FIELDS, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  }

  /** One live provider, or null. */
  findLiveById(id: string, tx?: DbTransaction): Promise<ProviderRecord | null> {
    return (tx ?? this.prisma).provider.findFirst({ where: { id }, select: PROVIDER_FIELDS });
  }

  /**
   * A live provider's base URL and decrypted key, for one test request; null when there is none. A key that does not
   * open (LLM_KEY_ENCRYPTION_KEY changed since it was sealed) is a 409: the stored key is in conflict with the
   * current encryption key, and re-entering it resolves that. Neither the ciphertext nor the error is passed on.
   */
  async findConnection(id: string, tx?: DbTransaction): Promise<ProviderConnection | null> {
    const row = await (tx ?? this.prisma).provider.findFirst({ where: { id }, select: CONNECTION_FIELDS });
    if (!row) return null;
    return { baseUrl: row.baseUrl, apiKey: this.revealStoredKey(row.apiKeyCiphertext), updatedAt: row.updatedAt };
  }

  /**
   * RNX-433: `findConnection` for the health check, where a key that does not open is not a 409 but `apiKey: null`, so the
   * check can record it as a failed test against the row's version. Neither the ciphertext nor the error is passed on.
   */
  async findHealthConnection(id: string, tx?: DbTransaction): Promise<ProviderHealthConnection | null> {
    const row = await (tx ?? this.prisma).provider.findFirst({ where: { id }, select: CONNECTION_FIELDS });
    if (!row) return null;
    return { baseUrl: row.baseUrl, apiKey: this.openStoredKey(row.apiKeyCiphertext), updatedAt: row.updatedAt };
  }

  /**
   * RNX-432: the live active providers whose last test is older than `testedBefore` (or that were never tested) and
   * that have an active model, each with its oldest active model's slug, which the health check sends as `model`.
   */
  async findDueForHealthCheck(testedBefore: Date, tx?: DbTransaction): Promise<ProviderHealthCandidate[]> {
    const rows = await (tx ?? this.prisma).provider.findMany({
      where: {
        status: "active",
        models: { some: { active: true } },
        OR: [{ lastTestedAt: null }, { lastTestedAt: { lt: testedBefore } }],
      },
      select: { id: true, models: { where: { active: true }, select: { slug: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 1 } },
      orderBy: [{ lastTestedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    });
    return rows.flatMap((row) => row.models.map((model) => ({ id: row.id, slug: model.slug })));
  }

  /** Creates an inactive provider with its key sealed; a live provider of the same name is a 409. */
  async create({ type, name, baseUrl, apiKey, adminId }: NewProvider, tx?: DbTransaction): Promise<ProviderRecord> {
    const sealed = this.crypto.seal(apiKey);
    const data = {
      type,
      name,
      baseUrl,
      apiKeyCiphertext: sealed.ciphertext,
      apiKeyHint: toApiKeyHint(apiKey),
      credentialKeyVersion: sealed.keyVersion,
      createdByAdminId: adminId,
      updatedByAdminId: adminId,
    };
    return this.refuseTakenName(() => (tx ?? this.prisma).provider.create({ data, select: PROVIDER_FIELDS }));
  }

  /**
   * Applies a change to a live provider; a new key is sealed. A new key or base URL clears the last test and sets
   * the provider inactive (D195): it must be tested and activated again.
   */
  async update(id: string, { apiKey, adminId, ...fields }: ProviderChanges, tx?: DbTransaction): Promise<ProviderRecord> {
    const sealed = apiKey === undefined ? undefined : this.crypto.seal(apiKey);
    const isRetestNeeded = apiKey !== undefined || fields.baseUrl !== undefined;
    const data = {
      ...fields,
      updatedByAdminId: adminId,
      ...(sealed && { apiKeyCiphertext: sealed.ciphertext, apiKeyHint: toApiKeyHint(apiKey as string), credentialKeyVersion: sealed.keyVersion }),
      ...(isRetestNeeded && { lastTestedAt: null, lastTestResult: null, status: "inactive" as const }),
    };
    return this.refuseTakenName(() => (tx ?? this.prisma).provider.update({ where: { id, deletedAt: null }, data, select: PROVIDER_FIELDS }));
  }

  /**
   * Stores a test result, only if the row is still live and unchanged since `testedVersion` (its updatedAt
   * when the test read it), with `result` "success" or the failure reason: a test never vouches for a key or base URL it did not use. Returns the rows written (0 or 1).
   */
  async recordTest(
    id: string,
    { testedVersion, testedAt, result }: { readonly testedVersion: Date; readonly testedAt: Date; readonly result: string },
    tx?: DbTransaction,
  ): Promise<number> {
    const { count } = await (tx ?? this.prisma).provider.updateMany({
      where: { id, deletedAt: null, updatedAt: testedVersion },
      data: { lastTestedAt: testedAt, lastTestResult: result },
    });
    return count;
  }

  /** Activates a live provider whose last test succeeded (cleared by any key or base URL change). Returns the rows written. */
  async activate(id: string, adminId: string, tx?: DbTransaction): Promise<number> {
    const { count } = await (tx ?? this.prisma).provider.updateMany({
      where: { id, deletedAt: null, lastTestResult: PROVIDER_TEST_RESULT.success },
      data: { status: "active", updatedByAdminId: adminId },
    });
    return count;
  }

  /** Soft-deletes a live provider (deletedAt, status inactive). Returns the rows written. */
  async softDelete(id: string, adminId: string, tx?: DbTransaction): Promise<number> {
    const { count } = await (tx ?? this.prisma).provider.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), status: "inactive", updatedByAdminId: adminId },
    });
    return count;
  }

  /** Opens a stored key; one that does not open under the current encryption key becomes a 409. */
  revealStoredKey(ciphertext: string): string {
    const apiKey = this.openStoredKey(ciphertext);
    if (apiKey === null) throw new ConflictException(PROVIDER_KEY_UNREADABLE);
    return apiKey;
  }

  /** Opens a stored key; null when it does not open under the current encryption key (the error is not passed on). */
  private openStoredKey(ciphertext: string): string | null {
    try {
      return this.crypto.reveal(ciphertext);
    } catch {
      return null;
    }
  }

  /** Runs a write; the partial unique index on live names (P2002) becomes a 409. */
  private async refuseTakenName<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException(NAME_TAKEN);
      throw err;
    }
  }
}
