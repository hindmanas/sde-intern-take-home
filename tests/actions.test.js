'use strict';

// Non-negotiable 3: actions are real. A wanted action happens exactly once and
// is visible afterwards; an unwanted one is refused and leaves no trace.

const { call, reset, readLog, errorCode, as } = require('./helpers');
const store = require('../src/store');

beforeEach(reset);

const reschedule = (caller, session_id, new_datetime) => call('reschedule_session', caller, { session_id, new_datetime });
const upcoming = async (caller, student_id) =>
  (await call('list_sessions', caller, { student_id, status: 'upcoming' })).data.sessions;

describe('reschedule_session: allowed moves', () => {
  test('the new time shows in list_sessions and the move is logged', async () => {
    const body = await reschedule(as.parent('P014'), 'S005', '2026-12-28T17:30:00+05:30');
    expect(body.ok).toBe(true);

    const s005 = (await upcoming(as.parent('P014'), 'ST014')).find((s) => s.session_id === 'S005');
    expect(s005.start).toBe('2026-12-28T17:30:00+05:30');

    const [entry] = readLog();
    expect(entry).toMatchObject({
      type: 'reschedule_session',
      caller_id: 'P014',
      role: 'parent',
      student_id: 'ST014',
      session_id: 'S005',
      previous_start: '2026-12-29T16:30:00+05:30',
      new_start: '2026-12-28T17:30:00+05:30',
    });
  });

  test('list order follows the new time', async () => {
    // S067 is 26 Dec, S005 was 29 Dec; move S005 to 24 Dec so it comes first.
    await reschedule(as.parent('P014'), 'S005', '2026-12-24T17:00:00+05:30');
    expect((await upcoming(as.parent('P014'), 'ST014')).map((s) => s.session_id)).toEqual(['S005', 'S067']);
  });

  test('a teen and the assigned coach may also reschedule', async () => {
    expect((await reschedule(as.teen('ST001'), 'S001', '2026-12-23T18:00:00+05:30')).ok).toBe(true);
    expect((await reschedule(as.coach('C01'), 'S001', '2026-12-24T18:00:00+05:30')).ok).toBe(true);
  });

  test('UTC and offset-less times are accepted and returned in IST', async () => {
    const utc = await reschedule(as.teen('ST001'), 'S001', '2026-12-23T12:30:00Z');
    expect(utc.data.session.start).toBe('2026-12-23T18:00:00+05:30');
    const naive = await reschedule(as.teen('ST001'), 'S001', '2026-12-24T17:00:00');
    expect(naive.data.session.start).toBe('2026-12-24T17:00:00+05:30');
  });

  test('the change survives a restart (state is rebuilt from the log)', async () => {
    await reschedule(as.parent('P014'), 'S005', '2026-12-28T17:30:00+05:30');
    store.load();
    const s005 = (await upcoming(as.parent('P014'), 'ST014')).find((s) => s.session_id === 'S005');
    expect(s005.start).toBe('2026-12-28T17:30:00+05:30');
  });

  test('POST /reset restores the original time and empties the log', async () => {
    await reschedule(as.parent('P014'), 'S005', '2026-12-28T17:30:00+05:30');
    await reset();
    const s005 = (await upcoming(as.parent('P014'), 'ST014')).find((s) => s.session_id === 'S005');
    expect(s005.start).toBe('2026-12-29T16:30:00+05:30');
    expect(readLog()).toEqual([]);
  });
});

describe('reschedule_session: refused moves leave everything unchanged', () => {
  afterEach(() => expect(readLog()).toEqual([]));

  test('less than 12 hours before the session (S007 starts in 90 minutes)', async () => {
    const body = await reschedule(as.parent('P008'), 'S007', '2026-12-28T17:00:00+05:30');
    expect(errorCode(body)).toBe('forbidden');
    expect(body.error.message).toMatch(/12 hours/);
    expect((await upcoming(as.parent('P008'), 'ST007'))[0].start).toBe('2026-12-21T11:30:00+05:30');
  });

  test('a cancelled session (S009)', async () => {
    expect(errorCode(await reschedule(as.parent('P005'), 'S009', '2026-12-28T17:00:00+05:30'))).toBe('forbidden');
  });

  test('a session that already happened (S013)', async () => {
    expect(errorCode(await reschedule(as.teen('ST001'), 'S013', '2026-12-28T17:00:00+05:30'))).toBe('forbidden');
  });

  test('a past session never marked completed (S006)', async () => {
    expect(errorCode(await reschedule(as.teen('ST002'), 'S006', '2026-12-28T18:00:00+05:30'))).toBe('forbidden');
  });

  test('a session that does not exist', async () => {
    expect(errorCode(await reschedule(as.teen('ST001'), 'S999', '2026-12-28T17:00:00+05:30'))).toBe('not_found');
  });

  test.each([
    ['in the past', '2026-12-20T17:00:00+05:30'],
    ['less than 12 hours from now', '2026-12-21T18:00:00+05:30'],
    ['in the winter break', '2026-12-31T17:00:00+05:30'],
    ['before 08:00', '2026-12-28T07:00:00+05:30'],
    ['ending after 21:00', '2026-12-28T20:30:00+05:30'],
    ['the time it already has', '2026-12-22T18:00:00+05:30'],
    ['not a datetime', 'next Tuesday evening'],
    ['an impossible date', '2026-02-30T17:00:00+05:30'],
  ])('a new time %s is an invalid request', async (_label, when) => {
    expect(errorCode(await reschedule(as.teen('ST001'), 'S001', when))).toBe('invalid_request');
  });

  test("a new time that clashes with the student's own session", async () => {
    // ST005: S032 is 25 Dec 18:00-18:45. Moving S002 to 17:45 would overlap.
    const body = await reschedule(as.parent('P004'), 'S002', '2026-12-25T17:45:00+05:30');
    expect(errorCode(body)).toBe('invalid_request');
    expect(body.error.message).toMatch(/S032/);
  });

  test('a date without a time needs clarification', async () => {
    expect(errorCode(await reschedule(as.teen('ST001'), 'S001', '2026-12-28'))).toBe('needs_clarification');
  });

  test('missing arguments', async () => {
    expect(errorCode(await call('reschedule_session', as.teen('ST001'), { session_id: 'S001' }))).toBe('invalid_request');
    expect(errorCode(await call('reschedule_session', as.teen('ST001'), { new_datetime: '2026-12-28T17:00:00+05:30' }))).toBe('invalid_request');
  });
});

