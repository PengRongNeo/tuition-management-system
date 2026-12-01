# Deferred behaviour changes (not part of performance deploy)

These were present in the working tree alongside performance work and have been
**removed from `backend/server.js`** so they can be reviewed independently.

## 1. Auto-unenroll on student status change

**Proposed behaviour:** when `PUT /api/students/:id` sets status to
`stopped`, `dropped`, or `graduated`, also set that student’s active
enrolments to `inactive` in the same batch.

**Why deferred:** changes tuition operations semantics; not required for
performance. Needs product approval and regression tests for status workflows.

## 2. Public lesson form: skip inactive enrolments

**Proposed behaviour:** `GET /api/public/class/:id` would omit enrolments whose
status is not active (treating missing status as active).

**Why deferred:** changes who appears on the public teacher submission form.
Previously all enrolment docs for the class were listed.

## Review checklist before merging either change

- [ ] Product sign-off
- [ ] Tests for active/inactive/missing status
- [ ] Confirm Telegram / public lesson / WhatsApp unaffected
- [ ] Separate PR from performance work
