/**
 * Lists and summaries: show the previous visit's data at once, and always check for newer data in the background.
 * Signing out, a 401 or a permission change still clears it (see clearOtherQueries in providers.tsx).
 * Not for edit forms, which must open on the current version.
 */
export const keepListWarm = {
  // On the server nothing is reused, and a clean-up timer would only keep the process awake.
  gcTime: typeof window === "undefined" ? Infinity : 5 * 60_000,
  refetchOnMount: "always"
} as const;
