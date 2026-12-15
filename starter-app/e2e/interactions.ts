// Shared helpers for the browser tests: layout checks, dropdown picking and the fake Google sign-in.
import { expect, type Page } from "@playwright/test";

// Checks the page does not scroll sideways and has no native select boxes.
export async function fits(page: Page) {
  // Checks the page and its viewport areas are no wider than the screen.
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll("#page-viewport")).every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
    ),
    page.url(),
  ).toBeTruthy();

  // Native select boxes are not allowed, so every dropdown must be the custom one.
  await expect(page.locator("select")).toHaveCount(0);
}

// Opens a custom dropdown, picks one option, and checks the menu fits on screen.
export async function choose(page: Page, field: string, option: RegExp) {
  // Opens the dropdown.
  const trigger = page.getByRole("combobox", { name: field, exact: true });
  await trigger.click();
  const menu = page.getByRole("listbox");
  await expect(menu).toBeVisible();

  // Checks the menu stays inside the screen edges.
  const rect = await menu.boundingBox();
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width + 1,
  );

  // Scrolls the wanted option into the middle, then clicks it.
  const item = page.getByRole("option", { name: option });
  await item.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await expect(item).toBeInViewport({ ratio: 0.95 });
  await item.click();
  await expect(menu).toBeHidden();
}

// Signs in with a fake Google account in the emulator popup.
export async function googleAccount(page: Page, email: string) {
  // Checks the page has no normal email or password fields.
  await expect(
    page.locator("input[type=password],input[type=email]"),
  ).toHaveCount(0);

  // Opens the Google sign-in popup.
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  const provider = await popup;
  await expect(provider).toHaveURL(/^http:\/\/127\.0\.0\.1:19098\//);
  provider.setDefaultTimeout(12000);
  // The emulator briefly displays its form before it loads the account list.
  // Wait for the list or its empty state, then deliberately open a new account.
  await expect(
    provider.getByText(
      /No Google\.com accounts exist|Please select an existing account/i,
    ),
  ).toBeVisible();

  // WebKit can paint the empty picker once before the emulator replaces
  // it with the loaded list. Retry only the navigation into the form.
  const add = provider.getByRole("button", { name: "Add new account" });
  const signIn = provider.getByRole("button", {
    name: /Sign in with Google.com/i,
  });
  await expect(async () => {
    if (await add.isVisible()) await add.click({ timeout: 1500 });
    await expect(signIn).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 12000 });

  // Fills in the new account details and signs in.
  await provider.locator("#email-input").fill(email);
  await provider.locator("#display-name-input").fill("Test User");
  await provider
    .getByRole("button", { name: /Sign in with Google.com/i })
    .click();

  // Waits until the app shows the signed-in email.
  await expect(page.getByText(email, { exact: true }).first()).toBeVisible();
}