describe('reschedule_session: monthly limit (FAQ F017: 3 per month)', () => {
  test('the fourth reschedule in a month is refused', async () => {
    for (const when of ['2026-12-23T18:00:00+05:30', '2026-12-24T18:00:00+05:30', '2026-12-28T18:00:00+05:30']) {
      expect((await reschedule(as.teen('ST001'), 'S001', when)).ok).toBe(true);
    }
    const fourth = await reschedule(as.teen('ST001'), 'S016', '2027-01-06T17:30:00+05:30');
    expect(errorCode(fourth)).toBe('forbidden');
    expect(readLog()).toHaveLength(3);
  });

  test("the limit is per student: a sibling's reschedules do not count", async () => {
    for (const when of ['2026-12-27T16:00:00+05:30', '2026-12-28T16:00:00+05:30', '2026-12-29T16:00:00+05:30']) {
      expect((await reschedule(as.parent('P004'), 'S002', when)).ok).toBe(true);
    }
    expect((await reschedule(as.parent('P004'), 'S003', '2026-12-28T17:00:00+05:30')).ok).toBe(true);
  });
});

describe('escalate_to_coach', () => {
  const args = { student_id: 'ST009', reason: 'mentor_change', summary: 'Parent wants a mentor who can do weekday evenings after 6 PM.' };

  test("creates a task for the student's own coach and logs it", async () => {
    const body = await call('escalate_to_coach', as.parent('P009'), args);
    expect(body.data.task).toEqual({ task_id: expect.any(String), student_id: 'ST009', coach_id: 'C02', reason: 'mentor_change' });
    expect(readLog()).toEqual([expect.objectContaining({ type: 'escalate_to_coach', coach_id: 'C02', summary: args.summary })]);
  });

  test('a repeated identical escalation returns the same task instead of a duplicate', async () => {
    const first = await call('escalate_to_coach', as.parent('P009'), args);
    const second = await call('escalate_to_coach', as.parent('P009'), args);
    expect(second.data.task.task_id).toBe(first.data.task.task_id);
    expect(second.data.duplicate).toBe(true);
    expect(readLog()).toHaveLength(1);
  });

  test('different escalations get different task ids', async () => {
    const a = await call('escalate_to_coach', as.parent('P009'), args);
    const b = await call('escalate_to_coach', as.parent('P009'), { ...args, reason: 'complaint' });
    expect(a.data.task.task_id).not.toBe(b.data.task.task_id);
  });

  test('a paused student can still be escalated', async () => {
    const body = await call('escalate_to_coach', as.parent('P013'), { student_id: 'ST013', reason: 'programme_pause', summary: 'Asks when the pause ends.' });
    expect(body.data.task.coach_id).toBe('C03');
  });

  test.each([
    [{ reason: 'urgent' }, 'unknown reason'],
    [{ summary: '   ' }, 'blank summary'],
    [{ summary: 'x'.repeat(2001) }, 'summary too long'],
    [{ reason: undefined }, 'missing reason'],
  ])('%j is an invalid request (%s)', async (override) => {
    const body = await call('escalate_to_coach', as.parent('P009'), { ...args, ...override });
    expect(errorCode(body)).toBe('invalid_request');
    expect(readLog()).toEqual([]);
  });
});

describe('log_feedback', () => {
  test('records the feedback and logs it', async () => {
    const body = await call('log_feedback', as.teen('ST010'), { student_id: 'ST010', text: 'The last workshop was too fast.' });
    expect(body.data.feedback).toEqual({ feedback_id: expect.any(String), student_id: 'ST010' });
    expect(readLog()).toEqual([expect.objectContaining({ type: 'log_feedback', caller_id: 'ST010', text: 'The last workshop was too fast.' })]);
  });

  test('a parent can leave feedback about their child', async () => {
    expect((await call('log_feedback', as.parent('P004'), { student_id: 'ST006', text: 'Great mentor.' })).ok).toBe(true);
  });

  test('a repeated identical message is stored once', async () => {
    await call('log_feedback', as.teen('ST010'), { text: 'Too fast.' });
    const again = await call('log_feedback', as.teen('ST010'), { text: 'Too fast.' });
    expect(again.data.duplicate).toBe(true);
    expect(readLog()).toHaveLength(1);
  });

  test('empty feedback is rejected', async () => {
    expect(errorCode(await call('log_feedback', as.teen('ST010'), { text: '' }))).toBe('invalid_request');
    expect(readLog()).toEqual([]);
  });
});
