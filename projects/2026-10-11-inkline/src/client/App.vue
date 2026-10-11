<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  JOBS_CSV_URL,
  MATERIAL_UNIT_OPTIONS,
  PROCESS_OPTIONS,
  activityTone,
  bookingStatusLabel,
  bookingTone,
  createBooking,
  createJob,
  createMaterial,
  createReservation,
  deleteBooking,
  durationHours,
  errorMessage,
  fetchAnalytics,
  fetchBookings,
  fetchClients,
  fetchDashboard,
  fetchJobDetail,
  fetchJobs,
  fetchMaterials,
  fetchPresses,
  formatDate,
  formatDateTime,
  formatDay,
  formatDueLabel,
  formatMaterialUnit,
  formatMetric,
  formatNumber,
  formatPercent,
  formatTimeRange,
  humanize,
  isApiError,
  isDueSoon,
  isOverdue,
  isTerminalStatus,
  isoStamp,
  jobMatchesQuery,
  jobStatusLabel,
  localInputToIso,
  materialSignal,
  nextStatusFor,
  pressStatusLabel,
  pressTone,
  processLabel,
  releaseReservation,
  statusTone,
  toDateTimeLocalValue,
  updateJob,
  updateJobStatus,
  type AnalyticsSummary,
  type Booking,
  type Client,
  type CreateBookingPayload,
  type CreateJobPayload,
  type CreateMaterialPayload,
  type DashboardSummary,
  type JobDetail,
  type JobListItem,
  type JobStatus,
  type Material,
  type MaterialUnit,
  type Press,
  type ProcessType,
  type Reservation,
  type UpdateJobPayload,
} from './api';

type ViewKey = 'overview' | 'production' | 'schedule' | 'materials';
type DialogName =
  'new-job' | 'new-booking' | 'new-material' | 'confirm-booking' | 'confirm-release' | null;
type ToastKind = 'success' | 'error';
type JobSortKey = 'due' | 'created' | 'title' | 'quantity';

interface NavItem {
  key: ViewKey;
  label: string;
  hint: string;
  testId: string;
}

interface LoadOptions {
  force?: boolean;
  quiet?: boolean;
}

/**
 * Form models mirror their inputs: `<input type="number">` hands back a number
 * (Vue keeps the native cast) while a cleared field arrives as an empty string.
 * Quantity-like fields are therefore typed as `string | number` and funnelled
 * through the helpers below before validation or submission.
 */
interface JobFormState {
  title: string;
  clientId: string;
  process: ProcessType;
  quantity: string | number;
  dueDate: string;
  notes: string;
}

interface EditFormState {
  title: string;
  process: ProcessType;
  quantity: string | number;
  dueDate: string;
  notes: string;
}

interface MaterialFormState {
  name: string;
  sku: string;
  unit: MaterialUnit;
  onHand: string | number;
  reorderPoint: string | number;
}

const NAV_ITEMS: NavItem[] = [
  { key: 'overview', label: 'Overview', hint: 'Studio pulse', testId: 'overview-nav' },
  { key: 'production', label: 'Production', hint: 'Job queue', testId: 'production-nav' },
  { key: 'schedule', label: 'Press schedule', hint: 'Bookings', testId: 'schedule-nav' },
  { key: 'materials', label: 'Materials', hint: 'Stock room', testId: 'materials-nav' },
];

const view = ref<ViewKey>('overview');
const isNarrow = ref(false);
const announcement = ref('');

const dashboard = ref<DashboardSummary | null>(null);
const analytics = ref<AnalyticsSummary | null>(null);
const jobs = ref<JobListItem[]>([]);
const clients = ref<Client[]>([]);
const presses = ref<Press[]>([]);
const bookings = ref<Booking[]>([]);
const materials = ref<Material[]>([]);

const loaded = reactive<Record<ViewKey, boolean>>({
  overview: false,
  production: false,
  schedule: false,
  materials: false,
});
const loading = reactive<Record<ViewKey, boolean>>({
  overview: false,
  production: false,
  schedule: false,
  materials: false,
});
const loadErrors = reactive<Record<ViewKey, string>>({
  overview: '',
  production: '',
  schedule: '',
  materials: '',
});

/* -------------------------------------------------------------------------- */
/* Feedback                                                                   */
/* -------------------------------------------------------------------------- */

const toast = ref<{ kind: ToastKind; message: string } | null>(null);
let toastTimer: number | null = null;

function showToast(message: string, kind: ToastKind = 'success'): void {
  toast.value = { kind, message };
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
    toastTimer = null;
  }, 5200);
}

function dismissToast(): void {
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  toast.value = null;
}

function announce(message: string): void {
  announcement.value = message;
}

/* -------------------------------------------------------------------------- */
/* Form input helpers                                                         */
/* -------------------------------------------------------------------------- */

/** Normalises a quantity-like field to the text the user typed. */
function inputText(value: string | number): string {
  if (typeof value === 'string') return value;
  return Number.isFinite(value) ? String(value) : '';
}

/** Parses a quantity-like field, or `null` when it is blank or not a number. */
function inputNumber(value: string | number): number | null {
  const text = inputText(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** `true` when the field holds a whole, strictly positive count. */
function isPositiveIntegerInput(value: string | number): boolean {
  const text = inputText(value).trim();
  return /^\d+$/.test(text) && Number(text) > 0;
}

/* -------------------------------------------------------------------------- */
/* Dialogs                                                                    */
/* -------------------------------------------------------------------------- */

const activeDialog = ref<DialogName>(null);
const dialogRoot = ref<HTMLElement | null>(null);
const confirmError = ref('');
const confirmSubmitting = ref(false);
let lastFocused: HTMLElement | null = null;

function openDialog(name: Exclude<DialogName, null>): void {
  lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  activeDialog.value = name;
  void nextTick(() => {
    const root = dialogRoot.value;
    const target = root?.querySelector<HTMLElement>('[data-autofocus]') ?? root;
    target?.focus();
  });
}

function closeDialog(): void {
  activeDialog.value = null;
  confirmError.value = '';
  void nextTick(() => lastFocused?.focus());
}

function onDialogKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  const root = dialogRoot.value;
  if (!root) return;
  const focusable = Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => element.offsetParent !== null || element === document.activeElement);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (activeDialog.value) {
    event.preventDefault();
    closeDialog();
    return;
  }
  if (selectedJobId.value !== null && isNarrow.value) {
    event.preventDefault();
    closeDetail();
  }
}

/* -------------------------------------------------------------------------- */
/* Loaders                                                                    */
/* -------------------------------------------------------------------------- */

async function loadOverview(options: LoadOptions = {}): Promise<void> {
  if (loading.overview) return;
  if (loaded.overview && !options.force) return;
  if (!options.quiet) {
    loading.overview = true;
    loadErrors.overview = '';
  }
  try {
    const [dashboardPayload, analyticsPayload] = await Promise.all([
      fetchDashboard(),
      fetchAnalytics(),
    ]);
    dashboard.value = dashboardPayload;
    analytics.value = analyticsPayload;
    loaded.overview = true;
    if (!options.quiet) announce('Studio overview loaded.');
  } catch (error) {
    if (!options.quiet) loadErrors.overview = errorMessage(error);
  } finally {
    if (!options.quiet) loading.overview = false;
  }
}

/** Best-effort refresh used after a mutation so dashboard counts stay honest. */
async function refreshDashboard(): Promise<void> {
  try {
    dashboard.value = await fetchDashboard();
    loaded.overview = true;
  } catch {
    /* Counts keep their previous values; the mutation already succeeded. */
  }
  try {
    analytics.value = await fetchAnalytics();
  } catch {
    /* Analytics is supplementary. */
  }
}

async function loadProduction(options: LoadOptions = {}): Promise<void> {
  if (loading.production) return;
  if (loaded.production && !options.force) return;
  if (!options.quiet) {
    loading.production = true;
    loadErrors.production = '';
  }
  try {
    jobs.value = await fetchJobs();
    loaded.production = true;
    syncReserveSelection();
    if (!options.quiet) announce(`Job queue loaded with ${formatNumber(jobs.value.length)} jobs.`);
  } catch (error) {
    if (!options.quiet) loadErrors.production = errorMessage(error);
  } finally {
    if (!options.quiet) loading.production = false;
  }
}

async function loadSchedule(options: LoadOptions = {}): Promise<void> {
  if (loading.schedule) return;
  if (loaded.schedule && !options.force) return;
  if (!options.quiet) {
    loading.schedule = true;
    loadErrors.schedule = '';
  }
  try {
    const [bookingRows, pressRows] = await Promise.all([fetchBookings(), fetchPresses()]);
    bookings.value = bookingRows;
    presses.value = pressRows;
    loaded.schedule = true;
    if (!options.quiet)
      announce(`Press schedule loaded with ${formatNumber(bookingRows.length)} bookings.`);
  } catch (error) {
    if (!options.quiet) loadErrors.schedule = errorMessage(error);
  } finally {
    if (!options.quiet) loading.schedule = false;
  }
}

async function loadMaterials(options: LoadOptions = {}): Promise<void> {
  if (loading.materials) return;
  if (loaded.materials && !options.force) return;
  if (!options.quiet) {
    loading.materials = true;
    loadErrors.materials = '';
  }
  try {
    materials.value = await fetchMaterials();
    loaded.materials = true;
    syncReserveSelection();
    if (!loaded.production) void loadProduction({ quiet: true });
    if (!options.quiet)
      announce(`Stock room loaded with ${formatNumber(materials.value.length)} materials.`);
  } catch (error) {
    if (!options.quiet) loadErrors.materials = errorMessage(error);
  } finally {
    if (!options.quiet) loading.materials = false;
  }
}

async function loadClients(): Promise<void> {
  if (clientsLoading.value || clients.value.length > 0) return;
  clientsLoading.value = true;
  clientsError.value = '';
  try {
    clients.value = await fetchClients();
  } catch (error) {
    clientsError.value = errorMessage(error);
  } finally {
    clientsLoading.value = false;
  }
}

function selectView(key: ViewKey): void {
  // On phones the job detail is a full-screen sheet: it belongs to a tap, not to
  // the section, so switching views drops it instead of covering the next list.
  if (isNarrow.value && selectedJobId.value !== null) closeDetail();
  view.value = key;
  announce(`${navLabel(key)} view.`);
  if (key === 'overview') void loadOverview();
  if (key === 'production') void loadProduction();
  if (key === 'schedule') void loadSchedule();
  if (key === 'materials') void loadMaterials();
}

function retryCurrentView(): void {
  if (view.value === 'overview') void loadOverview({ force: true });
  if (view.value === 'production') void loadProduction({ force: true });
  if (view.value === 'schedule') void loadSchedule({ force: true });
  if (view.value === 'materials') void loadMaterials({ force: true });
}

function navLabel(key: ViewKey): string {
  return NAV_ITEMS.find((item) => item.key === key)?.label ?? key;
}

const currentError = computed<string>(() => loadErrors[view.value]);
const currentLoading = computed<boolean>(() => loading[view.value]);

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

