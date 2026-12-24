/** Grey block that stands for content still on its way (same look as the admin). */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`store-skeleton ${className}`.trim()} />;
}

/** Waiting state of a panel that loads its data in the browser: cart, checkout, account. */
export function PanelSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-busy="true" className="rounded-none border border-[#EAEAEA] bg-white p-5 sm:p-6">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-5 w-48 max-w-full" />
      <div className="mt-5 space-y-5">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center gap-4">
            <Skeleton className="h-16 w-16 shrink-0" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3.5 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
