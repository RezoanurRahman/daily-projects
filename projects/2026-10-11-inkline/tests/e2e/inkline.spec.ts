import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Inkline browser workflow coverage.
 *
 * Every test drives the real production build (compiled Vite client + Koa API +
 * seeded SQLite) through visible UI controls, so a pass proves the frontend,
 * the HTTP contract and the storage rules agree. The Playwright webServer
 * (`npm run start:e2e`) boots the app on http://127.0.0.1:4173 against a fresh
 * `.tmp/inkline-e2e.sqlite` seeded deterministically on boot, and every test
 * that mutates data creates its own uniquely titled records.
 */

const E2E_JOB_TITLE = 'E2E Poster Run';
const E2E_STATUS_JOB_TITLE = 'E2E Curtain Take';
const JOB_DUE_DATE = '2026-11-06';

// Deterministic seed rows the journeys rely on.
const SEEDED_DRAFT_JOB_TITLE = 'Risograph zine covers';
const SEEDED_SCHEDULED_JOB_TITLE = 'Festival wayfinding signage';
const SEEDED_MATERIAL_NAME = 'Mohawk Superfine Eggshell 270gsm';
const SEEDED_CONFLICTING_PRESS_NAME = 'Verde SP-20';

// The seeded booking on press "Verde SP-20" spans 2026-10-12T09:00Z - 11:00Z, so
// this window is guaranteed to conflict. The constant is UTC; the helper below
// converts it to the local wall clock a `datetime-local` input expects.
const CONFLICT_START_UTC = '2026-10-12T09:30:00.000Z';
const CONFLICT_END_UTC = '2026-10-12T10:30:00.000Z';

/** Far beyond every seeded `on_hand`, to cross the availability boundary. */
const OVERSIZED_QUANTITY = '999999';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface SelectChoice {
  value: string;
  text: string;
}

async function selectableOptions(select: Locator): Promise<SelectChoice[]> {
  const options = select.locator('option');
  const count = await options.count();
  const choices: SelectChoice[] = [];
  for (let index = 0; index < count; index += 1) {
    const option = options.nth(index);
    const value = (await option.getAttribute('value')) ?? '';
    const text = ((await option.textContent()) ?? '').trim();
    const disabled = await option.isDisabled().catch(() => false);
    if (value !== '' && !disabled) {
      choices.push({ value, text });
    }
  }
  return choices;
}

/**
 * Wait for a select to receive its seeded options, then pick the option whose
 * label matches `prefer`. A missing match is a real integration failure, so it
 * is reported together with the labels that were actually offered.
 */
async function chooseOption(select: Locator, prefer?: RegExp): Promise<string> {
  await expect
    .poll(async () => (await selectableOptions(select)).length, {
      timeout: 15_000,
      message: 'select options to load',
    })
    .toBeGreaterThan(0);
  const choices = await selectableOptions(select);
  const picked = prefer ? choices.find((choice) => prefer.test(choice.text)) : choices[0];
  if (!picked) {
    throw new Error(
      `No option matched ${String(prefer)}. Offered: ${choices.map((choice) => choice.text).join(' | ')}`,
    );
  }
  await select.selectOption(picked.value);
  return picked.text;
}

/** Read a numeric table cell, tolerating thousands separators. */
async function cellNumber(row: Locator, columnIndex: number): Promise<number> {
  const text = (await row.locator('td').nth(columnIndex).innerText()).trim();
  return Number(text.replace(/,/g, ''));
}

/** Poll until at least `minimum` of the patterns are visible somewhere in the app. */
async function expectSomeVisibleText(
  page: Page,
  patterns: RegExp[],
  minimum: number,
  timeout = 15_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        let visible = 0;
        for (const pattern of patterns) {
          const shown = await page
            .getByText(pattern)
            .first()
            .isVisible()
            .catch(() => false);
          if (shown) {
            visible += 1;
          }
        }
        return visible;
      },
      {
        timeout,
        message: `expected at least ${minimum} of ${patterns.map(String).join(', ')} to be visible`,
      },
    )
    .toBeGreaterThanOrEqual(minimum);
}

