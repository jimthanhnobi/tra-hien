"use client";

import { useState, type ReactNode } from "react";

/** Smooth open/close for a sidebar branch; closed content leaves the DOM once the motion ends. */
export function NavCollapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [rendered, setRendered] = useState(open);
  if (open && !rendered) setRendered(true);
  if (!open && !rendered) return null;

  return (
    <div
      data-open={open ? "true" : "false"}
      className="ui-nav-collapse"
      onTransitionEnd={(event) => {
        if (
          !open &&
          event.target === event.currentTarget &&
          event.propertyName === "grid-template-rows"
        ) {
          setRendered(false);
        }
      }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