interface MetricCard {
  key: string;
  label: string;
  value: string;
  hint: string;
  tone: 'progress' | 'info' | 'accent' | 'danger';
}

function upcomingHours(rows: Booking[]): number {
  const now = Date.now();
  let total = 0;
  for (const booking of rows) {
    if (booking.status !== 'active') continue;
    const end = Date.parse(booking.endsAt);
    if (Number.isFinite(end) && end < now) continue;
    total += durationHours(booking.startsAt, booking.endsAt) ?? 0;
  }
  return Math.round(total * 10) / 10;
}

const dashboardCards = computed<MetricCard[]>(() => {
  const data = dashboard.value;
  const bookedHours = data
    ? upcomingHours(data.upcomingBookings)
    : loaded.schedule
      ? upcomingHours(bookings.value)
      : null;
  return [
    {
      key: 'active',
      label: 'Jobs in production',
      value: data ? formatMetric(data.activeJobs) : '—',
      hint: data ? `${formatNumber(data.totalJobs)} jobs on the desk` : 'Waiting for the API',
      tone: 'progress',
    },
    {
      key: 'due',
      label: 'Due within 7 days',
      value: data ? formatMetric(data.dueSoon.length) : '—',
      hint: 'Promised within 7 days',
      tone: 'info',
    },
    {
      key: 'hours',
      label: 'Booked press hours',
      value: bookedHours === null ? '—' : `${formatNumber(bookedHours)} h`,
      hint: 'Still ahead on the floor',
      tone: 'accent',
    },
    {
      key: 'stock',
      label: 'Materials to reorder',
      value: data ? formatMetric(data.lowStockMaterials.length) : '—',
      hint: 'At or below reorder point',
      tone: 'danger',
    },
  ];
});

const statusRows = computed(() => {
  const counts = dashboard.value?.jobsByStatus;
  if (!counts)
    return [] as {
      status: JobStatus;
      label: string;
      count: number;
      percent: number;
      tone: string;
    }[];
  const order: JobStatus[] = [
    'draft',
    'quoted',
    'scheduled',
    'in_progress',
    'quality_check',
    'ready',
    'delivered',
    'cancelled',
  ];
  const total = order.reduce((sum, status) => sum + counts[status], 0);
  return order
    .filter((status) => counts[status] > 0)
    .map((status) => ({
      status,
      label: jobStatusLabel(status),
      count: counts[status],
      percent: total > 0 ? Math.max(5, Math.round((counts[status] / total) * 100)) : 0,
      tone: statusTone(status),
    }));
});

const processRows = computed(() => {
  const counts = analytics.value?.jobsByProcess;
  if (!counts)
    return [] as { process: ProcessType; label: string; count: number; percent: number }[];
  const total = PROCESS_OPTIONS.reduce((sum, process) => sum + counts[process], 0);
  return PROCESS_OPTIONS.filter((process) => counts[process] > 0)
    .map((process) => ({
      process,
      label: processLabel(process),
      count: counts[process],
      percent: total > 0 ? Math.max(6, Math.round((counts[process] / total) * 100)) : 0,
    }))
    .sort((left, right) => right.count - left.count);
});

const busiestProcess = computed(() => processRows.value[0] ?? null);

const pressRows = computed(() =>
  (analytics.value?.pressUtilization ?? [])
    .filter((row) => row.bookedHours > 0 || row.utilizationPercent > 0)
    .sort((left, right) => right.utilizationPercent - left.utilizationPercent)
    .slice(0, 4)
    .map((row) => ({
      name: row.pressName,
      hours: row.bookedHours,
      percent: Math.min(100, Math.max(4, Math.round(row.utilizationPercent))),
      windowDays: row.windowDays,
    })),
);

function insightRows(): { label: string; value: string; hint: string }[] {
  const data = analytics.value;
  if (!data) return [];
  return [
    {
      label: 'Jobs delivered',
      value: formatNumber(data.completedJobs),
      hint: `${formatNumber(data.cancelledJobs)} cancelled of ${formatNumber(data.totalJobs)}`,
    },
    {
      label: 'On-time delivery',
      value: formatPercent(data.onTimeDeliveryRate),
      hint: `${formatNumber(data.onTimeDeliveries)} delivered on or before due date`,
    },
    {
      label: 'Average turnaround',
      value:
        data.averageTurnaroundDays === null
          ? '—'
          : `${formatNumber(data.averageTurnaroundDays)} days`,
      hint: 'Creation to delivery',
    },
    {
      label: 'Active bookings',
      value: formatNumber(data.activeBookings),
      hint: 'Press windows currently held',
    },
  ];
}

const dueSoonJobs = computed(() => (dashboard.value?.dueSoon ?? []).slice(0, 5));
const overviewBookings = computed(() => (dashboard.value?.upcomingBookings ?? []).slice(0, 5));
const overviewMaterials = computed(() => (dashboard.value?.lowStockMaterials ?? []).slice(0, 5));
const overviewActivity = computed(() => (dashboard.value?.recentActivity ?? []).slice(0, 6));

/* -------------------------------------------------------------------------- */
/* Production                                                                 */
/* -------------------------------------------------------------------------- */

const jobQuery = ref('');
const statusFilter = ref<'all' | JobStatus>('all');
const jobSort = ref<JobSortKey>('due');

function compareDates(left: string, right: string): number {
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  return (
    (Number.isFinite(leftTime) ? leftTime : Number.MAX_SAFE_INTEGER) -
    (Number.isFinite(rightTime) ? rightTime : Number.MAX_SAFE_INTEGER)
  );
}

const filteredJobs = computed<JobListItem[]>(() => {
  const rows = jobs.value.filter((job) => {
    if (statusFilter.value !== 'all' && job.status !== statusFilter.value) return false;
    return jobMatchesQuery(job, jobQuery.value);
  });
  const sorted = [...rows];
  sorted.sort((left, right) => {
    if (jobSort.value === 'title') return left.title.localeCompare(right.title);
    if (jobSort.value === 'quantity') return right.quantity - left.quantity;
    if (jobSort.value === 'created') return compareDates(right.createdAt, left.createdAt);
    return compareDates(left.dueDate, right.dueDate);
  });
  return sorted;
});

const statusChoices = computed(() => {
  const counts = dashboard.value?.jobsByStatus ?? null;
  const present = new Set(jobs.value.map((job) => job.status));
  return [...present]
    .sort((left, right) => (counts ? counts[right] - counts[left] : 0))
    .map((status) => ({
      value: status,
      label: jobStatusLabel(status),
      count: counts ? counts[status] : null,
    }));
});

const filtersActive = computed(() => jobQuery.value.trim() !== '' || statusFilter.value !== 'all');

function clearFilters(): void {
  jobQuery.value = '';
  statusFilter.value = 'all';
}

function jobRowLabel(job: JobListItem): string {
  const due = job.dueDate ? `due ${formatDate(job.dueDate)}` : 'no due date';
  return `${job.code}, ${job.title} — ${job.clientName}, ${formatNumber(job.quantity)} copies, ${due}`;
}

/**
 * `input[type=date]` value for a stored due date. Calendar dates pass through unchanged so
 * they never shift to the previous day west of UTC; timestamps keep the local conversion.
 */
function dateInputValue(value: string): string {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    return utc.toISOString().slice(0, 10) === value ? value : '';
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '';
  return toDateTimeLocalValue(new Date(parsed)).slice(0, 10);
}

/* Job detail --------------------------------------------------------------- */

const selectedJobId = ref<number | null>(null);
const jobDetail = ref<JobDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
const detailEl = ref<HTMLElement | null>(null);

const selectedJob = computed<JobListItem | null>(() => {
  if (jobDetail.value) return jobDetail.value;
  return jobs.value.find((job) => job.id === selectedJobId.value) ?? null;
});

const activeReservations = computed<Reservation[]>(() =>
  (jobDetail.value?.reservations ?? []).filter((reservation) => reservation.status === 'active'),
);
const detailBookings = computed<Booking[]>(() => jobDetail.value?.bookings ?? []);
const detailActivity = computed(() => jobDetail.value?.activity ?? []);
const detailNotes = computed(() => jobDetail.value?.notes ?? '');

const nextStatus = computed<JobStatus | null>(() => {
  const job = selectedJob.value;
  return job ? nextStatusFor(job.status) : null;
});
const statusSubmitting = ref(false);
const statusError = ref('');

async function openJob(jobId: number): Promise<void> {
  selectedJobId.value = jobId;
  reserveJobId.value = String(jobId);
  detailError.value = '';
  statusError.value = '';
  editError.value = '';
  detailLoading.value = true;
  try {
    const detail = await fetchJobDetail(jobId);
    if (selectedJobId.value !== jobId) return;
    jobDetail.value = detail;
    syncEditForm(detail);
    announce(`Opened ${detail.code}.`);
  } catch (error) {
    if (selectedJobId.value !== jobId) return;
    jobDetail.value = null;
    detailError.value = errorMessage(error);
  } finally {
    if (selectedJobId.value === jobId) detailLoading.value = false;
  }
  await nextTick();
  if (isNarrow.value) detailEl.value?.focus();
}

async function refreshDetail(jobId: number): Promise<void> {
  try {
    const detail = await fetchJobDetail(jobId);
    if (selectedJobId.value === jobId) {
      jobDetail.value = detail;
      syncEditForm(detail);
    }
  } catch {
    /* Keep the current panel; the next explicit refresh reconciles it. */
  }
}

function closeDetail(): void {
  selectedJobId.value = null;
  jobDetail.value = null;
  detailError.value = '';
  editError.value = '';
  statusError.value = '';
}

function retryDetail(): void {
  if (selectedJobId.value !== null) void openJob(selectedJobId.value);
}

const editForm = reactive<EditFormState>({
  title: '',
  process: 'digital',
  quantity: '',
  dueDate: '',
  notes: '',
});
const editError = ref('');
const editSubmitting = ref(false);

function syncEditForm(job: JobDetail): void {
  editForm.title = job.title;
  editForm.process = job.process;
  editForm.quantity = String(job.quantity);
  editForm.dueDate = dateInputValue(job.dueDate);
  editForm.notes = job.notes ?? '';
}

const editDirty = computed(() => {
  const job = selectedJob.value;
  const detail = jobDetail.value;
  if (!job || !detail) return false;
  return (
    editForm.title.trim() !== detail.title ||
    editForm.process !== detail.process ||
    inputNumber(editForm.quantity) !== detail.quantity ||
    editForm.dueDate !== dateInputValue(detail.dueDate) ||
    editForm.notes.trim() !== (detail.notes ?? '').trim()
  );
});