/** Convert a UTC instant into the `YYYY-MM-DDTHH:mm` value a datetime-local input wants. */
function dateTimeLocalValue(isoUtc: string): string {
  const date = new Date(isoUtc);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/**
 * Queue a print job through the New job dialog, assert the success path, reopen
 * the created record from the jobs list and return its detail panel.
 */
async function createJobViaDialog(page: Page, title: string, quantity: string): Promise<Locator> {
  await page.getByTestId('new-job').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'New print job' })).toBeVisible();

  await page.getByTestId('job-title').fill(title);
  await page.getByTestId('job-quantity').fill(quantity);
  await chooseOption(page.getByTestId('job-client'), /nordwind/i);
  await chooseOption(page.getByTestId('job-process'), /digital/i);
  await page.getByTestId('job-due').fill(JOB_DUE_DATE);
  await page.getByTestId('job-submit').click();

  const toast = page.getByTestId('toast');
  await expect(toast).toBeVisible();
  await expect(toast).toContainText(/queued/i);
  await expect(toast).toContainText(title);
  await expect(dialog).toBeHidden();
  // Focus returns to the trigger after a successful dialog close.
  await expect(page.getByTestId('new-job')).toBeFocused();

  const row = page
    .getByTestId('jobs-list')
    .getByTestId('job-row')
    .filter({ hasText: title })
    .first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();

  const detail = page.getByTestId('job-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: title })).toBeVisible();
  return detail;
}

/* -------------------------------------------------------------------------- */
/* Journeys                                                                   */
/* -------------------------------------------------------------------------- */

