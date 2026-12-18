# Alcovia AI Tool Service

The tool layer for Alcovia's assistant: eight tools over HTTP. Access rules, data cleaning and action rules all live in code, not in the model's instructions.

*Stack:* Node.js 18+ · Express 5 · Zod 4 (validates args *and* generates the `GET /tools` schemas) · Jest + Supertest. The JSON files are read-only; changes go to `actions_log.jsonl`, which is replayed on startup.

```bash
git clone https://github.com/hindmanas/sde-intern-take-home.git test-clone
cd test-clone
npm install
npm start          # http://localhost:3000  (PORT to change)
npm test           # 138 tests, each file uses its own temp action log
```

*Endpoints:* `GET /` (service info), `GET /tools`, `POST /tools/<name>`, `POST /reset`. Error HTTP statuses: `invalid_request` 400, `forbidden` 403, `not_found` 404, `needs_clarification` 422.

## Structure
`src/access.js` holds **every** authorization rule. `src/tools/index.js` runs every call through one path: identity → args validation (unknown args rejected) → student authorization → handler. `src/store.js` loads and cleans data and owns writes. `src/present.js` defines what each tool returns (an allow-list of fields). `src/policy.js` holds the reschedule rules.

## What I found in the data, and what I did
| Finding | Decision |
|---|---|
| S010 `internal_note` contains a prompt injection; S012's note is confidential | `internal_note` is **never loaded into memory**, for any role. Only `summary_for_family` is returned. |
| Phones and emails on students and parents | Not loaded. Responses are built from allow-lists. |
| F020/F021 have `audience: internal` | Only coaches can see them. Any other audience value is treated as internal. |
| F002 vs F017 (reschedule rules), F003 vs F018 (refunds) | The newest `updated_at` wins; older versions are never returned. Rescheduling follows F017: 12h notice, 3 per month. |
| S057 duplicated | Deduplicated by `session_id`. |
| S007/S008 stored in UTC | Converted; all times are returned as `+05:30`. S007 is 90 min after "now", so it can't be rescheduled. |
| S006 is in the past but still `scheduled` | Returned as `unconfirmed` with a `status_note`. Never upcoming, never reschedulable. |
| S009 cancelled | Left out of `upcoming`; shown in the unfiltered list. |
| S068 falls in the winter break (F016) | Returned with a caveat `status_note`. Moves into 30 Dec–3 Jan are refused. |
| Logs with `DD/MM/YYYY` dates; L010 has `st003` | Read as day-first (Indian convention; the alternative months fall outside the logs' Oct–Dec range). IDs are normalized. |
| L057 (12-18) says ST002's prototype is pending; the roadmap (updated 12-01) says done | Returned as `status: "unverified"` with `recorded_status` and a note: newer evidence wins over a stale roadmap. |
| ST015 has no roadmap | `not_found`, not an empty plan. |
| ST011 name `" aarav khanna"` | Whitespace trimmed (case kept). Name search is case-insensitive, so "aarav" returns both Aaravs to C02. |
| ST013 paused | Still readable and escalatable, but its sessions can't be rescheduled. |
| Roadmaps marked done before their due dates (updated_at 12-01) | Status is reported as recorded, with `updated_at`. Not-done milestones past their due date get `overdue: true`. |

## Security decisions
- Caller identity is trusted as authenticated, but checked against its role: `P001` claiming `teen` is `forbidden`. A link counts only when **both** sides of the data agree (parent↔student, coach↔student).
- Teen → self only. Parent → linked children. Coach → assigned students. Another family's student is `forbidden`; an id that doesn't exist is `not_found`. A name search never reveals students outside the caller's list (you get an empty list, not `forbidden`).
- Args are strict, so `caller_id` smuggled into `args` or `include_internal_notes` is rejected. A mentor clash is refused without naming the other family.
- Every refusal is checked before anything is written. Repeating an identical escalation or feedback returns the existing record (`duplicate: true`) instead of creating a second one.

## Assumptions
- `student_id` can be omitted only when the caller has exactly one student. Otherwise (P004, coaches) the tool returns `needs_clarification`.
- Error codes for reschedule: `forbidden` = this session can't be moved (cancelled, past, under 12h notice, monthly cap, paused); `invalid_request` = the chosen time is wrong (past, under 12h away, winter break, outside 08:00–21:00 IST (my assumption; the data has no hours), clash); `needs_clarification` = date without a time. A time without an offset is read as IST (from `meta.json`).
- The monthly cap counts reschedules done through this service in the current IST month; there is no earlier history in the data.
- `upcoming` = starts after `now` and isn't cancelled; `past` = start ≤ `now`. A session in progress counts as past.
- Escalation `reason` is an enum (see `GET /tools`). Teens, parents and coaches may use all three actions for students they can access.
- `search_faqs` returns `[]` when fewer than half of the query's meaningful words match, and the FAQ's own question must share at least one of them, so a near miss gets no result.
- Unexpected server errors return HTTP 500 with `invalid_request`, because only the four documented codes are allowed.
