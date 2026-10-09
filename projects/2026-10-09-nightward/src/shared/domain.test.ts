import { describe, expect, it } from 'vitest';

import {
  ASSIGNMENT_STATUSES,
  SESSION_STATUSES,
  type AssignmentStatus,
  type SessionStatus,
} from './contracts.js';
import {
  DomainValidationError,
  LIMITS,
  assertValid,
  completionPercent,
  isAssignmentTransitionAllowed,
  isSessionTransitionAllowed,
  isWithinSessionWindow,
  minutesBetween,
  rangesOverlap,
  validateAssignmentInput,
  validateMemberInput,
  validateSessionInput,
  validateTargetInput,
  type FieldErrors,
  type ValidationResult,
} from './domain.js';

function valueOf<T>(result: ValidationResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected validation to pass: ${JSON.stringify(result.errors)}`);
  }
  return result.value;
}

function errorsOf<T>(result: ValidationResult<T>): FieldErrors {
  if (result.ok) {
    throw new Error('Expected validation to fail');
  }
  return result.errors;
}

function domainError(run: () => unknown): DomainValidationError {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(DomainValidationError);
  return thrown as DomainValidationError;
}

function instant(time: string): string {
  return `2026-03-14T${time}Z`;
}

const SESSION_INPUT = {
  title: 'Spring Dark Sky Night',
  site: 'Ridgeline Field',
  startsAt: '2026-03-14T20:00:00Z',
  endsAt: '2026-03-14T23:30:00Z',
};

const SESSION_WINDOW = {
  startsAt: '2026-03-14T20:00:00Z',
  endsAt: '2026-03-14T23:30:00Z',
};

const TARGET_INPUT = {
  name: 'Andromeda Galaxy',
  kind: 'galaxy',
  magnitude: 3.44,
  bestSeason: 'Autumn',
};

const MEMBER_INPUT = {
  name: 'Ada Vance',
  callsign: 'AVX',
  role: 'lead',
  active: true,
};

const ASSIGNMENT_INPUT = {
  sessionId: 1,
  targetId: 2,
  memberId: 3,
  plannedStart: '2026-03-14T20:30:00Z',
  plannedEnd: '2026-03-14T21:15:00Z',
  priority: 1,
};

describe('isSessionTransitionAllowed', () => {
  const allowed: Record<SessionStatus, readonly SessionStatus[]> = {
    planned: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
  };

  for (const from of SESSION_STATUSES) {
    for (const to of SESSION_STATUSES) {
      const expected = allowed[from].includes(to);
      it(`${expected ? 'allows' : 'rejects'} ${from} -> ${to}`, () => {
        expect(isSessionTransitionAllowed(from, to)).toBe(expected);
      });
    }
  }
});

describe('isAssignmentTransitionAllowed', () => {
  const allowed: Record<AssignmentStatus, readonly AssignmentStatus[]> = {
    queued: ['observed', 'skipped'],
    observed: [],
    skipped: [],
  };

  for (const from of ASSIGNMENT_STATUSES) {
    for (const to of ASSIGNMENT_STATUSES) {
      const expected = allowed[from].includes(to);
      it(`${expected ? 'allows' : 'rejects'} ${from} -> ${to}`, () => {
        expect(isAssignmentTransitionAllowed(from, to)).toBe(expected);
      });
    }
  }
});

describe('rangesOverlap', () => {
  it('detects a partial overlap', () => {
    expect(
      rangesOverlap(
        instant('20:00:00'),
        instant('21:30:00'),
        instant('21:00:00'),
        instant('22:00:00'),
      ),
    ).toBe(true);
  });

  it('detects a range fully contained in another', () => {
    expect(
      rangesOverlap(
        instant('20:00:00'),
        instant('23:00:00'),
        instant('21:00:00'),
        instant('22:00:00'),
      ),
    ).toBe(true);
  });

  it('treats identical ranges as overlapping', () => {
    expect(
      rangesOverlap(
        instant('20:00:00'),
        instant('21:00:00'),
        instant('20:00:00'),
        instant('21:00:00'),
      ),
    ).toBe(true);
  });

  it('returns false for disjoint ranges', () => {
    expect(
      rangesOverlap(
        instant('20:00:00'),
        instant('21:00:00'),
        instant('22:00:00'),
        instant('23:00:00'),
      ),
    ).toBe(false);
  });

  it('returns false for adjacent ranges because the interval is half-open', () => {
    expect(
      rangesOverlap(
        instant('20:00:00'),
        instant('21:00:00'),
        instant('21:00:00'),
        instant('22:00:00'),
      ),
    ).toBe(false);
    expect(
      rangesOverlap(
        instant('21:00:00'),
        instant('22:00:00'),
        instant('20:00:00'),
        instant('21:00:00'),
      ),
    ).toBe(false);
  });

  it('detects an overlap of a single millisecond', () => {
    expect(
      rangesOverlap(
        instant('20:00:00'),
        instant('21:00:00'),
        instant('20:59:59.999'),
        instant('21:30:00'),
      ),
    ).toBe(true);
  });

  it('compares instants across UTC offsets', () => {
    expect(
      rangesOverlap(
        '2026-03-14T21:30:00Z',
        '2026-03-14T22:30:00Z',
        '2026-03-15T00:00:00+02:00',
        '2026-03-15T01:00:00+02:00',
      ),
    ).toBe(true);
  });

  it('treats ranges adjacent across UTC offsets as non-conflicting', () => {
    expect(
      rangesOverlap(
        '2026-03-14T20:00:00Z',
        '2026-03-14T22:00:00Z',
        '2026-03-15T00:00:00+02:00',
        '2026-03-15T01:00:00+02:00',
      ),
    ).toBe(false);
  });

  it('throws DomainValidationError when a timestamp is invalid', () => {
    const error = domainError(() =>
      rangesOverlap('not-a-date', instant('21:00:00'), instant('20:00:00'), instant('22:00:00')),
    );
    expect(error.errors).toEqual({ aStart: 'Must be a valid ISO timestamp' });
  });
});

describe('minutesBetween', () => {
  it('returns whole minutes between instants', () => {
    expect(minutesBetween(instant('20:00:00'), instant('21:30:00'))).toBe(90);
  });

  it('rounds partial minutes to the nearest whole minute', () => {
    expect(minutesBetween(instant('20:00:00'), instant('20:00:29'))).toBe(0);
    expect(minutesBetween(instant('20:00:00'), instant('20:00:31'))).toBe(1);
  });

  it('compares instants written in different offsets', () => {
    expect(minutesBetween('2026-03-14T22:00:00Z', '2026-03-15T00:00:00+02:00')).toBe(0);
  });

  it('returns a negative value when the end precedes the start', () => {
    expect(minutesBetween(instant('21:00:00'), instant('20:30:00'))).toBe(-30);
  });

  it('throws DomainValidationError when a timestamp is invalid', () => {
    const error = domainError(() => minutesBetween(instant('20:00:00'), 'whenever'));
    expect(error.errors).toEqual({ end: 'Must be a valid ISO timestamp' });
  });
});

describe('completionPercent', () => {
  it('returns 0 when there are no assignments', () => {
    expect(completionPercent(0, 0)).toBe(0);
  });

  it('returns 0 when nothing has been observed yet', () => {
    expect(completionPercent(0, 5)).toBe(0);
  });

  it('returns a rounded integer for partial progress', () => {
    expect(completionPercent(1, 3)).toBe(33);
    expect(completionPercent(2, 3)).toBe(67);
    expect(completionPercent(1, 6)).toBe(17);
    expect(completionPercent(5, 6)).toBe(83);
    expect(completionPercent(1, 8)).toBe(13);
  });

  it('returns 100 when every assignment has been observed', () => {
    expect(completionPercent(3, 3)).toBe(100);
  });

  it('clamps counts outside the 0..total range', () => {
    expect(completionPercent(7, 5)).toBe(100);
    expect(completionPercent(-2, 5)).toBe(0);
  });

  it('throws DomainValidationError for non-finite counts', () => {
    expect(() => completionPercent(Number.NaN, 5)).toThrowError(DomainValidationError);
    expect(() => completionPercent(1, Number.POSITIVE_INFINITY)).toThrowError(
      DomainValidationError,
    );
  });
});

describe('isWithinSessionWindow', () => {
  it('accepts an interval strictly inside the session', () => {
    expect(isWithinSessionWindow(instant('20:30:00'), instant('21:15:00'), SESSION_WINDOW)).toBe(
      true,
    );
  });

  it('accepts an interval touching both session boundaries', () => {
    expect(
      isWithinSessionWindow(SESSION_WINDOW.startsAt, SESSION_WINDOW.endsAt, SESSION_WINDOW),
    ).toBe(true);
  });

  it('rejects an interval starting before the session', () => {
    expect(isWithinSessionWindow(instant('19:59:59'), instant('21:00:00'), SESSION_WINDOW)).toBe(
      false,
    );
  });

  it('rejects an interval ending after the session', () => {
    expect(isWithinSessionWindow(instant('21:00:00'), instant('23:30:01'), SESSION_WINDOW)).toBe(
      false,
    );
  });

  it('rejects a reversed or zero-length interval', () => {
    expect(isWithinSessionWindow(instant('22:00:00'), instant('21:00:00'), SESSION_WINDOW)).toBe(
      false,
    );
    expect(isWithinSessionWindow(instant('21:00:00'), instant('21:00:00'), SESSION_WINDOW)).toBe(
      false,
    );
  });

  it('compares instants across UTC offsets', () => {
    expect(
      isWithinSessionWindow('2026-03-14T22:00:00+02:00', '2026-03-14T23:00:00Z', SESSION_WINDOW),
    ).toBe(true);
  });

  it('returns false when any timestamp is invalid', () => {
    expect(isWithinSessionWindow('later', instant('21:00:00'), SESSION_WINDOW)).toBe(false);
    expect(
      isWithinSessionWindow(instant('21:00:00'), instant('22:00:00'), {
        startsAt: 'x',
        endsAt: 'y',
      }),
    ).toBe(false);
  });
});

describe('validateSessionInput', () => {
  it('accepts a complete session and applies defaults', () => {
    expect(valueOf(validateSessionInput(SESSION_INPUT))).toEqual({
      title: 'Spring Dark Sky Night',
      site: 'Ridgeline Field',
      startsAt: '2026-03-14T20:00:00Z',
      endsAt: '2026-03-14T23:30:00Z',
      status: 'planned',
      notes: '',
    });
  });

  it('trims text fields without mutating the caller input', () => {
    const input = {
      ...SESSION_INPUT,
      title: '  Meteor Watch  ',
      site: '  North Ridge  ',
      notes: '  wrap up warm  ',
    };
    expect(valueOf(validateSessionInput(input))).toMatchObject({
      title: 'Meteor Watch',
      site: 'North Ridge',
      notes: 'wrap up warm',
    });
    expect(input.title).toBe('  Meteor Watch  ');
  });

  it('accepts explicit statuses from the contract', () => {
    expect(valueOf(validateSessionInput({ ...SESSION_INPUT, status: 'in_progress' })).status).toBe(
      'in_progress',
    );
  });

  it('accepts non-UTC ISO offsets and compares instants', () => {
    const result = validateSessionInput({
      ...SESSION_INPUT,
      startsAt: '2026-03-14T22:00:00+02:00',
      endsAt: '2026-03-14T21:30:00Z',
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a session that does not end after it starts', () => {
    expect(
      errorsOf(validateSessionInput({ ...SESSION_INPUT, endsAt: SESSION_INPUT.startsAt })),
    ).toEqual({
      endsAt: 'Session must end after it starts',
    });
    expect(
      errorsOf(
        validateSessionInput({
          ...SESSION_INPUT,
          startsAt: '2026-03-14T22:00:00+02:00',
          endsAt: '2026-03-14T19:30:00Z',
        }),
      ),
    ).toEqual({ endsAt: 'Session must end after it starts' });
  });

  it('reports every missing required field', () => {
    expect(errorsOf(validateSessionInput({}))).toEqual({
      title: 'Title is required',
      site: 'Site is required',
      startsAt: 'Starts at must be a valid ISO timestamp',
      endsAt: 'Ends at must be a valid ISO timestamp',
    });
  });

  it('treats whitespace-only and non-string fields as missing', () => {
    expect(errorsOf(validateSessionInput({ ...SESSION_INPUT, title: '   ', site: 42 }))).toEqual({
      title: 'Title is required',
      site: 'Site is required',
    });
  });

  it('enforces the title and site length limits at the boundary', () => {
    expect(
      validateSessionInput({
        ...SESSION_INPUT,
        title: 'x'.repeat(LIMITS.sessionTitle),
        site: 'y'.repeat(LIMITS.sessionSite),
      }).ok,
    ).toBe(true);
    expect(
      errorsOf(
        validateSessionInput({
          ...SESSION_INPUT,
          title: 'x'.repeat(LIMITS.sessionTitle + 1),
          site: 'y'.repeat(LIMITS.sessionSite + 1),
        }),
      ),
    ).toEqual({
      title: `Title must be at most ${LIMITS.sessionTitle} characters`,
      site: `Site must be at most ${LIMITS.sessionSite} characters`,
    });
  });

  it('enforces the notes length limit at the boundary', () => {
    expect(
      validateSessionInput({ ...SESSION_INPUT, notes: 'n'.repeat(LIMITS.sessionNotes) }).ok,
    ).toBe(true);
    expect(
      errorsOf(
        validateSessionInput({ ...SESSION_INPUT, notes: 'n'.repeat(LIMITS.sessionNotes + 1) }),
      ),
    ).toEqual({ notes: `Notes must be at most ${LIMITS.sessionNotes} characters` });
  });

  it('rejects timestamps that are not ISO dates', () => {
    expect(
      errorsOf(
        validateSessionInput({
          ...SESSION_INPUT,
          startsAt: 'next full moon',
          endsAt: '2026-02-30',
        }),
      ),
    ).toEqual({
      startsAt: 'Starts at must be a valid ISO timestamp',
      endsAt: 'Ends at must be a valid ISO timestamp',
    });
  });

  it('rejects unknown statuses', () => {
    expect(errorsOf(validateSessionInput({ ...SESSION_INPUT, status: 'done' }))).toEqual({
      status: 'Status must be one of: planned, in_progress, completed, cancelled',
    });
  });

  it('rejects calendar rollovers like February 30 while accepting real leap days', () => {
    expect(
      errorsOf(validateSessionInput({ ...SESSION_INPUT, endsAt: '2026-02-29T23:30:00Z' })),
    ).toEqual({
      endsAt: 'Ends at must be a valid ISO timestamp',
    });
    expect(validateSessionInput({ ...SESSION_INPUT, endsAt: '2028-02-29T23:30:00Z' }).ok).toBe(
      true,
    );
  });

  it('rejects non-object bodies', () => {
    expect(errorsOf(validateSessionInput(null))).toEqual({ body: 'Expected a JSON object' });
    expect(errorsOf(validateSessionInput('session'))).toEqual({ body: 'Expected a JSON object' });
  });
});

describe('validateTargetInput', () => {
  it('accepts a complete target and trims the name', () => {
    expect(valueOf(validateTargetInput({ ...TARGET_INPUT, name: '  Andromeda Galaxy  ' }))).toEqual(
      {
        name: 'Andromeda Galaxy',
        kind: 'galaxy',
        magnitude: 3.44,
        bestSeason: 'Autumn',
        notes: '',
      },
    );
  });

  it('treats a missing or null magnitude as null', () => {
    const { magnitude: _magnitude, ...withoutMagnitude } = TARGET_INPUT;
    expect(valueOf(validateTargetInput(withoutMagnitude)).magnitude).toBeNull();
    expect(valueOf(validateTargetInput({ ...TARGET_INPUT, magnitude: null })).magnitude).toBeNull();
  });

  it('accepts magnitude at the -5 and 30 boundaries', () => {
    expect(valueOf(validateTargetInput({ ...TARGET_INPUT, magnitude: -5 })).magnitude).toBe(-5);
    expect(valueOf(validateTargetInput({ ...TARGET_INPUT, magnitude: 30 })).magnitude).toBe(30);
  });

  it('rejects magnitudes outside -5..30', () => {
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, magnitude: -5.5 }))).toEqual({
      magnitude: 'Magnitude must be between -5 and 30',
    });
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, magnitude: 30.1 }))).toEqual({
      magnitude: 'Magnitude must be between -5 and 30',
    });
  });

  it('rejects non-finite and non-numeric magnitudes', () => {
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, magnitude: Number.NaN }))).toEqual({
      magnitude: 'Magnitude must be a finite number',
    });
    expect(
      errorsOf(validateTargetInput({ ...TARGET_INPUT, magnitude: Number.POSITIVE_INFINITY })),
    ).toEqual({
      magnitude: 'Magnitude must be a finite number',
    });
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, magnitude: '3.44' }))).toEqual({
      magnitude: 'Magnitude must be a finite number',
    });
  });

  it('requires a known kind', () => {
    const { kind: _kind, ...withoutKind } = TARGET_INPUT;
    expect(errorsOf(validateTargetInput(withoutKind))).toEqual({ kind: 'Kind is required' });
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, kind: 'comet' }))).toEqual({
      kind: 'Kind must be one of: planet, nebula, galaxy, cluster, double_star, other',
    });
  });

  it('enforces name, best season, and notes limits', () => {
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, name: '  ' }))).toEqual({
      name: 'Name is required',
    });
    expect(errorsOf(validateTargetInput({ ...TARGET_INPUT, name: 'x'.repeat(101) }))).toEqual({
      name: `Name must be at most ${LIMITS.targetName} characters`,
    });
    expect(
      errorsOf(
        validateTargetInput({
          ...TARGET_INPUT,
          bestSeason: 'b'.repeat(LIMITS.targetBestSeason + 1),
        }),
      ),
    ).toEqual({ bestSeason: `Best season must be at most ${LIMITS.targetBestSeason} characters` });
    expect(
      errorsOf(validateTargetInput({ ...TARGET_INPUT, notes: 'n'.repeat(LIMITS.targetNotes + 1) })),
    ).toEqual({ notes: `Notes must be at most ${LIMITS.targetNotes} characters` });
  });
});

describe('validateMemberInput', () => {
  it('accepts a complete member and trims the name and callsign', () => {
    expect(
      valueOf(validateMemberInput({ ...MEMBER_INPUT, name: '  Ada Vance ', callsign: ' AVX ' })),
    ).toEqual({
      name: 'Ada Vance',
      callsign: 'AVX',
      role: 'lead',
      active: true,
    });
  });

  it('applies defaults for optional fields', () => {
    expect(valueOf(validateMemberInput({ name: 'Bo Reyes' }))).toEqual({
      name: 'Bo Reyes',
      callsign: '',
      role: 'observer',
      active: true,
    });
  });

  it('rejects unknown roles and non-boolean active flags', () => {
    expect(errorsOf(validateMemberInput({ ...MEMBER_INPUT, role: 'admin' }))).toEqual({
      role: 'Role must be one of: observer, lead, guest',
    });
    expect(errorsOf(validateMemberInput({ ...MEMBER_INPUT, active: 'yes' }))).toEqual({
      active: 'Active must be true or false',
    });
  });

  it('enforces the name and callsign limits', () => {
    expect(errorsOf(validateMemberInput({ name: '   ' }))).toEqual({ name: 'Name is required' });
    expect(errorsOf(validateMemberInput({ name: 'x'.repeat(101) }))).toEqual({
      name: `Name must be at most ${LIMITS.memberName} characters`,
    });
    expect(errorsOf(validateMemberInput({ name: 'Ada', callsign: 'c'.repeat(41) }))).toEqual({
      callsign: `Callsign must be at most ${LIMITS.memberCallsign} characters`,
    });
  });
});

describe('validateAssignmentInput', () => {
  it('accepts a complete assignment and applies defaults', () => {
    expect(valueOf(validateAssignmentInput(ASSIGNMENT_INPUT, SESSION_WINDOW))).toEqual({
      sessionId: 1,
      targetId: 2,
      memberId: 3,
      plannedStart: '2026-03-14T20:30:00Z',
      plannedEnd: '2026-03-14T21:15:00Z',
      priority: 1,
      status: 'queued',
      observationNotes: '',
      seeingRating: null,
      observedAt: null,
    });
  });

  it('accepts an explicit priority, status, notes, seeing rating, and observed time', () => {
    expect(
      valueOf(
        validateAssignmentInput(
          {
            ...ASSIGNMENT_INPUT,
            priority: 3,
            status: 'observed',
            observationNotes: '  Steady seeing  ',
            seeingRating: 4,
            observedAt: '2026-03-14T20:50:00Z',
          },
          SESSION_WINDOW,
        ),
      ),
    ).toMatchObject({
      priority: 3,
      status: 'observed',
      observationNotes: 'Steady seeing',
      seeingRating: 4,
      observedAt: '2026-03-14T20:50:00Z',
    });
  });

  it('rejects ids that are not positive integers', () => {
    for (const sessionId of [0, -1, 1.5, '1']) {
      expect(
        errorsOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, sessionId }, SESSION_WINDOW)),
      ).toEqual({
        sessionId: 'Session id must be a positive integer',
      });
    }
  });

  it('reports missing ids', () => {
    expect(
      errorsOf(
        validateAssignmentInput({ ...ASSIGNMENT_INPUT, sessionId: undefined, memberId: null }),
      ),
    ).toEqual({
      sessionId: 'Session id must be a positive integer',
      memberId: 'Member id must be a positive integer',
    });
  });

  it('requires planned end to be strictly after planned start', () => {
    expect(
      errorsOf(
        validateAssignmentInput(
          { ...ASSIGNMENT_INPUT, plannedEnd: ASSIGNMENT_INPUT.plannedStart },
          SESSION_WINDOW,
        ),
      ),
    ).toEqual({ plannedEnd: 'Planned end must be after planned start' });
    expect(
      errorsOf(
        validateAssignmentInput(
          { ...ASSIGNMENT_INPUT, plannedEnd: '2026-03-14T20:00:00Z' },
          SESSION_WINDOW,
        ),
      ),
    ).toEqual({ plannedEnd: 'Planned end must be after planned start' });
  });

  it('accepts an assignment touching the session boundaries', () => {
    const result = validateAssignmentInput(
      {
        ...ASSIGNMENT_INPUT,
        plannedStart: SESSION_WINDOW.startsAt,
        plannedEnd: SESSION_WINDOW.endsAt,
      },
      SESSION_WINDOW,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects an assignment that starts before or ends after the session window', () => {
    expect(
      errorsOf(
        validateAssignmentInput(
          {
            ...ASSIGNMENT_INPUT,
            plannedStart: '2026-03-14T19:59:59Z',
            plannedEnd: '2026-03-14T20:30:00Z',
          },
          SESSION_WINDOW,
        ),
      ),
    ).toEqual({ plannedStart: 'Assignment must start inside the session window' });
    expect(
      errorsOf(
        validateAssignmentInput(
          {
            ...ASSIGNMENT_INPUT,
            plannedStart: '2026-03-14T23:00:00Z',
            plannedEnd: '2026-03-14T23:30:01Z',
          },
          SESSION_WINDOW,
        ),
      ),
    ).toEqual({ plannedEnd: 'Assignment must end inside the session window' });
    expect(
      errorsOf(
        validateAssignmentInput(
          {
            ...ASSIGNMENT_INPUT,
            plannedStart: '2026-03-15T02:00:00Z',
            plannedEnd: '2026-03-15T03:00:00Z',
          },
          SESSION_WINDOW,
        ),
      ),
    ).toEqual({
      plannedStart: 'Assignment must start inside the session window',
      plannedEnd: 'Assignment must end inside the session window',
    });
  });

  it('checks the session window across UTC offsets', () => {
    const result = validateAssignmentInput(ASSIGNMENT_INPUT, {
      startsAt: '2026-03-14T22:00:00+02:00',
      endsAt: '2026-03-14T23:30:00Z',
    });
    expect(result.ok).toBe(true);
  });

  it('rejects priorities outside 1..3', () => {
    for (const priority of [0, 4, '2']) {
      expect(
        errorsOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, priority }, SESSION_WINDOW)),
      ).toEqual({
        priority: 'Priority must be 1, 2, or 3',
      });
    }
    for (const priority of [1, 2, 3]) {
      expect(
        valueOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, priority }, SESSION_WINDOW))
          .priority,
      ).toBe(priority);
    }
  });

  it('rejects seeing ratings outside the whole numbers 1..5', () => {
    for (const seeingRating of [0, 6, 2.5, '3']) {
      expect(
        errorsOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, seeingRating }, SESSION_WINDOW)),
      ).toEqual({
        seeingRating: 'Seeing rating must be a whole number from 1 to 5',
      });
    }
    for (const seeingRating of [1, 3, 5]) {
      expect(
        valueOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, seeingRating }, SESSION_WINDOW))
          .seeingRating,
      ).toBe(seeingRating);
    }
  });

  it('rejects unknown statuses and invalid observed times', () => {
    expect(errorsOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, status: 'done' }))).toEqual({
      status: 'Status must be one of: queued, observed, skipped',
    });
    expect(
      errorsOf(validateAssignmentInput({ ...ASSIGNMENT_INPUT, observedAt: 'yesterday' })),
    ).toEqual({
      observedAt: 'Observed at must be a valid ISO timestamp',
    });
  });

  it('enforces the observation notes limit', () => {
    expect(
      validateAssignmentInput({
        ...ASSIGNMENT_INPUT,
        observationNotes: 'n'.repeat(LIMITS.observationNotes),
      }).ok,
    ).toBe(true);
    expect(
      errorsOf(
        validateAssignmentInput({
          ...ASSIGNMENT_INPUT,
          observationNotes: 'n'.repeat(LIMITS.observationNotes + 1),
        }),
      ),
    ).toEqual({
      observationNotes: `Observation notes must be at most ${LIMITS.observationNotes} characters`,
    });
  });
});

describe('assertValid', () => {
  it('returns the parsed value when validation succeeds', () => {
    expect(assertValid(validateSessionInput(SESSION_INPUT)).title).toBe('Spring Dark Sky Night');
  });

  it('throws DomainValidationError carrying field errors', () => {
    const result = validateSessionInput({ ...SESSION_INPUT, title: '' });
    const error = domainError(() => assertValid(result));
    expect(error).toBeInstanceOf(DomainValidationError);
    expect(error.name).toBe('DomainValidationError');
    expect(error.errors).toEqual({ title: 'Title is required' });
  });
});