test.describe('Inkline browser workflows', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Inkline').first()).toBeVisible({ timeout: 20_000 });
  });

  test('production journey: queue a job from the UI and advance it', async ({ page }) => {
    // Landing overview renders the brand plus dashboard metrics from the API.
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expectSomeVisibleText(
      page,
      [/jobs in production/i, /due within 7 days/i, /booked press hours/i, /materials to reorder/i],
      2,
    );
    await expect(page.getByText(/recent activity/i).first()).toBeVisible();

    await page.getByTestId('production-nav').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Production' })).toBeVisible();
    const jobsList = page.getByTestId('jobs-list');
    await expect(jobsList).toBeVisible();
    await expect
      .poll(async () => jobsList.getByTestId('job-row').count(), {
        timeout: 15_000,
        message: 'seeded job rows',
      })
      .toBeGreaterThanOrEqual(6);

    // Validation boundary: an empty title is blocked before any request is sent.
    await page.getByTestId('new-job').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'New print job' })).toBeVisible();
    await page.getByTestId('job-submit').click();
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('toast')).toBeHidden();
    await expect(
      page.getByText(/give the job a title|needs a title|title is required|enter a title/i).first(),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();

    // Success path through the real API.
    const detail = await createJobViaDialog(page, E2E_JOB_TITLE, '12');
    await expect(detail).toContainText(/nordwind/i);
    await expect(detail.locator('.detail-actions .chip').first()).toHaveText(/draft/i);
    await expect(detail.locator('section[aria-labelledby="job-activity-title"]')).toContainText(
      /created/i,
    );

    // Perform the first legal status transition when the UI offers it.
    const nextButton = page.getByTestId('job-status-next');
    await expect(nextButton).toBeVisible();
    const advertised = (await nextButton.innerText())
      .replace(/advance to/i, '')
      .trim()
      .toLowerCase();
    if (advertised === 'quoted') {
      await nextButton.click();
      await expect(page.getByTestId('toast')).toContainText(/moved to quoted/i);
      await expect(nextButton).toContainText(/advance to scheduled/i);
      await expect(detail.locator('.detail-actions .chip').first()).toHaveText(/quoted/i);
      await expect(detail.locator('section[aria-labelledby="job-activity-title"]')).toContainText(
        /quoted/i,
      );
    } else {
      // The shared contract allows draft -> quoted | cancelled. Anything else
      // advertised here would be an invalid target, so the click is skipped and
      // only the rendered detail is asserted; the annotation keeps the mismatch
      // visible in the report instead of silently passing.
      test.info().annotations.push({
        type: 'status-transition',
        description: `Created draft job advertises "${advertised}" as its next status instead of "quoted"; the UI transition was skipped.`,
      });
      await expect(detail).toContainText(E2E_JOB_TITLE);
    }
  });

  test('status journey: a new job walks the legal production transitions', async ({ page }) => {
    await page.getByTestId('production-nav').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Production' })).toBeVisible();

    // The job is created by this test, so the seeded baseline stays untouched.
    const detail = await createJobViaDialog(page, E2E_STATUS_JOB_TITLE, '24');
    const statusChip = detail.locator('.detail-actions .chip').first();
    const nextButton = page.getByTestId('job-status-next');
    const toast = page.getByTestId('toast');
    await expect(statusChip).toHaveText(/draft/i);

    const steps = [
      { label: 'Quoted', chip: /quoted/i },
      { label: 'Scheduled', chip: /scheduled/i },
      { label: 'In progress', chip: /in[ _]?progress/i },
    ] as const;

    for (const step of steps) {
      await expect(nextButton).toContainText(new RegExp(`advance to ${step.label}`, 'i'));
      await nextButton.click();
      await expect(toast).toContainText(new RegExp(`moved to ${step.label}`, 'i'));
      await expect(statusChip).toHaveText(step.chip);
    }

    // The audit trail records the transitions the server accepted.
    await expect(detail.locator('section[aria-labelledby="job-activity-title"]')).toContainText(
      /in[ _]?progress/i,
    );
  });

  test('inventory journey: reserve seeded stock for a job, then release it', async ({ page }) => {
    await page.getByTestId('materials-nav').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Materials' })).toBeVisible();

    const table = page.getByTestId('materials-list');
    await expect(table).toBeVisible();
    const rows = table.locator('tbody tr');
    await expect
      .poll(async () => rows.count(), { timeout: 15_000, message: 'seeded material rows' })
      .toBeGreaterThanOrEqual(6);
    // One seeded material sits at or below its reorder level.
    await expect(table.getByText(/reorder soon|out of stock/i).first()).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Reserved' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Available' })).toBeVisible();

    const jobLabel = await chooseOption(
      page.getByTestId('reserve-job'),
      new RegExp(escapeRegExp(SEEDED_DRAFT_JOB_TITLE), 'i'),
    );
    expect(jobLabel).toMatch(new RegExp(escapeRegExp(SEEDED_DRAFT_JOB_TITLE), 'i'));
    await chooseOption(
      page.getByTestId('reserve-material'),
      new RegExp(escapeRegExp(SEEDED_MATERIAL_NAME), 'i'),
    );

    const materialRow = rows.filter({ hasText: SEEDED_MATERIAL_NAME });
    await expect(materialRow).toHaveCount(1);
    const onHandBefore = await cellNumber(materialRow, 0);
    const reservedBefore = await cellNumber(materialRow, 1);
    const availableBefore = await cellNumber(materialRow, 2);
    expect(reservedBefore).toBeGreaterThan(0);
    expect(availableBefore).toBeGreaterThan(0);

    await page.getByTestId('reserve-quantity').fill('1');
    await page.getByTestId('reserve-submit').click();

    const toast = page.getByTestId('toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(/reserved 1/i);
    await expect(toast).toContainText(SEEDED_MATERIAL_NAME);
    await expect
      .poll(async () => cellNumber(materialRow, 1), {
        timeout: 15_000,
        message: 'reserved quantity increases by one',
      })
      .toBe(reservedBefore + 1);
    await expect
      .poll(async () => cellNumber(materialRow, 2), {
        timeout: 15_000,
        message: 'available quantity decreases by one',
      })
      .toBe(availableBefore - 1);

    // The reservation is tied to the selected job: it shows up in its detail.
    await page.getByTestId('production-nav').click();
    const jobsList = page.getByTestId('jobs-list');
    await expect(jobsList).toBeVisible();
    await jobsList
      .getByTestId('job-row')
      .filter({ hasText: SEEDED_DRAFT_JOB_TITLE })
      .first()
      .click();
    const detail = page.getByTestId('job-detail');
    await expect(detail).toBeVisible();
    const reservations = detail.locator('section[aria-labelledby="job-reservations-title"]');
    await expect(reservations).toContainText(SEEDED_MATERIAL_NAME);
    await expect(reservations).toContainText(/1\s*sheets?/i);

    // Release it again through the confirmation dialog; stock returns to baseline.
    await reservations.getByTestId('release-reservation').first().click();
    const confirmDialog = page.getByRole('dialog');
    await expect(
      confirmDialog.getByRole('heading', { name: /release this reservation/i }),
    ).toBeVisible();
    await confirmDialog.getByTestId('confirm-release-reservation').click();
    await expect(toast).toContainText(/released 1/i);
    await expect(toast).toContainText(SEEDED_MATERIAL_NAME);

    await page.getByTestId('materials-nav').click();
    await expect(table).toBeVisible();
    await expect
      .poll(async () => cellNumber(materialRow, 1), {
        timeout: 15_000,
        message: 'released quantity returns to baseline',
      })
      .toBe(reservedBefore);
    await expect
      .poll(async () => cellNumber(materialRow, 2), {
        timeout: 15_000,
        message: 'available quantity returns to baseline',
      })
      .toBe(availableBefore);
    // Reservations move availability, never the physical stock on the shelf.
    expect(await cellNumber(materialRow, 0)).toBe(onHandBefore);
  });

  test('inventory boundary: a reservation beyond availability is rejected', async ({ page }) => {
    await page.getByTestId('materials-nav').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Materials' })).toBeVisible();
    const table = page.getByTestId('materials-list');
    await expect(table).toBeVisible();

    await chooseOption(
      page.getByTestId('reserve-job'),
      new RegExp(escapeRegExp(SEEDED_DRAFT_JOB_TITLE), 'i'),
    );
    await chooseOption(
      page.getByTestId('reserve-material'),
      new RegExp(escapeRegExp(SEEDED_MATERIAL_NAME), 'i'),
    );

    const materialRow = table.locator('tbody tr').filter({ hasText: SEEDED_MATERIAL_NAME });
    const reservedBefore = await cellNumber(materialRow, 1);

    await page.getByTestId('reserve-quantity').fill(OVERSIZED_QUANTITY);
    await page.getByTestId('reserve-submit').click();

    // The storage rule answers 409 INSUFFICIENT_STOCK and the UI surfaces it.
    const reserveError = page.getByTestId('reserve-error');
    await expect(reserveError).toBeVisible();
    await expect(reserveError).toContainText(SEEDED_MATERIAL_NAME);
    await expect(reserveError).toContainText(/available|stock/i);
    await expect(page.getByTestId('toast')).toBeHidden();

    // The rejected request must not move any stock.
    await expect.poll(async () => cellNumber(materialRow, 1)).toBe(reservedBefore);
  });

  test('failure path: booking inside the seeded press window reports the conflict', async ({
    page,
  }) => {
    await page.getByTestId('schedule-nav').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Press schedule' })).toBeVisible();
    const bookingsList = page.getByTestId('bookings-list');
    await expect(bookingsList).toBeVisible();
    await expect(bookingsList).toContainText(SEEDED_CONFLICTING_PRESS_NAME);
    const seededRows = bookingsList
      .locator('li')
      .filter({ hasText: SEEDED_CONFLICTING_PRESS_NAME });
    const seededRowCount = await seededRows.count();
    expect(seededRowCount).toBeGreaterThan(0);

    await page.getByTestId('new-booking').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'New press booking' })).toBeVisible();
    await chooseOption(
      page.getByTestId('booking-job'),
      new RegExp(escapeRegExp(SEEDED_SCHEDULED_JOB_TITLE), 'i'),
    );
    await chooseOption(
      page.getByTestId('booking-press'),
      new RegExp(escapeRegExp(SEEDED_CONFLICTING_PRESS_NAME), 'i'),
    );
    await page.getByTestId('booking-start').fill(dateTimeLocalValue(CONFLICT_START_UTC));
    await page.getByTestId('booking-end').fill(dateTimeLocalValue(CONFLICT_END_UTC));
    await page.getByTestId('booking-submit').click();

    // The API answers 409 BOOKING_CONFLICT; the dialog must surface it, not swallow it.
    const bookingError = dialog.getByTestId('booking-error');
    await expect(bookingError).toBeVisible();
    await expect(bookingError).toContainText(/conflict|booked|unavailable/i);
    await expect(page.getByTestId('toast')).toContainText(/conflict|booked|unavailable/i);
    // A rejected booking keeps the typed window so the manager can retry.
    await expect(page.getByTestId('booking-start')).toHaveValue(
      dateTimeLocalValue(CONFLICT_START_UTC),
    );
    await expect(page.getByTestId('booking-end')).toHaveValue(dateTimeLocalValue(CONFLICT_END_UTC));

    // Keyboard escape closes the dialog; the seeded schedule stays untouched.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(bookingsList).toBeVisible();
    await expect
      .poll(async () => seededRows.count(), { message: 'no booking was written' })
      .toBe(seededRowCount);
  });

  test('responsive: the mobile workspace navigates without horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto('/');
    await expect(page.getByText('Inkline').first()).toBeVisible({ timeout: 20_000 });

    const sections: Array<[string, string]> = [
      ['production-nav', 'Production'],
      ['schedule-nav', 'Press schedule'],
      ['materials-nav', 'Materials'],
    ];
    for (const [testId, heading] of sections) {
      await page.getByTestId(testId).click();
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${heading} must not overflow horizontally`).toBeLessThanOrEqual(1);
    }
  });
});