async function saveJobEdit(): Promise<void> {
  const detail = jobDetail.value;
  if (!detail) return;
  editError.value = '';
  const problems: string[] = [];
  const title = editForm.title.trim();
  const quantity = inputNumber(editForm.quantity) ?? 0;
  if (!title) problems.push('A print job needs a title.');
  if (!Number.isInteger(quantity) || quantity <= 0) {
    problems.push('Quantity must be a whole number of copies (1 or more).');
  }
  if (editForm.dueDate && Number.isNaN(Date.parse(editForm.dueDate))) {
    problems.push('Due date must be a calendar date.');
  }
  if (problems.length > 0) {
    editError.value = problems.join(' ');
    return;
  }
  const update: UpdateJobPayload = {};
  if (title !== detail.title) update.title = title;
  if (quantity !== detail.quantity) update.quantity = quantity;
  if (editForm.process !== detail.process) update.process = editForm.process;
  if (editForm.dueDate && editForm.dueDate !== dateInputValue(detail.dueDate))
    update.dueDate = editForm.dueDate;
  if (editForm.notes.trim() !== (detail.notes ?? '').trim()) update.notes = editForm.notes.trim();
  if (Object.keys(update).length === 0) {
    showToast('No changes to save.');
    return;
  }
  editSubmitting.value = true;
  try {
    const updated = await updateJob(detail.id, update);
    jobDetail.value = updated;
    jobs.value = jobs.value.map((entry) => (entry.id === updated.id ? updated : entry));
    syncEditForm(updated);
    showToast(`Saved changes to ${updated.code}.`);
    void refreshDashboard();
  } catch (error) {
    editError.value = errorMessage(error);
  } finally {
    editSubmitting.value = false;
  }
}

async function advanceStatus(): Promise<void> {
  const job = selectedJob.value;
  const target = nextStatus.value;
  if (!job || !target) return;
  statusSubmitting.value = true;
  statusError.value = '';
  try {
    const updated = await updateJobStatus(job.id, target);
    jobDetail.value = updated;
    jobs.value = jobs.value.map((entry) => (entry.id === updated.id ? updated : entry));
    syncEditForm(updated);
    showToast(`${updated.code} moved to ${jobStatusLabel(updated.status)}.`);
    void refreshDashboard();
  } catch (error) {
    statusError.value = errorMessage(error);
  } finally {
    statusSubmitting.value = false;
  }
}

/* New job dialog ----------------------------------------------------------- */

const jobForm = reactive<JobFormState>({
  title: '',
  clientId: '',
  process: 'digital',
  quantity: '25',
  dueDate: '',
  notes: '',
});
const jobErrors = reactive<Record<string, string>>({});
const jobSubmitError = ref('');
const jobSubmitting = ref(false);
const clientsLoading = ref(false);
const clientsError = ref('');

function defaultDueDate(): string {
  return toDateTimeLocalValue(new Date(Date.now() + 7 * 86_400_000)).slice(0, 10);
}

function resetJobForm(): void {
  jobForm.title = '';
  jobForm.clientId = clients.value[0] ? String(clients.value[0].id) : '';
  jobForm.process = PROCESS_OPTIONS[0] ?? 'digital';
  jobForm.quantity = '25';
  jobForm.dueDate = defaultDueDate();
  jobForm.notes = '';
  for (const key of Object.keys(jobErrors)) delete jobErrors[key];
  jobSubmitError.value = '';
}

function openNewJobDialog(): void {
  resetJobForm();
  openDialog('new-job');
  void loadClients().then(() => {
    if (!jobForm.clientId && clients.value[0]) jobForm.clientId = String(clients.value[0].id);
  });
}

function validateJobForm(): boolean {
  for (const key of Object.keys(jobErrors)) delete jobErrors[key];
  if (!jobForm.title.trim())
    jobErrors['title'] = 'Give the job a title, for example “Autumn catalogue”.';
  if (!jobForm.clientId) jobErrors['clientId'] = 'Choose the client this job is for.';
  if (!jobForm.process) jobErrors['process'] = 'Choose the print process.';
  if (!isPositiveIntegerInput(jobForm.quantity)) {
    jobErrors['quantity'] = 'Quantity must be a whole number of copies (1 or more).';
  }
  if (!jobForm.dueDate) jobErrors['dueDate'] = 'Set the date the studio promised.';
  const firstInvalid = ['title', 'clientId', 'process', 'quantity', 'dueDate'].find(
    (key) => jobErrors[key] !== undefined,
  );
  if (firstInvalid) {
    document.getElementById(`new-job-${firstInvalid}`)?.focus();
    return false;
  }
  return true;
}

async function submitNewJob(): Promise<void> {
  jobSubmitError.value = '';
  if (!validateJobForm()) return;
  const payload: CreateJobPayload = {
    title: jobForm.title.trim(),
    clientId: Number(jobForm.clientId),
    process: jobForm.process,
    quantity: inputNumber(jobForm.quantity) ?? 0,
    dueDate: jobForm.dueDate,
    notes: jobForm.notes.trim() || null,
  };
  jobSubmitting.value = true;
  try {
    const created = await createJob(payload);
    closeDialog();
    resetJobForm();
    showToast(`${created.code} “${created.title}” queued for production.`);
    await loadProduction({ force: true, quiet: true });
    void refreshDashboard();
    if (created.id > 0) await openJob(created.id);
  } catch (error) {
    jobSubmitError.value = errorMessage(error);
  } finally {
    jobSubmitting.value = false;
  }
}

/* Press schedule ----------------------------------------------------------- */

/**
 * `true` while a booking still occupies press time: the window has not ended yet
 * and the booking was never cancelled. Past rows are kept visible but muted.
 */
function isUpcomingBooking(booking: Booking): boolean {
  if (booking.status !== 'active') return false;
  const endsAt = Date.parse(booking.endsAt);
  return Number.isFinite(endsAt) ? endsAt >= Date.now() : true;
}

/** Upcoming windows ascending, then recent history descending. */
const sortedBookings = computed<Booking[]>(() => {
  const upcoming = bookings.value.filter((booking) => isUpcomingBooking(booking));
  const history = bookings.value.filter((booking) => !isUpcomingBooking(booking));
  upcoming.sort((left, right) => compareDates(left.startsAt, right.startsAt));
  history.sort((left, right) => compareDates(right.startsAt, left.startsAt));
  return [...upcoming, ...history];
});

/* Booking dialogs ---------------------------------------------------------- */

const bookingForm = reactive({ jobId: '', pressId: '', startsAt: '', endsAt: '' });
const bookingErrors = reactive<Record<string, string>>({});
const bookingSubmitError = ref('');
const bookingSubmitting = ref(false);
const pendingBooking = ref<Booking | null>(null);
const pendingReservation = ref<Reservation | null>(null);

function clearBookingErrors(): void {
  for (const key of Object.keys(bookingErrors)) delete bookingErrors[key];
  bookingSubmitError.value = '';
}

function openBookingDialog(): void {
  clearBookingErrors();
  bookingForm.jobId = reserveJobId.value || (jobs.value[0] ? String(jobs.value[0].id) : '');
  bookingForm.pressId = presses.value[0] ? String(presses.value[0].id) : '';
  const start = new Date();
  start.setMinutes(start.getMinutes() > 30 ? 60 : 30, 0, 0);
  bookingForm.startsAt = toDateTimeLocalValue(start);
  bookingForm.endsAt = toDateTimeLocalValue(new Date(start.getTime() + 2 * 3_600_000));
  openDialog('new-booking');
  if (!loaded.schedule) void loadSchedule({ quiet: true });
  if (!loaded.production) void loadProduction({ quiet: true });
}

function validateBookingForm(): boolean {
  clearBookingErrors();
  if (!bookingForm.jobId) bookingErrors['jobId'] = 'Choose the job this press run is for.';
  if (!bookingForm.pressId) bookingErrors['pressId'] = 'Choose a press for this booking.';
  if (!bookingForm.startsAt) bookingErrors['startsAt'] = 'Set the start of the press window.';
  if (!bookingForm.endsAt) bookingErrors['endsAt'] = 'Set the end of the press window.';
  if (bookingForm.startsAt && bookingForm.endsAt) {
    const start = Date.parse(bookingForm.startsAt);
    const end = Date.parse(bookingForm.endsAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end <= start) {
      bookingErrors['endsAt'] = 'The press window must end after it starts.';
    }
  }
  const firstInvalid = ['jobId', 'pressId', 'startsAt', 'endsAt'].find(
    (key) => bookingErrors[key] !== undefined,
  );
  if (firstInvalid) {
    document.getElementById(`booking-${firstInvalid}`)?.focus();
    return false;
  }
  return true;
}

async function submitBooking(): Promise<void> {
  bookingSubmitError.value = '';
  if (!validateBookingForm()) return;
  const startsAt = localInputToIso(bookingForm.startsAt);
  const endsAt = localInputToIso(bookingForm.endsAt);
  if (!startsAt || !endsAt) {
    bookingSubmitError.value = 'Set both the start and the end of the press window.';
    return;
  }
  const payload: CreateBookingPayload = {
    jobId: Number(bookingForm.jobId),
    pressId: Number(bookingForm.pressId),
    startsAt,
    endsAt,
  };
  bookingSubmitting.value = true;
  try {
    const created = await createBooking(payload);
    closeDialog();
    clearBookingErrors();
    showToast(
      `Booked ${created.pressName} for ${created.jobCode}: ${formatTimeRange(created.startsAt, created.endsAt)}.`,
    );
    await loadSchedule({ force: true, quiet: true });
    void refreshDashboard();
    if (selectedJobId.value === created.jobId) void refreshDetail(created.jobId);
  } catch (error) {
    bookingSubmitError.value = errorMessage(error);
    if (isApiError(error) && error.status === 409) showToast(errorMessage(error), 'error');
  } finally {
    bookingSubmitting.value = false;
  }
}

function requestCancelBooking(booking: Booking): void {
  pendingBooking.value = booking;
  confirmError.value = '';
  openDialog('confirm-booking');
}

async function confirmCancelBooking(): Promise<void> {
  const booking = pendingBooking.value;
  if (!booking) return;
  confirmSubmitting.value = true;
  confirmError.value = '';
  try {
    await deleteBooking(booking.id);
    closeDialog();
    pendingBooking.value = null;
    showToast(`Cancelled the booking for ${booking.jobCode}.`);
    await loadSchedule({ force: true, quiet: true });
    void refreshDashboard();
    if (selectedJobId.value !== null) void refreshDetail(selectedJobId.value);
  } catch (error) {
    confirmError.value = errorMessage(error);
  } finally {
    confirmSubmitting.value = false;
  }
}

/* -------------------------------------------------------------------------- */
/* Materials                                                                  */
/* -------------------------------------------------------------------------- */

const reserveJobId = ref('');
const reserveMaterialId = ref('');
const reserveQuantity = ref<string | number>('1');
const reserveError = ref('');
const reserveSubmitting = ref(false);

const reserveMaterial = computed<Material | null>(
  () => materials.value.find((material) => String(material.id) === reserveMaterialId.value) ?? null,
);

const materialRows = computed(() =>
  materials.value.map((material) => ({ material, signal: materialSignal(material) })),
);
const lowStockTotal = computed(
  () => materials.value.filter((material) => material.lowStock).length,
);

