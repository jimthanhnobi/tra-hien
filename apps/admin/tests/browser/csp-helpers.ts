import { expect, type Page } from "@playwright/test";

/** Call before the first navigation, and the returned check once the page has done its work. */
export function watchContentSecurityPolicy(page: Page): () => void {
  const refused: string[] = [];
  page.on("console", message => {
    if (/Content Security Policy/i.test(message.text())) refused.push(message.text());
  });
  return () => expect(refused).toEqual([]);
}
