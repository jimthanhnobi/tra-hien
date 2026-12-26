import decode from "jsqr";
import { expect, type Locator, type Page } from "@playwright/test";

export type UiScope = Page | Locator;
export type SelectTarget = string | RegExp | Locator;
export type CustomOptionMatcher =
  | string
  | RegExp
  | {
      value?: string;
      label?: string | RegExp;
      exact?: boolean;
      search?: string;
    };

export interface SelectTriggerOptions {
  exact?: boolean;
}

export interface CustomSelectOptionInfo {
  value: string;
  label: string;
  disabled: boolean;
}

/** Keeps the page behind `pathname` opening for a second, so that what happens meanwhile can be tested. Call before `goto`. */
export async function slowNavigation(page: Page, pathname: string) {
  await page.route(url => url.pathname === pathname && url.searchParams.has("_rsc"), async route => {
    await new Promise(resolve => setTimeout(resolve, 1_000));
    await route.continue().catch(() => {});
  });
}

function isLocator(target: UiScope | SelectTarget): target is Locator {
  return (
    typeof target === "object" &&
    target !== null &&
    !(target instanceof RegExp) &&
    "page" in target &&
    typeof target.page === "function"
  );
}

function getPage(scope: UiScope): Page {
  return isLocator(scope) ? scope.page() : scope;
}

/**
 * Resolves a custom `<Select>` combobox trigger (`role="combobox"`).
 * Works whether the `<Select>` is named via `<label htmlFor>` or `aria-label`.
 */
export function getCustomSelectTrigger(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  options?: SelectTriggerOptions
): Locator {
  if (isLocator(labelOrTrigger)) {
    return labelOrTrigger;
  }
  return container.getByRole("combobox", {
    name: labelOrTrigger,
    exact: options?.exact
  });
}

async function openCustomSelectListbox(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  options?: SelectTriggerOptions
): Promise<{
  page: Page;
  trigger: Locator;
  content: Locator;
  listbox: Locator;
}> {
  const page = getPage(container);
  const trigger = getCustomSelectTrigger(container, labelOrTrigger, options);
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeEnabled();

  const listboxId = await trigger.getAttribute("aria-controls");
  const expanded = await trigger.getAttribute("aria-expanded");
  if (expanded !== "true") {
    await trigger.click();
  }

  const listbox = listboxId
    ? page.locator(`[id="${listboxId}"]`)
    : page.locator('[data-ui-select-content="true"] [role="listbox"]').last();
  await expect(listbox).toBeVisible();

  const content = page
    .locator('[data-ui-select-content="true"]')
    .filter({ has: listbox });
  return { page, trigger, content, listbox };
}

/**
 * Selects an option from a custom Radix Jade+Sage `<Select>` component.
 *
 * Matches in order:
 * 1. Explicit `{ value }` or string matching `role="option"[data-value="..."]`
 * 2. Exact accessible name match on `role="option"`
 * 3. Search-filtered or substring/RegExp match on `role="option"`
 *
 * Automatically interacts with the built-in search input when `options.length >= 8`
 * and waits for the dropdown to close (`aria-expanded="false"`).
 */
