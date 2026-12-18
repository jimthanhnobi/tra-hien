import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export type ContainerTag = "div" | "section" | "header" | "footer" | "nav";

export interface ContainerProps extends HTMLAttributes<HTMLElement> {
  as?: ContainerTag;
  children?: ReactNode;
}

export function Container({
  as = "div",
  className,
  children,
  ...props
}: ContainerProps) {
  const Component = as;
  return (
    <Component
      className={cn("mx-auto w-full max-w-[1170px] px-4 sm:px-6", className)}
      {...props}
    >
      {children}
    </Component>
  );
}
