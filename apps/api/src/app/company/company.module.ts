import { Module } from "@nestjs/common";
import { CompanyController } from "./controller/company.controller";
import { CompanyAdminService } from "./service/company-admin.service";
import { CompanyRoleService } from "./service/company-role.service";
import { CompanyTransferService } from "./service/company-transfer.service";

/**
 * RNX-56: an Enterprise company's roles (owner, second admin), its transfer and the one company-role check
 * (CompanyRoleService, exported for RNX-38's usage view and RNX-464's top-up). Its repositories come from the global
 * RepositoriesModule.
 */
@Module({
  controllers: [CompanyController],
  providers: [CompanyRoleService, CompanyTransferService, CompanyAdminService],
  exports: [CompanyRoleService],
})
export class CompanyModule {}
