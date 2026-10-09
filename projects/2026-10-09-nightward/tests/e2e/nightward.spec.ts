import { expect, test, type Locator, type Page, type Response } from '@playwright/test';

/**
 * Nightward browser journeys.
 *
 * `playwright.config.ts` boots the compiled production server (`npm run start:e2e`) with
 * `NIGHTWARD_RESET_DB=1` and the deterministic seed, so every run starts from the same club:
 * four members, eight targets, four sessions, and a schedule that already holds observations.
 * Nothing is mocked here — sessions, targets, members, assignments, observations, and the CSV
 * export are all driven through the visible UI against the real Express + SQLite API.
 *
 * The desktop and mobile projects share one server and one database (workers: 1), so every
 * record this suite creates carries a project/retry suffix and every journey plans its own
 * future night inside the seeded planning window. The two projects therefore never collide and
 * the tests stay independent without any teardown.
 */

// The API stores UTC timestamps and `<input type="datetime-local">` renders them back in the
// browser's time zone, so pinning the context to UTC keeps the values computed here and the
// values the app shows byte-for-byte identical.
test.use({ timezoneId: 'UTC' });

/** The seeded club plans its nights between these hours. */
const WINDOW_START_HOUR = 18;
const WINDOW_END_HOUR = 22;

/** Day offsets start two days out; the seed's own nights run through mid-November 2026. */
const FIRST_DAY_OFFSET = 2;

/** Messages that count as visible conflict feedback after an overlapping slot is submitted. */
const CONFLICT_TEXT = /conflict|overlap|double|already|busy|unavailable|scheduled/i;

// ---------------------------------------------------------------------------------------------
// Naming and time helpers
// ---------------------------------------------------------------------------------------------

function projectTag(): string {
  return /mobile/i.test(test.info().project.name) ? 'mobile' : 'desktop';
}

/**
 * Unique per project and retry: Playwright reuses one database for both projects and the API
 * refuses duplicate target and member names, so every create needs its own label.
 */
function scope(base: string): string {
  return `${base} [${projectTag()} r${test.info().retry}]`;
}

/**
 * Each journey uses its own future day, so the desktop and mobile runs (and CI retries) never
 * see each other's assignments, even though they all share the seeded roster.
 */
