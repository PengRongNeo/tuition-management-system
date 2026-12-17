<template>
  <div>
    <Navbar />
    <div class="container">
      <header class="page-header page-header-actions">
        <div>
          <h1>Results</h1>
          <p>Key in WA / EOY (or Prelim / SEC for Sec 4–5) percentages and track distinctions &amp; improvement.</p>
        </div>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="saving || !dirtyCount"
          @click="saveAllDirty"
        >
          {{ saving ? 'Saving…' : `Save changes (${dirtyCount})` }}
        </button>
      </header>

      <div class="filters card">
        <div class="filter-grid">
          <label class="filter-field">
            <span>Year</span>
            <select v-model.number="selectedYear">
              <option v-for="y in yearOptions" :key="y" :value="y">{{ y }}</option>
            </select>
          </label>
          <label class="filter-field">
            <span>Class</span>
            <select v-model="selectedClassId">
              <option value="all">All classes</option>
              <option v-for="c in activeClasses" :key="c.id" :value="c.id">
                {{ c.name }} ({{ c.subject }})
              </option>
            </select>
          </label>
          <label class="filter-field">
            <span>Level</span>
            <select v-model="selectedLevel">
              <option value="all">All levels</option>
              <option v-for="lv in levelOptions" :key="lv" :value="lv">{{ lv }}</option>
            </select>
          </label>
          <label class="filter-field">
            <span>Search</span>
            <input v-model="search" type="search" placeholder="Student name…" />
          </label>
        </div>
        <p class="scheme-note">
          Sec 1–3 / Primary: <strong>WA1, WA2, WA3, EOY</strong>.
          Sec 4–5: <strong>WA1, WA2, Prelim, SEC exam</strong>.
          Distinction = A1/A2 (≥70%).
        </p>
      </div>

      <div class="stats-grid">
        <div class="card stat-card">
          <h3>Scored entries</h3>
          <p class="stat-number">{{ summary.scoredCount }}</p>
        </div>
        <div class="card stat-card">
          <h3>% Distinction (A1+A2)</h3>
          <p class="stat-number">{{ formatPct(summary.distinctionRate) }}</p>
          <p class="stat-sub">{{ summary.distinctionCount }} of {{ summary.scoredCount }} scores</p>
        </div>
        <div class="card stat-card">
          <h3>Improved</h3>
          <p class="stat-number">{{ summary.improved }}</p>
          <p class="stat-sub">
            of {{ summary.withTrend }} with ≥2 scores
            ({{ formatPct(summary.improvedRate) }})
          </p>
        </div>
        <div class="card stat-card">
          <h3>Declined</h3>
          <p class="stat-number">{{ summary.declined }}</p>
        </div>
      </div>

      <div v-if="loading" class="loading">Loading results…</div>
      <div v-else-if="loadError" class="card error">{{ loadError }}</div>
      <div v-else-if="visibleRows.length === 0" class="card">
        <p>No students match these filters (active enrolments with a subject are required).</p>
      </div>
      <div v-else class="card table-card">
        <div class="table-wrapper">
          <table class="table results-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Level</th>
                <th>Subject</th>
                <th>Class</th>
                <th
                  v-for="col in displayColumns"
                  :key="col.key"
                  class="score-col"
                >
                  {{ col.label }}
                </th>
                <th>Trend</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in visibleRows" :key="row.rowKey">
                <td class="name-cell">{{ row.studentName }}</td>
                <td>{{ row.level || '—' }}</td>
                <td>{{ row.subject }}</td>
                <td>{{ row.className || '—' }}</td>
                <td
                  v-for="col in displayColumns"
                  :key="row.rowKey + '-' + col.key"
                  class="score-col"
                >
                  <template v-if="row.assessmentKeys.includes(col.key)">
                    <div class="score-cell">
                      <input
                        class="score-input"
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        :value="displayScore(row, col.key)"
                        :aria-label="`${row.studentName} ${col.label}`"
                        @change="onScoreChange(row, col.key, $event.target.value)"
                      />
                      <span
                        v-if="gradeLabel(row, col.key)"
                        class="grade-pill"
                        :class="gradeClass(row, col.key)"
                      >
                        {{ gradeLabel(row, col.key) }}
                      </span>
                    </div>
                  </template>
                  <span v-else class="na">—</span>
                </td>
                <td>
                  <span v-if="row.improvement == null" class="na">—</span>
                  <span
                    v-else
                    :class="{
                      'trend-up': row.improvement > 0,
                      'trend-down': row.improvement < 0
                    }"
                  >
                    {{ formatDelta(row.improvement) }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="saveError" class="error" style="margin-top:12px;">{{ saveError }}</p>
        <p v-if="saveOk" class="success" style="margin-top:12px;">{{ saveOk }}</p>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, computed, watch, onMounted } from 'vue'