export async function selectCustomOption(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  optionLabelOrValue: CustomOptionMatcher,
  triggerOptions?: SelectTriggerOptions
): Promise<void> {
  const { trigger, content, listbox } = await openCustomSelectListbox(
    container,
    labelOrTrigger,
    triggerOptions
  );

  const searchInput = content.locator('input[type="text"]');
  const hasSearch = (await searchInput.count()) > 0;

  if (
    typeof optionLabelOrValue === "object" &&
    !(optionLabelOrValue instanceof RegExp)
  ) {
    if (optionLabelOrValue.search !== undefined && hasSearch) {
      await searchInput.fill(optionLabelOrValue.search);
    }

    if (optionLabelOrValue.value !== undefined) {
      const optionByValue = listbox.locator(
        `[role="option"][data-value=${JSON.stringify(optionLabelOrValue.value)}]`
      );
      await optionByValue.click();
    } else if (optionLabelOrValue.label !== undefined) {
      if (
        optionLabelOrValue.search === undefined &&
        typeof optionLabelOrValue.label === "string" &&
        hasSearch
      ) {
        const directMatch = listbox.getByRole("option", {
          name: optionLabelOrValue.label,
          exact: optionLabelOrValue.exact ?? true
        });
        if ((await directMatch.count()) === 0) {
          await searchInput.fill(optionLabelOrValue.label);
        }
      }
      const optionByLabel = listbox.getByRole("option", {
        name: optionLabelOrValue.label,
        exact: optionLabelOrValue.exact
      });
      await optionByLabel.click();
    } else {
      throw new Error(
        "selectCustomOption requires `value` or `label` when passing an option object."
      );
    }
  } else if (typeof optionLabelOrValue === "string") {
    const byValue = listbox.locator(
      `[role="option"][data-value=${JSON.stringify(optionLabelOrValue)}]`
    );
    if ((await byValue.count()) === 1) {
      await byValue.click();
    } else {
      const byExactName = listbox.getByRole("option", {
        name: optionLabelOrValue,
        exact: true
      });
      if ((await byExactName.count()) === 1) {
        await byExactName.click();
      } else {
        if (hasSearch) {
          await searchInput.fill(optionLabelOrValue);
          const filteredExact = listbox.getByRole("option", {
            name: optionLabelOrValue,
            exact: true
          });
          if ((await filteredExact.count()) === 1) {
            await filteredExact.click();
            await expect(trigger).toHaveAttribute("aria-expanded", "false");
            return;
          }
        }
        await listbox.getByRole("option", { name: optionLabelOrValue }).click();
      }
    }
  } else {
    await listbox.getByRole("option", { name: optionLabelOrValue }).click();
  }

  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

/**
 * Returns the trimmed visible label currently shown in a custom `<Select>` trigger.
 */
export async function getCustomSelectText(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  options?: SelectTriggerOptions
): Promise<string> {
  const trigger = getCustomSelectTrigger(container, labelOrTrigger, options);
  await expect(trigger).toBeVisible();
  return (await trigger.innerText()).trim();
}

/**
 * Returns the current `data-value` string of a custom `<Select>` trigger.
 */
export async function getCustomSelectValue(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  options?: SelectTriggerOptions
): Promise<string> {
  const trigger = getCustomSelectTrigger(container, labelOrTrigger, options);
  await expect(trigger).toBeVisible();
  return (await trigger.getAttribute("data-value")) ?? "";
}

/**
 * Auto-retrying assertion on a custom `<Select>` trigger's `data-value`.
 */
export async function expectCustomSelectValue(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  expectedValue: string | RegExp,
  options?: SelectTriggerOptions
): Promise<void> {
  const trigger = getCustomSelectTrigger(container, labelOrTrigger, options);
  await expect(trigger).toHaveAttribute("data-value", expectedValue);
}

/**
 * Auto-retrying assertion on a custom `<Select>` trigger's displayed label text.
 */
export async function expectCustomSelectText(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  expectedText: string | RegExp,
  options?: SelectTriggerOptions
): Promise<void> {
  const trigger = getCustomSelectTrigger(container, labelOrTrigger, options);
  await expect(trigger).toHaveText(expectedText);
}

/**
 * Opens a custom `<Select>`, reads all rendered `[role="option"]` entries,
 * then closes the dropdown with `Escape`.
 */
export async function getCustomSelectOptions(
  container: UiScope,
  labelOrTrigger: SelectTarget,
  options?: SelectTriggerOptions
): Promise<CustomSelectOptionInfo[]> {
  const { page, trigger, listbox } = await openCustomSelectListbox(
    container,
    labelOrTrigger,
    options
  );

  const items = await listbox.locator('[role="option"]').evaluateAll((nodes) =>
    nodes.map((node) => ({
      value: node.getAttribute("data-value") ?? "",
      label: (node.textContent ?? "").trim(),
      disabled: (node as HTMLButtonElement).disabled
    }))
  );

  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  return items;
}

/**
 * Locates an open centered `<Modal>` or `<ConfirmDialog>` (`role="dialog"`).
 */
export function getModal(
  page: Page,
  title?: string | RegExp,
  options?: { exact?: boolean }
): Locator {
  if (title !== undefined) {
    return page.getByRole("dialog", { name: title, exact: options?.exact });
  }
  return page.getByRole("dialog").last();
}

/**
 * Closes an open `<Modal>` via its standard close button and waits until hidden.
 */
export async function closeModal(modal: Locator): Promise<void> {
  await modal.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await expect(modal).toBeHidden();
}

/**
 * Confirms an open `<ConfirmDialog>` and waits until it closes.
 */
export async function confirmDialog(
  page: Page,
  confirmLabel: string | RegExp,
  title?: string | RegExp,
  options?: { exact?: boolean }
): Promise<void> {
  const dialog = getModal(page, title, options);
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: confirmLabel, exact: options?.exact })
    .click();
  await expect(dialog).toBeHidden();
}

/**
 * Clicks an anchor button inside `<SectionAnchorBar>` (e.g. Product Editor sections).
 */
export async function clickSectionAnchor(
  page: Page,
  label: string | RegExp,
  options?: { exact?: boolean; navName?: string | RegExp }
): Promise<void> {
  const nav = page.getByRole("navigation", {
    name: options?.navName ?? "Điều hướng nhanh các mục"
  });
  await nav
    .getByRole("button", { name: label, exact: options?.exact })
    .click();
}

/**
 * Clicks a `<SegmentedTabs>` item regardless of button (`role="tab"`) or link (`role="link"`) mode.
 */
export async function clickSegmentedTab(
  container: UiScope,
  label: string | RegExp,
  options?: { exact?: boolean }
): Promise<void> {
  const tab = container.getByRole("tab", {
    name: label,
    exact: options?.exact
  });
  const link = container.getByRole("link", {
    name: label,
    exact: options?.exact
  });
  await tab.or(link).click();
}

/** The text of the QR code in a PNG screenshot, read as a camera would. */
export async function readQr(page: Page, png: Buffer): Promise<string | undefined> {
  const { data, width, height } = await page.evaluate(async source => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return { data: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data), width: canvas.width, height: canvas.height };
  }, `data:image/png;base64,${png.toString("base64")}`);
  return decode(Uint8ClampedArray.from(data), width, height)?.data;
}
