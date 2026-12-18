'use strict';

// Business rules for actions, taken from the current FAQs.
// F002 (24h notice, 2 per month, updated 2025-08-10) is superseded by
// F017 (12h notice, 3 per month, updated 2026-09-01); we follow F017.

const { istParts } = require('./time');

const RESCHEDULE_NOTICE_HOURS = 12; // F017
const MAX_RESCHEDULES_PER_MONTH = 3; // F017, per student, per calendar month (IST)

// F016: "There are no sessions from 30 December to 3 January."
function inWinterBreak(ms) {
  const { month, day } = istParts(ms);
  return (month === 12 && day >= 30) || (month === 1 && day <= 3);
}

// Assumption (not in the data): sessions run between 08:00 and 21:00 IST.
// Every session in the data starts between 11:30 and 19:00.
const SESSION_WINDOW = { startMin: 8 * 60, endMin: 21 * 60, label: '08:00 and 21:00 IST' };

function withinSessionHours(startMs, durationMin) {
  const { hour, minute } = istParts(startMs);
  const start = hour * 60 + minute;
  return start >= SESSION_WINDOW.startMin && start + durationMin <= SESSION_WINDOW.endMin;
}

module.exports = {
  RESCHEDULE_NOTICE_HOURS,
  MAX_RESCHEDULES_PER_MONTH,
  SESSION_WINDOW,
  inWinterBreak,
  withinSessionHours,
};
