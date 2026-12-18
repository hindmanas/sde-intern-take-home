'use strict';

// All times are handled as epoch milliseconds internally and rendered in IST
// (Asia/Kolkata, a fixed +05:30 offset with no DST), matching data/meta.json.

const IST_OFFSET_MIN = 330;
const IST_SUFFIX = '+05:30';
const HOUR_MS = 60 * 60 * 1000;

const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n) => String(n).padStart(2, '0');

/** True if y-m-d is a real calendar date (rejects 2026-02-30). */
function isRealDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Parse an ISO-8601 datetime. A missing offset is read as IST, because the
 * programme runs in Asia/Kolkata (meta.json). Returns epoch ms, or null.
 */
function parseDateTime(value) {
  if (typeof value !== 'string') return null;
  const m = DATETIME_RE.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '00', zone] = m;
  if (!isRealDate(+y, +mo, +d) || +h > 23 || +mi > 59 || +s > 59) return null;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${zone || IST_SUFFIX}`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/** True when the string is a date with no time part, e.g. "2026-12-28". */
function isDateOnly(value) {
  return typeof value === 'string' && DATE_RE.test(value.trim());
}

/** Validate a YYYY-MM-DD string. Returns the string, or null. */
function parseDate(value) {
  if (typeof value !== 'string') return null;
  const m = DATE_RE.exec(value.trim());
  if (!m || !isRealDate(+m[1], +m[2], +m[3])) return null;
  return value.trim();
}

/** Parts of an instant as seen on an IST wall clock. */
function istParts(ms) {
  const d = new Date(ms + IST_OFFSET_MIN * 60 * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

/** Render epoch ms as "YYYY-MM-DDTHH:MM:SS+05:30". */
function formatIst(ms) {
  const p = istParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${IST_SUFFIX}`;
}

/** The IST calendar date of an instant, "YYYY-MM-DD". */
function istDate(ms) {
  return formatIst(ms).slice(0, 10);
}

module.exports = {
  HOUR_MS,
  parseDateTime,
  parseDate,
  isDateOnly,
  istParts,
  formatIst,
  istDate,
};
