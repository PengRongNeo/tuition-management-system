# Schema for new classes, enrolments, lessons, attendance

Collections were intentionally emptied before restart. New writes use the
shapes below. Existing `students`, `teachers`, `studentPayments`,
`billAdjustments`, `pendingStudents`, and `telegramReminderLogs` are unchanged.

## Naming

- **Canonical:** snake_case (`class_id`, `lesson_date`, `rate_per_hour`, `month_key`).
- **Mirrors:** camelCase written alongside for readers that still use either convention.

## `classes`

| Field | Notes |
|-------|--------|
| `rate_per_hour` | Live rate for **new** lessons only |
| `default_duration_hours` | Fallback duration |

## `enrolments`

| Field | Notes |
|-------|--------|
| `student_id` / `studentId` | |
| `class_id` / `classId` | |
| `status` | `active` \| `inactive` |
| `join_date` | |

## `lessons` (new)

| Field | Notes |
|-------|--------|
| `class_id` / `classId` | |
| `teacher_id` / `teacherId` | |
| `lesson_date` / `lessonDate` | `YYYY-MM-DD` |
| `month_key` / `monthKey` | `YYYY-MM` for period queries |
| `rate_per_hour` / `ratePerHour` | **Snapshot** of class rate at write time |
| `lesson_type` / `status` | e.g. missed |
| Dual timing / materials fields | Unchanged |

Changing a class’s hourly rate must **not** rewrite these snapshot fields.

## `attendance` (new)

| Field | Notes |
|-------|--------|
| `lesson_id` / `lessonId` | |
| `class_id` / `classId` | |
| `student_id` / `studentId` | |
| `lesson_date` / `lessonDate` | Denormalised for period queries |
| `month_key` / `monthKey` | Denormalised |
| `rate_per_hour` / `ratePerHour` | **Snapshot** used by billing |
| `status` | Present / Late / Absent (Valid) / Absent (Charged by Policy) / Missed |
| `duration_hours` / `is_makeup` | Unchanged rules |

## Billing resolution order

1. `attendance.rate_per_hour`
2. `lesson.rate_per_hour`
3. Live `class.rate_per_hour` (legacy rows only)

## Indexes

See `.perf-baseline/FIRESTORE_INDEXES.md`.