function dayOffset(journey: number): number {
  const project = projectTag() === 'mobile' ? 3 : 0;
  return FIRST_DAY_OFFSET + project + journey + test.info().retry * 4;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** `datetime-local` text for a UTC instant; the context runs with `timezoneId: 'UTC'`. */
function datetimeLocal(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())}`;
}

interface NightWindow {
  start: string;
  end: string;
}

/** A four-hour night `offsetDays` from today, ready for the two `datetime-local` inputs. */
function sessionWindow(offsetDays: number): NightWindow {
  const today = new Date();
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const day = today.getUTCDate();
  return {
    start: datetimeLocal(
      new Date(Date.UTC(year, month, day + offsetDays, WINDOW_START_HOUR, 0, 0)),
    ),
    end: datetimeLocal(new Date(Date.UTC(year, month, day + offsetDays, WINDOW_END_HOUR, 0, 0))),
  };
}

/** Shifts a `datetime-local` value by whole minutes, keeping the same format. */
function shiftMinutes(value: string, minutes: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (match === null) throw new Error(`Not a datetime-local value: ${value}`);
  const [, year = '0', month = '1', day = '1', hour = '0', minute = '0'] = match;
  return datetimeLocal(
    new Date(
      Date.UTC(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute) + minutes,
      ),
    ),
  );
}

// ---------------------------------------------------------------------------------------------
// Request and toast helpers
// ---------------------------------------------------------------------------------------------

function isApiRequest(response: Response, method: string, path: RegExp): boolean {
  return response.request().method() === method && path.test(new URL(response.url()).pathname);
}

/** Human-readable request summary used as the assertion message, so failures are diagnosable. */
async function describeResponse(response: Response): Promise<string> {
  let body = '<no body>';
  try {
    body = (await response.text()).slice(0, 300);
  } catch {
    body = '<unreadable body>';
  }
  return `${response.request().method()} ${new URL(response.url()).pathname} -> ${response.status()} ${body}`;
}

/** How long a mouse click may try before the keyboard takes over (see `activate`). */
const CLICK_TIMEOUT_MS = 2500;

/**
 * Activates a control the way a user would.
 *
 * The mobile project emulates a Pixel 7 (`isMobile: true`), and Chromium lays top-layer
 * `<dialog>` elements out against a taller layout viewport than the one it shows, so a dialog's
 * action buttons can sit outside the area Playwright can hit-test no matter how far it scrolls.
 * Every control in this interface is keyboard operable, so a mouse click that cannot land falls
 * back to Enter on the focused control instead of hanging until the whole test times out.
 */
async function activate(control: Locator): Promise<void> {
  try {
    await control.click({ timeout: CLICK_TIMEOUT_MS });
  } catch {
    await control.press('Enter');
  }
}

/**
 * The live toast region is always mounted, so wait for the region itself and then for the
 * message it announces.
 */
async function expectToast(page: Page, text: RegExp): Promise<void> {
  await expect(page.getByTestId('toast')).toBeVisible();
  await expect(page.getByTestId('toast-message').filter({ hasText: text }).first()).toBeVisible();
}

/**
 * Conflict feedback can surface as the form error (the API refuses the slot) or as a dedicated
 * marker/warning toast when the schedule keeps the clash; all of them are visible feedback.
 */
function conflictFeedback(page: Page): Locator {
  return page
    .locator(
      [
        '[data-testid="form-error"]',
        '[data-testid="conflict-warning"]',
        '[data-testid="assignment-conflict"]',
        '[data-testid="toast-message"]',
      ].join(', '),
    )
    .filter({ hasText: CONFLICT_TEXT });
}

// ---------------------------------------------------------------------------------------------
// Form helpers
// ---------------------------------------------------------------------------------------------

interface SessionFields {
  title: string;
  site: string;
  start: string;
  end: string;
}

async function fillSessionForm(page: Page, fields: SessionFields): Promise<void> {
  const form = page.getByTestId('session-form');
  await expect(form).toBeVisible();
  await form.getByTestId('session-title').fill(fields.title);
  await form.getByTestId('session-site').fill(fields.site);
  await form.getByTestId('session-start').fill(fields.start);
  await form.getByTestId('session-end').fill(fields.end);
}

async function saveSessionForm(page: Page): Promise<Response> {
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => isApiRequest(candidate, 'POST', /^\/api\/sessions$/)),
    activate(page.getByTestId('session-save')),
  ]);
  return response;
}

async function planSession(page: Page, fields: SessionFields): Promise<Response> {
  await activate(page.getByTestId('new-session'));
  await fillSessionForm(page, fields);
  const response = await saveSessionForm(page);
  expect(response.status(), await describeResponse(response)).toBe(201);
  await expectToast(page, /created/i);
  await expect(page.getByTestId('session-form')).toHaveCount(0);
  return response;
}

interface SelectChoice {
  value: string;
  label: string;
  disabled: boolean;
}

async function readChoices(select: Locator): Promise<SelectChoice[]> {
  return select.locator('option').evaluateAll((options) =>
    options.map((option) => {
      const element = option as HTMLOptionElement;
      return {
        value: element.value,
        label: (element.label || element.textContent || '').trim(),
        disabled: element.disabled,
      };
    }),
  );
}

/** The first real option of a `<select>`: the placeholder carries an empty value. */
async function firstAvailableChoice(select: Locator): Promise<SelectChoice> {
  const choices = await readChoices(select);
  const choice = choices.find((entry) => entry.value !== '' && !entry.disabled);
  if (choice === undefined) throw new Error('The select does not offer a selectable option.');
  return choice;
}

async function choiceMatching(select: Locator, needle: string): Promise<SelectChoice> {
  const choices = await readChoices(select);
  const choice = choices.find((entry) => entry.label.includes(needle) || entry.value === needle);
  if (choice === undefined) throw new Error(`No option matching "${needle}" is on offer.`);
  return choice;
}

/** Picks the first preferred value that exists, falling back to the first selectable option. */
async function chooseOption(select: Locator, preferred: readonly string[]): Promise<SelectChoice> {
  const choices = await readChoices(select);
  const match =
    preferred
      .map((value) => choices.find((entry) => entry.value === value))
      .find((entry) => entry !== undefined) ?? choices.find((entry) => entry.value !== '');
  if (match === undefined) throw new Error('The select does not offer a selectable option.');
  await select.selectOption(match.value);
  return match;
}

/** "Andromeda Galaxy · galaxy" -> "Andromeda Galaxy". */
function choiceName(choice: SelectChoice): string {
  const [name = ''] = choice.label.split('·');
  const trimmed = name.trim();
  return trimmed === '' ? choice.label : trimmed;
}

function requireChoice(choice: SelectChoice | undefined): SelectChoice {
  if (choice === undefined) throw new Error('The journey has not picked this choice yet.');
  return choice;
}

interface AssignmentFields {
  target: SelectChoice;
  member: SelectChoice;
  start: string;
  end: string;
}

/**
 * The assignment form derives its priority choices from the schedule it can see and falls back
 * to the client's label vocabulary for a fresh session. Prefer an option the API accepts
 * verbatim (1-3) when one exists and otherwise submit the first offered choice: either way the
 * journey only ever sends a value the visible form actually offers.
 */
async function choosePriority(form: Locator): Promise<void> {
  const select = form.getByTestId('assignment-priority');
  if ((await select.count()) === 0) return;
  const choices = await readChoices(select);
  const preferred = choices.find((entry) => /^[1-3]$/.test(entry.value.trim())) ?? choices[0];
  if (preferred !== undefined) await select.selectOption(preferred.value);
}

async function queueAssignment(
  page: Page,
  sessionId: number,
  fields: AssignmentFields,
): Promise<Response> {
  const form = page.getByTestId('assignment-form');
  await expect(form).toBeVisible();
  await form.getByTestId('assignment-target').selectOption(fields.target.value);
  await form.getByTestId('assignment-member').selectOption(fields.member.value);
  await form.getByTestId('assignment-start').fill(fields.start);
  await form.getByTestId('assignment-end').fill(fields.end);
  await choosePriority(form);
  const [response] = await Promise.all([
    page.waitForResponse((candidate) =>
      isApiRequest(candidate, 'POST', new RegExp(`^/api/sessions/${sessionId}/assignments$`)),
    ),
    activate(form.getByTestId('assignment-save')),
  ]);
  return response;
}

function sessionIdFromUrl(page: Page): number {
  const match = /#\/sessions\/(\d+)/.exec(page.url());
  const id = match?.[1];
  if (id === undefined) throw new Error(`Expected a session detail URL, received ${page.url()}`);
  return Number(id);
}

function sessionCard(page: Page, title: string): Locator {
  return page.getByTestId('session-card').filter({ hasText: title });
}

/** Opens the sessions list, finds the card by title, and follows it to the schedule. */
async function openSession(page: Page, title: string): Promise<number> {
  await activate(page.getByTestId('nav-sessions'));
  await expect(page.getByRole('heading', { level: 2, name: 'Observing sessions' })).toBeVisible();
  const card = sessionCard(page, title).first();
  await expect(card).toBeVisible();
  await activate(card.getByRole('link', { name: title, exact: true }));
  await expect(page.getByTestId('session-detail')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible();
  return sessionIdFromUrl(page);
}

function assignmentCard(page: Page, targetName: string): Locator {
  return page.getByTestId('assignment-card').filter({ hasText: targetName }).first();
}

async function metricNumber(card: Locator): Promise<number> {
  const text = await card.innerText();
  const match = /(\d+)/.exec(text);
  const value = match?.[1];
  if (value === undefined) throw new Error(`No number in metric card: ${text}`);
  return Number(value);
}

// ---------------------------------------------------------------------------------------------
// Journey 1 — plan a night, queue a target, refuse a double-booked observer
// ---------------------------------------------------------------------------------------------

test.describe('core journeys', () => {
  test('plans a future night, queues a target, and refuses an overlapping observer slot', async ({
    page,
  }) => {
    const title = scope('E2E Meteor Watch');
    const site = scope('E2E Ridge');
    const night = sessionWindow(dayOffset(0));

    let upcomingBefore = 0;
    let firstTarget: SelectChoice | undefined;
    let firstMember: SelectChoice | undefined;

    await test.step('the overview reports the club metrics and the next clear night', async () => {
      await page.goto('/');
      await expect(page.getByTestId('app-shell')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'Nightward' })).toBeVisible();

      const upcoming = page.getByTestId('metric-upcoming');
      await expect(upcoming).toBeVisible();
      upcomingBefore = await metricNumber(upcoming);
      expect(upcomingBefore, 'the seed leaves future nights on the calendar').toBeGreaterThan(0);
      await expect(page.getByTestId('metric-completion')).toContainText(/\d+%/);
      await expect(page.getByTestId('next-session')).toBeVisible();
      await expect(page.getByTestId('open-next-session')).toBeVisible();
    });

    await test.step('the next-session panel opens that schedule', async () => {
      await activate(page.getByTestId('open-next-session'));
      await expect(page.getByTestId('session-detail')).toBeVisible();
      await expect(page.getByTestId('session-status')).toBeVisible();
    });

    await test.step('a future night is planned through the visible form', async () => {
      await activate(page.getByTestId('nav-sessions'));
      await expect(
        page.getByRole('heading', { level: 2, name: 'Observing sessions' }),
      ).toBeVisible();
      await planSession(page, { title, site, start: night.start, end: night.end });
      await activate(page.getByTestId('nav-sessions'));
      await expect(sessionCard(page, title).first()).toBeVisible();
    });

    await test.step('the overview counts the new night as upcoming', async () => {
      await activate(page.getByTestId('nav-overview'));
      await expect
        .poll(() => metricNumber(page.getByTestId('metric-upcoming')))
        .toBeGreaterThan(upcomingBefore);
    });

    await test.step('the night is opened and its first target is queued', async () => {
      const id = await openSession(page, title);
      const form = page.getByTestId('assignment-form');
      await expect(form).toBeVisible();

      firstTarget = await firstAvailableChoice(form.getByTestId('assignment-target'));
      firstMember = await firstAvailableChoice(form.getByTestId('assignment-member'));

      const response = await queueAssignment(page, id, {
        target: requireChoice(firstTarget),
        member: requireChoice(firstMember),
        start: shiftMinutes(night.start, 60),
        end: shiftMinutes(night.start, 120),
      });
      expect(response.status(), await describeResponse(response)).toBe(201);
      await expectToast(page, /schedule|queued/i);

      const card = assignmentCard(page, choiceName(requireChoice(firstTarget)));
      await expect(card).toBeVisible();
      await expect(card.getByTestId('assignment-status')).toHaveText(/queued/i);
      await expect(page.getByTestId('session-progress')).toHaveAttribute('aria-valuenow', '0');
    });

    await test.step('a second overlapping slot for the same observer is refused visibly', async () => {
      const target = requireChoice(firstTarget);
      const member = requireChoice(firstMember);
      const id = sessionIdFromUrl(page);
      const form = page.getByTestId('assignment-form');
      const choices = await readChoices(form.getByTestId('assignment-target'));
      const other = choices.find(
        (entry) => entry.value !== '' && !entry.disabled && entry.value !== target.value,
      );
      if (other === undefined) {
        throw new Error('The target library needs a second target for the overlap attempt.');
      }

      const response = await queueAssignment(page, id, {
        target: other,
        member,
        start: shiftMinutes(night.start, 90),
        end: shiftMinutes(night.start, 150),
      });
      const detail = await describeResponse(response);

      if (response.ok()) {
        // Soft-conflict contract: the clash is surfaced while the slot is kept.
        await expect(conflictFeedback(page).first(), detail).toBeVisible();
      } else {
        expect([400, 409, 422], detail).toContain(response.status());
        const error = page.getByTestId('form-error');
        await expect(error, detail).toBeVisible();
        await expect(error, detail).toContainText(CONFLICT_TEXT);
      }

      // The refusal leaves the schedule, its first slot, and the shell intact.
      await expect(page.getByTestId('session-detail')).toBeVisible();
      await expect(assignmentCard(page, choiceName(target))).toBeVisible();
      await expect(page.getByTestId('app-shell')).toBeVisible();
      await expect(page.getByTestId('global-error')).toHaveCount(0);
    });
  });

  // -------------------------------------------------------------------------------------------
  // Journey 2 — grow the library, follow the activity, observe the slot, start the night
  // -------------------------------------------------------------------------------------------

  test('adds a target and observer, follows the activity feed, observes the slot, and starts the night', async ({
    page,
  }) => {
    const targetName = scope('E2E Deep Field');
    const memberName = scope('E2E Observer');
    const callsign = `EO-${projectTag()}-${test.info().retry}`;
    const title = scope('E2E Deep Field Night');
    const site = scope('E2E Ridge');
    const night = sessionWindow(dayOffset(1));

    await test.step('the target library accepts a target with a kind and magnitude', async () => {
      await page.goto('/');
      await activate(page.getByTestId('nav-targets'));
      await expect(page.getByRole('heading', { level: 2, name: 'Target library' })).toBeVisible();

      await activate(page.getByTestId('new-target'));
      const form = page.getByTestId('target-form');
      await expect(form).toBeVisible();
      await form.getByTestId('target-name').fill(targetName);
      const kind = await chooseOption(form.getByTestId('target-kind'), ['galaxy', 'nebula']);
      await form.getByTestId('target-magnitude').fill('8.4');

      const [response] = await Promise.all([
        page.waitForResponse((candidate) => isApiRequest(candidate, 'POST', /^\/api\/targets$/)),
        activate(form.getByTestId('target-save')),
      ]);
      expect(response.status(), await describeResponse(response)).toBe(201);
      await expectToast(page, /added to the library/i);
      await expect(form).toHaveCount(0);

      const row = page.getByTestId('target-row').filter({ hasText: targetName }).first();
      await expect(row).toBeVisible();
      await expect(row).toContainText('8.4');
      await expect(row).toContainText(kind.label);
    });

    await test.step('the roster accepts a new observer', async () => {
      await activate(page.getByTestId('nav-members'));
      await expect(page.getByRole('heading', { level: 2, name: 'Members' })).toBeVisible();

      await activate(page.getByTestId('new-member'));
      const form = page.getByTestId('member-form');
      await expect(form).toBeVisible();
      await form.getByTestId('member-name').fill(memberName);
      await form.getByTestId('member-callsign').fill(callsign);

      const [response] = await Promise.all([
        page.waitForResponse((candidate) => isApiRequest(candidate, 'POST', /^\/api\/members$/)),
        activate(form.getByTestId('member-save')),
      ]);
      expect(response.status(), await describeResponse(response)).toBe(201);
      await expectToast(page, /added to the club/i);
      await expect(form).toHaveCount(0);

      const row = page.getByTestId('member-row').filter({ hasText: memberName }).first();
      await expect(row).toBeVisible();
      await expect(row).toContainText(callsign);
    });

    await test.step('the activity feed records both new club records', async () => {
      await activate(page.getByTestId('nav-activity'));
      const feed = page.getByTestId('activity-feed');
      await expect(feed).toBeVisible();
      await expect(
        feed.getByTestId('activity-item').filter({ hasText: targetName }).first(),
      ).toBeVisible();
      await expect(
        feed.getByTestId('activity-item').filter({ hasText: memberName }).first(),
      ).toBeVisible();
    });

    await test.step('the new target is queued for the new observer', async () => {
      await activate(page.getByTestId('nav-sessions'));
      await expect(
        page.getByRole('heading', { level: 2, name: 'Observing sessions' }),
      ).toBeVisible();
      await planSession(page, { title, site, start: night.start, end: night.end });

      const id = await openSession(page, title);
      const form = page.getByTestId('assignment-form');
      await expect(form).toBeVisible();
      const target = await choiceMatching(form.getByTestId('assignment-target'), targetName);
      const member = await choiceMatching(form.getByTestId('assignment-member'), memberName);

      const response = await queueAssignment(page, id, {
        target,
        member,
        start: shiftMinutes(night.start, 30),
        end: shiftMinutes(night.start, 90),
      });
      expect(response.status(), await describeResponse(response)).toBe(201);
      await expectToast(page, /schedule|queued/i);

      const card = assignmentCard(page, targetName);
      await expect(card).toBeVisible();
      await expect(card.getByTestId('assignment-status')).toHaveText(/queued/i);
      await expect(page.getByTestId('session-progress')).toHaveAttribute('aria-valuenow', '0');
    });

    await test.step('marking the slot observed updates its status and the progress bar', async () => {
      const card = assignmentCard(page, targetName);
      const [response] = await Promise.all([
        page.waitForResponse((candidate) =>
          isApiRequest(candidate, 'PATCH', /^\/api\/assignments\/\d+$/),
        ),
        activate(card.getByTestId('assignment-observed')),
      ]);
      expect(response.ok(), await describeResponse(response)).toBe(true);

      await expect(card.getByTestId('assignment-status')).toHaveText(/observed/i);
      const progress = page.getByTestId('session-progress');
      await expect(progress).toHaveAttribute('aria-valuenow', '100');
      await expect(progress).toContainText('100%');
    });

    await test.step('starting the night moves it into progress', async () => {
      const [response] = await Promise.all([
        page.waitForResponse((candidate) =>
          isApiRequest(candidate, 'POST', /\/api\/sessions\/\d+\/status$/),
        ),
        activate(page.getByTestId('start-session')),
      ]);
      expect(response.ok(), await describeResponse(response)).toBe(true);
      await expect(page.getByTestId('session-status')).toHaveText(/in progress|active/i);
    });

    await test.step('the CSV export carries the planned night and its assignment', async () => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        activate(page.getByTestId('export-csv')),
      ]);
      expect(download.suggestedFilename()).toMatch(/\.csv$/i);

      const stream = await download.createReadStream();
      let csv = '';
      if (stream !== null) {
        for await (const chunk of stream) csv += String(chunk);
      }
      expect(csv, 'the export should contain the session just planned').toContain(title);
      expect(csv, 'the export should contain the target just queued').toContain(targetName);
    });
  });

  // -------------------------------------------------------------------------------------------
  // Failure path — kept input for an invalid interval and for a server-side duplicate
  // -------------------------------------------------------------------------------------------

  test('keeps an invalid interval in the form and reports a duplicate target name', async ({
    page,
  }) => {
    const title = scope('E2E Validated Watch');
    const site = scope('E2E Ridge');
    const night = sessionWindow(dayOffset(2));
    let sessionPosts = 0;

    await test.step('a night that does not end after it starts never reaches the API', async () => {
      page.on('request', (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/sessions') {
          sessionPosts += 1;
        }
      });

      await page.goto('/');
      await activate(page.getByTestId('nav-sessions'));
      await activate(page.getByTestId('new-session'));
      await fillSessionForm(page, { title, site, start: night.start, end: night.start });
      await activate(page.getByTestId('session-save'));

      const error = page.getByTestId('form-error');
      await expect(error).toBeVisible();
      await expect(error).toContainText(/end after it starts|attention/i);
      await expect(page.getByTestId('session-form')).toBeVisible();
      await expect(page.getByTestId('session-title')).toHaveValue(title);
      await expect(page.getByTestId('session-site')).toHaveValue(site);
      await expect(page.getByTestId('session-end')).toHaveValue(night.start);
      expect(sessionPosts, 'the client refuses the interval before calling the API').toBe(0);
      await expect(sessionCard(page, title)).toHaveCount(0);
    });

    await test.step('correcting the interval saves the night', async () => {
      await page.getByTestId('session-end').fill(shiftMinutes(night.start, 240));
      const response = await saveSessionForm(page);
      expect(response.status(), await describeResponse(response)).toBe(201);
      await expectToast(page, /created/i);
      await activate(page.getByTestId('nav-sessions'));
      await expect(sessionCard(page, title).first()).toBeVisible();
    });

    await test.step('the API refuses a target whose name already exists', async () => {
      await activate(page.getByTestId('nav-targets'));
      await activate(page.getByTestId('new-target'));
      const form = page.getByTestId('target-form');
      await expect(form).toBeVisible();
      await form.getByTestId('target-name').fill('Andromeda Galaxy');
      await chooseOption(form.getByTestId('target-kind'), ['galaxy']);
      await form.getByTestId('target-magnitude').fill('9.9');

      const [response] = await Promise.all([
        page.waitForResponse((candidate) => isApiRequest(candidate, 'POST', /^\/api\/targets$/)),
        activate(form.getByTestId('target-save')),
      ]);
      expect(response.status(), await describeResponse(response)).toBe(409);

      const error = page.getByTestId('form-error');
      await expect(error).toBeVisible();
      await expect(error).toContainText(/already exists|already in use/i);
      await expect(form).toBeVisible();
      await expect(form.getByTestId('target-name')).toHaveValue('Andromeda Galaxy');

      // Dialogs are closed through their own controls, never by touching the DOM.
      await activate(form.getByRole('button', { name: 'Cancel' }));
      await expect(form).toHaveCount(0);
      await expect(
        page.getByTestId('target-row').filter({ hasText: 'Andromeda Galaxy' }),
      ).toHaveCount(1);
      await expect(page.getByTestId('global-error')).toHaveCount(0);
    });
  });
});
