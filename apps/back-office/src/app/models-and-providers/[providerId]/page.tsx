import { ProviderDetailScreen } from "@/components/client/providers/provider-detail-screen";

type ProviderPageProps = {
  readonly params: Promise<{ readonly providerId: string }>;
};

export default async function ProviderPage({ params }: ProviderPageProps) {
  const { providerId } = await params;
  return (
    <section className="w-0 min-w-full">
      <h1 className="mb-4 border-b border-rx-line pb-3 text-base font-semibold">Models and providers</h1>
      <ProviderDetailScreen providerId={providerId} />
    </section>
  );
}
