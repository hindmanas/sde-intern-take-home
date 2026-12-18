'use strict';

// Non-negotiable 2: the data is messy; answers must be right or say they are not known.

const { call, reset, errorCode, as } = require('./helpers');

beforeEach(reset);

const sessionsOf = async (studentId, status) =>
  (await call('list_sessions', as.coach(coachOf[studentId]), { student_id: studentId, status })).data.sessions;
const coachOf = { ST001: 'C01', ST002: 'C01', ST004: 'C03', ST007: 'C03', ST010: 'C03', ST012: 'C01', ST015: 'C03' };

describe('sessions', () => {
  test('the duplicated S057 record appears once', async () => {
    const ids = (await sessionsOf('ST012')).map((s) => s.session_id);
    expect(ids.filter((id) => id === 'S057')).toHaveLength(1);
  });

  test('UTC start times are converted to IST and classified correctly', async () => {
    // S007 is "2026-12-21T06:00:00Z" = 11:30 IST, 90 minutes after "now" (10:00 IST).
    const upcoming = await sessionsOf('ST007', 'upcoming');
    expect(upcoming[0]).toMatchObject({ session_id: 'S007', start: '2026-12-21T11:30:00+05:30' });
    // S008 is "2026-12-20T12:30:00Z" = 18:00 IST yesterday.
    const past = await sessionsOf('ST010', 'past');
    expect(past.find((s) => s.session_id === 'S008').start).toBe('2026-12-20T18:00:00+05:30');
  });

  test('upcoming/past is decided by "now" from meta.json, not the system clock', async () => {
    const upcoming = await sessionsOf('ST001', 'upcoming');
    expect(upcoming.map((s) => s.session_id)).toEqual(['S001', 'S016']);
    const past = await sessionsOf('ST001', 'past');
    expect(past.map((s) => s.session_id)).toEqual(['S015', 'S014', 'S013']);
  });

  test('sessions are sorted earliest first', async () => {
    const starts = (await sessionsOf('ST002')).map((s) => s.start);
    expect([...starts].sort()).toEqual(starts);
  });

  test('a past session still marked "scheduled" is reported as unconfirmed, not upcoming', async () => {
    const upcoming = await sessionsOf('ST002', 'upcoming');
    expect(upcoming.map((s) => s.session_id)).toEqual(['S020']);
    const s006 = (await sessionsOf('ST002', 'past')).find((s) => s.session_id === 'S006');
    expect(s006.status).toBe('unconfirmed');
    expect(s006.status_note).toBeDefined();
  });

  test('a cancelled session is never offered as upcoming but shows in the full list', async () => {
    const upcoming = await sessionsOf('ST004', 'upcoming');
    expect(upcoming.map((s) => s.session_id)).toEqual(['S028']);
    const all = await sessionsOf('ST004');
    expect(all.find((s) => s.session_id === 'S009').status).toBe('cancelled');
  });

  test('a session booked inside the winter break carries a caveat', async () => {
    const [s068] = await sessionsOf('ST015', 'upcoming');
    expect(s068.session_id).toBe('S068');
    expect(s068.status_note).toMatch(/winter break/);
  });

  test('empty or null family summaries come back as null', async () => {
    const all = await call('list_sessions', as.coach('C02'), { student_id: 'ST009' });
    expect(all.data.sessions.find((s) => s.session_id === 'S011').summary).toBeNull();
  });

  test('an invalid status filter is rejected', async () => {
    const body = await call('list_sessions', as.teen('ST001'), { student_id: 'ST001', status: 'next' });
    expect(errorCode(body)).toBe('invalid_request');
  });
});

