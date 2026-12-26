import { useEffect, useRef } from "react";

/** Brings a message at the top of a long form into view when it appears: the submit button is at the bottom. */
export function useShown<T extends HTMLElement = HTMLDivElement>(message: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  return ref;
}
