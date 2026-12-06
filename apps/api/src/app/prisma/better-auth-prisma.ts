import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@generated/prisma/client.js";

let prismaInstance: PrismaClient | null = null;

/**
 * The database client of Better Auth's prismaAdapter (lib/auth.ts) and its hooks, which run outside Nest DI: its own
 * PrismaClient on DATABASE_URL, without PrismaService's default filter. Built on the first call, then the same one.
 */
export function getBetterAuthPrisma(): PrismaClient {
  if (!prismaInstance) {
    const adapter = new PrismaPg({
      connectionString: process.env.DATABASE_URL,
    });
    prismaInstance = new PrismaClient({ adapter });
  }
  return prismaInstance;
}