describe('progress logs', () => {
  test('DD/MM/YYYY dates are read as day-first and returned as ISO dates', async () => {
    const body = await call('get_progress', as.teen('ST002'), { student_id: 'ST002' });
    expect(body.data.entries.find((e) => e.log_id === 'L006').date).toBe('2026-12-17');
    const st011 = await call('get_progress', as.teen('ST011'), { student_id: 'ST011', from: '2026-11-09', to: '2026-11-09' });
    expect(st011.data.entries.map((e) => e.log_id)).toEqual(['L042']);
  });

  test('a log filed under lower-case "st003" still belongs to ST003', async () => {
    const body = await call('get_progress', as.teen('ST003'), { student_id: 'ST003' });
    const l010 = body.data.entries.find((e) => e.log_id === 'L010');
    expect(l010.student_id).toBe('ST003');
  });

  test('entries are sorted by date and the range is inclusive', async () => {
    const body = await call('get_progress', as.teen('ST001'), { student_id: 'ST001', from: '2026-11-17', to: '2026-11-25' });
    expect(body.data.entries.map((e) => [e.log_id, e.date])).toEqual([
      ['L003', '2026-11-17'],
      ['L002', '2026-11-22'],
      ['L004', '2026-11-25'],
    ]);
  });

  test('a range with no entries is an empty list, not an error or a guess', async () => {
    const body = await call('get_progress', as.teen('ST001'), { student_id: 'ST001', from: '2026-12-01', to: '2026-12-21' });
    expect(body).toEqual({ ok: true, data: { entries: [] } });
  });

  test('a brand-new student with no logs gets an empty list', async () => {
    const body = await call('get_progress', as.teen('ST015'), { student_id: 'ST015' });
    expect(body.data.entries).toEqual([]);
  });

  test.each([
    [{ from: '2026-12-10', to: '2026-11-01' }, 'from after to'],
    [{ from: '01/11/2026' }, 'wrong format'],
    [{ to: '2026-02-30' }, 'impossible date'],
  ])('%j is rejected (%s)', async (range) => {
    const body = await call('get_progress', as.teen('ST001'), { student_id: 'ST001', ...range });
    expect(errorCode(body)).toBe('invalid_request');
  });
});

describe('roadmaps', () => {
  test('a student with no roadmap gets not_found, not an empty plan', async () => {
    const body = await call('get_roadmap', as.teen('ST015'), { student_id: 'ST015' });
    expect(errorCode(body)).toBe('not_found');
  });

  test('a milestone contradicted by a newer progress log is "unverified", not done', async () => {
    // Roadmap (updated 2026-12-01) says done; L057 (2026-12-18) says still pending.
    const body = await call('get_roadmap', as.teen('ST002'), { student_id: 'ST002' });
    const m = body.data.goals[0].milestones.find((x) => x.milestone_id === 'ST002-G1-M2');
    expect(m).toMatchObject({ status: 'unverified', recorded_status: 'done' });
    expect(m.status_note).toMatch(/L057/);
  });

  test('the same milestone for another student is unaffected', async () => {
    const body = await call('get_roadmap', as.teen('ST003'), { student_id: 'ST003' });
    expect(body.data.goals[0].milestones[1]).toMatchObject({ title: 'Build the first prototype', status: 'done' });
  });

  test('unfinished milestones past their due date are flagged overdue', async () => {
    const body = await call('get_roadmap', as.teen('ST004'), { student_id: 'ST004' });
    const [m1, m2, m3] = body.data.goals[0].milestones;
    expect(m1.overdue).toBeUndefined(); // done
    expect(m2).toMatchObject({ status: 'in_progress', due_date: '2026-12-09', overdue: true });
    expect(m3.overdue).toBeUndefined(); // due 2027
  });
});

describe('students', () => {
  test('names are cleaned and name search is case-insensitive', async () => {
    const body = await call('list_students', as.coach('C02'), { name: 'AARAV' });
    expect(body.data.students.map((s) => [s.student_id, s.name])).toEqual([
      ['ST003', 'Aarav Mehta'],
      ['ST011', 'aarav khanna'],
    ]);
  });

  test('a paused student is listed with status "paused"', async () => {
    const body = await call('list_students', as.coach('C03'), { name: 'arjun' });
    expect(body.data.students).toEqual([
      { student_id: 'ST013', name: 'Arjun Malhotra', grade: 10, coach_id: 'C03', status: 'paused' },
    ]);
  });
});

describe('choosing the student', () => {
  test('a teen may omit student_id', async () => {
    const body = await call('get_roadmap', as.teen('ST001'));
    expect(body.data.student_id).toBe('ST001');
  });

  test('a parent with one child may omit student_id', async () => {
    const body = await call('list_sessions', as.parent('P012'), { status: 'upcoming' });
    expect(body.data.sessions.map((s) => s.session_id)).toEqual(['S060']);
  });

  test('a parent with two children must say which one', async () => {
    const body = await call('get_roadmap', as.parent('P004'));
    expect(errorCode(body)).toBe('needs_clarification');
    expect(body.error.message).toMatch(/ST005.*ST006/);
  });

  test('a coach must say which student', async () => {
    expect(errorCode(await call('get_progress', as.coach('C01')))).toBe('needs_clarification');
  });

  test('a name instead of an id is rejected with a pointer to list_students', async () => {
    const body = await call('get_roadmap', as.parent('P004'), { student_id: 'Kabir' });
    expect(errorCode(body)).toBe('invalid_request');
    expect(body.error.message).toMatch(/list_students/);
  });
});