import Navbar from '../components/Navbar.vue'
import { api } from '../api'
import { useAdminData } from '../composables/useAdminData'
import { STUDENT_LEVELS } from '../constants/studentOptions'
import { isStudentActive } from '../constants/studentStatus'
import {
  RESULT_SCHEME_SEC45,
  assessmentsForScheme,
  resolveResultScheme,
  normalizeScores,
  parsePercentScore,
  gradeFromPercent,
  isDistinctionGrade,
  computeImprovement,
  summarizeResults,
  resultDocId,
  emptyScoresForScheme
} from '../constants/studentResults'

const ALL_SCORE_COLUMNS = [
  { key: 'wa1', label: 'WA1' },
  { key: 'wa2', label: 'WA2' },
  { key: 'wa3', label: 'WA3' },
  { key: 'eoy', label: 'EOY' },
  { key: 'prelim', label: 'Prelim' },
  { key: 'sec', label: 'SEC' }
]

function currentAcademicYear () {
  // After 2026 wipe they start from 2027; still default to calendar year when ≥2027.
  const y = new Date().getFullYear()
  return Math.max(y, 2027)
}

export default {
  name: 'ResultsView',
  components: { Navbar },
  setup () {
    const {
      students,
      classes,
      loadAdminData
    } = useAdminData()

    const loading = ref(true)
    const saving = ref(false)
    const loadError = ref('')
    const saveError = ref('')
    const saveOk = ref('')
    const selectedYear = ref(currentAcademicYear())
    const selectedClassId = ref('all')
    const selectedLevel = ref('all')
    const search = ref('')
    const savedById = ref({})
    /** Local edits: rowKey → scores object */
    const draftScores = ref({})
    const dirtyKeys = ref(new Set())
    const enrolments = ref([])

    const yearOptions = computed(() => {
      const base = currentAcademicYear()
      const list = []
      for (let y = base + 1; y >= base - 2; y--) list.push(y)
      return list
    })

    const levelOptions = STUDENT_LEVELS
    const activeClasses = computed(() =>
      (classes.value || []).filter((c) => c && c.active !== false)
    )

    const classById = computed(() => {
      const map = {}
      for (const c of classes.value || []) map[c.id] = c
      return map
    })

    const studentById = computed(() => {
      const map = {}
      for (const s of students.value || []) map[s.id] = s
      return map
    })

    const displayColumns = computed(() => {
      // Show columns relevant to current filter; if mixed, show all.
      if (selectedLevel.value !== 'all') {
        const scheme = resolveResultScheme(selectedLevel.value)
        const keys = new Set(assessmentsForScheme(scheme).map((a) => a.key))
        return ALL_SCORE_COLUMNS.filter((c) => keys.has(c.key))
      }
      const classId = selectedClassId.value
      if (classId !== 'all') {
        const cls = classById.value[classId]
        if (cls?.level) {
          // Map class level "Sec 4" / "Primary 3" → student-ish
          const lv = String(cls.level).replace(/^Primary\s+/i, 'Pri ')
          const scheme = resolveResultScheme(lv)
          const keys = new Set(assessmentsForScheme(scheme).map((a) => a.key))
          return ALL_SCORE_COLUMNS.filter((c) => keys.has(c.key))
        }
      }
      return ALL_SCORE_COLUMNS
    })

    /**
     * One row per active student × enrolled class subject for the selected year.
     * Merges saved Firestore results with draft edits.
     */
    const baseRows = computed(() => {
      const year = selectedYear.value
      const rows = []
      const seen = new Set()

      for (const enr of enrolments.value || []) {
        if (enr.status === 'inactive') continue
        const studentId = enr.student_id || enr.studentId
        const classId = enr.class_id || enr.classId
        if (!studentId || !classId) continue
        const student = studentById.value[studentId]
        if (!student || !isStudentActive(student)) continue
        const cls = classById.value[classId]
        if (!cls || cls.active === false) continue
        const subject = String(cls.subject || '').trim()
        if (!subject) continue

        const level = String(student.level || '').trim()
        const scheme = resolveResultScheme(level)
        const id = resultDocId(studentId, year, subject)
        const rowKey = id
        if (seen.has(rowKey)) continue
        seen.add(rowKey)

        const saved = savedById.value[id] || null
        const scores = draftScores.value[rowKey]
          ? { ...draftScores.value[rowKey] }
          : normalizeScores(scheme, saved?.scores || emptyScoresForScheme(scheme))

        rows.push({
          rowKey,
          id,
          studentId,
          studentName: student.name || '—',
          level,
          subject,
          classId,
          className: cls.name || '',
          scheme,
          assessmentKeys: assessmentsForScheme(scheme).map((a) => a.key),
          scores,
          improvement: computeImprovement(scheme, scores),
          dirty: dirtyKeys.value.has(rowKey)
        })
      }

      // Also include orphan saved results (student no longer enrolled) for the year.
      for (const [id, saved] of Object.entries(savedById.value)) {
        if (seen.has(id)) continue
        if (Number(saved.year) !== year) continue
        const studentId = saved.student_id || saved.studentId
        const student = studentById.value[studentId]
        const level = String(saved.level || student?.level || '').trim()
        const scheme = saved.scheme || resolveResultScheme(level)
        const scores = draftScores.value[id]
          ? { ...draftScores.value[id] }
          : normalizeScores(scheme, saved.scores || {})
        rows.push({
          rowKey: id,
          id,
          studentId,
          studentName:
            saved.student_name ||
            saved.studentName ||
            student?.name ||
            '—',
          level,
          subject: saved.subject || '',
          classId: saved.class_id || saved.classId || '',
          className: classById.value[saved.class_id || saved.classId]?.name || '',
          scheme,
          assessmentKeys: assessmentsForScheme(scheme).map((a) => a.key),
          scores,
          improvement: computeImprovement(scheme, scores),
          dirty: dirtyKeys.value.has(id),
          orphan: true
        })
      }

      rows.sort((a, b) => {
        const lv = String(a.level).localeCompare(String(b.level))
        if (lv !== 0) return lv
        const n = String(a.studentName).localeCompare(String(b.studentName))
        if (n !== 0) return n
        return String(a.subject).localeCompare(String(b.subject))
      })
      return rows
    })

    const visibleRows = computed(() => {
      const q = String(search.value || '').trim().toLowerCase()
      return baseRows.value.filter((row) => {
        if (selectedClassId.value !== 'all' && row.classId !== selectedClassId.value) {
          return false
        }
        if (selectedLevel.value !== 'all' && row.level !== selectedLevel.value) {
          return false
        }
        if (q && !String(row.studentName).toLowerCase().includes(q)) return false
        return true
      })
    })

    const summary = computed(() => summarizeResults(visibleRows.value))
    const dirtyCount = computed(() => dirtyKeys.value.size)

    function formatPct (rate) {
      if (!rate) return '0%'
      return `${Math.round(rate * 1000) / 10}%`
    }

    function formatDelta (n) {
      if (n == null) return '—'
      const sign = n > 0 ? '+' : ''
      return `${sign}${n} pp`
    }

    function displayScore (row, key) {
      const v = row.scores?.[key]
      return v == null ? '' : v
    }

    function gradeLabel (row, key) {
      return gradeFromPercent(row.scores?.[key]) || ''
    }

    function gradeClass (row, key) {
      const g = gradeLabel(row, key)
      if (!g) return ''
      return isDistinctionGrade(g) ? 'grade-distinction' : 'grade-normal'
    }

    function onScoreChange (row, key, raw) {
      const parsed = parsePercentScore(raw)
      const next = {
        ...normalizeScores(row.scheme, row.scores),
        [key]: parsed
      }
      draftScores.value = { ...draftScores.value, [row.rowKey]: next }
      const nextDirty = new Set(dirtyKeys.value)
      nextDirty.add(row.rowKey)
      dirtyKeys.value = nextDirty
      saveOk.value = ''
    }

    async function loadEnrolments () {
      try {
        enrolments.value = await api.get('/api/enrolments')
      } catch (e) {
        // Fallback: empty — rows may still come from saved results
        console.warn('enrolments load failed', e)
        enrolments.value = []
      }
    }

    async function loadResults () {
      loading.value = true
      loadError.value = ''
      saveOk.value = ''
      try {
        const list = await api.get(
          `/api/student-results?year=${encodeURIComponent(selectedYear.value)}`
        )
        const map = {}
        for (const row of list || []) {
          map[row.id] = row
        }
        savedById.value = map
        draftScores.value = {}
        dirtyKeys.value = new Set()
      } catch (e) {
        loadError.value = e.message || 'Failed to load results'
      } finally {
        loading.value = false
      }
    }

    async function saveAllDirty () {
      const keys = [...dirtyKeys.value]
      if (!keys.length) return
      saving.value = true
      saveError.value = ''
      saveOk.value = ''
      try {
        const results = []
        for (const key of keys) {
          const row = baseRows.value.find((r) => r.rowKey === key)
          if (!row) continue
          results.push({
            studentId: row.studentId,
            studentName: row.studentName,
            year: selectedYear.value,
            subject: row.subject,
            level: row.level,
            scheme: row.scheme,
            classId: row.classId,
            scores: draftScores.value[key] || row.scores
          })
        }
        if (!results.length) {
          dirtyKeys.value = new Set()
          return
        }
        // Batch in chunks of 100 (Firestore batch limit is 500; stay conservative)
        for (let i = 0; i < results.length; i += 100) {
          await api.put('/api/student-results/bulk', {
            results: results.slice(i, i + 100)
          })
        }
        await loadResults()
        saveOk.value = `Saved ${results.length} result row${results.length === 1 ? '' : 's'}.`
      } catch (e) {
        saveError.value = e.message || 'Failed to save'
      } finally {
        saving.value = false
      }
    }

    watch(selectedYear, () => {
      loadResults()
    })

    onMounted(async () => {
      await loadAdminData({ needs: ['students', 'classes'] })
      await Promise.all([loadEnrolments(), loadResults()])
    })

    return {
      loading,
      saving,
      loadError,
      saveError,
      saveOk,
      selectedYear,
      selectedClassId,
      selectedLevel,
      search,
      yearOptions,
      levelOptions,
      activeClasses,
      displayColumns,
      visibleRows,
      summary,
      dirtyCount,
      formatPct,
      formatDelta,
      displayScore,
      gradeLabel,
      gradeClass,
      onScoreChange,
      saveAllDirty,
      RESULT_SCHEME_SEC45
    }
  }
}
</script>

