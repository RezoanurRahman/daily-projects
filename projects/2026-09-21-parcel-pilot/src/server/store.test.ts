import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { SHIPMENT_STATUSES, type CreateShipmentInput } from '../shared/types';
import { validateCreateInput, validateUpdateInput } from './app';
import { ShipmentStore } from './store';

const FIXED_START = Date.parse('2026-12-01T10:00:00.000Z');
const CLOCK_STEP_MS = 60_000;

function advancingClock(): () => Date {
  let current = FIXED_START;
  return () => {
    current += CLOCK_STEP_MS;
    return new Date(current);
  };
}

function firstMutationTimestamp(): string {
  return new Date(FIXED_START + CLOCK_STEP_MS).toISOString();
}

function expectInvalid(
  result: { ok: true; value: unknown } | { ok: false; error: string },
): string {
  if (result.ok) assert.fail('expected validation to fail');
  return result.error;
}

const NEW_SHIPMENT: CreateShipmentInput = {
  trackingNumber: 'ZZ-0001-0002',
  carrier: 'Testline Couriers',
  recipient: 'Ada Lovelace',
  origin: 'London, UK',
  destination: 'Manchester, UK',
  status: 'in_transit',
  priority: 'priority',
  eta: '2026-12-05T12:00:00.000Z',
  note: 'Handle with care.',
};

test('seeds at least five shipments covering every status', () => {
  const store = new ShipmentStore();
  const shipments = store.listShipments();

  assert.ok(shipments.length >= 5, `expected at least five shipments, got ${shipments.length}`);

  const statuses = new Set(shipments.map((shipment) => shipment.status));
  for (const status of SHIPMENT_STATUSES) {
    assert.ok(statuses.has(status), `seeded data is missing status "${status}"`);
  }

  assert.equal(new Set(shipments.map((shipment) => shipment.id)).size, shipments.length);
  assert.ok(shipments.some((shipment) => shipment.priority === 'priority'));
  assert.ok(shipments.some((shipment) => shipment.status === 'exception'));

  for (const shipment of shipments) {
    assert.ok(shipment.trackingNumber.length > 0, `missing tracking number on ${shipment.id}`);
    assert.ok(shipment.carrier.length > 0, `missing carrier on ${shipment.id}`);
    assert.ok(shipment.recipient.length > 0, `missing recipient on ${shipment.id}`);
    assert.ok(shipment.origin.length > 0, `missing origin on ${shipment.id}`);
    assert.ok(shipment.destination.length > 0, `missing destination on ${shipment.id}`);
    assert.ok(!Number.isNaN(Date.parse(shipment.createdAt)), `bad createdAt on ${shipment.id}`);
    assert.ok(!Number.isNaN(Date.parse(shipment.updatedAt)), `bad updatedAt on ${shipment.id}`);
    if (shipment.eta !== null) {
      assert.ok(!Number.isNaN(Date.parse(shipment.eta)), `bad eta on ${shipment.id}`);
    }
  }

  const updatedTimes = shipments.map((shipment) => shipment.updatedAt);
  assert.deepEqual(updatedTimes, [...updatedTimes].sort().reverse());
});

test('seeds recent activity that references known shipments', () => {
  const store = new ShipmentStore();
  const activity = store.listActivity();
  const shipmentIds = new Set(store.listShipments().map((shipment) => shipment.id));

  assert.ok(activity.length >= 5, `expected seeded activity, got ${activity.length}`);

  for (const event of activity) {
    assert.ok(shipmentIds.has(event.shipmentId), `unknown shipment ${event.shipmentId}`);
    assert.ok(event.action.length > 0, `missing action on ${event.id}`);
    assert.ok(event.detail.length > 0, `missing detail on ${event.id}`);
    assert.ok(!Number.isNaN(Date.parse(event.timestamp)), `bad timestamp on ${event.id}`);
  }

  const timestamps = activity.map((event) => event.timestamp);
  assert.deepEqual(timestamps, [...timestamps].sort().reverse());
});

test('listShipments, getShipment and listActivity return clones', () => {
  const store = new ShipmentStore();
  const [listed] = store.listShipments();
  assert.ok(listed);

  const originalCarrier = listed.carrier;
  listed.carrier = 'Mutated Carrier';
  assert.equal(store.getShipment(listed.id)?.carrier, originalCarrier);
  assert.equal(
    store.listShipments().find((shipment) => shipment.id === listed.id)?.carrier,
    originalCarrier,
  );
  assert.equal(store.getShipment('shp-does-not-exist'), undefined);

  const [event] = store.listActivity();
  assert.ok(event);
  const originalAction = event.action;
  event.action = 'mutated';
  assert.equal(store.listActivity()[0]?.action, originalAction);
});

test('createShipment stores a new shipment with timestamps and activity', () => {
  const store = new ShipmentStore({ clock: advancingClock() });
  const before = store.listShipments().length;

  const created = store.createShipment({ ...NEW_SHIPMENT });

  assert.ok(created.id.startsWith('shp-'), `unexpected id ${created.id}`);
  assert.equal(created.trackingNumber, NEW_SHIPMENT.trackingNumber);
  assert.equal(created.carrier, NEW_SHIPMENT.carrier);
  assert.equal(created.status, NEW_SHIPMENT.status);
  assert.equal(created.priority, NEW_SHIPMENT.priority);
  assert.equal(created.eta, NEW_SHIPMENT.eta);
  assert.equal(created.note, NEW_SHIPMENT.note);
  assert.equal(created.createdAt, firstMutationTimestamp());
  assert.equal(created.updatedAt, created.createdAt);

  assert.equal(store.listShipments().length, before + 1);
  assert.deepEqual(store.getShipment(created.id), created);
  assert.equal(store.findShipmentByTrackingNumber('zz-0001-0002')?.id, created.id);

  const [latest] = store.listActivity();
  assert.ok(latest);
  assert.equal(latest.shipmentId, created.id);
  assert.equal(latest.action, 'created');
  assert.equal(latest.timestamp, created.createdAt);
  assert.match(latest.detail, /Testline Couriers/);
});

