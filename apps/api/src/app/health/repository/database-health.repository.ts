import { Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import { PrismaService } from "../../prisma/prisma.service";

/** RNX-142: the health check's database probe. It reads no table: one `SELECT 1` on the API's connection pool. */
@Injectable()
export class DatabaseHealthRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Runs `SELECT 1`; resolves when the database answers and rejects with the driver's error when it does not. */
  async pingDatabase(): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`SELECT 1`);
  }
}