<style scoped>
.filters {
  margin-bottom: 16px;
}
.filter-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.filter-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.85rem;
  font-weight: 600;
  color: #334155;
}
.filter-field input,
.filter-field select {
  font-weight: 500;
  padding: 8px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
}
.scheme-note {
  margin: 12px 0 0;
  font-size: 0.88rem;
  color: #64748b;
}
.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}
.stat-card h3 {
  margin: 0 0 6px;
  font-size: 0.9rem;
  color: #64748b;
  font-weight: 600;
}
.stat-number {
  margin: 0;
  font-size: 1.6rem;
  font-weight: 700;
  color: #0f172a;
}
.stat-sub {
  margin: 4px 0 0;
  font-size: 0.8rem;
  color: #64748b;
}
.table-card {
  overflow: hidden;
}
.results-table th.score-col,
.results-table td.score-col {
  text-align: center;
  min-width: 88px;
}
.name-cell {
  font-weight: 600;
  white-space: nowrap;
}
.score-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.score-input {
  width: 72px;
  padding: 6px 8px;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  text-align: center;
}
.score-input:focus {
  outline: 2px solid #38bdf8;
  border-color: #0ea5e9;
}
.grade-pill {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
}
.grade-distinction {
  background: #dcfce7;
  color: #166534;
}
.grade-normal {
  background: #f1f5f9;
  color: #475569;
}
.na {
  color: #94a3b8;
}
.trend-up {
  color: #15803d;
  font-weight: 600;
}
.trend-down {
  color: #b91c1c;
  font-weight: 600;
}
.success {
  color: #15803d;
}
@media (max-width: 960px) {
  .filter-grid,
  .stats-grid {
    grid-template-columns: 1fr 1fr;
  }
}
@media (max-width: 560px) {
  .filter-grid,
  .stats-grid {
    grid-template-columns: 1fr;
  }
}
</style>
