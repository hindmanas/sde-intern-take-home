'use strict';

// Small keyword search over FAQs. Deliberately conservative: an FAQ is
// returned only if it covers at least half of the meaningful words in the
// query. A query the FAQs do not answer gets no results, not a near miss.

const STOPWORDS = new Set(
  ('a an the is are was were be been am do does did i im my me mine we our us you your yours can could ' +
    'how what whats when where which who whom why of to in on for with at by from it its this that these ' +
    'those there any get got please about and or if will would should shall may might much many he she ' +
    'his her they them their have has had tell know want need some just also so than then into out up ' +
    'one ones kid kids child son daughter alcovia hi hello thanks').split(/\s+/),
);

// Applied to stems: maps everyday words onto the words the FAQs use.
const SYNONYMS = {
  move: 'reschedul', postpon: 'reschedul', shift: 'reschedul', rebook: 'reschedul',
  money: 'refund', reimburs: 'refund', repay: 'refund',
  cost: 'payment', price: 'payment', fee: 'payment', pay: 'payment', paid: 'payment', instal: 'payment', upi: 'payment',
  duration: 'long', length: 'long', minut: 'long',
  holiday: 'break', vacation: 'break', christma: 'break',
  install: 'download',
  phone: 'contact', call: 'contact', reach: 'contact',
  safe: 'protect', secur: 'protect', privacy: 'protect',
  college: 'university', uni: 'university',
  freez: 'paus', stop: 'paus',
  skip: 'miss', absent: 'miss',
  program: 'programm',
};

function stem(word) {
  let w = word.replace(/'s$/, '');
  if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return SYNONYMS[w] || w;
}

function tokens(text) {
  return new Set(
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOPWORDS.has(w))
      .map(stem),
  );
}

const MIN_COVERAGE = 0.5; // share of the query's words an FAQ must contain
const RELATIVE_CUTOFF = 0.5; // keep results scoring at least half of the best one

/** Returns matching FAQs, best first. `faqs` must already be filtered for the caller. */
function searchFaqs(faqs, query, limit = 5) {
  const q = tokens(query);
  if (q.size === 0) return [];

  const scored = [];
  for (const f of faqs) {
    const qt = tokens(f.question);
    const body = tokens(`${f.answer} ${f.category || ''}`);
    let inQuestion = 0;
    let inBody = 0;
    for (const t of q) {
      if (qt.has(t)) inQuestion += 1;
      else if (body.has(t)) inBody += 1;
    }
    const coverage = (inQuestion + inBody) / q.size;
    // The question itself must be about the query, not just mention it in passing.
    if (coverage < MIN_COVERAGE || inQuestion === 0) continue;
    // Tie-break: prefer FAQs whose question is mostly made of the query's words.
    const questionFit = inQuestion / Math.max(qt.size, 1);
    scored.push({ f, score: inQuestion * 2 + inBody + questionFit });
  }
  scored.sort((a, b) => b.score - a.score || b.f.updated_at.localeCompare(a.f.updated_at));
  // Drop weak matches that only share a word or two with the query.
  const cutoff = scored.length ? scored[0].score * RELATIVE_CUTOFF : 0;
  return scored.filter((s) => s.score >= cutoff).slice(0, limit).map((s) => s.f);
}

module.exports = { searchFaqs };
