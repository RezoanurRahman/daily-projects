import { describe, expect, it } from 'vitest';
import {
  ApiError,
  describeError,
  failureForField,
  failureFrom,
  parseErrorPayload,
} from '../errors';

describe('parseErrorPayload', () => {
  it('reads the canonical { error: { message, details } } shape', () => {
    const parsed = parseErrorPayload(409, {
      error: {
        message: 'Observer already booked',
        details: [
          { field: 'memberId', message: 'Ava is already on the schedule for that slot.' },
          'Try another window.',
        ],
      },
    });
    expect(parsed.message).toBe('Observer already booked');
    expect(parsed.details).toEqual([
      { field: 'memberId', message: 'Ava is already on the schedule for that slot.' },
      { field: null, message: 'Try another window.' },
    ]);
  });

  it("maps the server's Record<string, string> details onto fields", () => {
    const parsed = parseErrorPayload(400, {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'The request failed validation.',
        details: {
          plannedEnd: 'The planned end must be after the planned start.',
          memberId: 'Ava is already booked for that window.',
        },
      },
    });
    expect(parsed.message).toBe('The request failed validation.');
    expect(parsed.details).toEqual([
      { field: 'plannedEnd', message: 'The planned end must be after the planned start.' },
      { field: 'memberId', message: 'Ava is already booked for that window.' },
    ]);
  });

  it('keeps a field map whose key is not a detail key', () => {
    const parsed = parseErrorPayload(400, {
      error: { message: 'The request failed validation.', details: { name: 'Name is required.' } },
    });
    expect(parsed.details).toEqual([{ field: 'name', message: 'Name is required.' }]);
  });

  it('flattens list values and skips empty entries', () => {
    const parsed = parseErrorPayload(400, {
      error: { message: 'Nope', details: { title: ['Too short.', 'Required.'], site: '' } },
    });
    expect(parsed.details).toEqual([{ field: 'title', message: 'Too short., Required.' }]);
  });

  it('accepts legacy plain-string shapes', () => {
    expect(parseErrorPayload(400, { error: 'Title is required' }).message).toBe(
      'Title is required',
    );
    expect(parseErrorPayload(400, 'Bad request body').message).toBe('Bad request body');
    expect(parseErrorPayload(400, { message: 'Nope' }).message).toBe('Nope');
  });

  it('normalises detail entries that use path/msg keys', () => {
    const parsed = parseErrorPayload(422, {
      details: [{ path: 'endsAt', msg: 'must be after startsAt' }],
    });
    expect(parsed.details[0]).toEqual({ field: 'endsAt', message: 'must be after startsAt' });
  });

  it('falls back to a readable message for empty or unknown bodies', () => {
    expect(parseErrorPayload(409, undefined).message).toContain('conflicts');
    expect(parseErrorPayload(500, {}).message).toContain('problem');
    expect(parseErrorPayload(418, null).message).toContain('418');
  });
});

describe('ApiError', () => {
  it('exposes status, details, and per-field lookup', () => {
    const error = new ApiError('Duplicate target', {
      status: 409,
      details: [{ field: 'name', message: 'M31 already exists in the library.' }],
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(409);
    expect(error.detailFor('name')).toContain('already exists');
    expect(error.detailFor('kind')).toBeNull();
    expect(error.kind).toBe('http');
  });
});

describe('form failure helpers', () => {
  it('maps server details onto fields', () => {
    const failure = failureFrom(
      new ApiError('Validation failed', {
        status: 400,
        details: [{ field: 'title', message: 'Use at least 3 characters.' }],
      }),
    );
    expect(failureForField(failure, 'title')).toBe('Use at least 3 characters.');
    expect(failureForField(failure, 'site')).toBeUndefined();
    expect(failureForField(null, 'title')).toBeUndefined();
  });

  it('describes unknown throwables without leaking internals', () => {
    expect(describeError(new Error('Socket closed')).message).toBe('Socket closed');
    expect(describeError(undefined).message).toContain('went wrong');
    const described = describeError(
      new ApiError('Conflict', {
        status: 409,
        details: [{ field: 'memberId', message: 'Double booked' }],
      }),
    );
    expect(described.details).toEqual(['memberId: Double booked']);
  });
});
