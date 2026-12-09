import type { CompanyRepository } from "../repository/company.repository";
import type { WorkspaceMemberRepository } from "../../workspace/repository/workspace-member.repository";
import type { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { CreditPayerService } from "./credit-payer.service";

// RNX-454 AC 6 (QA's gap on RNX-31): a run without a workspace never spends a company pool, even for a runner who owns
// a company with pool credits. Stubbed repositories: the company lookup would answer the runner's company for any id.
describe("CreditPayerService.resolvePayer without a workspace (RNX-454 AC 6)", () => {
  const RUNNER = "user-owner-1";
  const findWorkspaceOwnerCompany = jest.fn().mockResolvedValue({ id: "company-1", ownerUserId: RUNNER });
  const findMembership = jest.fn().mockResolvedValue({ status: "active" });
  const isCollaborationAllowed = jest.fn().mockResolvedValue(true);
  const service = new CreditPayerService(
    { findWorkspaceOwnerCompany } as unknown as CompanyRepository,
    { findMembership } as unknown as WorkspaceMemberRepository,
    { isCollaborationAllowed } as unknown as WorkspaceQuotaService,
  );

  beforeEach(() => jest.clearAllMocks());

  it("a company owner's run with no workspace id is paid from the runner's own wallet, and no company is looked up", async () => {
    const actual = await service.resolvePayer(RUNNER);

    expect(actual).toEqual({ userId: RUNNER });
    expect(findWorkspaceOwnerCompany).not.toHaveBeenCalled();
  });

  it("an empty workspace id is treated the same as none", async () => {
    const actual = await service.resolvePayer(RUNNER, "");

    expect(actual).toEqual({ userId: RUNNER });
    expect(findWorkspaceOwnerCompany).not.toHaveBeenCalled();
  });

  it("control: the same owner inside their company workspace is paid from the pool", async () => {
    const actual = await service.resolvePayer(RUNNER, "workspace-1");

    expect(actual).toEqual({ companyId: "company-1" });
  });
});