test('updateShipment patches fields, bumps updatedAt and logs activity', () => {
  const store = new ShipmentStore({ clock: advancingClock() });
  const target = store.listShipments().find((shipment) => shipment.status === 'in_transit');
  assert.ok(target);

  const updated = store.updateShipment(target.id, {
    status: 'delivered',
    eta: '2026-12-02T09:30:00.000Z',
    note: 'Left with the front desk.',
  });

  assert.ok(updated);
  assert.equal(updated.status, 'delivered');
  assert.equal(updated.eta, '2026-12-02T09:30:00.000Z');
  assert.equal(updated.note, 'Left with the front desk.');
  assert.equal(updated.trackingNumber, target.trackingNumber);
  assert.equal(updated.createdAt, target.createdAt);
  assert.equal(updated.updatedAt, firstMutationTimestamp());

  const [latest] = store.listActivity();
  assert.ok(latest);
  assert.equal(latest.shipmentId, target.id);
  assert.equal(latest.action, 'updated');
  assert.equal(latest.timestamp, updated.updatedAt);
  assert.match(latest.detail, /Status moved to Delivered/);

  assert.equal(store.updateShipment('shp-missing', { status: 'delayed' }), undefined);

  const unchanged = store.updateShipment(target.id, { carrier: target.carrier });
  assert.ok(unchanged);
  assert.equal(unchanged.updatedAt, updated.updatedAt);
  assert.equal(store.listActivity()[0]?.action, 'updated');

  const etaOnly = store.updateShipment(target.id, { eta: null });
  assert.ok(etaOnly);
  assert.equal(etaOnly.eta, null);
  assert.equal(store.listActivity()[0]?.detail, 'ETA cleared');
});

test('removeShipment deletes the shipment and records the deletion', () => {
  const store = new ShipmentStore({ clock: advancingClock() });
  const [target] = store.listShipments();
  assert.ok(target);
  const before = store.listShipments().length;

  assert.equal(store.removeShipment(target.id), true);
  assert.equal(store.getShipment(target.id), undefined);
  assert.equal(store.listShipments().length, before - 1);

  const [latest] = store.listActivity();
  assert.ok(latest);
  assert.equal(latest.shipmentId, target.id);
  assert.equal(latest.action, 'deleted');
  assert.equal(latest.timestamp, firstMutationTimestamp());

  assert.equal(store.removeShipment(target.id), false);
});

test('getDashboard returns shipments, activity and a generated timestamp', () => {
  const store = new ShipmentStore({ clock: advancingClock() });
  const dashboard = store.getDashboard();

  assert.ok(dashboard.shipments.length >= 5);
  assert.ok(dashboard.activity.length >= 5);
  assert.equal(dashboard.generatedAt, firstMutationTimestamp());

  const shipmentIds = new Set(dashboard.shipments.map((shipment) => shipment.id));
  for (const event of dashboard.activity) {
    assert.ok(shipmentIds.has(event.shipmentId), `unknown shipment ${event.shipmentId}`);
  }
});

test('validateCreateInput accepts a complete payload and rejects broken input', () => {
  const result = validateCreateInput({ ...NEW_SHIPMENT });
  if (!result.ok) assert.fail(result.error);
  assert.deepEqual(result.value, NEW_SHIPMENT);

  assert.match(expectInvalid(validateCreateInput(null)), /JSON object/);
  assert.match(expectInvalid(validateCreateInput('nope')), /JSON object/);
  assert.match(expectInvalid(validateCreateInput({ ...NEW_SHIPMENT, carrier: '   ' })), /carrier/);
  assert.match(
    expectInvalid(validateCreateInput({ ...NEW_SHIPMENT, status: 'teleported' })),
    /status/,
  );
  assert.match(
    expectInvalid(validateCreateInput({ ...NEW_SHIPMENT, priority: 'urgent' })),
    /priority/,
  );
  assert.match(expectInvalid(validateCreateInput({ ...NEW_SHIPMENT, eta: 'soon' })), /eta/);
  assert.match(expectInvalid(validateCreateInput({ ...NEW_SHIPMENT, note: 42 })), /note/);

  const withoutNote = validateCreateInput({
    trackingNumber: 'AA-1',
    carrier: 'C',
    recipient: 'R',
    origin: 'O',
    destination: 'D',
    status: 'delayed',
    priority: 'standard',
    eta: null,
  });
  if (!withoutNote.ok) assert.fail(withoutNote.error);
  assert.equal(withoutNote.value.note, '');
});

test('validateUpdateInput accepts partial patches and rejects invalid or empty patches', () => {
  const patch = validateUpdateInput({ status: 'delivered', eta: null });
  if (!patch.ok) assert.fail(patch.error);
  assert.deepEqual(patch.value, { status: 'delivered', eta: null });

  assert.equal(validateUpdateInput({ priority: 'priority' }).ok, true);
  assert.match(expectInvalid(validateUpdateInput({})), /at least one editable field/);
  assert.match(expectInvalid(validateUpdateInput(null)), /JSON object/);
  assert.match(expectInvalid(validateUpdateInput({ eta: 'tomorrow' })), /eta/);
  assert.match(expectInvalid(validateUpdateInput({ priority: 'urgent' })), /priority/);
  assert.match(expectInvalid(validateUpdateInput({ note: 42 })), /note/);
  assert.match(expectInvalid(validateUpdateInput({ trackingNumber: '' })), /trackingNumber/);
});
