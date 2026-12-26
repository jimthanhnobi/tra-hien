import { Skeleton } from "@/components/ui/skeleton";

function CardsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="border border-[#EAEAEA] bg-white">
          <Skeleton className="aspect-square w-full" />
          <div className="space-y-2.5 px-3 py-4">
            <Skeleton className="mx-auto h-3.5 w-4/5" />
            <Skeleton className="mx-auto h-4 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

function PageSkeleton({ kind }: { kind: "listing" | "product" | "page" }) {
  if (kind === "product") {
    return (
      <div className="grid gap-8 lg:grid-cols-2">
        <Skeleton className="aspect-square w-full" />
        <div className="space-y-4">
          <Skeleton className="h-8 w-4/5" />
          <Skeleton className="h-7 w-2/5" />
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-4 w-full" />
          ))}
          <Skeleton className="h-12 w-full" />
        </div>
      </div>
    );
  }
  return (
    <>
      <Skeleton className="h-8 w-72 max-w-full" />
      <Skeleton className="mb-8 mt-3 h-4 w-[28rem] max-w-full" />
      {kind === "listing" ? (
        <div className="grid gap-6 lg:grid-cols-[265px_minmax(0,1fr)]">
          <Skeleton className="hidden h-[30rem] lg:block" />
          <CardsSkeleton />
        </div>
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-56 w-full" />
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton key={row} className={`h-4 ${row === 4 ? "w-3/5" : "w-full"}`} />
          ))}
        </div>
      )}
    </>
  );
}

/** Handed to NavigationLoading by the layout: one grey stand-in per shape of page. */
export const NAVIGATION_SKELETONS = {
  listing: <PageSkeleton kind="listing" />,
  product: <PageSkeleton kind="product" />,
  page: <PageSkeleton kind="page" />
};
