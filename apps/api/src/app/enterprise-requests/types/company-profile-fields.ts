import type { Prisma } from "@generated/prisma/client.js";

/** RNX-32: the company profile columns the request form writes (not the id, owner, timestamps or the RNX-469 legal fields). */
export type CompanyProfileFields = Omit<
  Prisma.CompanyProfileUncheckedCreateInput,
  "id" | "userId" | "createdAt" | "updatedAt" | "requests" | "legalName" | "taxId" | "billingAddress"
>;
