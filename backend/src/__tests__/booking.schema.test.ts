import { describe, it, expect } from 'vitest';
import { parseBookingId, parseBookingPut, parseEntriesQuery } from '../schemas/booking.schema';
import { DesktopError } from '../services/desktop-sync.service';

const DAY_START = '2026-11-30T15:00:00.000Z';
const DAY_END = '2026-12-01T15:00:00.000Z';

function bookingBody(): Record<string, any> {
  return {
    kind: 'booking',
    approved_at: '2026-12-01T09:12:00.000Z',
    day: '2026-12-01',
    timezone: 'Asia/Seoul',
    project_id: 'project-1',
    amount_rule: 'sum',
    duration_ms: 11_700_000,
    first_start: '2026-12-01T00:40:12.000Z',
    description: 'WORK-123 Demo release; Release notes',
    figures: { person_ms: 4_200_000, agent_ms: 7_500_000, coverage_ms: 6_000_000 },
    claims: [
      { session_id: 's1', session_version: 17, ms: 11_700_000, pieces: [{ start: DAY_START, end: DAY_END }] },
    ],
  };
}

function skipBody(): Record<string, any> {
  return {
    kind: 'skip',
    approved_at: '2026-12-01T09:12:00.000Z',
    day: '2026-12-01',
    timezone: 'Asia/Seoul',
    project_id: null,
    amount_rule: null,
    duration_ms: 4_200_000,
    first_start: null,
    description: '',
    figures: null,
    claims: [
      { session_id: 's1', session_version: 17, ms: 4_200_000, pieces: [{ start: DAY_START, end: DAY_END }] },
    ],
  };
}

function expectValidation(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(DesktopError);
    expect((e as DesktopError).statusCode).toBe(400);
    expect((e as DesktopError).code).toBe('validation');
    return;
  }
  throw new Error('expected a validation error');
}

