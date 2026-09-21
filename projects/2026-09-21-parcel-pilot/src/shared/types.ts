export const SHIPMENT_STATUSES = [
  'in_transit',
  'out_for_delivery',
  'delivered',
  'delayed',
  'exception',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const SHIPMENT_PRIORITIES = ['standard', 'priority'] as const;

export type ShipmentPriority = (typeof SHIPMENT_PRIORITIES)[number];

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  delayed: 'Delayed',
  exception: 'Exception',
};

export const SHIPMENT_PRIORITY_LABELS: Record<ShipmentPriority, string> = {
  standard: 'Standard',
  priority: 'Priority',
};

export interface Shipment {
  id: string;
  trackingNumber: string;
  carrier: string;
  recipient: string;
  origin: string;
  destination: string;
  status: ShipmentStatus;
  priority: ShipmentPriority;
  eta: string | null;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateShipmentInput {
  trackingNumber: string;
  carrier: string;
  recipient: string;
  origin: string;
  destination: string;
  status: ShipmentStatus;
  priority: ShipmentPriority;
  eta: string | null;
  note: string;
}

export type UpdateShipmentInput = Partial<CreateShipmentInput>;

export interface ActivityEvent {
  id: string;
  shipmentId: string;
  action: string;
  detail: string;
  timestamp: string;
}

export interface DashboardResponse {
  shipments: Shipment[];
  activity: ActivityEvent[];
  generatedAt: string;
}

const STATUS_SET: ReadonlySet<string> = new Set<string>(SHIPMENT_STATUSES);
const PRIORITY_SET: ReadonlySet<string> = new Set<string>(SHIPMENT_PRIORITIES);
const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

export function isShipmentStatus(value: unknown): value is ShipmentStatus {
  return typeof value === 'string' && STATUS_SET.has(value);
}

export function isShipmentPriority(value: unknown): value is ShipmentPriority {
  return typeof value === 'string' && PRIORITY_SET.has(value);
}

export function isIsoDateString(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_DATE_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}
