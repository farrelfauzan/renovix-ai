"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import apiClient from "@/lib/api-client";
import { MY_COMPANY_QUERY_KEY } from "@/lib/company-query-key";
import type { MyCompany } from "@/lib/company-types";
import { useAuthStore, useHydrated } from "@/lib/stores";

/** RNX-56: the signed-in user's company (GET /companies/me); never requested for anonymous visitors. */
export function useMyCompany() {
  const { isLoggedIn } = useAuthStore();
  const hydrated = useHydrated();
  return useQuery<MyCompany>({
    queryKey: MY_COMPANY_QUERY_KEY,
    queryFn: () => apiClient.get<MyCompany>("/companies/me"),
    enabled: hydrated && isLoggedIn(),
  });
}

/** A company write that refetches the company and says so on success; the refusal toast is the api-client's. */
function useCompanyWrite<T>(write: (input: T) => Promise<void>, success: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    onSuccess: async () => {
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: MY_COMPANY_QUERY_KEY });
    },
  });
}

/** RNX-56: hands the company to a member (POST /companies/me/transfer). */
export function useTransferCompany() {
  return useCompanyWrite((toUserId: string) => apiClient.post<void>("/companies/me/transfer", { toUserId }), "Ownership transferred.");
}

/** RNX-56: makes a member the second admin (PUT /companies/me/second-admin). */
export function useSetSecondAdmin() {
  return useCompanyWrite((userId: string) => apiClient.put<void>("/companies/me/second-admin", { userId }), "Second admin added.");
}

/** RNX-56: removes the second admin (DELETE /companies/me/second-admin). */
export function useClearSecondAdmin() {
  return useCompanyWrite(() => apiClient.delete<void>("/companies/me/second-admin"), "Second admin removed.");
}
