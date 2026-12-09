/** RNX-56: the two company roles as the companies row holds them (owner, and second admin or none). */
export type CompanyRoles = {
  readonly ownerUserId: string;
  readonly secondAdminUserId: string | null;
};
