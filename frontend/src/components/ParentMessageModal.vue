<template>
  <div
    v-if="modelValue"
    class="modal-overlay"
    @click.self="close"
  >
    <div class="modal-content parent-message-modal" @click.stop>
      <div class="parent-message-header">
        <div>
          <h2>{{ title }}</h2>
          <p class="parent-message-subtitle">
            {{ subtitle }}
          </p>
        </div>
        <button
          type="button"
          class="parent-message-close"
          @click="close"
          aria-label="Close"
        >&times;</button>
      </div>

      <template v-if="queueIndex < 0">
        <div class="parent-message-filters">
          <div
            v-if="showLevelFilters && availableLevels.length > 0"
            class="parent-message-filter-row"
          >
            <span class="parent-message-filter-label">Levels</span>
            <div class="parent-message-level-chips">
              <button
                v-for="lvl in availableLevels"
                :key="lvl"
                type="button"
                class="parent-message-level-chip"
                :class="{ active: isLevelFullySelected(lvl) }"
                @click="toggleLevel(lvl)"
              >
                {{ lvl }}
              </button>
            </div>
          </div>
          <div class="parent-message-filter-row parent-message-bulk-actions">
            <button type="button" class="btn btn-secondary btn-sm" @click="selectAll">
              Select all
            </button>
            <button type="button" class="btn btn-secondary btn-sm" @click="clearSelection">
              Clear
            </button>
            <span class="parent-message-selection-summary">
              {{ selectedIds.length }} student{{ selectedIds.length === 1 ? '' : 's' }}
              · {{ uniqueParentCount }} parent contact{{ uniqueParentCount === 1 ? '' : 's' }}
            </span>
          </div>
        </div>

        <div class="parent-message-student-list" role="list">
          <label
            v-for="s in candidates"
            :key="s.id"
            class="parent-message-student-row"
            :class="{ 'missing-contact': !studentHasWhatsappContact(s) }"
          >
            <input
              type="checkbox"
              :checked="selectedIds.includes(s.id)"
              @change="toggleStudent(s.id)"
            />
            <span class="parent-message-student-main">
              <strong>{{ s.name }}</strong>
              <span class="parent-message-student-meta">
                {{ s.level || '—' }}
                <template v-if="s.school"> · {{ s.school }}</template>
              </span>
            </span>
            <span class="parent-message-student-contact">
              <template v-if="studentHasWhatsappContact(s)">
                {{ s.parent_contact || s.parentContact }}
              </template>
              <template v-else>
                <span class="parent-message-no-contact">No contact</span>
              </template>
            </span>
          </label>
          <p v-if="candidates.length === 0" class="parent-message-empty">
            No students to message.
          </p>
        </div>

        <div class="form-group parent-message-compose">
          <label for="parent-message-text">Message</label>
          <textarea
            id="parent-message-text"
            v-model="messageText"
            rows="6"
            placeholder="Hi {parent_name},&#10;&#10;Regarding {student_name}…"
          ></textarea>
          <p class="parent-message-hint">
            Placeholders:
            <code>{parent_name}</code>,
            <code>{student_name}</code>
            (siblings sharing a contact are combined into one chat).
          </p>
        </div>

        <div class="parent-message-actions">
          <button
            type="button"
            class="btn btn-whatsapp"
            :disabled="!canStartSend"
            :title="sendDisabledReason"
            @click="startSend"
          >
            Send via WhatsApp ({{ uniqueParentCount }})
          </button>
          <button type="button" class="btn btn-secondary" @click="close">
            Cancel
          </button>
        </div>
      </template>

      <template v-else>
        <div class="parent-message-queue">
          <p class="parent-message-queue-progress">
            Opened
            <strong>{{ queueIndex + 1 }}</strong>
            of
            <strong>{{ queue.length }}</strong>
            private chats
          </p>
          <div class="parent-message-queue-card">
            <p class="parent-message-queue-parent">
              {{ queue[queueIndex]?.parentName || 'Parent' }}
            </p>
            <p class="parent-message-queue-students">
              {{ queue[queueIndex]?.studentNames }}
            </p>
            <p class="parent-message-queue-phone">
              {{ queue[queueIndex]?.displayContact }}
            </p>
            <pre class="parent-message-queue-preview">{{ queue[queueIndex]?.message }}</pre>
          </div>
          <p class="parent-message-hint">
            WhatsApp opens one private chat at a time. Send the message, then continue to the next parent.
          </p>
          <div class="parent-message-actions">
            <button
              v-if="queueIndex < queue.length - 1"
              type="button"
              class="btn btn-whatsapp"
              @click="advanceQueue"
            >
              Next parent
            </button>
            <button
              v-else
              type="button"
              class="btn btn-primary"
              @click="close"
            >
              Done
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              @click="reopenCurrent"
            >
              Re-open this chat
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              @click="backToEditor"
            >
              Back to editor
            </button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script>