describe('parseBookingPut', () => {
  it('a valid booking and a valid skip parse', () => {
    const body = bookingBody();
    const booking = parseBookingPut({ id: 'b1' }, body);
    expect(booking).toMatchObject({
      bookingId: 'b1',
      kind: 'booking',
      day: '2026-12-01',
      timezone: 'Asia/Seoul',
      projectId: 'project-1',
      amountRule: 'sum',
      durationMs: 11_700_000n,
      description: 'WORK-123 Demo release; Release notes',
    });
    expect(booking.dayStart.toISOString()).toBe(DAY_START);
    expect(booking.dayEnd.toISOString()).toBe(DAY_END);
    expect(booking.firstStart!.toISOString()).toBe('2026-12-01T00:40:12.000Z');
    expect(booking.approvedAt.toISOString()).toBe('2026-12-01T09:12:00.000Z');
    expect(booking.body).toBe(body);
    expect(booking.claims).toEqual([
      {
        sessionId: 's1',
        sessionVersion: 17,
        ms: 11_700_000n,
        pieces: [{ start: new Date(DAY_START), end: new Date(DAY_END) }],
      },
    ]);

    const skip = parseBookingPut({ id: 'k1' }, skipBody());
    expect(skip).toMatchObject({ kind: 'skip', projectId: null, amountRule: null, durationMs: 4_200_000n, description: '', firstStart: null });
  });

  it('a skip may name a project', () => {
    const body = skipBody();
    body.project_id = 'project-1';
    expect(parseBookingPut({ id: 'k1' }, body).projectId).toBe('project-1');
  });

  it('keeps unknown fields in the snapshot', () => {
    const body = bookingBody();
    body.extra = { a: 1 };
    body.figures.other = 5;
    expect(parseBookingPut({ id: 'b1' }, body).body).toBe(body);
  });

  const cases: Array<[string, string, (b: Record<string, any>) => void]> = [
    ['id of 101 characters', 'booking', () => {}],
    ['kind other', 'booking', (b) => (b.kind = 'other')],
    ['day 2026-02-30', 'booking', (b) => (b.day = '2026-02-30')],
    ['timezone Mars/Olympus', 'booking', (b) => (b.timezone = 'Mars/Olympus')],
    ['no claims', 'booking', (b) => (b.claims = [])],
    ['two claims of one session', 'booking', (b) => b.claims.push({ ...b.claims[0] })],
    ['piece start == end', 'booking', (b) => (b.claims[0].pieces = [{ start: DAY_START, end: DAY_START }])],
    ['piece starting 2026-11-30T14:59:59.999Z on Seoul 2026-12-01', 'booking', (b) => (b.claims[0].pieces = [{ start: '2026-11-30T14:59:59.999Z', end: '2026-12-01T00:00:00.000Z' }])],
    ['piece ending after the day', 'booking', (b) => (b.claims[0].pieces = [{ start: '2026-12-01T00:00:00.000Z', end: '2026-12-01T15:00:00.001Z' }])],
    ['overlapping pieces in one claim', 'booking', (b) => (b.claims[0].pieces = [
      { start: '2026-12-01T00:00:00.000Z', end: '2026-12-01T02:00:00.000Z' },
      { start: '2026-12-01T01:00:00.000Z', end: '2026-12-01T03:00:00.000Z' },
    ])],
    ['no pieces', 'booking', (b) => (b.claims[0].pieces = [])],
    ['ms above the pieces length', 'booking', (b) => (b.claims[0].ms = 86_400_001)],
    ['session_version 0', 'booking', (b) => (b.claims[0].session_version = 0)],
    ['session_version 1.5', 'booking', (b) => (b.claims[0].session_version = 1.5)],
    ['booking duration_ms 0', 'booking', (b) => (b.duration_ms = 0)],
    ['booking duration_ms unsafe', 'booking', (b) => (b.duration_ms = 2 ** 60)],
    ['booking without project_id', 'booking', (b) => delete b.project_id],
    ['booking with null project_id', 'booking', (b) => (b.project_id = null)],
    ['amount_rule other', 'booking', (b) => (b.amount_rule = 'other')],
    ['description of 5001 code points', 'booking', (b) => (b.description = 'a'.repeat(5001))],
    ['description not a string', 'booking', (b) => (b.description = 5)],
    ['figures missing coverage_ms', 'booking', (b) => delete b.figures.coverage_ms],
    ['figures with -1', 'booking', (b) => (b.figures.agent_ms = -1)],
    ['figures null', 'booking', (b) => (b.figures = null)],
    ['first_start outside the day', 'booking', (b) => (b.first_start = '2026-12-01T15:00:00.000Z')],
    ['booking first_start null', 'booking', (b) => (b.first_start = null)],
    ['approved_at not ISO', 'booking', (b) => (b.approved_at = 'yesterday')],
    ['a string with U+0000', 'booking', (b) => (b.description = 'a\u0000b')],
    ['a body nested too deep', 'booking', (b) => {
      let inner: any = {};
      for (let i = 0; i < 70; i++) inner = { inner };
      b.extra = inner;
    }],
    ['skip with figures', 'skip', (b) => (b.figures = { person_ms: 1, agent_ms: 1, coverage_ms: 1 })],
    ['skip with amount_rule sum', 'skip', (b) => (b.amount_rule = 'sum')],
    ['skip duration_ms not the claims sum', 'skip', (b) => (b.duration_ms = 1)],
    ['skip description not empty', 'skip', (b) => (b.description = 'x')],
    ['skip with first_start', 'skip', (b) => (b.first_start = '2026-12-01T00:40:12.000Z')],
    ['skip with a project_id of a number', 'skip', (b) => (b.project_id = 7)],
    ['a negative claim ms is refused', 'booking', (b) => (b.claims[0].ms = -60_000)],
  ];

  it.each(cases)('refuses %s', (name, kind, change) => {
    const body = kind === 'skip' ? skipBody() : bookingBody();
    change(body);
    const id = name === 'id of 101 characters' ? 'x'.repeat(101) : 'b1';
    expectValidation(() => parseBookingPut({ id }, body));
  });

  it('refuses a body that is not an object', () => {
    expectValidation(() => parseBookingPut({ id: 'b1' }, [1]));
    expectValidation(() => parseBookingPut({ id: 'b1' }, null));
  });

  it('a description of 5000 code points with emoji parses', () => {
    const body = bookingBody();
    body.description = '😀'.repeat(5000);
    expect(parseBookingPut({ id: 'b1' }, body).description).toBe(body.description);
  });

  it('pieces touching at a boundary do not overlap', () => {
    const body = bookingBody();
    body.claims[0].pieces = [
      { start: '2026-12-01T02:00:00.000Z', end: '2026-12-01T03:00:00.000Z' },
      { start: '2026-12-01T01:00:00.000Z', end: '2026-12-01T02:00:00.000Z' },
    ];
    body.claims[0].ms = 7_200_000;
    body.duration_ms = 7_200_000;
    body.figures = { person_ms: 7_200_000, agent_ms: 0, coverage_ms: 7_200_000 };
    expect(parseBookingPut({ id: 'b1' }, body).claims[0].pieces).toHaveLength(2);
  });

  it('a claim with ms 0 parses', () => {
    const body = bookingBody();
    body.amount_rule = 'custom';
    body.claims[0].ms = 0;
    expect(parseBookingPut({ id: 'b1' }, body).claims[0].ms).toBe(0n);
  });
});

describe('parseBookingId', () => {
  it('accepts 1 to 100 characters and refuses the rest', () => {
    expect(parseBookingId('a')).toBe('a');
    expect(parseBookingId('a'.repeat(100))).toHaveLength(100);
    expectValidation(() => parseBookingId(''));
    expectValidation(() => parseBookingId('a'.repeat(101)));
    expectValidation(() => parseBookingId('a\u0000'));
  });
});

describe('parseEntriesQuery', () => {
  const q = (from: string, to: string, tz = 'Asia/Seoul') => ({ from, to, tz });

  it('62 days pass, 63 days, from > to and a bad tz are refused', () => {
    const ok = parseEntriesQuery(q('2026-10-01', '2026-12-01'));
    expect(ok.from).toBe('2026-10-01');
    expect(ok.start.toISOString()).toBe('2026-09-30T15:00:00.000Z');
    expect(ok.end.toISOString()).toBe('2026-12-01T15:00:00.000Z');
    expect(parseEntriesQuery(q('2026-12-01', '2026-12-01')).tz).toBe('Asia/Seoul');
    expectValidation(() => parseEntriesQuery(q('2026-09-30', '2026-12-01')));
    expectValidation(() => parseEntriesQuery(q('2026-12-02', '2026-12-01')));
    expectValidation(() => parseEntriesQuery(q('2026-12-01', '2026-12-01', 'Mars/Olympus')));
  });

  it('refuses missing, repeated and malformed values', () => {
    expectValidation(() => parseEntriesQuery({ to: '2026-12-01', tz: 'UTC' }));
    expectValidation(() => parseEntriesQuery({ from: ['2026-12-01', '2026-12-01'], to: '2026-12-01', tz: 'UTC' }));
    expectValidation(() => parseEntriesQuery(q('2026-02-30', '2026-03-01')));
  });
});
