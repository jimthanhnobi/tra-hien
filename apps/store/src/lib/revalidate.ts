import crypto from "node:crypto";

export const MAX_REVALIDATE_TAGS = 200;
export const MAX_REVALIDATE_TAG_LENGTH = 200;

// Reject ASCII control characters (0x00..0x1F, 0x7F) to match StorefrontInvalidateHandler.cs.
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export type SecretCheckResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; code: "revalidate_not_configured" | "unauthorized" };

export function verifyRevalidateSecret(
  provided: string | null | undefined,
  expected: string | null | undefined
): SecretCheckResult {
  if (!expected || expected.trim().length === 0) {
    return { ok: false, status: 503, code: "revalidate_not_configured" };
  }
  if (!provided || provided.length === 0) {
    return { ok: false, status: 401, code: "unauthorized" };
  }
  // Hash both values to fixed-length SHA-256 digests before timingSafeEqual so
  // mismatched lengths are compared in constant time without throwing RangeError.
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const matches = crypto.timingSafeEqual(providedDigest, expectedDigest);
  if (!matches) {
    return { ok: false, status: 401, code: "unauthorized" };
  }
  return { ok: true };
}

export type TagValidationResult =
  | { ok: true; tags: string[] }
  | { ok: false; error: string };

export function validateRevalidateTags(payload: unknown): TagValidationResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, error: "Payload must be a JSON object with a non-empty tags array." };
  }
  const rawTags = (payload as { tags?: unknown }).tags;
  if (!Array.isArray(rawTags)) {
    return { ok: false, error: "Field 'tags' must be an array of strings." };
  }
  if (rawTags.length === 0 || rawTags.length > MAX_REVALIDATE_TAGS) {
    return {
      ok: false,
      error: `Field 'tags' must contain between 1 and ${MAX_REVALIDATE_TAGS} items.`
    };
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawTags.length; i += 1) {
    const tag = rawTags[i];
    if (typeof tag !== "string") {
      return { ok: false, error: `Tag at index ${i} must be a string.` };
    }
    if (tag.trim().length === 0 || tag.length > MAX_REVALIDATE_TAG_LENGTH) {
      return {
        ok: false,
        error: `Tag at index ${i} must be non-empty and at most ${MAX_REVALIDATE_TAG_LENGTH} characters.`
      };
    }
    if (CONTROL_CHAR_REGEX.test(tag)) {
      return { ok: false, error: `Tag at index ${i} contains forbidden control characters.` };
    }
    if (!seen.has(tag)) {
      seen.add(tag);
      unique.push(tag);
    }
  }

  return { ok: true, tags: unique };
}
