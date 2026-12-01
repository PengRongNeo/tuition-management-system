# Firestore indexes (document only — do not auto-apply)

## Single-field (usually automatic)

| Collection | Field | Usage |
|------------|-------|--------|
| `lessons` | `month_key` | Period fetch `==` |
| `lessons` | `lesson_date` | Period range `>=` / `<=` |
| `lessons` | `class_id` / `classId` | Class Details |
| `lessons` | `created_at` | Dashboard recent lessons |
| `attendance` | `month_key` | Period fetch `==` |
| `attendance` | `lesson_date` | Period range |
| `attendance` | `lesson_id` / `lessonId` | `in` batches (≤30) |
| `enrolments` | `status` | Active list bulk fetch |
| `enrolments` | `class_id` / `student_id` | Lookups |
| `billAdjustments` | `monthKey` | Scoped Students / Past Data |
| `studentPayments` | `monthKey` | Scoped Students / Past Data |
| `pendingStudents` | `status` | Admin queue |

## Composite (create in console if queries fail)

| Collection | Fields | Query |
|------------|--------|-------|
| `lessons` | `created_at` ASC | `where created_at >= … orderBy created_at desc` (dashboard has in-memory fallback) |

Range filters on a **single** field do not need a composite index.

## After restart

When new lessons accumulate, confirm `month_key` equality queries succeed. If the console prompts for an index link, add it manually.
