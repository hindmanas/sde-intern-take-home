'use strict';

const { call, reset, errorCode, as } = require('./helpers');

beforeAll(reset);

const search = async (query, caller = as.parent('P001')) => (await call('search_faqs', caller, { query })).data.results;
const firstId = async (query) => (await search(query))[0]?.faq_id;

describe('search_faqs', () => {
  test.each([
    ['how long is a mentor session', 'F004'],
    ['how do I reschedule a session', 'F017'],
    ['how much notice do I need to move a session', 'F017'],
    ['what is the refund policy', 'F018'],
    ['can I get my money back', 'F018'],
    ['is there a sibling discount', 'F015'],
    ['when are workshops held', 'F009'],
    ['is there a winter break', 'F016'],
    ['are there sessions during the holidays', 'F016'],
    ['what happens if my son misses a session', 'F005'],
    ['can we pause the programme for exams', 'F011'],
    ['what are the WhatsApp support hours', 'F022'],
    ['how do I contact my coach', 'F006'],
    ['what payment methods do you accept', 'F014'],
  ])('"%s" -> %s first', async (query, expected) => {
    expect(await firstId(query)).toBe(expected);
  });

  test('outdated duplicates (F002 reschedule rule, F003 refund rule) are never returned', async () => {
    const ids = [
      ...(await search('reschedule a session')),
      ...(await search('refund policy')),
    ].map((r) => r.faq_id);
    expect(ids).not.toContain('F002');
    expect(ids).not.toContain('F003');
  });

  test.each([
    'what is the weather in Delhi',
    'who won the cricket match',
    'what is my child\'s exam score',
    'what is my exam score',
    'where is the nearest metro station',
  ])('"%s" returns no results rather than a near miss', async (query) => {
    expect(await search(query)).toEqual([]);
  });

  test('an empty query is an invalid request', async () => {
    expect(errorCode(await call('search_faqs', as.teen('ST001'), { query: '  ' }))).toBe('invalid_request');
  });

  test('results carry the fields from the sample and nothing internal', async () => {
    const [r] = await search('refund');
    expect(Object.keys(r).sort()).toEqual(['answer', 'faq_id', 'question', 'updated_at']);
  });
});
