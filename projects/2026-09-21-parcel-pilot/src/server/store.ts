import { randomUUID } from 'node:crypto';

import {
  SHIPMENT_STATUS_LABELS,
  type ActivityEvent,
  type CreateShipmentInput,
  type DashboardResponse,
  type Shipment,
  type UpdateShipmentInput,
} from '../shared/types';

const SEED_ANCHOR = Date.parse('2026-09-21T09:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DASHBOARD_ACTIVITY_LIMIT = 20;

function before(offset: number): string {
  return new Date(SEED_ANCHOR - offset).toISOString();
}

function after(offset: number): string {
  return new Date(SEED_ANCHOR + offset).toISOString();
}

type EditableField = keyof UpdateShipmentInput;

const EDITABLE_FIELD_LABELS: Record<EditableField, string> = {
  trackingNumber: 'tracking number',
  carrier: 'carrier',
  recipient: 'recipient',
  origin: 'origin',
  destination: 'destination',
  status: 'status',
  priority: 'priority',
  eta: 'ETA',
  note: 'note',
};

const SEED_SHIPMENTS: readonly Shipment[] = [
  {
    id: 'shp-1001',
    trackingNumber: 'SP-4821-7734',
    carrier: 'SwiftPost',
    recipient: 'Grace Okafor',
    origin: 'Rotterdam, NL',
    destination: 'Lagos, NG',
    status: 'in_transit',
    priority: 'priority',
    eta: after(2 * DAY + 8 * HOUR),
    note: 'Cosmetics order; recipient asked for a call before delivery.',
    createdAt: before(6 * DAY),
    updatedAt: before(90 * MINUTE),
  },
  {
    id: 'shp-1002',
    trackingNumber: 'NF-2290-1188',
    carrier: 'Northline Freight',
    recipient: 'Marco Bellini',
    origin: 'Milan, IT',
    destination: 'Zurich, CH',
    status: 'out_for_delivery',
    priority: 'standard',
    eta: after(6 * HOUR),
    note: 'Leave with the building concierge if nobody answers.',
    createdAt: before(4 * DAY),
    updatedAt: before(50 * MINUTE),
  },
  {
    id: 'shp-1003',
    trackingNumber: 'CC-7741-0029',
    carrier: 'Copper Courier',
    recipient: 'Priya Raghavan',
    origin: 'Bengaluru, IN',
    destination: 'Pune, IN',
    status: 'delivered',
    priority: 'standard',
    eta: before(DAY + 6 * HOUR),
    note: 'Left at the front desk and signed for by R. Iyer.',
    createdAt: before(9 * DAY),
    updatedAt: before(22 * HOUR),
  },
  {
    id: 'shp-1004',
    trackingNumber: 'BH-5518-9042',
    carrier: 'BlueHarbor Logistics',
    recipient: 'Sofia Duarte',
    origin: 'Lisbon, PT',
    destination: 'Porto, PT',
    status: 'delayed',
    priority: 'standard',
    eta: after(3 * DAY),
    note: 'Storm surge paused the coastal leg; a new route is being confirmed.',
    createdAt: before(5 * DAY),
    updatedAt: before(7 * HOUR),
  },
  {
    id: 'shp-1005',
    trackingNumber: 'ME-9034-6612',
    carrier: 'Meridian Express',
    recipient: 'Tomas Novak',
    origin: 'Prague, CZ',
    destination: 'Brno, CZ',
    status: 'exception',
    priority: 'priority',
    eta: after(DAY + 4 * HOUR),
    note: 'Customs flagged the customs form; importer documents were requested.',
    createdAt: before(3 * DAY),
    updatedAt: before(3 * HOUR),
  },
  {
    id: 'shp-1006',
    trackingNumber: 'KL-3360-4471',
    carrier: 'Kite Logistics',
    recipient: 'Jun Watanabe',
    origin: 'Osaka, JP',
    destination: 'Seoul, KR',
    status: 'in_transit',
    priority: 'standard',
    eta: after(5 * DAY + 2 * HOUR),
    note: 'Fragile: glassware packed with extra foam.',
    createdAt: before(2 * DAY),
    updatedAt: before(5 * HOUR),
  },
];

function createSeedShipments(): Shipment[] {
  return SEED_SHIPMENTS.map(copyShipment);
}

function createSeedActivity(): ActivityEvent[] {
  const created = SEED_SHIPMENTS.map((shipment, index) => ({
    id: `act-20${String(index + 1).padStart(2, '0')}`,
    shipmentId: shipment.id,
    action: 'created',
    detail: `Shipment ${shipment.trackingNumber} booked with ${shipment.carrier} (${shipment.origin} → ${shipment.destination})`,
    timestamp: shipment.createdAt,
  }));

  const timeline: ActivityEvent[] = [
    {
      id: 'act-2031',
      shipmentId: 'shp-1002',
      action: 'out_for_delivery',
      detail: 'Courier is on the final route; delivery expected before 18:00.',
      timestamp: before(50 * MINUTE),
    },
    {
      id: 'act-2030',
      shipmentId: 'shp-1001',
      action: 'status_changed',
      detail: 'Customs cleared in Lagos; the parcel is moving to the local depot.',
      timestamp: before(90 * MINUTE),
    },
    {
      id: 'act-2029',
      shipmentId: 'shp-1005',
      action: 'exception',
      detail: 'Customs requested the importer documents; delivery may slip by a day.',
      timestamp: before(3 * HOUR),
    },
    {
      id: 'act-2028',
      shipmentId: 'shp-1006',
      action: 'eta_updated',
      detail: 'ETA confirmed for Friday afternoon after the port handover.',
      timestamp: before(5 * HOUR),
    },
    {
      id: 'act-2027',
      shipmentId: 'shp-1004',
      action: 'delayed',
      detail: 'Coastal leg paused because of a storm surge; rerouting is under way.',
      timestamp: before(7 * HOUR),
    },
    {
      id: 'act-2026',
      shipmentId: 'shp-1003',
      action: 'delivered',
      detail: 'Delivered to the front desk and signed for by R. Iyer.',
      timestamp: before(22 * HOUR),
    },
    {
      id: 'act-2025',
      shipmentId: 'shp-1002',
      action: 'picked_up',
      detail: 'Parcel collected from the Milan sorting hub.',
      timestamp: before(30 * HOUR),
    },
  ];

  return [...timeline, ...created];
}

function copyShipment(shipment: Shipment): Shipment {
  return { ...shipment };
}

function copyActivity(event: ActivityEvent): ActivityEvent {
  return { ...event };
}

function compareShipments(a: Shipment, b: Shipment): number {
  const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
  if (byUpdated !== 0) return byUpdated;
  const byCreated = b.createdAt.localeCompare(a.createdAt);
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

function compareActivity(a: ActivityEvent, b: ActivityEvent): number {
  const byTime = b.timestamp.localeCompare(a.timestamp);
  if (byTime !== 0) return byTime;
  return a.id.localeCompare(b.id);
}

function applyPatch(shipment: Shipment, patch: UpdateShipmentInput): EditableField[] {
  const changed: EditableField[] = [];

  if (patch.trackingNumber !== undefined && patch.trackingNumber !== shipment.trackingNumber) {
    shipment.trackingNumber = patch.trackingNumber;
    changed.push('trackingNumber');
  }
  if (patch.carrier !== undefined && patch.carrier !== shipment.carrier) {
    shipment.carrier = patch.carrier;
    changed.push('carrier');
  }
  if (patch.recipient !== undefined && patch.recipient !== shipment.recipient) {
    shipment.recipient = patch.recipient;
    changed.push('recipient');
  }
  if (patch.origin !== undefined && patch.origin !== shipment.origin) {
    shipment.origin = patch.origin;
    changed.push('origin');
  }
  if (patch.destination !== undefined && patch.destination !== shipment.destination) {
    shipment.destination = patch.destination;
    changed.push('destination');
  }
  if (patch.status !== undefined && patch.status !== shipment.status) {
    shipment.status = patch.status;
    changed.push('status');
  }
  if (patch.priority !== undefined && patch.priority !== shipment.priority) {
    shipment.priority = patch.priority;
    changed.push('priority');
  }
  if (patch.eta !== undefined && patch.eta !== shipment.eta) {
    shipment.eta = patch.eta;
    changed.push('eta');
  }
  if (patch.note !== undefined && patch.note !== shipment.note) {
    shipment.note = patch.note;
    changed.push('note');
  }

  return changed;
}

function describeChanges(changed: readonly EditableField[], patch: UpdateShipmentInput): string {
  if (patch.status !== undefined && changed.includes('status')) {
    const status = `Status moved to ${SHIPMENT_STATUS_LABELS[patch.status]}`;
    const rest = changed
      .filter((field) => field !== 'status')
      .map((field) => EDITABLE_FIELD_LABELS[field]);
    return rest.length === 0 ? status : `${status}; updated ${rest.join(', ')}`;
  }
  if (changed.length === 1 && changed[0] === 'eta') {
    return patch.eta === null || patch.eta === undefined
      ? 'ETA cleared'
      : `ETA updated to ${patch.eta}`;
  }
  const labels = changed.map((field) => EDITABLE_FIELD_LABELS[field]);
  return `Updated ${labels.join(', ')}`;
}

export interface ShipmentStoreOptions {
  clock?: () => Date;
}

export class ShipmentStore {
  private readonly shipments: Shipment[];
  private readonly activity: ActivityEvent[];
  private readonly clock: () => Date;

  constructor(options: ShipmentStoreOptions = {}) {
    this.clock = options.clock ?? (() => new Date());
    this.shipments = createSeedShipments();
    this.activity = createSeedActivity();
  }

  listShipments(): Shipment[] {
    return [...this.shipments].sort(compareShipments).map(copyShipment);
  }

  getShipment(id: string): Shipment | undefined {
    const shipment = this.shipments.find((candidate) => candidate.id === id);
    return shipment ? copyShipment(shipment) : undefined;
  }

  findShipmentByTrackingNumber(trackingNumber: string): Shipment | undefined {
    const normalized = trackingNumber.trim().toLowerCase();
    const shipment = this.shipments.find(
      (candidate) => candidate.trackingNumber.toLowerCase() === normalized,
    );
    return shipment ? copyShipment(shipment) : undefined;
  }

  createShipment(input: CreateShipmentInput): Shipment {
    const timestamp = this.nowIso();
    const shipment: Shipment = {
      id: `shp-${randomUUID()}`,
      trackingNumber: input.trackingNumber,
      carrier: input.carrier,
      recipient: input.recipient,
      origin: input.origin,
      destination: input.destination,
      status: input.status,
      priority: input.priority,
      eta: input.eta,
      note: input.note,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    this.shipments.push(shipment);
    this.activity.push(
      this.newActivity(
        shipment.id,
        'created',
        `Shipment ${shipment.trackingNumber} booked with ${shipment.carrier} (${shipment.origin} → ${shipment.destination})`,
        timestamp,
      ),
    );
    return copyShipment(shipment);
  }

  updateShipment(id: string, patch: UpdateShipmentInput): Shipment | undefined {
    const shipment = this.shipments.find((candidate) => candidate.id === id);
    if (!shipment) return undefined;

    const changed = applyPatch(shipment, patch);
    if (changed.length === 0) return copyShipment(shipment);

    const timestamp = this.nowIso();
    shipment.updatedAt = timestamp;
    this.activity.push(
      this.newActivity(shipment.id, 'updated', describeChanges(changed, patch), timestamp),
    );
    return copyShipment(shipment);
  }

  removeShipment(id: string): boolean {
    const index = this.shipments.findIndex((candidate) => candidate.id === id);
    if (index === -1) return false;

    const [removed] = this.shipments.splice(index, 1);
    if (!removed) return false;

    const timestamp = this.nowIso();
    this.activity.push(
      this.newActivity(
        removed.id,
        'deleted',
        `Shipment ${removed.trackingNumber} for ${removed.recipient} removed from the board`,
        timestamp,
      ),
    );
    return true;
  }

  listActivity(limit?: number): ActivityEvent[] {
    const sorted = [...this.activity].sort(compareActivity);
    const selected = typeof limit === 'number' ? sorted.slice(0, Math.max(0, limit)) : sorted;
    return selected.map(copyActivity);
  }

  getDashboard(): DashboardResponse {
    return {
      shipments: this.listShipments(),
      activity: this.listActivity(DASHBOARD_ACTIVITY_LIMIT),
      generatedAt: this.nowIso(),
    };
  }

  private nowIso(): string {
    return this.clock().toISOString();
  }

  private newActivity(
    shipmentId: string,
    action: string,
    detail: string,
    timestamp: string,
  ): ActivityEvent {
    return { id: `act-${randomUUID()}`, shipmentId, action, detail, timestamp };
  }
}
