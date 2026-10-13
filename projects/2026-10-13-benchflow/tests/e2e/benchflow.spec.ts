import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Benchflow browser journeys.
 *
 * These tests drive the real production build (compiled Preact client + Hapi
 * API + seeded SQLite) through visible controls, so a pass proves the UI, the
 * HTTP contract and the storage rules agree. The Playwright webServer starts
 * `npm start` against `.tmp/e2e.sqlite`, which `tests/e2e/global-setup.ts`
 * deletes before boot, and every window is interpreted in UTC so the
 * `datetime-local` values below map onto the seeded UTC booking windows.
 *
 * The suite is serial and shares one seeded database: the booking journey
 * reserves a slot on 2026-11-25 that no other test uses, the inventory journey
 * adds filament stock, and the failure journey only renders rejected errors.
 */
test.use({ timezoneId: 'UTC' });
test.describe.configure({ mode: 'serial' });

/* -------------------------------------------------------------------------- */
/* Fixtures and helpers                                                       */
/* -------------------------------------------------------------------------- */

const NEW_BOOKING_PURPOSE = 'E2E benchflow booking';
const NEW_BOOKING_START = '2026-11-25T09:00';
const NEW_BOOKING_END = '2026-11-25T11:00';

/** Overlaps the seeded confirmed booking-ava-cnc window (2026-10-15 09:00-10:30 UTC). */
const CONFLICT_START = '2026-10-15T09:30';
const CONFLICT_END = '2026-10-15T10:30';

const ADJUSTMENT_AMOUNT = 250;
const ADJUSTMENT_REASON = 'E2E restock delivery';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

const CONFLICT_MESSAGE = /conflict|overlap|already has|already booked/i;

async function openPage(page: Page, name: string): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Primary', exact: true });
  await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
}

async function waitForSchedule(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Booking schedule', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New booking' }).first()).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
}

function bookingRow(page: Page, marker: string): Locator {
  return page.locator('tr[data-booking-id]').filter({ hasText: marker }).first();
}

/** Reads a labelled stat value ("On hand", ...) out of a material card. */
async function readCardStat(card: Locator, label: string): Promise<number> {
  const text = await card.innerText();
  const match = new RegExp(`${label}\\s*([\\d,.]+)`).exec(text);
  if (!match) {
    throw new Error(`No "${label}" value found in card text: ${text}`);
  }
  return Number(match[1]?.replace(/,/g, ''));
}

function materialCard(page: Page, name: string): Locator {
  return page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
}

/* -------------------------------------------------------------------------- */
/* Journey 1: dashboard -> schedule -> create booking -> reload persistence   */
/* -------------------------------------------------------------------------- */

