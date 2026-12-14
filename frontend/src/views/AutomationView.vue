<template>
  <div>
    <Navbar />
    <div class="container automation-page">
      <header class="page-header page-header-actions">
        <div>
          <h1>Automation</h1>
          <p>
            Pre-lesson reminders and post-lesson announcements via the student
            Telegram bot (copy into WhatsApp groups).
          </p>
        </div>
        <button
          type="button"
          class="btn btn-secondary"
          :disabled="testSending || !botConfigured"
          :title="botConfigured ? 'Send a test pair to the announcement bot' : 'Configure TELEGRAM_LESSON_REMINDER_* env vars first'"
          @click="sendTest"
        >
          {{ testSending ? 'Sending…' : 'Send Test Notification' }}
        </button>
      </header>

      <div v-if="loading" class="loading">Loading automation settings…</div>

      <template v-else>
        <div
          v-if="!botConfigured"
          class="card automation-banner automation-banner--warn"
          role="status"
        >
          <strong>Announcement bot not fully configured.</strong>
          Set <code>TELEGRAM_LESSON_REMINDER_BOT_TOKEN</code> and
          <code>TELEGRAM_LESSON_REMINDER_CHAT_ID</code> on the backend.
          The existing teacher bot (<code>TELEGRAM_BOT_TOKEN</code>) is unchanged.
        </div>

        <div class="card automation-card">
          <h2>Global settings</h2>
          <p class="automation-help">
            Pre-lesson defaults to 8:00am SGT the day before (homework from the
            latest completed lesson + tomorrow’s day/time). Post-lesson sends to
            your announcement Telegram chat right after a successful lesson
            submission. Telegram delivery does not mean WhatsApp was updated.
          </p>

          <div class="automation-toggles">
            <label class="automation-toggle">
              <input type="checkbox" v-model="form.preLessonEnabled" />
              <span>Enable pre-lesson reminders</span>
            </label>
            <label class="automation-toggle">
              <input type="checkbox" v-model="form.postLessonEnabled" />
              <span>Enable post-lesson announcements</span>
            </label>
            <label class="automation-toggle">
              <input type="checkbox" v-model="form.dryRun" />
              <span>Dry-run mode (generate history, do not send Telegram)</span>
            </label>
          </div>

          <div class="automation-grid">
            <div class="form-group">
              <label for="pre-days">Days before lesson</label>
              <input
                id="pre-days"
                v-model.number="form.preLessonDaysBefore"
                type="number"
                min="0"
                max="14"
              />
            </div>
            <div class="form-group">
              <label for="pre-time">Reminder send time</label>
              <input
                id="pre-time"
                v-model="form.preLessonSendTime"
                type="time"
              />
            </div>
            <div class="form-group">
              <label for="post-delay">Post-lesson delay (minutes)</label>
              <input
                id="post-delay"
                v-model.number="form.postLessonDelayMinutes"
                type="number"
                min="0"
                max="1440"
              />
            </div>
            <div class="form-group">
              <label for="tz">Timezone</label>
              <input id="tz" v-model="form.timezone" type="text" />
            </div>
          </div>

          <div class="form-group">
            <label for="pre-tpl">Pre-lesson template</label>
            <textarea id="pre-tpl" v-model="form.preLessonTemplate" rows="8"></textarea>
            <p class="form-hint">
              Placeholders:
              <code>{subject}</code>,
              <code>{lesson_day}</code>,
              <code>{class_time}</code>,
              <code>{class_timing}</code>,
              <code>{previous_homework}</code>,
              <code>{class_name}</code>,
              <code>{lesson_date}</code>
            </p>
          </div>

          <div class="form-group">
            <label for="post-tpl">Post-lesson template</label>
            <textarea id="post-tpl" v-model="form.postLessonTemplate" rows="10"></textarea>
            <p class="form-hint">
              Placeholders:
              <code>{topics_covered}</code>,
              <code>{current_homework}</code>,
              <code>{next_lesson_date}</code>,
              <code>{next_lesson_timing}</code>
            </p>
          </div>

          <div v-if="saveError" class="error">{{ saveError }}</div>
          <div v-if="saveOk" class="automation-ok">Settings saved.</div>

          <div class="automation-actions">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="saving"
              @click="saveSettings"
            >
              {{ saving ? 'Saving…' : 'Save settings' }}
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              :disabled="runningPre"
              @click="runPreDry"
            >
              {{ runningPre ? 'Running…' : 'Dry-run pre-lesson tick' }}
            </button>
          </div>
        </div>

        <div class="card automation-card">
          <div class="automation-history-header">
            <h2>Messaging history</h2>
            <button type="button" class="btn btn-secondary btn-sm" @click="loadHistory">
              Refresh
            </button>
          </div>
          <p class="automation-help">
            Preview, copy the student message, regenerate, or resend. Telegram
            success only means the admin inbox received the pair — not that
            WhatsApp was updated.
          </p>

          <div v-if="historyLoading" class="loading">Loading history…</div>
          <div v-else-if="history.length === 0" class="automation-empty">
            No automated messages yet.
          </div>
          <div v-else class="automation-history-list">
            <article
              v-for="row in history"
              :key="row.id"
              class="automation-history-item"
            >
              <div class="automation-history-meta">
                <strong>{{ formatType(row.messageType) }}</strong>
                <span :class="statusClass(row.status)">{{ row.status || '—' }}</span>
                <span class="muted">{{ row.className || '—' }}</span>
                <span class="muted">{{ row.lessonDate || '—' }}</span>
                <span class="muted">{{ row.whatsappGroupName || '—' }}</span>
              </div>
              <div class="automation-history-actions">
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  @click="togglePreview(row.id)"
                >
                  {{ expandedId === row.id ? 'Hide' : 'Preview' }}
                </button>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  @click="copyStudent(row)"
                >
                  Copy student message
                </button>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  :disabled="resendingId === row.id"
                  @click="resend(row, true)"
                >
                  Regenerate (dry-run)
                </button>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="resendingId === row.id"
                  @click="resend(row, false)"
                >
                  Resend to Telegram
                </button>
              </div>
              <div v-if="expandedId === row.id" class="automation-preview">
                <h3>Admin context</h3>
                <pre>{{ row.adminMessage }}</pre>
                <h3>Student-facing</h3>
                <pre>{{ row.studentMessage }}</pre>
                <p v-if="row.errorDetails" class="error">
                  Errors: {{ formatErrors(row.errorDetails) }}
                </p>
                <p class="muted">
                  Telegram IDs —
                  admin: {{ row.telegram?.admin?.messageId || '—' }},
                  student: {{ row.telegram?.student?.messageId || '—' }}
                </p>
              </div>
            </article>
          </div>
        </div>

        <div class="card automation-card">
          <h2>Class overrides</h2>
          <p class="automation-help">
            Per-class enable/disable is edited on each class (Edit Class → Automation).
            Inherit uses the global toggles above.
          </p>
          <div v-if="classesLoading" class="loading">Loading classes…</div>
          <div v-else class="table-wrapper">
            <table class="table">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>WhatsApp group</th>
                  <th>Pre-lesson</th>
                  <th>Post-lesson</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="cls in activeClasses" :key="cls.id">
                  <td>{{ cls.name }}</td>
                  <td>{{ whatsappName(cls) }}</td>
                  <td>{{ overrideLabel(cls, 'pre') }}</td>
                  <td>{{ overrideLabel(cls, 'post') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script>
import { computed, onMounted, ref } from 'vue'
import Navbar from '../components/Navbar.vue'
import { api } from '../api'
import { useAdminData } from '../composables/useAdminData'

const EMPTY_FORM = {
  preLessonEnabled: false,
  postLessonEnabled: false,
  dryRun: false,
  preLessonDaysBefore: 1,
  preLessonSendTime: '08:00',
  postLessonDelayMinutes: 0,
  timezone: 'Asia/Singapore',
  preLessonTemplate: '',
  postLessonTemplate: ''
}

export default {
  name: 'AutomationView',
  components: { Navbar },
  setup () {
    const { classes, loadAdminData, hasLoadedKeys } = useAdminData()
    const loading = ref(true)
    const saving = ref(false)
    const saveError = ref('')
    const saveOk = ref(false)
    const botConfigured = ref(false)
    const form = ref({ ...EMPTY_FORM })
    const history = ref([])
    const historyLoading = ref(false)
    const expandedId = ref('')
    const resendingId = ref('')
    const testSending = ref(false)
    const runningPre = ref(false)
    const classesLoading = computed(() => !hasLoadedKeys(['classes']))

    const activeClasses = computed(() =>
      [...(classes.value || [])]
        .filter((c) => c && c.active !== false)
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
    )

    const whatsappName = (cls) =>
      cls?.whatsapp_group_name || cls?.whatsappGroupName || cls?.name || '—'

    const overrideLabel = (cls, which) => {
      const o = cls?.automation_overrides || cls?.automationOverrides || {}
      const v =
        which === 'pre'
          ? o.preLessonEnabled ?? o.pre_lesson_enabled
          : o.postLessonEnabled ?? o.post_lesson_enabled
      if (v === true) return 'On'
      if (v === false) return 'Off'
      return 'Inherit'
    }

    const formatType = (t) => {
      if (t === 'pre_lesson') return 'Pre-lesson'
      if (t === 'post_lesson') return 'Post-lesson'
      if (t === 'test') return 'Test'
      return t || '—'
    }

    const statusClass = (status) => {
      const s = String(status || '')
      if (s === 'sent') return 'badge badge-success'
      if (s === 'dry_run') return 'badge'
      if (s === 'partial') return 'badge badge-warning'
      if (s === 'failed') return 'badge badge-danger'
      return 'badge'
    }

    const formatErrors = (err) => {
      if (!err) return ''
      if (typeof err === 'string') return err
      return [err.admin, err.student].filter(Boolean).join(' | ')
    }

    const loadSettings = async () => {
      loading.value = true
      saveError.value = ''
      try {
        const data = await api.get('/api/automation/settings')
        botConfigured.value = Boolean(data.botConfigured)
        form.value = {
          ...EMPTY_FORM,
          ...(data.settings || {})
        }
        // Normalize time input (HH:MM)
        if (form.value.preLessonSendTime && form.value.preLessonSendTime.length === 4) {
          form.value.preLessonSendTime = `0${form.value.preLessonSendTime}`
        }
      } catch (e) {
        saveError.value = e.message || 'Failed to load settings'
      } finally {
        loading.value = false
      }
    }

    const loadHistory = async () => {
      historyLoading.value = true
      try {
        history.value = await api.get('/api/automation/history?limit=80')
      } catch (e) {
        console.error(e)
        history.value = []
      } finally {
        historyLoading.value = false
      }
    }

    const saveSettings = async () => {
      saving.value = true
      saveError.value = ''
      saveOk.value = false
      try {
        const payload = { ...form.value }
        await api.put('/api/automation/settings', payload)
        saveOk.value = true
        await loadSettings()
      } catch (e) {
        saveError.value = e.message || 'Save failed'
      } finally {
        saving.value = false
      }
    }

    const sendTest = async () => {
      testSending.value = true
      try {
        const r = await api.post('/api/automation/test-notification', {})
        window.alert(
          r.ok
            ? `Test sent (${r.status}). Check the announcement Telegram chat for two messages.`
            : `Test finished with status: ${r.status}. Check backend env and chat ID.`
        )
        await loadHistory()
      } catch (e) {
        window.alert(e.message || 'Test failed')
      } finally {
        testSending.value = false
      }
    }

    const runPreDry = async () => {
      runningPre.value = true
      try {
        const r = await api.post('/api/automation/run-pre-lesson', {
          dryRun: true,
          force: true
        })
        window.alert(
          `Dry-run complete. sent=${r.sent ?? 0}, skipped=${r.skipped ?? 0}, errors=${r.errors ?? 0}, target=${r.targetYmd || '—'}`
        )
        await loadHistory()
      } catch (e) {
        window.alert(e.message || 'Dry-run failed')
      } finally {
        runningPre.value = false
      }
    }

    const togglePreview = (id) => {
      expandedId.value = expandedId.value === id ? '' : id
    }

    const copyStudent = async (row) => {
      const text = row?.studentMessage || ''
      try {
        await navigator.clipboard.writeText(text)
        window.alert('Student message copied.')
      } catch (_) {
        window.alert('Could not copy — expand Preview and copy manually.')
      }
    }

    const resend = async (row, dryRun) => {
      if (!dryRun) {
        const ok = window.confirm(
          'Resend this announcement pair to the Telegram announcement bot? This does not post to WhatsApp.'
        )
        if (!ok) return
      }
      resendingId.value = row.id
      try {
        await api.post(`/api/automation/history/${row.id}/resend`, { dryRun })
        await loadHistory()
      } catch (e) {
        window.alert(e.message || 'Resend failed')
      } finally {
        resendingId.value = ''
      }
    }

    onMounted(async () => {
      await Promise.all([
        loadSettings(),
        loadHistory(),
        loadAdminData({ needs: ['classes'] })
      ])
    })

    return {
      loading,
      saving,
      saveError,
      saveOk,
      botConfigured,
      form,
      history,
      historyLoading,
      expandedId,
      resendingId,
      testSending,
      runningPre,
      classesLoading,
      activeClasses,
      whatsappName,
      overrideLabel,
      formatType,
      statusClass,
      formatErrors,
      saveSettings,
      sendTest,
      runPreDry,
      loadHistory,
      togglePreview,
      copyStudent,
      resend
    }
  }
}
</script>

<style scoped>
.automation-page {
  padding-bottom: 48px;
}

.automation-card {
  margin-bottom: 20px;
}

.automation-card h2 {
  margin: 0 0 8px;
  font-size: 1.15rem;
}

.automation-help {
  margin: 0 0 16px;
  color: var(--color-text-muted, #64748b);
  font-size: 0.9rem;
  line-height: 1.45;
}

.automation-banner {
  margin-bottom: 16px;
  padding: 14px 16px;
  line-height: 1.45;
}

.automation-banner--warn {
  background: #fff7ed;
  border: 1px solid #fdba74;
  color: #9a3412;
}

.automation-toggles {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 16px;
}

.automation-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-weight: 500;
  cursor: pointer;
}

.automation-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-bottom: 12px;
}

.automation-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.automation-ok {
  color: #166534;
  font-size: 0.9rem;
  margin-top: 8px;
}

.automation-history-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.automation-empty {
  color: var(--color-text-muted, #64748b);
}

.automation-history-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.automation-history-item {
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 10px;
  padding: 12px 14px;
  background: #f8fafc;
}

.automation-history-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  margin-bottom: 10px;
}

.automation-history-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.automation-preview {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--color-border, #e2e8f0);
}

.automation-preview h3 {
  margin: 0 0 6px;
  font-size: 0.875rem;
}

.automation-preview pre {
  margin: 0 0 12px;
  padding: 10px 12px;
  background: #fff;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.45;
}

.muted {
  color: var(--color-text-muted, #64748b);
  font-size: 0.85rem;
}

.badge-warning {
  background: #ffedd5;
  color: #9a3412;
}

@media (max-width: 640px) {
  .automation-history-actions .btn {
    flex: 1 1 calc(50% - 4px);
  }
}
</style>