function syncReserveSelection(): void {
  if (!reserveJobId.value && jobs.value.length > 0) {
    reserveJobId.value = String(selectedJobId.value ?? jobs.value[0]?.id ?? '');
  }
  if (reserveJobId.value && !jobs.value.some((job) => String(job.id) === reserveJobId.value)) {
    reserveJobId.value = jobs.value[0] ? String(jobs.value[0].id) : '';
  }
  if (!reserveMaterialId.value && materials.value.length > 0) {
    reserveMaterialId.value = String(materials.value[0]?.id ?? '');
  }
  if (
    reserveMaterialId.value &&
    !materials.value.some((material) => String(material.id) === reserveMaterialId.value)
  ) {
    reserveMaterialId.value = materials.value[0] ? String(materials.value[0].id) : '';
  }
}

function focusReserveQuantity(material: Material): void {
  reserveMaterialId.value = String(material.id);
  reserveError.value = '';
  void nextTick(() => document.getElementById('reserve-quantity')?.focus());
}

async function submitReservation(): Promise<void> {
  reserveError.value = '';
  // The stock desk reads one outcome at a time: drop any earlier toast so a
  // rejected reservation never sits next to a stale success message.
  dismissToast();
  const jobId = Number(reserveJobId.value);
  const materialId = Number(reserveMaterialId.value);
  const quantity = inputNumber(reserveQuantity.value);
  if (!jobId) {
    reserveError.value = 'Choose the job this material is reserved for.';
    return;
  }
  if (!materialId) {
    reserveError.value = 'Choose the material to reserve.';
    return;
  }
  if (quantity === null || quantity <= 0) {
    reserveError.value = 'Reserve a positive quantity of stock.';
    return;
  }
  reserveSubmitting.value = true;
  try {
    const created = await createReservation(jobId, { materialId, quantity });
    showToast(
      `Reserved ${formatNumber(created.quantity)} ${formatMaterialUnit(created.unit)} of ${created.materialName} for ${created.jobCode}.`,
    );
    reserveQuantity.value = '1';
    await loadMaterials({ force: true, quiet: true });
    void refreshDashboard();
    if (selectedJobId.value === jobId) void refreshDetail(jobId);
  } catch (error) {
    // Availability is a storage rule: the API owns it and answers 409
    // INSUFFICIENT_STOCK with the material name and what is left on the shelf,
    // which is exactly what the stock desk needs to read.
    reserveError.value = errorMessage(error);
  } finally {
    reserveSubmitting.value = false;
  }
}

function requestReleaseReservation(reservation: Reservation): void {
  reserveError.value = '';
  confirmError.value = '';
  pendingReservation.value = reservation;
  openDialog('confirm-release');
}

async function confirmReleaseReservation(): Promise<void> {
  const reservation = pendingReservation.value;
  if (!reservation) return;
  confirmSubmitting.value = true;
  confirmError.value = '';
  try {
    await releaseReservation(reservation.id);
    closeDialog();
    pendingReservation.value = null;
    showToast(
      `Released ${formatNumber(reservation.quantity)} ${formatMaterialUnit(reservation.unit)} of ${reservation.materialName}.`,
    );
    await loadMaterials({ force: true, quiet: true });
    void refreshDashboard();
    if (selectedJobId.value !== null) void refreshDetail(selectedJobId.value);
  } catch (error) {
    confirmError.value = errorMessage(error);
  } finally {
    confirmSubmitting.value = false;
  }
}

/* Add material dialog ------------------------------------------------------ */

const materialForm = reactive<MaterialFormState>({
  name: '',
  sku: '',
  unit: 'sheets',
  onHand: '',
  reorderPoint: '',
});
const materialErrors = reactive<Record<string, string>>({});
const materialSubmitError = ref('');
const materialSubmitting = ref(false);

function openMaterialDialog(): void {
  materialForm.name = '';
  materialForm.sku = '';
  materialForm.unit = MATERIAL_UNIT_OPTIONS[0] ?? 'sheets';
  materialForm.onHand = '';
  materialForm.reorderPoint = '';
  for (const key of Object.keys(materialErrors)) delete materialErrors[key];
  materialSubmitError.value = '';
  openDialog('new-material');
}

function validateMaterialForm(): boolean {
  for (const key of Object.keys(materialErrors)) delete materialErrors[key];
  if (!materialForm.name.trim())
    materialErrors['name'] = 'Name the stock item, for example “Coated silk 170gsm”.';
  if (!materialForm.sku.trim())
    materialErrors['sku'] = 'Give the item a SKU so the desk can find it again.';
  const onHand = inputNumber(materialForm.onHand);
  const reorderPoint = inputNumber(materialForm.reorderPoint);
  if (onHand === null || onHand < 0) {
    materialErrors['onHand'] = 'Opening stock must be zero or more.';
  }
  if (reorderPoint === null || reorderPoint < 0) {
    materialErrors['reorderPoint'] = 'Set a reorder point of zero or more.';
  }
  const firstInvalid = ['name', 'sku', 'onHand', 'reorderPoint'].find(
    (key) => materialErrors[key] !== undefined,
  );
  if (firstInvalid) {
    document.getElementById(`material-${firstInvalid}`)?.focus();
    return false;
  }
  return true;
}

async function submitMaterial(): Promise<void> {
  materialSubmitError.value = '';
  if (!validateMaterialForm()) return;
  const payload: CreateMaterialPayload = {
    name: materialForm.name.trim(),
    sku: materialForm.sku.trim(),
    unit: materialForm.unit,
    onHand: inputNumber(materialForm.onHand) ?? 0,
    reorderPoint: inputNumber(materialForm.reorderPoint) ?? 0,
  };
  materialSubmitting.value = true;
  try {
    const created = await createMaterial(payload);
    closeDialog();
    showToast(`Added ${created.name} (${created.sku}) to the stock room.`);
    await loadMaterials({ force: true, quiet: true });
    void refreshDashboard();
  } catch (error) {
    materialSubmitError.value = errorMessage(error);
  } finally {
    materialSubmitting.value = false;
  }
}

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                  */
/* -------------------------------------------------------------------------- */

let narrowMedia: MediaQueryList | null = null;

function handleNarrowChange(event: MediaQueryListEvent): void {
  isNarrow.value = event.matches;
}

onMounted(() => {
  if (typeof window.matchMedia === 'function') {
    narrowMedia = window.matchMedia('(max-width: 899px)');
    isNarrow.value = narrowMedia.matches;
    narrowMedia.addEventListener('change', handleNarrowChange);
  }
  window.addEventListener('keydown', onWindowKeydown);
  void loadOverview();
});

onBeforeUnmount(() => {
  narrowMedia?.removeEventListener('change', handleNarrowChange);
  window.removeEventListener('keydown', onWindowKeydown);
  if (toastTimer !== null) window.clearTimeout(toastTimer);
});
</script>