import { computed, ref, watch } from 'vue'
import { STUDENT_LEVELS } from '../constants/studentOptions'
import {
  DEFAULT_PARENT_MESSAGE,
  buildParentWhatsappQueue,
  openWhatsappChat,
  studentHasWhatsappContact,
  normalizeWhatsappPhone
} from '../utils/whatsapp'

export default {
  name: 'ParentMessageModal',
  props: {
    modelValue: {
      type: Boolean,
      default: false
    },
    students: {
      type: Array,
      default: () => []
    },
    /** When true, all candidates are selected on open. */
    preselectAll: {
      type: Boolean,
      default: false
    },
    /** Explicit ids to select on open (ignored when preselectAll is true). */
    initialSelectedIds: {
      type: Array,
      default: () => []
    },
    title: {
      type: String,
      default: 'Message Parents via WhatsApp'
    },
    subtitle: {
      type: String,
      default:
        'Select students, write a message, then open a private chat for each parent.'
    },
    showLevelFilters: {
      type: Boolean,
      default: true
    },
    defaultMessage: {
      type: String,
      default: DEFAULT_PARENT_MESSAGE
    }
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const messageText = ref(props.defaultMessage)
    const selectedIds = ref([])
    const queue = ref([])
    const queueIndex = ref(-1)

    const candidates = computed(() =>
      (props.students || []).filter((s) => s && s.id)
    )

    const availableLevels = computed(() => {
      const present = new Set(
        candidates.value
          .map((s) => String(s.level || '').trim())
          .filter(Boolean)
      )
      return STUDENT_LEVELS.filter((lvl) => present.has(lvl))
    })

    const selectedStudents = computed(() => {
      const idSet = new Set(selectedIds.value)
      return candidates.value.filter((s) => idSet.has(s.id))
    })

    const uniqueParentCount = computed(() => {
      const phones = new Set()
      for (const s of selectedStudents.value) {
        const phone = normalizeWhatsappPhone(s.parent_contact || s.parentContact)
        if (phone) phones.add(phone)
      }
      return phones.size
    })

    const canStartSend = computed(
      () =>
        uniqueParentCount.value > 0 &&
        String(messageText.value || '').trim().length > 0
    )

    const sendDisabledReason = computed(() => {
      if (!String(messageText.value || '').trim()) {
        return 'Write a message first.'
      }
      if (selectedIds.value.length === 0) {
        return 'Select at least one student.'
      }
      if (uniqueParentCount.value === 0) {
        return 'Selected students need a parent contact number.'
      }
      return 'Open private WhatsApp chats for the selected parents'
    })

    const resetEditorState = () => {
      messageText.value = props.defaultMessage || DEFAULT_PARENT_MESSAGE
      queue.value = []
      queueIndex.value = -1
      if (props.preselectAll) {
        selectedIds.value = candidates.value.map((s) => s.id)
      } else if (props.initialSelectedIds?.length) {
        const allowed = new Set(candidates.value.map((s) => s.id))
        selectedIds.value = props.initialSelectedIds.filter((id) => allowed.has(id))
      } else {
        selectedIds.value = []
      }
    }

    watch(
      () => props.modelValue,
      (open) => {
        if (open) resetEditorState()
      }
    )

    const toggleStudent = (id) => {
      const ids = selectedIds.value
      selectedIds.value = ids.includes(id)
        ? ids.filter((x) => x !== id)
        : [...ids, id]
    }

    const selectAll = () => {
      selectedIds.value = candidates.value.map((s) => s.id)
    }

    const clearSelection = () => {
      selectedIds.value = []
    }

    const studentsInLevel = (level) =>
      candidates.value.filter((s) => String(s.level || '').trim() === level)

    const isLevelFullySelected = (level) => {
      const group = studentsInLevel(level)
      if (!group.length) return false
      const idSet = new Set(selectedIds.value)
      return group.every((s) => idSet.has(s.id))
    }

    const toggleLevel = (level) => {
      const group = studentsInLevel(level)
      if (!group.length) return
      const groupIds = group.map((s) => s.id)
      if (isLevelFullySelected(level)) {
        const remove = new Set(groupIds)
        selectedIds.value = selectedIds.value.filter((id) => !remove.has(id))
      } else {
        const next = new Set(selectedIds.value)
        groupIds.forEach((id) => next.add(id))
        selectedIds.value = [...next]
      }
    }

    const close = () => {
      queue.value = []
      queueIndex.value = -1
      emit('update:modelValue', false)
    }

    const backToEditor = () => {
      queue.value = []
      queueIndex.value = -1
    }

    const startSend = () => {
      const built = buildParentWhatsappQueue(
        selectedStudents.value,
        messageText.value
      )
      if (!built.length) {
        alert('No selected students have a parent contact number.')
        return
      }
      if (!String(messageText.value || '').trim()) {
        alert('Please write a message first.')
        return
      }
      const skipped = selectedStudents.value.filter(
        (s) => !studentHasWhatsappContact(s)
      ).length
      if (skipped > 0) {
        const proceed = window.confirm(
          `${skipped} selected student${skipped === 1 ? '' : 's'} have no contact and will be skipped. Continue with ${built.length} parent chat${built.length === 1 ? '' : 's'}?`
        )
        if (!proceed) return
      }
      queue.value = built
      queueIndex.value = 0
      openWhatsappChat(built[0].phone, built[0].message)
    }

    const advanceQueue = () => {
      const next = queueIndex.value + 1
      if (next >= queue.value.length) return
      queueIndex.value = next
      const item = queue.value[next]
      openWhatsappChat(item.phone, item.message)
    }

    const reopenCurrent = () => {
      const item = queue.value[queueIndex.value]
      if (item) openWhatsappChat(item.phone, item.message)
    }

    return {
      messageText,
      selectedIds,
      queue,
      queueIndex,
      candidates,
      availableLevels,
      uniqueParentCount,
      canStartSend,
      sendDisabledReason,
      studentHasWhatsappContact,
      toggleStudent,
      selectAll,
      clearSelection,
      isLevelFullySelected,
      toggleLevel,
      close,
      backToEditor,
      startSend,
      advanceQueue,
      reopenCurrent
    }
  }
}
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
}

