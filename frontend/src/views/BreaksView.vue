<template>
  <div>
    <Navbar />
    <div class="container">
      <header class="page-header page-header-actions">
        <div>
          <h1>Breaks</h1>
          <p>Mark no-class dates. Reminders and timetable skip these days.</p>
        </div>
        <button type="button" class="btn btn-primary" @click="openAddModal">
          + Add break
        </button>
      </header>

      <div v-if="loading" class="loading">Loading breaks...</div>
      <div v-else-if="loadError" class="card error">{{ loadError }}</div>
      <template v-else>
        <div class="card">
          <h2 class="section-title">Saved breaks</h2>
          <p v-if="breaks.length === 0" class="muted">
            No breaks yet. Add a date range or selected dates.
          </p>
          <div v-else class="table-wrapper">
            <table class="table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Type</th>
                  <th>Dates</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="b in breaks" :key="b.id">
                  <td>{{ b.label }}</td>
                  <td>{{ b.mode === 'dates' ? 'Selected dates' : 'Date range' }}</td>
                  <td>{{ formatBreakSummary(b) }}</td>
                  <td class="actions-cell">
                    <button
                      type="button"
                      class="btn btn-danger btn-sm"
                      :disabled="saving"
                      @click="removeBreak(b.id)"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <header class="section-header">
            <div>
              <h2 class="section-title">Affected upcoming sessions</h2>
              <p class="muted">
                Weekly classes that fall on a break. Choose miss or reschedule (date + time).
              </p>
            </div>
            <div class="section-actions">
              <button
                type="button"
                class="btn btn-missed btn-sm"
                :disabled="loading || !!busyKey || unhandledSessions.length === 0"
                @click="openMissAll"
              >
                Mark all as miss ({{ unhandledSessions.length }})
              </button>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                :disabled="loading"
                @click="reload"
              >
                Refresh
              </button>
            </div>
          </header>

          <p v-if="affectedSessions.length === 0" class="muted">
            No upcoming weekly sessions fall on a saved break (next ~90 days).
          </p>
          <div v-else class="table-wrapper">
            <table class="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Class</th>
                  <th>Usual time</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in affectedSessions" :key="`${s.classId}-${s.originalDate}`">
                  <td>{{ s.originalDate }}</td>
                  <td>{{ s.className || s.classId }}</td>
                  <td>
                    <template v-if="s.startTime && s.endTime">
                      {{ s.startTime }}–{{ s.endTime }}
                    </template>
                    <template v-else>—</template>
                  </td>
                  <td>
                    <span v-if="s.reschedule" class="badge badge-success">
                      Rescheduled → {{ s.reschedule.newDate }}
                      {{ s.reschedule.startTime }}–{{ s.reschedule.endTime }}
                    </span>
                    <span v-else-if="s.missed" class="badge badge-danger">
                      Missed
                    </span>
                    <span v-else class="badge">On break</span>
                  </td>
                  <td class="actions-cell">
                    <template v-if="!s.handled">
                      <button
                        type="button"
                        class="btn btn-secondary btn-sm"
                        :disabled="busyKey === `${s.classId}|${s.originalDate}`"
                        @click="openReschedule(s)"
                      >
                        Reschedule
                      </button>
                      <button
                        type="button"
                        class="btn btn-missed btn-sm"
                        :disabled="busyKey === `${s.classId}|${s.originalDate}`"
                        @click="openMiss(s)"
                      >
                        Miss
                      </button>
                    </template>
                    <span v-else class="muted">Handled</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </div>

    <!-- Add break modal -->
    <div
      v-if="showAddModal"
      class="modal-overlay"
      @click.self="closeAddModal"
    >
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="add-break-title">
        <h3 id="add-break-title">Add break</h3>
        <div class="form-group">
          <label for="break-label">Label (optional)</label>
          <input id="break-label" v-model="draft.label" type="text" placeholder="e.g. Year-end holiday" />
        </div>
        <div class="form-group">
          <label>Type</label>
          <div class="mode-row">
            <label class="radio-label">
              <input v-model="draft.mode" type="radio" value="range" />
              Date range
            </label>
            <label class="radio-label">
              <input v-model="draft.mode" type="radio" value="dates" />
              Selected dates
            </label>
          </div>
        </div>
        <template v-if="draft.mode === 'range'">
          <div class="form-row">
            <div class="form-group">
              <label for="break-start">From</label>
              <input id="break-start" v-model="draft.startDate" type="date" required />
            </div>
            <div class="form-group">
              <label for="break-end">To</label>
              <input id="break-end" v-model="draft.endDate" type="date" required />
            </div>
          </div>
        </template>
        <template v-else>
          <div class="form-group">
            <label for="break-pick">Add date</label>
            <div class="date-add-row">
              <input id="break-pick" v-model="draft.pickDate" type="date" />
              <button type="button" class="btn btn-secondary" @click="addDraftDate">
                Add
              </button>
            </div>
          </div>
          <ul v-if="draft.dates.length" class="date-chips">
            <li v-for="d in draft.dates" :key="d">
              {{ d }}
              <button type="button" class="chip-remove" @click="removeDraftDate(d)">×</button>
            </li>
          </ul>
        </template>
        <p v-if="modalError" class="error">{{ modalError }}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" :disabled="saving" @click="closeAddModal">
            Cancel
          </button>
          <button type="button" class="btn btn-primary" :disabled="saving" @click="saveBreak">
            {{ saving ? 'Saving...' : 'Save break' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Miss modal (single or all) -->
    <div
      v-if="missTarget || missAllOpen"
      class="modal-overlay"
      @click.self="closeMiss"
    >
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3>{{ missAllOpen ? 'Mark all as missed' : 'Mark as missed' }}</h3>
        <p v-if="missAllOpen" class="muted">
          {{ unhandledSessions.length }} session{{ unhandledSessions.length === 1 ? '' : 's' }}
          will be marked missed — students are not charged.
        </p>
        <p v-else-if="missTarget" class="muted">
          {{ missTarget.className }} on {{ missTarget.originalDate }} — students are not charged.
        </p>
        <div class="form-group">
          <label for="miss-remark">Reason *</label>
          <textarea
            id="miss-remark"
            v-model="missRemark"
            rows="3"
            placeholder="e.g. Public holiday / year-end break"
          />
        </div>
        <p v-if="modalError" class="error">{{ modalError }}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" :disabled="!!busyKey" @click="closeMiss">
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-missed"
            :disabled="!!busyKey"
            @click="missAllOpen ? confirmMissAll() : confirmMiss()"
          >
            {{ busyKey ? 'Saving...' : (missAllOpen ? `Miss all ${unhandledSessions.length}` : 'Save missed') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Reschedule modal -->
    <div
      v-if="rescheduleTarget"
      class="modal-overlay"
      @click.self="closeReschedule"
    >
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3>Reschedule lesson</h3>
        <p class="muted">
          {{ rescheduleTarget.className }} — original {{ rescheduleTarget.originalDate }}
          <template v-if="rescheduleTarget.startTime">
            ({{ rescheduleTarget.startTime }}–{{ rescheduleTarget.endTime }})
          </template>
        </p>
        <div class="form-group">
          <label for="rsch-date">New date *</label>
          <input id="rsch-date" v-model="rescheduleForm.newDate" type="date" required />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="rsch-start">Start time *</label>
            <input id="rsch-start" v-model="rescheduleForm.startTime" type="time" required />
          </div>
          <div class="form-group">
            <label for="rsch-end">End time *</label>
            <input id="rsch-end" v-model="rescheduleForm.endTime" type="time" required />
          </div>
        </div>
        <div class="form-group">
          <label for="rsch-remark">Remark (optional)</label>
          <input id="rsch-remark" v-model="rescheduleForm.remark" type="text" placeholder="e.g. Makeup after holiday" />
        </div>
        <p v-if="modalError" class="error">{{ modalError }}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" :disabled="!!busyKey" @click="closeReschedule">
            Cancel
          </button>
          <button type="button" class="btn btn-primary" :disabled="!!busyKey" @click="confirmReschedule">
            {{ busyKey ? 'Saving...' : 'Save reschedule' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { ref, computed, onMounted } from 'vue'
import Navbar from '../components/Navbar.vue'
import { api } from '../api'
import { formatBreakSummary, addDaysYmd } from '../utils/scheduleBreaks'

function emptyDraft () {
  return {
    label: '',
    mode: 'range',
    startDate: '',
    endDate: '',
    dates: [],
    pickDate: ''
  }
}

export default {
  name: 'BreaksView',
  components: { Navbar },
  setup () {
    const loading = ref(true)
    const saving = ref(false)
    const loadError = ref('')
    const modalError = ref('')
    const breaks = ref([])
    const reschedules = ref([])
    const affectedSessions = ref([])
    const showAddModal = ref(false)
    const draft = ref(emptyDraft())
    const missTarget = ref(null)
    const missAllOpen = ref(false)
    const missRemark = ref('Break / holiday')
    const rescheduleTarget = ref(null)
    const unhandledSessions = computed(() =>
      (affectedSessions.value || []).filter((s) => !s.handled)
    )
    const rescheduleForm = ref({
      newDate: '',
      startTime: '',
      endTime: '',
      remark: ''
    })
    const busyKey = ref('')

    async function reload () {
      loading.value = true
      loadError.value = ''
      try {
        const today = new Date().toISOString().slice(0, 10)
        const to = addDaysYmd(today, 90)
        const data = await api.get(
          `/api/schedule/breaks?from=${encodeURIComponent(today)}&to=${encodeURIComponent(to)}`
        )
        breaks.value = data.breaks || []
        reschedules.value = data.reschedules || []
        affectedSessions.value = data.affectedSessions || []
      } catch (e) {
        loadError.value = e.message || 'Failed to load breaks'
      } finally {
        loading.value = false
      }
    }

    function openAddModal () {
      draft.value = emptyDraft()
      modalError.value = ''
      showAddModal.value = true
    }

    function closeAddModal () {
      if (saving.value) return
      showAddModal.value = false
      modalError.value = ''
    }

    function addDraftDate () {
      const d = String(draft.value.pickDate || '').slice(0, 10)
      if (!d) return
      if (!draft.value.dates.includes(d)) {
        draft.value.dates = [...draft.value.dates, d].sort()
      }
      draft.value.pickDate = ''
    }

    function removeDraftDate (d) {
      draft.value.dates = draft.value.dates.filter((x) => x !== d)
    }

    async function persistBreaks (nextBreaks) {
      saving.value = true
      modalError.value = ''
      try {
        await api.put('/api/schedule/breaks', { breaks: nextBreaks })
        showAddModal.value = false
        await reload()
      } catch (e) {
        modalError.value = e.message || 'Failed to save'
        throw e
      } finally {
        saving.value = false
      }
    }

    async function saveBreak () {
      modalError.value = ''
      const d = draft.value
      const entry = {
        label: d.label,
        mode: d.mode,
        startDate: d.startDate,
        endDate: d.endDate,
        dates: d.dates
      }
      if (d.mode === 'range') {
        if (!d.startDate || !d.endDate) {
          modalError.value = 'Choose a from and to date.'
          return
        }
        if (d.startDate > d.endDate) {
          modalError.value = 'From date must be on or before to date.'
          return
        }
      } else if (!d.dates.length) {
        modalError.value = 'Add at least one date.'
        return
      }
      try {
        await persistBreaks([...breaks.value, entry])
      } catch (_) {
        /* shown in modalError */
      }
    }

    async function removeBreak (id) {
      if (!confirm('Remove this break? Timetable and reminders will include those dates again.')) {
        return
      }
      try {
        await persistBreaks(breaks.value.filter((b) => b.id !== id))
      } catch (_) {
        loadError.value = modalError.value || 'Failed to remove break'
      }
    }

    function openMiss (session) {
      missAllOpen.value = false
      missTarget.value = session
      missRemark.value = 'Break / holiday'
      modalError.value = ''
    }

    function openMissAll () {
      if (!unhandledSessions.value.length) return
      missTarget.value = null
      missAllOpen.value = true
      missRemark.value = 'Break / holiday'
      modalError.value = ''
    }

    function closeMiss () {
      if (busyKey.value) return
      missTarget.value = null
      missAllOpen.value = false
      modalError.value = ''
    }

    async function markSessionMissed (s, remark) {
      await api.post('/api/lessons/missed', {
        classId: s.classId,
        lessonDate: s.originalDate,
        remark,
        startTime: s.startTime,
        endTime: s.endTime
      })
    }

    async function confirmMiss () {
      const s = missTarget.value
      if (!s) return
      const remark = String(missRemark.value || '').trim()
      if (!remark) {
        modalError.value = 'Please enter a reason.'
        return
      }
      busyKey.value = `${s.classId}|${s.originalDate}`
      modalError.value = ''
      try {
        await markSessionMissed(s, remark)
        missTarget.value = null
        await reload()
      } catch (e) {
        modalError.value = e.message || 'Failed to save missed lesson'
      } finally {
        busyKey.value = ''
      }
    }

    async function confirmMissAll () {
      const sessions = unhandledSessions.value.slice()
      if (!sessions.length) {
        missAllOpen.value = false
        return
      }
      const remark = String(missRemark.value || '').trim()
      if (!remark) {
        modalError.value = 'Please enter a reason.'
        return
      }
      busyKey.value = 'all'
      modalError.value = ''
      let failed = 0
      try {
        for (const s of sessions) {
          try {
            await markSessionMissed(s, remark)
          } catch (_) {
            failed++
          }
        }
        missAllOpen.value = false
        await reload()
        if (failed) {
          loadError.value = `${failed} of ${sessions.length} sessions failed to mark as missed.`
        }
      } catch (e) {
        modalError.value = e.message || 'Failed to mark sessions as missed'
      } finally {
        busyKey.value = ''
      }
    }

    function toTimeInput (hhmm) {
      const raw = String(hhmm || '').trim()
      const m = /^(\d{1,2}):(\d{2})/.exec(raw)
      if (!m) return ''
      return `${String(m[1]).padStart(2, '0')}:${m[2]}`
    }

    function openReschedule (session) {
      rescheduleTarget.value = session
      rescheduleForm.value = {
        newDate: '',
        startTime: toTimeInput(session.startTime) || '16:00',
        endTime: toTimeInput(session.endTime) || '18:00',
        remark: ''
      }
      modalError.value = ''
    }

    function closeReschedule () {
      if (busyKey.value) return
      rescheduleTarget.value = null
      modalError.value = ''
    }

    async function confirmReschedule () {
      const s = rescheduleTarget.value
      if (!s) return
      const f = rescheduleForm.value
      if (!f.newDate) {
        modalError.value = 'Choose the new date.'
        return
      }
      if (!f.startTime || !f.endTime) {
        modalError.value = 'Enter start and end time.'
        return
      }
      busyKey.value = `${s.classId}|${s.originalDate}`
      modalError.value = ''
      try {
        await api.post('/api/schedule/reschedule', {
          classId: s.classId,
          originalDate: s.originalDate,
          newDate: f.newDate,
          startTime: f.startTime,
          endTime: f.endTime,
          remark: f.remark
        })
        rescheduleTarget.value = null
        await reload()
      } catch (e) {
        modalError.value = e.message || 'Failed to reschedule'
      } finally {
        busyKey.value = ''
      }
    }

    onMounted(reload)

    return {
      loading,
      saving,
      loadError,
      modalError,
      breaks,
      reschedules,
      affectedSessions,
      showAddModal,
      draft,
      missTarget,
      missAllOpen,
      missRemark,
      rescheduleTarget,
      rescheduleForm,
      busyKey,
      unhandledSessions,
      formatBreakSummary,
      reload,
      openAddModal,
      closeAddModal,
      addDraftDate,
      removeDraftDate,
      saveBreak,
      removeBreak,
      openMiss,
      openMissAll,
      closeMiss,
      confirmMiss,
      confirmMissAll,
      openReschedule,
      closeReschedule,
      confirmReschedule
    }
  }
}
</script>

<style scoped>
.section-title {
  margin: 0 0 8px;
  font-size: 1.15rem;
}
.section-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.section-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
}
.muted {
  color: var(--text-muted, #64748b);
  margin: 0 0 12px;
  font-size: 0.92rem;
}
.actions-cell {
  white-space: nowrap;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  background: #e2e8f0;
  font-size: 0.8rem;
}
.badge-success {
  background: #dcfce7;
  color: #166534;
}
.badge-danger {
  background: #fee2e2;
  color: #991b1b;
}
.btn-missed {
  background: #b45309;
  color: #fff;
  border: none;
}
.btn-missed:hover:not(:disabled) {
  background: #92400e;
}
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 80;
  padding: 16px;
}
.modal-card {
  background: #fff;
  border-radius: 10px;
  padding: 20px 22px;
  width: min(480px, 100%);
  max-height: 90vh;
  overflow: auto;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.18);
}
.modal-card h3 {
  margin: 0 0 12px;
}
.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.mode-row {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
.radio-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
}
.date-add-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
.date-chips {
  list-style: none;
  padding: 0;
  margin: 0 0 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.date-chips li {
  background: #f1f5f9;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 0.9rem;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.chip-remove {
  border: none;
  background: transparent;
  cursor: pointer;
  font-size: 1.1rem;
  line-height: 1;
  color: #64748b;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
@media (max-width: 560px) {
  .form-row {
    grid-template-columns: 1fr;
  }
}
</style>