<template>
  <div class="app">
    <a class="skip-link" href="#main-content">Skip to the workspace</a>

    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">IL</span>
        <span class="brand-text">
          <span class="brand-word">Inkline</span>
          <span class="brand-tag">Print production desk</span>
        </span>
      </div>
      <div class="topbar-meta">
        <span class="topbar-chip">
          <span class="chip-dot tone-success" aria-hidden="true"></span>
          Studio live
        </span>
        <span class="topbar-date">{{ formatDay(new Date().toISOString()) }}</span>
      </div>
    </header>

    <div class="shell">
      <nav v-if="!isNarrow" class="sidebar" aria-label="Workspace sections">
        <p class="nav-eyebrow">Workspace</p>
        <ul class="nav-list">
          <li v-for="(item, index) in NAV_ITEMS" :key="item.key">
            <button
              type="button"
              class="nav-item"
              :class="{ 'is-active': view === item.key }"
              :aria-current="view === item.key ? 'page' : undefined"
              :data-testid="item.testId"
              @click="selectView(item.key)"
            >
              <span class="nav-index" aria-hidden="true">{{
                String(index + 1).padStart(2, '0')
              }}</span>
              <span class="nav-label">
                <span class="nav-name">{{ item.label }}</span>
                <span class="nav-hint">{{ item.hint }}</span>
              </span>
              <span v-if="item.key === 'production' && jobs.length > 0" class="nav-badge">{{
                jobs.length
              }}</span>
              <span
                v-else-if="item.key === 'materials' && lowStockTotal > 0"
                class="nav-badge nav-badge-alert"
                >{{ lowStockTotal }}</span
              >
              <span v-else-if="item.key === 'schedule' && bookings.length > 0" class="nav-badge">{{
                bookings.length
              }}</span>
            </button>
          </li>
        </ul>
        <div class="sidebar-foot">
          <p class="sidebar-note">
            Seeded studio data loads from the local Inkline API. Every action is written back to the
            press log.
          </p>
          <a class="sidebar-link" :href="JOBS_CSV_URL" download="inkline-jobs.csv"
            >Download job log (CSV)</a
          >
        </div>
      </nav>

      <nav v-else class="mobile-nav" aria-label="Workspace sections">
        <ul class="mobile-nav-list">
          <li v-for="item in NAV_ITEMS" :key="item.key">
            <button
              type="button"
              class="nav-item nav-item-compact"
              :class="{ 'is-active': view === item.key }"
              :aria-current="view === item.key ? 'page' : undefined"
              :data-testid="item.testId"
              @click="selectView(item.key)"
            >
              <span class="nav-name">{{ item.label }}</span>
            </button>
          </li>
        </ul>
      </nav>

      <main id="main-content" class="main" tabindex="-1">
        <p class="sr-only" aria-live="polite">{{ announcement }}</p>

        <div v-if="currentError" class="error-banner" role="alert" data-testid="view-error">
          <div class="error-copy">
            <p class="error-title">{{ navLabel(view) }} could not be loaded</p>
            <p class="error-detail">{{ currentError }}</p>
          </div>
          <button
            type="button"
            class="btn btn-small"
            data-testid="retry-button"
            @click="retryCurrentView"
          >
            Retry
          </button>
        </div>

        <!-- Overview -------------------------------------------------------- -->
        <section
          v-if="view === 'overview'"
          class="view"
          aria-labelledby="overview-title"
          :aria-busy="currentLoading ? 'true' : 'false'"
        >
          <header class="view-head">
            <div>
              <p class="view-eyebrow">Studio pulse</p>
              <h1 id="overview-title" class="view-title">Overview</h1>
              <p class="view-sub">
                Live throughput, press bookings and stock pressure across the print floor
                <template v-if="dashboard">
                  · {{ formatNumber(dashboard.totalJobs) }} jobs for
                  {{ formatNumber(dashboard.totalClients) }} clients
                </template>
              </p>
            </div>
            <div class="view-actions">
              <button
                type="button"
                class="btn"
                data-testid="overview-refresh"
                :disabled="currentLoading"
                @click="loadOverview({ force: true })"
              >
                Refresh
              </button>
              <a
                class="btn btn-accent"
                :href="JOBS_CSV_URL"
                download="inkline-jobs.csv"
                data-testid="export-jobs-csv"
                >Export jobs CSV</a
              >
            </div>
          </header>

          <div v-if="currentLoading" class="skeleton-grid" role="status">
            <span class="sr-only">Reading the studio dashboard…</span>
            <div v-for="n in 4" :key="n" class="skeleton skeleton-card" aria-hidden="true"></div>
          </div>
          <div v-else class="metrics">
            <article
              v-for="card in dashboardCards"
              :key="card.key"
              class="metric"
              :class="`tone-${card.tone}`"
            >
              <p class="metric-label">{{ card.label }}</p>
              <p class="metric-value">{{ card.value }}</p>
              <p class="metric-hint">{{ card.hint }}</p>
            </article>
          </div>

          <div class="panel-grid grid-2">
            <section class="panel" aria-labelledby="breakdown-title">
              <header class="panel-head">
                <h2 id="breakdown-title" class="panel-title">Pipeline by status</h2>
                <p class="panel-sub">Where every job sits right now</p>
              </header>
              <div class="panel-body">
                <ul v-if="statusRows.length > 0" class="bar-list" data-testid="status-breakdown">
                  <li v-for="row in statusRows" :key="row.status" class="bar-row">
                    <span class="bar-label">
                      <span class="chip-dot" :class="`tone-${row.tone}`" aria-hidden="true"></span>
                      {{ row.label }}
                    </span>
                    <span class="bar-track"
                      ><span
                        class="bar-fill"
                        :class="`tone-${row.tone}`"
                        :style="{ width: `${row.percent}%` }"
                      ></span
                    ></span>
                    <span class="bar-value">{{ row.count }}</span>
                  </li>
                </ul>
                <p v-else class="empty">
                  <span class="empty-title">The pipeline is empty</span>
                  <span class="empty-body"
                    >Queue a job from Production to see status counts here.</span
                  >
                </p>
              </div>
            </section>

            <section class="panel" aria-labelledby="insight-title">
              <header class="panel-head">
                <h2 id="insight-title" class="panel-title">Process &amp; throughput</h2>
                <p class="panel-sub">Delivered work and press load</p>
              </header>
              <div class="panel-body" data-testid="throughput-insight">
                <dl v-if="analytics" class="insight-list">
                  <div v-for="row in insightRows()" :key="row.label" class="insight-row">
                    <dt class="insight-label">{{ row.label }}</dt>
                    <dd class="insight-value">{{ row.value }}</dd>
                    <dd class="insight-hint">{{ row.hint }}</dd>
                  </div>
                </dl>
                <p v-else class="empty">
                  <span class="empty-title">No throughput yet</span>
                  <span class="empty-body">Deliver a print run to build the production curve.</span>
                </p>
                <div v-if="processRows.length > 0" class="process-block">
                  <h3 class="process-title">Jobs by process</h3>
                  <ul class="bar-list">
                    <li v-for="row in processRows" :key="row.process" class="bar-row">
                      <span class="bar-label">{{ row.label }}</span>
                      <span class="bar-track"
                        ><span
                          class="bar-fill tone-accent"
                          :style="{ width: `${row.percent}%` }"
                        ></span
                      ></span>
                      <span class="bar-value">{{ row.count }}</span>
                    </li>
                  </ul>
                  <p v-if="busiestProcess" class="hint">
                    {{ busiestProcess.label }} leads the floor with
                    {{ formatNumber(busiestProcess.count) }} jobs in production.
                  </p>
                </div>
                <div v-if="pressRows.length > 0" class="process-block">
                  <h3 class="process-title">Press utilisation</h3>
                  <ul class="bar-list">
                    <li v-for="row in pressRows" :key="row.name" class="bar-row">
                      <span class="bar-label">{{ row.name }}</span>
                      <span class="bar-track"
                        ><span
                          class="bar-fill tone-info"
                          :style="{ width: `${row.percent}%` }"
                        ></span
                      ></span>
                      <span class="bar-value">{{ Math.round(row.percent) }}%</span>
                    </li>
                  </ul>
                  <p class="hint">Booked hours against an eight-hour working day, per press.</p>
                </div>
              </div>
            </section>
          </div>

          <div class="panel-grid grid-2">
            <section class="panel" aria-labelledby="due-title">
              <header class="panel-head">
                <h2 id="due-title" class="panel-title">Due soon</h2>
                <p class="panel-sub">Promised within the next seven days</p>
              </header>
              <div class="panel-body">
                <ul v-if="dueSoonJobs.length > 0" class="booking-list" data-testid="due-soon-list">
                  <li v-for="job in dueSoonJobs" :key="job.id" class="booking-item">
                    <span class="booking-time">
                      <span class="booking-iso mono">{{ isoStamp(job.dueDate) }}</span>
                      <span class="booking-range">{{ formatDueLabel(job.dueDate) }}</span>
                    </span>
                    <span class="booking-main">{{ job.title }}</span>
                    <span class="booking-meta"
                      >{{ job.code }} · {{ job.clientName }} ·
                      {{ formatNumber(job.quantity) }} copies</span
                    >
                  </li>
                </ul>
                <p v-else class="empty">
                  <span class="empty-title">Nothing due this week</span>
                  <span class="empty-body">Promised dates inside seven days show up here.</span>
                </p>
              </div>
            </section>

            <section class="panel" aria-labelledby="bookings-title">
              <header class="panel-head">
                <h2 id="bookings-title" class="panel-title">Upcoming bookings</h2>
                <p class="panel-sub">Next windows on the floor</p>
              </header>
              <div class="panel-body">
                <ul
                  v-if="overviewBookings.length > 0"
                  class="booking-list"
                  data-testid="upcoming-bookings"
                >
                  <li v-for="booking in overviewBookings" :key="booking.id" class="booking-item">
                    <span class="booking-time">
                      <span class="booking-iso mono">{{ isoStamp(booking.startsAt) }}</span>
                      <span class="booking-range">{{
                        formatTimeRange(booking.startsAt, booking.endsAt)
                      }}</span>
                    </span>
                    <span class="booking-main">{{ booking.jobTitle }}</span>
                    <span class="booking-meta"
                      >{{ booking.pressName }} · {{ booking.jobCode }}</span
                    >
                  </li>
                </ul>
                <p v-else class="empty">
                  <span class="empty-title">No press time booked</span>
                  <span class="empty-body">Open Press schedule to lock in the next run.</span>
                </p>
              </div>
            </section>
          </div>

          <div class="panel-grid grid-2">
            <section class="panel" aria-labelledby="stock-title">
              <header class="panel-head">
                <h2 id="stock-title" class="panel-title">Stock pressure</h2>
                <p class="panel-sub">Materials at or below their reorder point</p>
              </header>
              <div class="panel-body">
                <ul
                  v-if="overviewMaterials.length > 0"
                  class="stock-list"
                  data-testid="low-stock-list"
                >
                  <li v-for="material in overviewMaterials" :key="material.id" class="stock-item">
                    <span class="stock-main">{{ material.name }}</span>
                    <span class="stock-meta">
                      {{ formatNumber(material.available) }}
                      {{ formatMaterialUnit(material.unit) }} available · reorder at
                      {{ formatNumber(material.reorderPoint) }}
                    </span>
                    <span class="chip" :class="`tone-${materialSignal(material).tone}`">{{
                      materialSignal(material).label
                    }}</span>
                  </li>
                </ul>
                <p v-else class="empty">
                  <span class="empty-title">Stock levels are healthy</span>
                  <span class="empty-body">Nothing has dropped below its reorder point.</span>
                </p>
              </div>
            </section>

            <section class="panel" aria-labelledby="activity-title">
              <header class="panel-head">
                <h2 id="activity-title" class="panel-title">Recent activity</h2>
                <p class="panel-sub">Audit trail from the press floor</p>
              </header>
              <div class="panel-body">
                <ol
                  v-if="overviewActivity.length > 0"
                  class="activity-list"
                  data-testid="recent-activity"
                >
                  <li
                    v-for="entry in overviewActivity"
                    :key="entry.id"
                    class="activity-item"
                    :class="`tone-${activityTone(entry.type)}`"
                  >
                    <p class="activity-message">{{ entry.message }}</p>
                    <p class="activity-meta">
                      {{ humanize(entry.entityType) }} · {{ entry.actor }} ·
                      {{ formatDateTime(entry.createdAt) }}
                    </p>
                  </li>
                </ol>
                <p v-else class="empty">
                  <span class="empty-title">No activity recorded</span>
                  <span class="empty-body">Job, booking and stock changes will appear here.</span>
                </p>
              </div>
            </section>
          </div>
        </section>

        <!-- Production ------------------------------------------------------ -->
        <section
          v-else-if="view === 'production'"
          class="view"
          aria-labelledby="production-title"
          :aria-busy="currentLoading ? 'true' : 'false'"
        >
          <header class="view-head">
            <div>
              <p class="view-eyebrow">Job queue</p>
              <h1 id="production-title" class="view-title">Production</h1>
              <p class="view-sub">
                Every print job with its client, process, run length and promised date.
              </p>
            </div>
            <div class="view-actions">
              <button
                type="button"
                class="btn"
                :disabled="currentLoading"
                @click="loadProduction({ force: true })"
              >
                Refresh
              </button>
              <a
                class="btn btn-accent"
                :href="JOBS_CSV_URL"
                download="inkline-jobs.csv"
                data-testid="export-jobs-csv"
                >Export jobs CSV</a
              >
              <button
                type="button"
                class="btn btn-primary"
                data-testid="new-job"
                @click="openNewJobDialog"
              >
                New job
              </button>
            </div>
          </header>

          <div class="toolbar">
            <div class="field field-inline">
              <label class="field-label" for="job-search">Search</label>
              <input
                id="job-search"
                v-model="jobQuery"
                class="input"
                type="search"
                data-testid="job-search"
                placeholder="Code, job, client, process…"
                autocomplete="off"
              />
            </div>
            <div class="field field-inline">
              <label class="field-label" for="job-status-filter">Status</label>
              <select
                id="job-status-filter"
                v-model="statusFilter"
                class="select"
                data-testid="job-status-filter"
              >
                <option value="all">All statuses</option>
                <option v-for="choice in statusChoices" :key="choice.value" :value="choice.value">
                  {{ choice.label
                  }}<template v-if="choice.count !== null"> ({{ choice.count }})</template>
                </option>
              </select>
            </div>
            <div class="field field-inline">
              <label class="field-label" for="job-sort">Sort</label>
              <select id="job-sort" v-model="jobSort" class="select" data-testid="job-sort">
                <option value="due">Due soonest</option>
                <option value="created">Newest first</option>
                <option value="title">Title A–Z</option>
                <option value="quantity">Largest run</option>
              </select>
            </div>
            <p class="toolbar-count" data-testid="jobs-count" aria-live="polite">
              Showing {{ filteredJobs.length }} of {{ jobs.length }} jobs
            </p>
            <button
              v-if="filtersActive"
              type="button"
              class="btn btn-ghost btn-small"
              @click="clearFilters"
            >
              Clear filters
            </button>
          </div>

          <div class="production-layout" :class="{ 'detail-open': selectedJob !== null }">
            <section class="panel jobs-panel" aria-labelledby="jobs-title">
              <header class="panel-head">
                <h2 id="jobs-title" class="panel-title">Print jobs</h2>
                <p class="panel-sub">Select a job to edit it, book press time or reserve stock</p>
              </header>

              <p v-if="currentLoading" class="loading-row" role="status">
                <span class="spinner" aria-hidden="true"></span> Loading the job queue…
              </p>
              <div v-else-if="currentError" class="panel-body">
                <p class="empty">
                  <span class="empty-title">The job queue is unavailable</span>
                  <span class="empty-body">{{ currentError }}</span>
                </p>
              </div>
              <div v-else-if="filteredJobs.length === 0" class="panel-body">
                <p class="empty" data-testid="jobs-empty">
                  <span class="empty-title">No jobs match this view</span>
                  <span class="empty-body"
                    >Adjust the search or status filter, or queue a new print job with the New job
                    button.</span
                  >
                </p>
              </div>
              <ul v-else class="jobs-list" data-testid="jobs-list">
                <li v-for="job in filteredJobs" :key="job.id">
                  <button
                    type="button"
                    class="job-row"
                    :class="{ 'is-selected': job.id === selectedJobId }"
                    data-testid="job-row"
                    :aria-label="jobRowLabel(job)"
                    @click="openJob(job.id)"
                  >
                    <span class="job-cells" aria-hidden="true">
                      <span class="job-cell cell-title">
                        <span class="cell-label">Job</span>
                        <span class="cell-value">{{ job.title }}</span>
                        <span class="cell-sub"
                          >{{ job.code }} · {{ processLabel(job.process) }}</span
                        >
                      </span>
                      <span class="job-cell">
                        <span class="cell-label">Client</span>
                        <span class="cell-value">{{ job.clientName }}</span>
                      </span>
                      <span class="job-cell">
                        <span class="cell-label">Run</span>
                        <span class="cell-value mono">{{ formatNumber(job.quantity) }}</span>
                      </span>
                      <span class="job-cell">
                        <span class="cell-label">Status</span>
                        <span class="chip" :class="`tone-${statusTone(job.status)}`">{{
                          jobStatusLabel(job.status)
                        }}</span>
                      </span>
                      <span class="job-cell cell-due">
                        <span class="cell-label">Due</span>
                        <span
                          class="cell-value"
                          :class="{
                            'is-overdue': isOverdue(job.dueDate),
                            'is-soon': isDueSoon(job.dueDate),
                          }"
                        >
                          {{ formatDueLabel(job.dueDate) }}
                        </span>
                        <span class="cell-sub">{{ formatDate(job.dueDate) }}</span>
                      </span>
                    </span>
                  </button>
                </li>
              </ul>
            </section>

            <aside
              v-if="selectedJob"
              ref="detailEl"
              class="panel detail-panel"
              :class="{ 'is-sheet': isNarrow }"
              tabindex="-1"
              aria-labelledby="job-detail-title"
              data-testid="job-detail"
            >
              <header class="detail-head">
                <div>
                  <p class="view-eyebrow">{{ selectedJob.code }}</p>
                  <h2 id="job-detail-title" class="panel-title">{{ selectedJob.title }}</h2>
                </div>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label="Close job details"
                  data-testid="job-detail-close"
                  @click="closeDetail"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </header>

              <div class="detail-actions">
                <span class="chip" :class="`tone-${statusTone(selectedJob.status)}`">{{
                  jobStatusLabel(selectedJob.status)
                }}</span>
                <button
                  type="button"
                  class="btn btn-primary btn-small"
                  data-testid="job-status-next"
                  :disabled="statusSubmitting || !nextStatus"
                  @click="advanceStatus"
                >
                  {{
                    statusSubmitting
                      ? 'Updating…'
                      : nextStatus
                        ? `Advance to ${jobStatusLabel(nextStatus)}`
                        : 'No next step'
                  }}
                </button>
              </div>
              <p v-if="isTerminalStatus(selectedJob.status)" class="hint">
                {{ jobStatusLabel(selectedJob.status) }} is a terminal status; the studio API
                accepts no further transitions for this job.
              </p>
              <p v-else-if="!nextStatus" class="hint">
                No forward step is offered from {{ jobStatusLabel(selectedJob.status) }}; cancel the
                job instead if the run is dropped.
              </p>
              <p v-if="statusError" class="form-error" role="alert" data-testid="job-status-error">
                {{ statusError }}
              </p>

              <p v-if="detailLoading" class="loading-row" role="status">
                <span class="spinner" aria-hidden="true"></span> Loading job detail…
              </p>
              <div
                v-else-if="detailError"
                class="detail-error"
                role="alert"
                data-testid="detail-error"
              >
                <p class="form-error">{{ detailError }}</p>
                <button type="button" class="btn btn-small" @click="retryDetail()">
                  Retry detail
                </button>
              </div>

              <dl class="detail-meta">
                <div>
                  <dt>Client</dt>
                  <dd>
                    {{ selectedJob.clientName
                    }}<template v-if="selectedJob.clientEmail"
                      ><br /><span class="hint">{{ selectedJob.clientEmail }}</span></template
                    >
                  </dd>
                </div>
                <div>
                  <dt>Process</dt>
                  <dd>{{ processLabel(selectedJob.process) }}</dd>
                </div>
                <div>
                  <dt>Quantity</dt>
                  <dd class="mono">{{ formatNumber(selectedJob.quantity) }}</dd>
                </div>
                <div>
                  <dt>Due</dt>
                  <dd>{{ formatDate(selectedJob.dueDate) }}</dd>
                </div>
              </dl>

              <section class="detail-section" aria-labelledby="job-edit-title">
                <h3 id="job-edit-title" class="detail-title">Job detail &amp; notes</h3>
                <form
                  class="detail-form"
                  novalidate
                  data-testid="job-edit-form"
                  @submit.prevent="saveJobEdit"
                >
                  <div class="field">
                    <label class="field-label" for="edit-title">Title</label>
                    <input id="edit-title" v-model="editForm.title" class="input" type="text" />
                  </div>
                  <div class="field-row">
                    <div class="field">
                      <label class="field-label" for="edit-process">Process</label>
                      <select id="edit-process" v-model="editForm.process" class="select">
                        <option v-for="process in PROCESS_OPTIONS" :key="process" :value="process">
                          {{ processLabel(process) }}
                        </option>
                      </select>
                    </div>
                    <div class="field">
                      <label class="field-label" for="edit-quantity">Quantity</label>
                      <input
                        id="edit-quantity"
                        v-model="editForm.quantity"
                        class="input"
                        type="number"
                        min="1"
                        step="1"
                        inputmode="numeric"
                      />
                    </div>
                    <div class="field">
                      <label class="field-label" for="edit-due">Due date</label>
                      <input id="edit-due" v-model="editForm.dueDate" class="input" type="date" />
                    </div>
                  </div>
                  <div class="field">
                    <label class="field-label" for="edit-notes">Production notes</label>
                    <textarea
                      id="edit-notes"
                      v-model="editForm.notes"
                      class="textarea"
                      rows="3"
                    ></textarea>
                  </div>
                  <p v-if="editError" class="form-error" role="alert" data-testid="job-edit-error">
                    {{ editError }}
                  </p>
                  <div class="detail-form-actions">
                    <button
                      type="submit"
                      class="btn btn-small"
                      data-testid="job-edit-save"
                      :disabled="editSubmitting || !editDirty"
                    >
                      {{ editSubmitting ? 'Saving…' : 'Save changes' }}
                    </button>
                    <span v-if="detailNotes && !editDirty" class="hint">Notes on file</span>
                  </div>
                </form>
              </section>

              <section class="detail-section" aria-labelledby="job-reservations-title">
                <h3 id="job-reservations-title" class="detail-title">Reserved materials</h3>
                <ul v-if="activeReservations.length > 0" class="reservation-list">
                  <li
                    v-for="reservation in activeReservations"
                    :key="reservation.id"
                    class="reservation-item"
                  >
                    <span class="reservation-main">{{ reservation.materialName }}</span>
                    <span class="reservation-meta mono"
                      >{{ formatNumber(reservation.quantity) }}
                      {{ formatMaterialUnit(reservation.unit) }}</span
                    >
                    <button
                      type="button"
                      class="btn btn-small btn-danger-ghost"
                      data-testid="release-reservation"
                      @click="requestReleaseReservation(reservation)"
                    >
                      Release
                    </button>
                  </li>
                </ul>
                <p v-else class="hint">
                  No materials reserved for this job yet. Reserve stock from the Materials view.
                </p>
              </section>

              <section class="detail-section" aria-labelledby="job-bookings-title">
                <h3 id="job-bookings-title" class="detail-title">Press bookings</h3>
                <ul v-if="detailBookings.length > 0" class="booking-list booking-list-compact">
                  <li
                    v-for="booking in detailBookings"
                    :key="booking.id"
                    class="booking-item"
                    :class="{ 'is-past': booking.status !== 'active' }"
                  >
                    <span class="booking-time">
                      <span class="booking-iso mono">{{ isoStamp(booking.startsAt) }}</span>
                      <span class="booking-range">{{
                        formatTimeRange(booking.startsAt, booking.endsAt)
                      }}</span>
                    </span>
                    <span class="booking-meta"
                      >{{ booking.pressName }} · {{ bookingStatusLabel(booking.status) }}</span
                    >
                    <button
                      v-if="booking.status === 'active'"
                      type="button"
                      class="btn btn-small btn-danger-ghost"
                      data-testid="cancel-booking"
                      @click="requestCancelBooking(booking)"
                    >
                      Cancel
                    </button>
                  </li>
                </ul>
                <p v-else class="hint">
                  No press time booked for this job yet. Create one from the Press schedule view.
                </p>
              </section>

              <section class="detail-section" aria-labelledby="job-activity-title">
                <h3 id="job-activity-title" class="detail-title">Job activity</h3>
                <ol v-if="detailActivity.length > 0" class="activity-list activity-list-compact">
                  <li
                    v-for="entry in detailActivity"
                    :key="entry.id"
                    class="activity-item"
                    :class="`tone-${activityTone(entry.type)}`"
                  >
                    <p class="activity-message">{{ entry.message }}</p>
                    <p class="activity-meta">
                      {{ entry.actor }} · {{ formatDateTime(entry.createdAt) }}
                    </p>
                  </li>
                </ol>
                <p v-else class="hint">Nothing logged on this job yet.</p>
              </section>
            </aside>
          </div>
        </section>

        <!-- Press schedule -------------------------------------------------- -->
        <section
          v-else-if="view === 'schedule'"
          class="view"
          aria-labelledby="schedule-title"
          :aria-busy="currentLoading ? 'true' : 'false'"
        >
          <header class="view-head">
            <div>
              <p class="view-eyebrow">Press floor</p>
              <h1 id="schedule-title" class="view-title">Press schedule</h1>
              <p class="view-sub">
                Conflict-aware press windows. Overlapping bookings are rejected by the studio API.
              </p>
            </div>
            <div class="view-actions">
              <button
                type="button"
                class="btn"
                :disabled="currentLoading"
                @click="loadSchedule({ force: true })"
              >
                Refresh
              </button>
              <button
                type="button"
                class="btn btn-primary"
                data-testid="new-booking"
                @click="openBookingDialog"
              >
                New booking
              </button>
            </div>
          </header>

          <p v-if="currentLoading" class="loading-row" role="status">
            <span class="spinner" aria-hidden="true"></span> Pulling the press schedule…
          </p>

          <template v-else>
            <section class="panel" aria-labelledby="presses-title">
              <header class="panel-head">
                <h2 id="presses-title" class="panel-title">Presses on the floor</h2>
                <p class="panel-sub">Machines available for scheduling</p>
              </header>
              <div class="panel-body">
                <ul v-if="presses.length > 0" class="press-list" data-testid="presses-list">
                  <li v-for="press in presses" :key="press.id" class="press-card">
                    <span class="press-name">{{ press.name }}</span>
                    <span class="press-kind">{{ press.model || processLabel(press.process) }}</span>
                    <span class="press-facts mono">
                      {{ press.maxSheetWidthMm }}×{{ press.maxSheetHeightMm }} mm · €{{
                        formatNumber(press.hourlyRate)
                      }}/h
                    </span>
                    <span class="chip" :class="`tone-${pressTone(press.status)}`">{{
                      pressStatusLabel(press.status)
                    }}</span>
                  </li>
                </ul>
                <p v-else class="empty">
                  <span class="empty-title">No presses configured</span>
                  <span class="empty-body"
                    >Add presses on the server to schedule production windows.</span
                  >
                </p>
              </div>
            </section>

            <section class="panel" aria-labelledby="bookings-title-long">
              <header class="panel-head">
                <h2 id="bookings-title-long" class="panel-title">Bookings</h2>
                <p class="panel-sub">Upcoming windows first, then recent history</p>
              </header>
              <div class="panel-body">
                <ul
                  v-if="sortedBookings.length > 0"
                  class="booking-list booking-list-wide"
                  data-testid="bookings-list"
                >
                  <li
                    v-for="booking in sortedBookings"
                    :key="booking.id"
                    class="booking-item"
                    :class="{ 'is-past': !isUpcomingBooking(booking) }"
                  >
                    <span class="booking-time">
                      <span class="booking-iso mono">{{ isoStamp(booking.startsAt) }}</span>
                      <span class="booking-range">{{
                        formatTimeRange(booking.startsAt, booking.endsAt)
                      }}</span>
                    </span>
                    <span class="booking-main">{{ booking.jobTitle }}</span>
                    <span class="booking-meta"
                      >{{ booking.jobCode }} · {{ booking.pressName }}</span
                    >
                    <span class="chip" :class="`tone-${bookingTone(booking.status)}`">{{
                      bookingStatusLabel(booking.status)
                    }}</span>
                    <button
                      v-if="booking.status === 'active'"
                      type="button"
                      class="btn btn-small btn-danger-ghost"
                      data-testid="cancel-booking"
                      @click="requestCancelBooking(booking)"
                    >
                      Cancel
                    </button>
                  </li>
                </ul>
                <p v-else class="empty" data-testid="bookings-empty">
                  <span class="empty-title">Nothing on the press calendar</span>
                  <span class="empty-body"
                    >Book a press window to lock in the next production run.</span
                  >
                </p>
              </div>
            </section>
          </template>
        </section>

        <!-- Materials ------------------------------------------------------- -->
        <section
          v-else
          class="view"
          aria-labelledby="materials-title"
          :aria-busy="currentLoading ? 'true' : 'false'"
        >
          <header class="view-head">
            <div>
              <p class="view-eyebrow">Stock room</p>
              <h1 id="materials-title" class="view-title">Materials</h1>
              <p class="view-sub">
                Paper, ink and finishing stock with live availability and reorder signals.
              </p>
            </div>
            <div class="view-actions">
              <button
                type="button"
                class="btn"
                :disabled="currentLoading"
                @click="loadMaterials({ force: true })"
              >
                Refresh
              </button>
              <button
                type="button"
                class="btn btn-primary"
                data-testid="add-material"
                @click="openMaterialDialog"
              >
                Add material
              </button>
            </div>
          </header>

          <p v-if="currentLoading" class="loading-row" role="status">
            <span class="spinner" aria-hidden="true"></span> Checking stock levels…
          </p>

          <template v-else>
            <div class="metrics metrics-compact">
              <article class="metric tone-info">
                <p class="metric-label">Stock lines</p>
                <p class="metric-value">{{ materials.length }}</p>
                <p class="metric-hint">Tracked materials</p>
              </article>
              <article class="metric tone-danger">
                <p class="metric-label">Reorder signals</p>
                <p class="metric-value">{{ lowStockTotal }}</p>
                <p class="metric-hint">At or below reorder point</p>
              </article>
            </div>

            <section class="panel" aria-labelledby="reserve-title">
              <header class="panel-head">
                <h2 id="reserve-title" class="panel-title">Reserve material for a job</h2>
                <p class="panel-sub">Available stock drops the moment a reservation lands</p>
              </header>
              <div class="panel-body">
                <form
                  class="reserve-form"
                  novalidate
                  data-testid="reserve-form"
                  @submit.prevent="submitReservation"
                >
                  <div class="field">
                    <label class="field-label" for="reserve-job">Job</label>
                    <select
                      id="reserve-job"
                      v-model="reserveJobId"
                      class="select"
                      data-testid="reserve-job"
                    >
                      <option value="">Choose a job…</option>
                      <option v-for="job in jobs" :key="job.id" :value="String(job.id)">
                        {{ job.title }}
                      </option>
                    </select>
                  </div>
                  <div class="field">
                    <label class="field-label" for="reserve-material">Material</label>
                    <select
                      id="reserve-material"
                      v-model="reserveMaterialId"
                      class="select"
                      data-testid="reserve-material"
                    >
                      <option value="">Choose a material…</option>
                      <option
                        v-for="material in materials"
                        :key="material.id"
                        :value="String(material.id)"
                      >
                        {{ material.name }} ({{ formatNumber(material.available) }}
                        {{ formatMaterialUnit(material.unit) }} available)
                      </option>
                    </select>
                  </div>
                  <div class="field">
                    <label class="field-label" for="reserve-quantity">Quantity</label>
                    <input
                      id="reserve-quantity"
                      v-model="reserveQuantity"
                      class="input"
                      type="number"
                      min="0"
                      step="1"
                      inputmode="numeric"
                      data-testid="reserve-quantity"
                    />
                  </div>
                  <div class="field field-action">
                    <button
                      type="submit"
                      class="btn btn-primary"
                      data-testid="reserve-submit"
                      :disabled="reserveSubmitting"
                    >
                      {{ reserveSubmitting ? 'Reserving…' : 'Reserve material' }}
                    </button>
                  </div>
                  <p
                    v-if="reserveError"
                    class="form-error reserve-error"
                    role="alert"
                    data-testid="reserve-error"
                  >
                    {{ reserveError }}
                  </p>
                  <p v-else-if="reserveMaterial" class="hint">
                    {{ formatNumber(reserveMaterial.available) }}
                    {{ formatMaterialUnit(reserveMaterial.unit) }} available ·
                    {{ formatNumber(reserveMaterial.reserved) }}
                    {{ formatMaterialUnit(reserveMaterial.unit) }} reserved · reorder at
                    {{ formatNumber(reserveMaterial.reorderPoint) }}
                  </p>
                </form>
              </div>
            </section>

            <section class="panel" aria-labelledby="materials-list-title">
              <header class="panel-head">
                <h2 id="materials-list-title" class="panel-title">Stock lines</h2>
                <p class="panel-sub">On hand, reserved, available and reorder point</p>
              </header>
              <div class="panel-body">
                <div class="table-scroll" tabindex="0" role="region" aria-label="Stock lines table">
                  <table class="table" data-testid="materials-list">
                    <thead>
                      <tr>
                        <th scope="col">Material</th>
                        <th scope="col">On hand</th>
                        <th scope="col">Reserved</th>
                        <th scope="col">Available</th>
                        <th scope="col">Reorder at</th>
                        <th scope="col">Signal</th>
                        <th scope="col"><span class="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="row in materialRows"
                        :key="row.material.id"
                        data-testid="material-row"
                      >
                        <th scope="row">
                          <span class="cell-value">{{ row.material.name }}</span>
                          <span class="cell-sub">{{ row.material.sku }}</span>
                        </th>
                        <td class="mono">{{ formatNumber(row.material.onHand) }}</td>
                        <td class="mono">{{ formatNumber(row.material.reserved) }}</td>
                        <td class="mono">{{ formatNumber(row.material.available) }}</td>
                        <td class="mono">{{ formatNumber(row.material.reorderPoint) }}</td>
                        <td>
                          <span class="chip" :class="`tone-${row.signal.tone}`">{{
                            row.signal.label
                          }}</span>
                        </td>
                        <td>
                          <button
                            type="button"
                            class="btn btn-small btn-ghost"
                            data-testid="reserve-material-row"
                            @click="focusReserveQuantity(row.material)"
                          >
                            Reserve
                          </button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <p v-if="materials.length === 0" class="empty" data-testid="materials-empty">
                    <span class="empty-title">The stock room is empty</span>
                    <span class="empty-body"
                      >Add paper, ink or finishing stock to start reserving against jobs.</span
                    >
                  </p>
                </div>
              </div>
            </section>
          </template>
        </section>
      </main>
    </div>

    <div class="toast-region" aria-live="polite">
      <div
        v-if="toast"
        class="toast"
        :class="`toast-${toast.kind}`"
        :role="toast.kind === 'error' ? 'alert' : 'status'"
        data-testid="toast"
      >
        <p class="toast-message">{{ toast.message }}</p>
        <button
          type="button"
          class="toast-close icon-btn"
          aria-label="Dismiss notification"
          data-testid="toast-dismiss"
          @click="dismissToast"
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
    </div>

    <!-- Dialogs ----------------------------------------------------------- -->
    <div v-if="activeDialog === 'new-job'" class="overlay" @click.self="closeDialog">
      <div
        ref="dialogRoot"
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-job-heading"
        @keydown="onDialogKeydown"
      >
        <header class="dialog-head">
          <div>
            <p class="view-eyebrow">Production</p>
            <h2 id="new-job-heading" class="dialog-title">New print job</h2>
          </div>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close new job dialog"
            @click="closeDialog"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <form class="dialog-body" novalidate @submit.prevent="submitNewJob">
          <div class="field">
            <label class="field-label" for="new-job-title">Job title</label>
            <input
              id="new-job-title"
              v-model="jobForm.title"
              class="input"
              type="text"
              data-testid="job-title"
              data-autofocus
              :aria-invalid="jobErrors.title ? 'true' : undefined"
              autocomplete="off"
            />
            <p v-if="jobErrors.title" class="field-error">{{ jobErrors.title }}</p>
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="new-job-clientId">Client</label>
              <select
                id="new-job-clientId"
                v-model="jobForm.clientId"
                class="select"
                data-testid="job-client"
                :aria-invalid="jobErrors.clientId ? 'true' : undefined"
              >
                <option value="">Choose a client…</option>
                <option v-for="client in clients" :key="client.id" :value="String(client.id)">
                  {{ client.name
                  }}<template v-if="client.company && client.company !== client.name">
                    · {{ client.company }}</template
                  >
                </option>
              </select>
              <p v-if="clientsLoading" class="hint" role="status">Loading clients…</p>
              <p v-if="clientsError" class="field-error" role="alert">{{ clientsError }}</p>
              <p v-if="jobErrors.clientId" class="field-error">{{ jobErrors.clientId }}</p>
            </div>
            <div class="field">
              <label class="field-label" for="new-job-process">Process</label>
              <select
                id="new-job-process"
                v-model="jobForm.process"
                class="select"
                data-testid="job-process"
              >
                <option v-for="process in PROCESS_OPTIONS" :key="process" :value="process">
                  {{ processLabel(process) }}
                </option>
              </select>
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="new-job-quantity">Quantity</label>
              <input
                id="new-job-quantity"
                v-model="jobForm.quantity"
                class="input"
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                data-testid="job-quantity"
                :aria-invalid="jobErrors.quantity ? 'true' : undefined"
              />
              <p v-if="jobErrors.quantity" class="field-error">{{ jobErrors.quantity }}</p>
            </div>
            <div class="field">
              <label class="field-label" for="new-job-dueDate">Due date</label>
              <input
                id="new-job-dueDate"
                v-model="jobForm.dueDate"
                class="input"
                type="date"
                data-testid="job-due"
                :aria-invalid="jobErrors.dueDate ? 'true' : undefined"
              />
              <p v-if="jobErrors.dueDate" class="field-error">{{ jobErrors.dueDate }}</p>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="new-job-notes">Production notes</label>
            <textarea
              id="new-job-notes"
              v-model="jobForm.notes"
              class="textarea"
              rows="3"
              data-testid="job-notes"
              placeholder="Stock, finishing and delivery instructions"
            ></textarea>
          </div>
          <p v-if="jobSubmitError" class="form-error" role="alert" data-testid="job-form-error">
            {{ jobSubmitError }}
          </p>
          <footer class="dialog-foot">
            <button type="button" class="btn" @click="closeDialog">Cancel</button>
            <button
              type="submit"
              class="btn btn-primary"
              data-testid="job-submit"
              :disabled="jobSubmitting"
            >
              {{ jobSubmitting ? 'Queuing…' : 'Queue job' }}
            </button>
          </footer>
        </form>
      </div>
    </div>

    <div v-if="activeDialog === 'new-booking'" class="overlay" @click.self="closeDialog">
      <div
        ref="dialogRoot"
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-booking-title"
        @keydown="onDialogKeydown"
      >
        <header class="dialog-head">
          <div>
            <p class="view-eyebrow">Press floor</p>
            <h2 id="new-booking-title" class="dialog-title">New press booking</h2>
          </div>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close booking dialog"
            @click="closeDialog"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <form
          class="dialog-body"
          novalidate
          data-testid="booking-form"
          @submit.prevent="submitBooking"
        >
          <div class="field">
            <label class="field-label" for="booking-jobId">Job</label>
            <select
              id="booking-jobId"
              v-model="bookingForm.jobId"
              class="select"
              data-testid="booking-job"
              :aria-invalid="bookingErrors.jobId ? 'true' : undefined"
            >
              <option value="">Choose a job…</option>
              <option v-for="job in jobs" :key="job.id" :value="String(job.id)">
                {{ job.code }} — {{ job.title }}
              </option>
            </select>
            <p v-if="bookingErrors.jobId" class="field-error">{{ bookingErrors.jobId }}</p>
          </div>
          <div class="field">
            <label class="field-label" for="booking-pressId">Press</label>
            <select
              id="booking-pressId"
              v-model="bookingForm.pressId"
              class="select"
              data-testid="booking-press"
              :aria-invalid="bookingErrors.pressId ? 'true' : undefined"
            >
              <option value="">Choose a press…</option>
              <option v-for="press in presses" :key="press.id" :value="String(press.id)">
                {{ press.name }}
              </option>
            </select>
            <p v-if="bookingErrors.pressId" class="field-error">{{ bookingErrors.pressId }}</p>
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="booking-startsAt">Starts</label>
              <input
                id="booking-startsAt"
                v-model="bookingForm.startsAt"
                class="input"
                type="datetime-local"
                data-testid="booking-start"
                :aria-invalid="bookingErrors.startsAt ? 'true' : undefined"
              />
              <p v-if="bookingErrors.startsAt" class="field-error">{{ bookingErrors.startsAt }}</p>
            </div>
            <div class="field">
              <label class="field-label" for="booking-endsAt">Ends</label>
              <input
                id="booking-endsAt"
                v-model="bookingForm.endsAt"
                class="input"
                type="datetime-local"
                data-testid="booking-end"
                :aria-invalid="bookingErrors.endsAt ? 'true' : undefined"
              />
              <p v-if="bookingErrors.endsAt" class="field-error">{{ bookingErrors.endsAt }}</p>
            </div>
          </div>
          <p v-if="bookingSubmitError" class="form-error" role="alert" data-testid="booking-error">
            {{ bookingSubmitError }}
          </p>
          <footer class="dialog-foot">
            <button type="button" class="btn" @click="closeDialog">Cancel</button>
            <button
              type="submit"
              class="btn btn-primary"
              data-testid="booking-submit"
              :disabled="bookingSubmitting"
            >
              {{ bookingSubmitting ? 'Booking…' : 'Book press window' }}
            </button>
          </footer>
        </form>
      </div>
    </div>

    <div v-if="activeDialog === 'new-material'" class="overlay" @click.self="closeDialog">
      <div
        ref="dialogRoot"
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-material-title"
        @keydown="onDialogKeydown"
      >
        <header class="dialog-head">
          <div>
            <p class="view-eyebrow">Stock room</p>
            <h2 id="new-material-title" class="dialog-title">Add material</h2>
          </div>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close material dialog"
            @click="closeDialog"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <form class="dialog-body" novalidate @submit.prevent="submitMaterial">
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="material-name">Material name</label>
              <input
                id="material-name"
                v-model="materialForm.name"
                class="input"
                type="text"
                data-testid="material-name"
                data-autofocus
                autocomplete="off"
              />
              <p v-if="materialErrors.name" class="field-error">{{ materialErrors.name }}</p>
            </div>
            <div class="field">
              <label class="field-label" for="material-sku">SKU</label>
              <input
                id="material-sku"
                v-model="materialForm.sku"
                class="input"
                type="text"
                data-testid="material-sku"
                autocomplete="off"
              />
              <p v-if="materialErrors.sku" class="field-error">{{ materialErrors.sku }}</p>
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field-label" for="material-unit">Unit</label>
              <select
                id="material-unit"
                v-model="materialForm.unit"
                class="select"
                data-testid="material-unit"
              >
                <option v-for="unit in MATERIAL_UNIT_OPTIONS" :key="unit" :value="unit">
                  {{ formatMaterialUnit(unit) }}
                </option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="material-onHand">Opening stock</label>
              <input
                id="material-onHand"
                v-model="materialForm.onHand"
                class="input"
                type="number"
                min="0"
                step="1"
                inputmode="numeric"
                data-testid="material-stock"
              />
              <p v-if="materialErrors.onHand" class="field-error">{{ materialErrors.onHand }}</p>
            </div>
            <div class="field">
              <label class="field-label" for="material-reorderPoint">Reorder point</label>
              <input
                id="material-reorderPoint"
                v-model="materialForm.reorderPoint"
                class="input"
                type="number"
                min="0"
                step="1"
                inputmode="numeric"
                data-testid="material-reorder"
              />
              <p v-if="materialErrors.reorderPoint" class="field-error">
                {{ materialErrors.reorderPoint }}
              </p>
            </div>
          </div>
          <p
            v-if="materialSubmitError"
            class="form-error"
            role="alert"
            data-testid="material-error"
          >
            {{ materialSubmitError }}
          </p>
          <footer class="dialog-foot">
            <button type="button" class="btn" @click="closeDialog">Cancel</button>
            <button
              type="submit"
              class="btn btn-primary"
              data-testid="material-submit"
              :disabled="materialSubmitting"
            >
              {{ materialSubmitting ? 'Adding…' : 'Add to stock room' }}
            </button>
          </footer>
        </form>
      </div>
    </div>

    <div v-if="activeDialog === 'confirm-booking'" class="overlay" @click.self="closeDialog">
      <div
        ref="dialogRoot"
        class="dialog dialog-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-booking-title"
        @keydown="onDialogKeydown"
      >
        <header class="dialog-head">
          <div>
            <p class="view-eyebrow">Press floor</p>
            <h2 id="confirm-booking-title" class="dialog-title">Cancel this booking?</h2>
          </div>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close confirmation"
            @click="closeDialog"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div class="dialog-body">
          <p class="dialog-note">
            {{ pendingBooking?.jobTitle || 'This job' }} on
            {{ pendingBooking?.pressName || 'press' }} ·
            {{
              pendingBooking ? formatTimeRange(pendingBooking.startsAt, pendingBooking.endsAt) : ''
            }}
          </p>
          <p class="hint">The press window is released immediately and other jobs may book it.</p>
          <p v-if="confirmError" class="form-error" role="alert" data-testid="confirm-error">
            {{ confirmError }}
          </p>
          <footer class="dialog-foot">
            <button type="button" class="btn" data-autofocus @click="closeDialog">
              Keep booking
            </button>
            <button
              type="button"
              class="btn btn-danger"
              data-testid="confirm-cancel-booking"
              :disabled="confirmSubmitting"
              @click="confirmCancelBooking"
            >
              {{ confirmSubmitting ? 'Cancelling…' : 'Cancel booking' }}
            </button>
          </footer>
        </div>
      </div>
    </div>

    <div v-if="activeDialog === 'confirm-release'" class="overlay" @click.self="closeDialog">
      <div
        ref="dialogRoot"
        class="dialog dialog-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-release-title"
        @keydown="onDialogKeydown"
      >
        <header class="dialog-head">
          <div>
            <p class="view-eyebrow">Stock room</p>
            <h2 id="confirm-release-title" class="dialog-title">Release this reservation?</h2>
          </div>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close confirmation"
            data-testid="confirm-release-close"
            @click="closeDialog"
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div class="dialog-body">
          <p class="dialog-note">
            {{ pendingReservation?.materialName || 'This material' }} ·
            {{
              pendingReservation
                ? `${formatNumber(pendingReservation.quantity)} ${formatMaterialUnit(pendingReservation.unit)}`
                : ''
            }}
            for {{ pendingReservation?.jobCode || 'the job' }}
          </p>
          <p class="hint">
            Releasing returns the quantity to available stock for every other job on the floor.
          </p>
          <p v-if="confirmError" class="form-error" role="alert" data-testid="confirm-error">
            {{ confirmError }}
          </p>
          <footer class="dialog-foot">
            <button type="button" class="btn" data-autofocus @click="closeDialog">
              Keep reservation
            </button>
            <button
              type="button"
              class="btn btn-danger"
              data-testid="confirm-release-reservation"
              :disabled="confirmSubmitting"
              @click="confirmReleaseReservation"
            >
              {{ confirmSubmitting ? 'Releasing…' : 'Release reservation' }}
            </button>
          </footer>
        </div>
      </div>
    </div>
  </div>
</template>
