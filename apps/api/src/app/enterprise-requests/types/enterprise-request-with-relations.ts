import type { Prisma } from "@generated/prisma/client.js";

/** RNX-32: an Enterprise request with its company profile, its proposed bundle version (and bundle name) and its invoice. */
export type EnterpriseRequestWithRelations = Prisma.EnterpriseRequestGetPayload<{
  include: {
    companyProfile: true;
    proposedBundleVersion: { include: { bundle: { select: { name: true } } } };
    invoice: true;
  };
}>;