test('creates a booking from the schedule and it survives a reload', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Workspace dashboard', level: 1 })).toBeVisible();

  await openPage(page, 'Schedule');
  await waitForSchedule(page);

  if ((await bookingRow(page, NEW_BOOKING_PURPOSE).count()) === 0) {
    await page.getByRole('button', { name: 'New booking' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Member').selectOption('member-ava');
    await dialog.getByLabel('Machine').selectOption('machine-cnc-01');
    await dialog.getByLabel('Starts at').fill(NEW_BOOKING_START);
    await dialog.getByLabel('Ends at').fill(NEW_BOOKING_END);
    await dialog.getByLabel('Purpose').fill(NEW_BOOKING_PURPOSE);
    await dialog.getByLabel('Material 1').selectOption('material-plywood');
    await dialog.getByLabel('Quantity 1').fill('2');

    await dialog.getByRole('button', { name: 'Create booking' }).click();

    await expect(
      page
        .getByTestId('toast')
        .filter({ hasText: 'Booking created for Ava Chen on ShopBot CNC Router.' }),
    ).toBeVisible();
    await expect(dialog).not.toBeVisible();
  }

  const row = bookingRow(page, NEW_BOOKING_PURPOSE);
  await expect(row).toBeVisible();
  await expect(row.getByText('Requested', { exact: true })).toBeVisible();
  await expect(row.getByText('$90.00', { exact: true })).toBeVisible();

  // Reload: the booking must come back from SQLite, not from client state.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Workspace dashboard', level: 1 })).toBeVisible();
  await openPage(page, 'Schedule');
  await waitForSchedule(page);
  await expect(bookingRow(page, NEW_BOOKING_PURPOSE)).toBeVisible();
  await expect(
    bookingRow(page, NEW_BOOKING_PURPOSE).getByText('Requested', { exact: true }),
  ).toBeVisible();
});

/* -------------------------------------------------------------------------- */
/* Journey 2: inventory adjustment -> changed stock -> activity ledger        */
/* -------------------------------------------------------------------------- */

test('adjusts material stock and shows the event in the activity ledger', async ({ page }) => {
  await page.goto('/');
  await openPage(page, 'Inventory');

  await expect(page.getByRole('heading', { name: 'Material inventory', level: 2 })).toBeVisible();
  const card = materialCard(page, 'PLA Filament (Black)');
  await expect(card).toBeVisible();
  const before = await readCardStat(card, 'On hand');

  await card.getByRole('button', { name: 'Adjust stock' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Adjust PLA Filament (Black)' })).toBeVisible();

  await dialog.getByLabel(/^Amount/).fill(String(ADJUSTMENT_AMOUNT));
  await dialog.getByLabel('Reason').fill(ADJUSTMENT_REASON);
  await dialog.getByRole('button', { name: 'Record adjustment' }).click();

  await expect(
    page.getByTestId('toast').filter({ hasText: /Adjusted PLA Filament \(Black\) by \+250 grams/ }),
  ).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await expect
    .poll(async () => readCardStat(card, 'On hand'), {
      message: 'material card shows the increased on-hand count',
    })
    .toBe(before + ADJUSTMENT_AMOUNT);

  await openPage(page, 'Activity');
  await expect(page.getByRole('heading', { name: 'Activity history', level: 1 })).toBeVisible();
  const timeline = page.getByTestId('activity-timeline');
  await expect(timeline).toBeVisible();
  await expect(timeline.getByText(new RegExp(ADJUSTMENT_REASON))).toBeVisible();
});

/* -------------------------------------------------------------------------- */
/* Failure path: overlapping booking                                      */
/* -------------------------------------------------------------------------- */

test('shows the API conflict message instead of reporting success', async ({ page }) => {
  await page.goto('/');
  await openPage(page, 'Schedule');
  await waitForSchedule(page);

  await page.getByRole('button', { name: 'New booking' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('Member').selectOption('member-ava');
  await dialog.getByLabel('Machine').selectOption('machine-cnc-01');
  await dialog.getByLabel('Starts at').fill(CONFLICT_START);
  await dialog.getByLabel('Ends at').fill(CONFLICT_END);
  await dialog.getByLabel('Purpose').fill('E2E conflict attempt');

  await dialog.getByRole('button', { name: 'Create booking' }).click();

  // The API's 409 message is shown in the form and as an error toast.
  const formError = dialog.getByRole('alert');
  await expect(formError).toBeVisible();
  await expect(formError).toHaveText(CONFLICT_MESSAGE);
  await expect(page.getByTestId('toast').filter({ hasText: CONFLICT_MESSAGE })).toBeVisible();

  // No success anywhere: no success toast, no new row, modal stays open.
  await expect(page.getByText(/Booking created for/i)).toHaveCount(0);
  await expect(bookingRow(page, 'E2E conflict attempt')).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

/* -------------------------------------------------------------------------- */
/* Transition journey: confirm a requested booking                            */
/* -------------------------------------------------------------------------- */

test('confirms a requested booking from the schedule and persists the status', async ({ page }) => {
  await page.goto('/');
  await openPage(page, 'Schedule');
  await waitForSchedule(page);

  const row = page.locator('tr[data-booking-id="booking-dee-laser-next"]');
  await expect(row).toBeVisible();

  const confirm = row.getByRole('button', { name: 'Confirm' });
  if ((await confirm.count()) > 0) {
    await expect(row.getByText('Requested', { exact: true })).toBeVisible();
    await confirm.click();
    await expect(
      page.getByTestId('toast').filter({ hasText: 'Booking for Dee Nakamura is now confirmed.' }),
    ).toBeVisible();
  }
  await expect(row.getByText('Confirmed', { exact: true })).toBeVisible();

  await page.reload();
  await openPage(page, 'Schedule');
  await waitForSchedule(page);
  await expect(
    page
      .locator('tr[data-booking-id="booking-dee-laser-next"]')
      .getByText('Confirmed', { exact: true }),
  ).toBeVisible();
});

/* -------------------------------------------------------------------------- */
/* Keyboard journey: the booking dialog is dismissible without a mouse        */
/* -------------------------------------------------------------------------- */

test('closes the booking dialog with Escape and restores focus to its opener', async ({ page }) => {
  await page.goto('/');
  await openPage(page, 'Schedule');
  await waitForSchedule(page);

  const opener = page.getByRole('button', { name: 'New booking' }).first();
  await opener.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Member')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

/* -------------------------------------------------------------------------- */
/* Mobile layout and navigation landmark                                      */
/* -------------------------------------------------------------------------- */

test.describe('mobile layout', () => {
  test.use({ viewport: MOBILE_VIEWPORT });

  test('keeps a navigation landmark and avoids horizontal overflow at 390px', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Workspace dashboard', level: 1 }),
    ).toBeVisible();

    const mobileNav = page.getByRole('navigation', { name: 'Primary compact', exact: true });
    await expect(mobileNav).toBeVisible();

    await mobileNav.getByRole('button', { name: 'Inventory' }).click();
    await expect(page.getByRole('heading', { name: 'Material inventory', level: 2 })).toBeVisible();

    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      bodyScrollWidth: document.body.scrollWidth,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
    expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
  });
});