.parent-message-modal {
  background: white;
  border-radius: 12px;
  padding: 24px;
  width: min(720px, 95vw);
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 40px rgba(15, 23, 42, 0.18);
}

.parent-message-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 16px;
}

.parent-message-header h2 {
  margin: 0 0 4px;
  font-size: 1.25rem;
}

.parent-message-subtitle {
  margin: 0;
  font-size: 0.875rem;
  color: var(--color-text-muted, #64748b);
}

.parent-message-close {
  appearance: none;
  border: none;
  background: transparent;
  font-size: 1.5rem;
  line-height: 1;
  cursor: pointer;
  color: #64748b;
  padding: 0 4px;
}

.parent-message-filters {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 14px;
}

.parent-message-filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.parent-message-filter-label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-text-muted, #64748b);
  min-width: 52px;
}

.parent-message-level-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.parent-message-level-chip {
  appearance: none;
  border: 1px solid var(--color-border, #e2e8f0);
  background: var(--color-surface, #ffffff);
  color: var(--color-text, #1e293b);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 0.8125rem;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.parent-message-level-chip:hover {
  border-color: #1fae52;
}

.parent-message-level-chip.active {
  background: #25D366;
  border-color: #1fae52;
  color: #ffffff;
  font-weight: 600;
}

.parent-message-bulk-actions {
  gap: 8px;
}

.parent-message-selection-summary {
  font-size: 0.8125rem;
  color: var(--color-text-muted, #64748b);
  margin-left: auto;
}

.parent-message-student-list {
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  margin-bottom: 14px;
}

.parent-message-student-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 10px;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-border, #e2e8f0);
  cursor: pointer;
  margin: 0;
}

.parent-message-student-row:last-child {
  border-bottom: none;
}

.parent-message-student-row:hover {
  background: #f8fafc;
}

.parent-message-student-row.missing-contact {
  opacity: 0.72;
}

.parent-message-student-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.parent-message-student-meta {
  font-size: 0.8125rem;
  color: var(--color-text-muted, #64748b);
}

.parent-message-student-contact {
  font-size: 0.8125rem;
  color: var(--color-text, #1e293b);
  text-align: right;
  white-space: nowrap;
}

.parent-message-no-contact {
  color: #b45309;
  font-weight: 600;
}

.parent-message-empty {
  padding: 16px;
  margin: 0;
  color: var(--color-text-muted, #64748b);
  font-size: 0.875rem;
}

.parent-message-compose textarea {
  width: 100%;
  resize: vertical;
  min-height: 120px;
  font-family: inherit;
}

.parent-message-hint {
  margin: 8px 0 0;
  font-size: 0.8125rem;
  color: var(--color-text-muted, #64748b);
  line-height: 1.4;
}

.parent-message-hint code {
  font-size: 0.75rem;
  background: #f1f5f9;
  padding: 1px 5px;
  border-radius: 4px;
}

.parent-message-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}

.btn-whatsapp {
  background-color: #25D366;
  color: #ffffff;
  border: 1px solid #1fae52;
  padding: 8px 14px;
  border-radius: 8px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
}

.btn-whatsapp:hover:not(:disabled) {
  background-color: #1fae52;
  border-color: #168a40;
}

.btn-whatsapp:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.parent-message-queue-progress {
  margin: 0 0 12px;
  font-size: 0.9375rem;
}

.parent-message-queue-card {
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 10px;
  padding: 14px;
  background: #f8fafc;
  margin-bottom: 12px;
}

.parent-message-queue-parent {
  margin: 0;
  font-weight: 700;
  font-size: 1rem;
}

.parent-message-queue-students,
.parent-message-queue-phone {
  margin: 4px 0 0;
  font-size: 0.875rem;
  color: var(--color-text-muted, #64748b);
}

.parent-message-queue-preview {
  margin: 12px 0 0;
  padding: 12px;
  background: #ffffff;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.45;
}

@media (max-width: 640px) {
  .parent-message-modal {
    width: 100%;
    max-width: 100%;
    padding: 18px;
    border-radius: 0;
    max-height: 100vh;
  }

  .parent-message-student-row {
    grid-template-columns: auto 1fr;
  }

  .parent-message-student-contact {
    grid-column: 2;
    text-align: left;
    white-space: normal;
  }

  .parent-message-selection-summary {
    margin-left: 0;
    width: 100%;
  }

  .parent-message-actions .btn {
    flex: 1 1 calc(50% - 4px);
  }
}
</style>
