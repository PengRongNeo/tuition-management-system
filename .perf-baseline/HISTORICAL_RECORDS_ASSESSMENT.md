# Read-only assessment of remaining historical records

Project: `tuition-management-f4752` (default database).  
Classes / enrolments / lessons / attendance intentionally empty.

## Counts

| Collection | Count | Role |
|------------|------:|------|
| `studentPayments` | 287 | Paid/unpaid flags by `studentId` + `monthKey` |
| `billAdjustments` | 4 | Extra fees/discounts by student-month |
| `telegramReminderLogs` | 290 | Dedup / audit for reminder sends (`classId`, date, type) |
| `pendingStudents` | 5 | Admin intake queue (camelCase collection) |
| `pending_students` | 0 | Backend Google Form intake (snake_case) |

## Interference with a fresh restart?

| Collection | Interferes with new classes? | Interferes with new billing? | Interferes with Telegram? |
|------------|------------------------------|------------------------------|---------------------------|
| `studentPayments` | No | **Yes, for overlapping student+month keys** — old paid marks resurface if you bill the same `YYYY-MM` again for the same student | No |
| `billAdjustments` | No | **Yes for same student+month** — adjustments still apply | No |
| `telegramReminderLogs` | No | No | **Possibly** — if a new class reuses an old `classId` (unlikely) or logs key only on date+teacher; mostly harmless; may suppress duplicate reminder types for same classId+date if those ids were recycled (Firestore ids are unique so new classes get new ids → **no practical interference**) |
| `pendingStudents` | No | No | No — may still show 5 pending intakes in UI |

## Recommendations (no deletes performed)

| Collection | Recommendation |
|------------|----------------|
| `studentPayments` | **Retain** unless you will re-use 2026 month keys for the same students and want a clean paid/unpaid slate. If clearing: archive export first, then delete only with explicit approval. |
| `billAdjustments` | **Retain** or clear with approval before first new billing month if those student-months should start at $0 extras. |
| `telegramReminderLogs` | **Retain** (audit). Safe with new class ids. |
| `pendingStudents` | **Review in UI** — approve/reject the 5 pending rows; do not bulk-delete without review. |

## `pending_students` vs `pendingStudents`

- **Google Form API** (`POST /api/public/student-from-form`) writes **`pending_students`**.
- **Admin UI** (`PendingStudentsTable` / `useAdminData`) reads **`pendingStudents`**.
- Current counts: 5 in `pendingStudents`, **0** in `pending_students` → form pipeline may already target the camelCase collection via another path, or forms are inactive; REST approve/list still targets snake_case.

### Compatible fix (propose only)

1. Short term: backend form handler **dual-writes** or writes only to `pendingStudents`; admin list **reads both** and merges by id.
2. Medium term: standardise on **`pendingStudents`**; deprecate `pending_students`; migrate any leftover docs once with approval.
3. Do **not** delete either collection without confirming Apps Script / form still works.
