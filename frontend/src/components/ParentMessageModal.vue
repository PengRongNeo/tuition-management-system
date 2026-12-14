<template>
  <div
    v-if="modelValue"
    class="modal-overlay"
    @click.self="close"
  >
    <div class="modal-content parent-message-modal" @click.stop>
      <div class="parent-message-header">
        <div>
          <h2>{{ headerTitle }}</h2>
          <p class="parent-message-subtitle">
            {{ headerSubtitle }}
          </p>
        </div>
        <button
          type="button"
          class="parent-message-close"
          @click="close"
          aria-label="Close"
        >&times;</button>
      </div>

      <div
        v-if="queueIndex < 0 && groupPhase === 'compose'"
        class="parent-message-tabs"
        role="tablist"
        aria-label="WhatsApp messaging mode"
      >
        <button
          type="button"
          role="tab"
          class="parent-message-tab"
          :class="{ active: activeTab === 'parents' }"
          :aria-selected="activeTab === 'parents'"
          @click="activeTab = 'parents'"
        >
          Individual Parents
        </button>
        <button
          type="button"
          role="tab"
          class="parent-message-tab"
          :class="{ active: activeTab === 'groups' }"
          :aria-selected="activeTab === 'groups'"
          @click="activeTab = 'groups'"
        >
          Student Groups
        </button>
      </div>

      <!-- ===== Individual Parents: composer ===== -->
      <template v-if="activeTab === 'parents' && queueIndex < 0">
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
            <label class="parent-message-enrolled-toggle">
              <input
                type="checkbox"
                v-model="onlyEnrolledStudents"
              />
              <span>Only with classes enrolled</span>
            </label>
            <span class="parent-message-selection-summary">
              {{ selectedIds.length }} student{{ selectedIds.length === 1 ? '' : 's' }}
              · {{ uniqueParentCount }} parent contact{{ uniqueParentCount === 1 ? '' : 's' }}
            </span>
          </div>
        </div>

        <div class="parent-message-student-list" role="list">
          <label
            v-for="s in visibleCandidates"
            :key="s.id"
            class="parent-message-student-row"
            :class="{
              'missing-contact': !studentHasWhatsappContact(s),
              'schedule-issue': isWarningStudent(s.id)
            }"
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
                <template v-if="!studentHasEnrolledClasses(s)">
                  · <span class="parent-message-no-enrolment">No classes</span>
                </template>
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
          <p v-if="visibleCandidates.length === 0" class="parent-message-empty">
            <template v-if="onlyEnrolledStudents && allCandidates.length > 0">
              No students with classes enrolled.
              Turn off “Only with classes enrolled” to see everyone.
            </template>
            <template v-else>
              No students to message.
            </template>
          </p>
        </div>

        <div
          v-if="composerWarnings.length > 0"
          class="parent-message-schedule-warning"
          role="alert"
        >
          <p class="parent-message-schedule-warning-title">
            Review before sending
          </p>
          <ul>
            <li v-for="item in composerWarnings" :key="item.id">
              {{ item.name }}
              <span class="parent-message-warning-reason">
                — {{ item.reason }}
              </span>
            </li>
          </ul>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            @click="deselectWarningStudents"
          >
            Deselect flagged students
          </button>
        </div>

        <div class="form-group parent-message-template">
          <label for="parent-message-template">Message template</label>
          <select
            id="parent-message-template"
            v-model="selectedTemplateId"
            @change="applySelectedTemplate"
          >
            <option
              v-for="tpl in templates"
              :key="tpl.id"
              :value="tpl.id"
            >
              {{ tpl.label }}
            </option>
          </select>
        </div>

        <div class="form-group parent-message-compose">
          <label for="parent-message-text">Message</label>
          <textarea
            id="parent-message-text"
            ref="messageTextarea"
            v-model="messageText"
            rows="8"
            placeholder="Hi {parent_name},&#10;&#10;Regarding {student_name}…"
          ></textarea>
          <div class="parent-message-placeholders">
            <span class="parent-message-placeholders-label">Insert placeholder:</span>
            <button
              v-for="ph in placeholders"
              :key="ph.token"
              type="button"
              class="parent-message-placeholder-btn"
              :title="ph.label"
              @click="insertPlaceholder(ph.token)"
            >
              {{ ph.token }}
            </button>
          </div>
          <p class="parent-message-hint">
            Placeholders:
            <code>{parent_name}</code>,
            <code>{student_name}</code>,
            <code>{student_level}</code>,
            <code>{hourly_rate}</code>,
            <code>{student_schedule}</code>.
            Siblings sharing a contact are combined into one chat.
          </p>
        </div>

        <div class="parent-message-preview-controls">
          <label for="parent-message-preview-target">Preview recipient</label>
          <div class="parent-message-preview-row">
            <select
              id="parent-message-preview-target"
              v-model="previewPhone"
              :disabled="previewOptions.length === 0"
            >
              <option disabled value="">
                {{ previewOptions.length ? 'Select a parent…' : 'Select students with contacts first' }}
              </option>
              <option
                v-for="opt in previewOptions"
                :key="opt.phone"
                :value="opt.phone"
              >
                {{ opt.label }}
              </option>
            </select>
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              :disabled="!previewPhone"
              @click="showPreview = !showPreview"
            >
              {{ showPreview ? 'Hide preview' : 'Preview message' }}
            </button>
          </div>
          <pre
            v-if="showPreview && previewMessage"
            class="parent-message-preview-box"
          >{{ previewMessage }}</pre>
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

      <!-- ===== Individual Parents: send queue ===== -->
      <template v-else-if="activeTab === 'parents' && queueIndex >= 0">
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
          <p
            v-if="clipboardNote"
            class="parent-message-clipboard-note"
          >
            {{ clipboardNote }}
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

      <!-- ===== Student Groups: composer ===== -->
      <template v-else-if="activeTab === 'groups' && groupPhase === 'compose'">
        <div class="parent-message-filters">
          <div class="parent-message-filter-row parent-message-group-filters">
            <label class="parent-message-filter-field">
              <span class="parent-message-filter-label">Level</span>
              <select v-model="groupFilterLevel">
                <option value="">All levels</option>
                <option
                  v-for="lvl in groupFilterLevelOptions"
                  :key="lvl"
                  :value="lvl"
                >
                  {{ lvl }}
                </option>
              </select>
            </label>
            <label class="parent-message-filter-field">
              <span class="parent-message-filter-label">Subject</span>
              <select v-model="groupFilterSubject">
                <option value="">All subjects</option>
                <option
                  v-for="sub in groupFilterSubjectOptions"
                  :key="sub"
                  :value="sub"
                >
                  {{ sub }}
                </option>
              </select>
            </label>
            <label class="parent-message-filter-field">
              <span class="parent-message-filter-label">Teacher</span>
              <select v-model="groupFilterTeacher">
                <option value="">All teachers</option>
                <option
                  v-for="t in groupFilterTeacherOptions"
                  :key="t"
                  :value="t"
                >
                  {{ t }}
                </option>
              </select>
            </label>
          </div>
          <div class="parent-message-filter-row parent-message-bulk-actions">
            <button type="button" class="btn btn-secondary btn-sm" @click="selectAllGroups">
              Select all
            </button>
            <button type="button" class="btn btn-secondary btn-sm" @click="clearGroupSelection">
              Deselect all
            </button>
            <label class="parent-message-enrolled-toggle">
              <input type="checkbox" v-model="onlyClassesWithInvite" />
              <span>Only with invite link</span>
            </label>
            <span class="parent-message-selection-summary">
              {{ selectedClassIds.length }} class{{ selectedClassIds.length === 1 ? '' : 'es' }}
              · {{ selectedGroupPreviewCount }} group{{ selectedGroupPreviewCount === 1 ? '' : 's' }}
            </span>
          </div>
        </div>

        <div class="parent-message-student-list" role="list">
          <label
            v-for="cls in visibleGroupClasses"
            :key="cls.id"
            class="parent-message-student-row"
            :class="{
              'missing-contact': !classHasWhatsappGroupInvite(cls)
            }"
          >
            <input
              type="checkbox"
              :checked="selectedClassIds.includes(cls.id)"
              @change="toggleClass(cls.id)"
            />
            <span class="parent-message-student-main">
              <strong>{{ cls.name || 'Untitled class' }}</strong>
              <span class="parent-message-student-meta">
                {{ cls.level || '—' }}
                <template v-if="cls.subject"> · {{ cls.subject }}</template>
                <template v-if="cls.teacherName || cls.teacher_name">
                  · {{ cls.teacherName || cls.teacher_name }}
                </template>
                <template v-if="formatClassTiming(cls)">
                  · {{ formatClassTiming(cls) }}
                </template>
              </span>
            </span>
            <span class="parent-message-student-contact">
              <template v-if="classHasWhatsappGroupInvite(cls)">
                {{ getClassWhatsappGroupName(cls) }}
              </template>
              <template v-else>
                <span class="parent-message-no-contact">No invite link</span>
              </template>
            </span>
          </label>
          <p v-if="visibleGroupClasses.length === 0" class="parent-message-empty">
            <template v-if="onlyClassesWithInvite && groupClassCandidates.length > 0">
              No classes with a WhatsApp invite link match these filters.
              Add links under Edit Class, or turn off “Only with invite link”.
            </template>
            <template v-else>
              No classes match these filters.
            </template>
          </p>
        </div>

        <div
          v-if="groupComposerWarnings.length > 0"
          class="parent-message-schedule-warning"
          role="alert"
        >
          <p class="parent-message-schedule-warning-title">
            Review before preparing
          </p>
          <ul>
            <li v-for="item in groupComposerWarnings" :key="item.id">
              {{ item.name }}
              <span class="parent-message-warning-reason">
                — {{ item.reason }}
              </span>
            </li>
          </ul>
        </div>

        <div class="form-group parent-message-template">
          <label for="group-message-template">Message template</label>
          <select
            id="group-message-template"
            v-model="groupTemplateId"
            @change="applyGroupTemplate"
          >
            <option
              v-for="tpl in groupTemplates"
              :key="tpl.id"
              :value="tpl.id"
            >
              {{ tpl.label }}
            </option>
          </select>
        </div>

        <div class="form-group parent-message-compose">
          <label for="group-message-text">Message</label>
          <textarea
            id="group-message-text"
            ref="groupMessageTextarea"
            v-model="groupMessageText"
            rows="8"
            placeholder="Hi everyone,&#10;&#10;Regarding {class_name}…"
          ></textarea>
          <div class="parent-message-placeholders">
            <span class="parent-message-placeholders-label">Insert placeholder:</span>
            <button
              v-for="ph in groupPlaceholders"
              :key="ph.token"
              type="button"
              class="parent-message-placeholder-btn"
              :title="ph.label"
              @click="insertGroupPlaceholder(ph.token)"
            >
              {{ ph.token }}
            </button>
          </div>
          <p class="parent-message-hint">
            Placeholders:
            <code>{class_name}</code>,
            <code>{level}</code>,
            <code>{subject}</code>,
            <code>{class_timing}</code>,
            <code>{next_lesson_date}</code>,
            <code>{teacher_name}</code>.
            Classes sharing the same invite code are merged into one group.
          </p>
        </div>

        <div class="parent-message-preview-controls">
          <label for="group-message-preview-target">Preview group</label>
          <div class="parent-message-preview-row">
            <select
              id="group-message-preview-target"
              v-model="groupPreviewKey"
              :disabled="groupPreviewOptions.length === 0"
            >
              <option disabled value="">
                {{
                  groupPreviewOptions.length
                    ? 'Select a group…'
                    : 'Select classes first'
                }}
              </option>
              <option
                v-for="opt in groupPreviewOptions"
                :key="opt.key"
                :value="opt.key"
              >
                {{ opt.label }}
              </option>
            </select>
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              :disabled="!groupPreviewKey"
              @click="showGroupPreview = !showGroupPreview"
            >
              {{ showGroupPreview ? 'Hide preview' : 'Preview message' }}
            </button>
          </div>
          <pre
            v-if="showGroupPreview && groupPreviewMessage"
            class="parent-message-preview-box"
          >{{ groupPreviewMessage }}</pre>
        </div>

        <div class="parent-message-actions">
          <button
            type="button"
            class="btn btn-whatsapp"
            :disabled="!canPrepareGroups"
            :title="groupPrepareDisabledReason"
            @click="prepareGroupSend"
          >
            Prepare group messages ({{ selectedGroupPreviewCount }})
          </button>
          <button type="button" class="btn btn-secondary" @click="close">
            Cancel
          </button>
        </div>
      </template>

      <!-- ===== Student Groups: send / confirm ===== -->
      <template v-else-if="activeTab === 'groups' && groupPhase === 'send'">
        <div class="parent-message-queue">
          <p class="parent-message-queue-progress">
            Marked sent
            <strong>{{ groupSentCount }}</strong>
            of
            <strong>{{ groupTargets.length }}</strong>
            groups
          </p>
          <p class="parent-message-hint group-send-hint">
            Opening an invite link does not send or mark a message.
            Use Copy / Share, paste in WhatsApp, then Mark as Sent when done.
          </p>

          <div
            v-if="canShareIdenticalToMultiple"
            class="group-multi-share"
          >
            <button
              type="button"
              class="btn btn-whatsapp"
              @click="shareIdenticalToMultiple"
            >
              Share to Multiple Groups
            </button>
            <p class="parent-message-hint">
              Opens WhatsApp with the same prefilled text so you can pick groups manually.
            </p>
          </div>

          <div
            v-for="target in groupTargets"
            :key="target.key"
            class="parent-message-queue-card group-target-card"
            :class="{ 'group-target-sent': isGroupMarkedSent(target.key) }"
          >
            <div class="group-target-header">
              <div>
                <p class="parent-message-queue-parent">
                  {{ target.groupName }}
                </p>
                <p class="parent-message-queue-students">
                  {{ target.classNames }}
                </p>
                <p
                  v-if="!target.hasInvite"
                  class="parent-message-queue-phone parent-message-no-contact"
                >
                  No invite link configured
                </p>
              </div>
              <span
                v-if="isGroupMarkedSent(target.key)"
                class="group-sent-badge"
              >
                Sent
              </span>
            </div>
            <pre class="parent-message-queue-preview">{{ target.message }}</pre>
            <div class="group-target-actions">
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                @click="copyGroupMessage(target)"
              >
                Copy Message
              </button>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                :disabled="!target.hasInvite"
                :title="
                  target.hasInvite
                    ? 'Open group invite link'
                    : 'Add an invite link in Edit Class'
                "
                @click="openGroupInvite(target)"
              >
                Open Group Invite Link
              </button>
              <button
                type="button"
                class="btn btn-whatsapp btn-sm"
                @click="shareGroupMessage(target)"
              >
                Share via WhatsApp
              </button>
              <button
                type="button"
                class="btn btn-sm"
                :class="isGroupMarkedSent(target.key) ? 'btn-secondary' : 'btn-primary'"
                @click="toggleGroupSent(target.key)"
              >
                {{ isGroupMarkedSent(target.key) ? 'Undo Sent' : 'Mark as Sent' }}
              </button>
            </div>
          </div>

          <p
            v-if="groupClipboardNote"
            class="parent-message-clipboard-note"
          >
            {{ groupClipboardNote }}
          </p>

          <div class="parent-message-actions">
            <button
              type="button"
              class="btn btn-primary"
              @click="close"
            >
              Done
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              @click="backToGroupEditor"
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
import { computed, nextTick, ref, watch } from 'vue'
import { STUDENT_LEVELS } from '../constants/studentOptions'
import {
  buildClassByIdMap,
  findScheduleWarnings,
  messageUsesStudentSchedule
} from '../utils/studentSchedule'
import {
  DEFAULT_PARENT_MESSAGE,
  PARENT_MESSAGE_PLACEHOLDERS,
  PARENT_MESSAGE_TEMPLATES,
  buildParentWhatsappQueue,
  findAnnouncementLevelWarnings,
  isGraduatedStudent,
  openWhatsappChat,
  personalizeParentMessage,
  studentHasWhatsappContact,
  normalizeWhatsappPhone
} from '../utils/whatsapp'
import {
  DEFAULT_GROUP_MESSAGE,
  GROUP_MESSAGE_PLACEHOLDERS,
  GROUP_MESSAGE_TEMPLATES,
  buildGroupWhatsappTargets,
  classHasWhatsappGroupInvite,
  compareClassesForMessaging,
  copyWhatsappText,
  formatClassTiming,
  getClassWhatsappGroupName,
  groupMessagesAreIdentical,
  openWhatsappGroupInvite,
  openWhatsappShareText,
  personalizeGroupMessage
} from '../utils/whatsappGroups'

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
    /** Active class records from the Classes page (schedule + group links). */
    classes: {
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
    /** Optional class ids to pre-select on the Student Groups tab. */
    initialSelectedClassIds: {
      type: Array,
      default: () => []
    },
    /** Initial tab: parents | groups */
    defaultTab: {
      type: String,
      default: 'parents'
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
    const activeTab = ref('parents')
    const messageText = ref(props.defaultMessage)
    const selectedIds = ref([])
    const queue = ref([])
    const queueIndex = ref(-1)
    const selectedTemplateId = ref('blank')
    const messageTextarea = ref(null)
    const previewPhone = ref('')
    const showPreview = ref(false)
    const onlyEnrolledStudents = ref(true)
    const clipboardNote = ref('')
    const templates = PARENT_MESSAGE_TEMPLATES
    const placeholders = PARENT_MESSAGE_PLACEHOLDERS

    const groupPhase = ref('compose')
    const groupMessageText = ref(DEFAULT_GROUP_MESSAGE)
    const groupTemplateId = ref('blank')
    const groupMessageTextarea = ref(null)
    const selectedClassIds = ref([])
    const groupFilterLevel = ref('')
    const groupFilterSubject = ref('')
    const groupFilterTeacher = ref('')
    const onlyClassesWithInvite = ref(false)
    const groupPreviewKey = ref('')
    const showGroupPreview = ref(false)
    const groupTargets = ref([])
    const groupSentKeys = ref([])
    const groupClipboardNote = ref('')
    const groupTemplates = GROUP_MESSAGE_TEMPLATES
    const groupPlaceholders = GROUP_MESSAGE_PLACEHOLDERS

    const classById = computed(() => buildClassByIdMap(props.classes))

    const headerTitle = computed(() => {
      if (activeTab.value === 'groups') {
        return groupPhase.value === 'send'
          ? 'Message Student Groups'
          : 'WhatsApp Student Groups'
      }
      return props.title
    })

    const headerSubtitle = computed(() => {
      if (activeTab.value === 'groups') {
        return groupPhase.value === 'send'
          ? 'Copy or share each message, open the invite link if needed, then mark as sent.'
          : 'Select classes with WhatsApp groups, compose a message, then prepare per-group actions.'
      }
      return props.subtitle
    })

    const studentHasEnrolledClasses = (student) => {
      const enrolled = student?.enrolledClasses
      return Array.isArray(enrolled) && enrolled.length > 0
    }

    const allCandidates = computed(() =>
      (props.students || []).filter((s) => s && s.id)
    )

    const visibleCandidates = computed(() => {
      if (!onlyEnrolledStudents.value) return allCandidates.value
      return allCandidates.value.filter((s) => studentHasEnrolledClasses(s))
    })

    const availableLevels = computed(() => {
      const present = new Set(
        visibleCandidates.value
          .map((s) => String(s.level || '').trim())
          .filter(Boolean)
      )
      return STUDENT_LEVELS.filter((lvl) => present.has(lvl))
    })

    const selectedStudents = computed(() => {
      const idSet = new Set(selectedIds.value)
      return visibleCandidates.value.filter((s) => idSet.has(s.id))
    })

    watch(onlyEnrolledStudents, (onlyEnrolled) => {
      if (!onlyEnrolled) return
      const allowed = new Set(visibleCandidates.value.map((s) => s.id))
      selectedIds.value = selectedIds.value.filter((id) => allowed.has(id))
    })

    const uniqueParentCount = computed(() => {
      const phones = new Set()
      for (const s of selectedStudents.value) {
        const phone = normalizeWhatsappPhone(s.parent_contact || s.parentContact)
        if (phone) phones.add(phone)
      }
      return phones.size
    })

    const selectedTemplateMeta = computed(() =>
      templates.find((t) => t.id === selectedTemplateId.value) || null
    )

    const scheduleWarnings = computed(() => {
      if (!messageUsesStudentSchedule(messageText.value)) {
        return { missing: [], incomplete: [] }
      }
      return findScheduleWarnings(selectedStudents.value, classById.value)
    })

    const announcementWarnings = computed(() => {
      const needsRateValidation =
        selectedTemplateMeta.value?.validateAnnouncementRates ||
        messageText.value.includes('{student_level}') ||
        messageText.value.includes('{hourly_rate}')
      if (!needsRateValidation) {
        return { missingOrUnsupported: [], nonStandardFees: [], graduated: [] }
      }
      return findAnnouncementLevelWarnings(selectedStudents.value)
    })

    const composerWarnings = computed(() => {
      const items = []
      const seen = new Set()
      const push = (student, reason) => {
        if (!student?.id || seen.has(`${student.id}:${reason}`)) return
        seen.add(`${student.id}:${reason}`)
        items.push({
          id: `${student.id}:${reason}`,
          studentId: student.id,
          name: student.name || 'Student',
          reason
        })
      }

      if (selectedTemplateMeta.value?.excludeGraduated) {
        for (const s of selectedStudents.value) {
          if (isGraduatedStudent(s)) {
            push(s, 'graduated — excluded from this announcement')
          }
        }
      }

      for (const s of scheduleWarnings.value.missing) {
        push(s, 'no active enrolments / schedule')
      }
      for (const s of scheduleWarnings.value.incomplete) {
        push(s, 'incomplete class day or timings')
      }
      for (const s of announcementWarnings.value.missingOrUnsupported) {
        push(s, 'missing or unsupported academic level for 2027 rates')
      }
      for (const row of announcementWarnings.value.nonStandardFees) {
        const names = row.diffs.map((d) => d.className).join(', ')
        push(
          row.student,
          `fee arrangement differs from standard group rate (${names})`
        )
      }
      return items
    })

    const warningStudentIdSet = computed(
      () => new Set(composerWarnings.value.map((w) => w.studentId))
    )

    const isWarningStudent = (id) => warningStudentIdSet.value.has(id)

    const deselectWarningStudents = () => {
      const remove = warningStudentIdSet.value
      selectedIds.value = selectedIds.value.filter((id) => !remove.has(id))
    }

    const previewOptions = computed(() => {
      const byPhone = new Map()
      for (const s of selectedStudents.value) {
        const phone = normalizeWhatsappPhone(s.parent_contact || s.parentContact)
        if (!phone) continue
        let entry = byPhone.get(phone)
        if (!entry) {
          entry = {
            phone,
            parentName: s.parent_name || s.parentName || 'Parent',
            displayContact: s.parent_contact || s.parentContact || phone,
            students: []
          }
          byPhone.set(phone, entry)
        }
        entry.students.push(s)
        const pn = s.parent_name || s.parentName
        if (pn && pn !== 'Parent') entry.parentName = pn
      }
      return [...byPhone.values()].map((entry) => {
        const names = entry.students.map((s) => s.name || 'Student').join(', ')
        return {
          phone: entry.phone,
          parentName: entry.parentName,
          students: entry.students,
          label: `${entry.parentName} · ${names} (${entry.displayContact})`
        }
      })
    })

    const previewMessage = computed(() => {
      if (!previewPhone.value) return ''
      const opt = previewOptions.value.find((o) => o.phone === previewPhone.value)
      if (!opt) return ''
      return personalizeParentMessage(messageText.value, {
        parentName: opt.parentName,
        students: opt.students,
        classById: classById.value
      })
    })

    watch(previewOptions, (opts) => {
      if (!opts.some((o) => o.phone === previewPhone.value)) {
        previewPhone.value = opts[0]?.phone || ''
      }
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

    // --- Student Groups ---
    const groupClassCandidates = computed(() =>
      [...(props.classes || []).filter((c) => c && c.id && c.active !== false)].sort(
        compareClassesForMessaging
      )
    )

    const groupFilterLevelOptions = computed(() => {
      const set = new Set(
        groupClassCandidates.value
          .map((c) => String(c.level || '').trim())
          .filter(Boolean)
      )
      return [...set].sort((a, b) => a.localeCompare(b))
    })

    const groupFilterSubjectOptions = computed(() => {
      const set = new Set(
        groupClassCandidates.value
          .map((c) => String(c.subject || '').trim())
          .filter(Boolean)
      )
      return [...set].sort((a, b) => a.localeCompare(b))
    })

    const groupFilterTeacherOptions = computed(() => {
      const set = new Set(
        groupClassCandidates.value
          .map((c) =>
            String(c.teacherName || c.teacher_name || '').trim()
          )
          .filter(Boolean)
      )
      return [...set].sort((a, b) => a.localeCompare(b))
    })

    const visibleGroupClasses = computed(() => {
      return groupClassCandidates.value.filter((cls) => {
        if (onlyClassesWithInvite.value && !classHasWhatsappGroupInvite(cls)) {
          return false
        }
        if (
          groupFilterLevel.value &&
          String(cls.level || '').trim() !== groupFilterLevel.value
        ) {
          return false
        }
        if (
          groupFilterSubject.value &&
          String(cls.subject || '').trim() !== groupFilterSubject.value
        ) {
          return false
        }
        const teacher = String(cls.teacherName || cls.teacher_name || '').trim()
        if (groupFilterTeacher.value && teacher !== groupFilterTeacher.value) {
          return false
        }
        return true
      })
    })

    watch(
      [onlyClassesWithInvite, groupFilterLevel, groupFilterSubject, groupFilterTeacher],
      () => {
        const allowed = new Set(visibleGroupClasses.value.map((c) => c.id))
        selectedClassIds.value = selectedClassIds.value.filter((id) =>
          allowed.has(id)
        )
      }
    )

    const selectedGroupClasses = computed(() => {
      const idSet = new Set(selectedClassIds.value)
      return groupClassCandidates.value.filter((c) => idSet.has(c.id))
    })

    const selectedGroupPreviewTargets = computed(() =>
      buildGroupWhatsappTargets(selectedGroupClasses.value, groupMessageText.value)
    )

    const selectedGroupPreviewCount = computed(
      () => selectedGroupPreviewTargets.value.length
    )

    const groupComposerWarnings = computed(() => {
      const items = []
      for (const t of selectedGroupPreviewTargets.value) {
        if (!t.hasInvite) {
          items.push({
            id: `no-invite:${t.key}`,
            name: t.groupName,
            reason: 'no WhatsApp invite link — configure in Edit Class'
          })
        }
      }
      return items
    })

    const groupPreviewOptions = computed(() =>
      selectedGroupPreviewTargets.value.map((t) => ({
        key: t.key,
        label: t.hasInvite
          ? `${t.groupName} · ${t.classNames}`
          : `${t.groupName} · ${t.classNames} (no invite)`
      }))
    )

    const groupPreviewMessage = computed(() => {
      if (!groupPreviewKey.value) return ''
      const target = selectedGroupPreviewTargets.value.find(
        (t) => t.key === groupPreviewKey.value
      )
      if (!target) return ''
      return personalizeGroupMessage(groupMessageText.value, target.classes)
    })

    watch(groupPreviewOptions, (opts) => {
      if (!opts.some((o) => o.key === groupPreviewKey.value)) {
        groupPreviewKey.value = opts[0]?.key || ''
      }
    })

    const canPrepareGroups = computed(
      () =>
        selectedClassIds.value.length > 0 &&
        String(groupMessageText.value || '').trim().length > 0
    )

    const groupPrepareDisabledReason = computed(() => {
      if (!String(groupMessageText.value || '').trim()) {
        return 'Write a message first.'
      }
      if (selectedClassIds.value.length === 0) {
        return 'Select at least one class.'
      }
      return 'Prepare per-group copy and share actions'
    })

    const groupSentCount = computed(() => groupSentKeys.value.length)

    const canShareIdenticalToMultiple = computed(() => {
      const withInvite = groupTargets.value.filter((t) => t.hasInvite)
      return withInvite.length >= 2 && groupMessagesAreIdentical(withInvite)
    })

    const isGroupMarkedSent = (key) => groupSentKeys.value.includes(key)

    const resetEditorState = () => {
      activeTab.value =
        props.defaultTab === 'groups' ? 'groups' : 'parents'
      selectedTemplateId.value = 'blank'
      messageText.value = props.defaultMessage || DEFAULT_PARENT_MESSAGE
      queue.value = []
      queueIndex.value = -1
      showPreview.value = false
      previewPhone.value = ''
      onlyEnrolledStudents.value = true
      clipboardNote.value = ''
      if (props.preselectAll) {
        selectedIds.value = visibleCandidates.value.map((s) => s.id)
      } else if (props.initialSelectedIds?.length) {
        const allowed = new Set(visibleCandidates.value.map((s) => s.id))
        selectedIds.value = props.initialSelectedIds.filter((id) =>
          allowed.has(id)
        )
      } else {
        selectedIds.value = []
      }

      groupPhase.value = 'compose'
      groupTemplateId.value = 'blank'
      groupMessageText.value = DEFAULT_GROUP_MESSAGE
      groupFilterLevel.value = ''
      groupFilterSubject.value = ''
      groupFilterTeacher.value = ''
      onlyClassesWithInvite.value = false
      showGroupPreview.value = false
      groupPreviewKey.value = ''
      groupTargets.value = []
      groupSentKeys.value = []
      groupClipboardNote.value = ''
      if (props.initialSelectedClassIds?.length) {
        const allowed = new Set(groupClassCandidates.value.map((c) => c.id))
        selectedClassIds.value = props.initialSelectedClassIds.filter((id) =>
          allowed.has(id)
        )
      } else {
        selectedClassIds.value = []
      }
    }

    watch(
      () => props.modelValue,
      (open) => {
        if (open) resetEditorState()
      }
    )

    const applySelectedTemplate = () => {
      const tpl = templates.find((t) => t.id === selectedTemplateId.value)
      if (!tpl) return
      messageText.value = tpl.body
      if (tpl.excludeGraduated) {
        selectedIds.value = selectedIds.value.filter((id) => {
          const s = visibleCandidates.value.find((c) => c.id === id)
          return s && !isGraduatedStudent(s)
        })
      }
    }

    const applyGroupTemplate = () => {
      const tpl = groupTemplates.find((t) => t.id === groupTemplateId.value)
      if (!tpl) return
      groupMessageText.value = tpl.body
    }

    const insertPlaceholder = async (token) => {
      const el = messageTextarea.value
      const text = String(messageText.value || '')
      if (!el) {
        messageText.value = `${text}${token}`
        return
      }
      const start = el.selectionStart ?? text.length
      const end = el.selectionEnd ?? text.length
      messageText.value = text.slice(0, start) + token + text.slice(end)
      await nextTick()
      const pos = start + token.length
      el.focus()
      el.setSelectionRange(pos, pos)
    }

    const insertGroupPlaceholder = async (token) => {
      const el = groupMessageTextarea.value
      const text = String(groupMessageText.value || '')
      if (!el) {
        groupMessageText.value = `${text}${token}`
        return
      }
      const start = el.selectionStart ?? text.length
      const end = el.selectionEnd ?? text.length
      groupMessageText.value = text.slice(0, start) + token + text.slice(end)
      await nextTick()
      const pos = start + token.length
      el.focus()
      el.setSelectionRange(pos, pos)
    }

    const toggleStudent = (id) => {
      const ids = selectedIds.value
      selectedIds.value = ids.includes(id)
        ? ids.filter((x) => x !== id)
        : [...ids, id]
    }

    const selectAll = () => {
      selectedIds.value = visibleCandidates.value.map((s) => s.id)
    }

    const clearSelection = () => {
      selectedIds.value = []
    }

    const toggleClass = (id) => {
      const ids = selectedClassIds.value
      selectedClassIds.value = ids.includes(id)
        ? ids.filter((x) => x !== id)
        : [...ids, id]
    }

    const selectAllGroups = () => {
      selectedClassIds.value = visibleGroupClasses.value.map((c) => c.id)
    }

    const clearGroupSelection = () => {
      selectedClassIds.value = []
    }

    const studentsInLevel = (level) =>
      visibleCandidates.value.filter((s) => String(s.level || '').trim() === level)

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
      groupPhase.value = 'compose'
      groupTargets.value = []
      groupSentKeys.value = []
      emit('update:modelValue', false)
    }

    const backToEditor = () => {
      queue.value = []
      queueIndex.value = -1
    }

    const backToGroupEditor = () => {
      groupPhase.value = 'compose'
      groupTargets.value = []
      groupSentKeys.value = []
      groupClipboardNote.value = ''
    }

    const startSend = async () => {
      if (!String(messageText.value || '').trim()) {
        alert('Please write a message first.')
        return
      }

      let sendStudents = selectedStudents.value
      if (selectedTemplateMeta.value?.excludeGraduated) {
        const graduated = sendStudents.filter((s) => isGraduatedStudent(s))
        if (graduated.length) {
          sendStudents = sendStudents.filter((s) => !isGraduatedStudent(s))
          selectedIds.value = sendStudents.map((s) => s.id)
          window.alert(
            `${graduated.length} graduated student${graduated.length === 1 ? '' : 's'} excluded from this announcement.`
          )
        }
      }

      if (composerWarnings.value.length > 0) {
        const lines = composerWarnings.value
          .map((w) => `• ${w.name} — ${w.reason}`)
          .join('\n')
        const proceed = window.confirm(
          `Some selected students need review:\n${lines}\n\nContinue anyway? Prefer deselecting flagged students first.`
        )
        if (!proceed) return
      }

      const built = buildParentWhatsappQueue(
        sendStudents,
        messageText.value,
        classById.value
      )
      if (!built.length) {
        alert('No selected students have a parent contact number.')
        return
      }
      const skipped = sendStudents.filter(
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
      await openCurrentChat()
    }

    const openCurrentChat = async () => {
      const item = queue.value[queueIndex.value]
      if (!item) return
      const result = await openWhatsappChat(item.phone, item.message)
      if (result?.prefilled) {
        clipboardNote.value = ''
      } else if (result?.copied) {
        clipboardNote.value =
          'Message copied with emoji intact. Paste into the WhatsApp chat (⌘V / Ctrl+V).'
      } else {
        clipboardNote.value =
          'Could not copy automatically — emoji was omitted from the link to avoid �. Copy from the preview above if needed.'
      }
    }

    const advanceQueue = async () => {
      const next = queueIndex.value + 1
      if (next >= queue.value.length) return
      queueIndex.value = next
      await openCurrentChat()
    }

    const reopenCurrent = async () => {
      await openCurrentChat()
    }

    const prepareGroupSend = () => {
      if (!String(groupMessageText.value || '').trim()) {
        alert('Please write a message first.')
        return
      }
      if (!selectedGroupClasses.value.length) {
        alert('Select at least one class.')
        return
      }

      if (groupComposerWarnings.value.length > 0) {
        const lines = groupComposerWarnings.value
          .map((w) => `• ${w.name} — ${w.reason}`)
          .join('\n')
        const proceed = window.confirm(
          `Some selected classes need review:\n${lines}\n\nContinue anyway? You can still copy messages; invite actions stay disabled without a link.`
        )
        if (!proceed) return
      }

      groupTargets.value = buildGroupWhatsappTargets(
        selectedGroupClasses.value,
        groupMessageText.value
      )
      groupSentKeys.value = []
      groupClipboardNote.value = ''
      groupPhase.value = 'send'
    }

    const copyGroupMessage = async (target) => {
      const ok = await copyWhatsappText(target?.message || '')
      groupClipboardNote.value = ok
        ? `Copied message for ${target.groupName}.`
        : 'Could not copy automatically — select the preview text and copy manually.'
    }

    const openGroupInvite = (target) => {
      // Opening invite never marks as sent.
      if (!target?.hasInvite) return
      openWhatsappGroupInvite(target.inviteLink)
      groupClipboardNote.value =
        `Opened invite for ${target.groupName}. Paste your message in WhatsApp, then Mark as Sent.`
    }

    const shareGroupMessage = async (target) => {
      const result = await openWhatsappShareText(target?.message || '')
      if (result?.prefilled) {
        groupClipboardNote.value = `Opened WhatsApp share for ${target.groupName}. Choose the group manually if needed.`
      } else if (result?.copied) {
        groupClipboardNote.value =
          `Message for ${target.groupName} copied with emoji intact. Paste into WhatsApp (⌘V / Ctrl+V).`
      } else {
        groupClipboardNote.value =
          'Could not copy automatically — emoji was omitted from the link. Copy from the preview if needed.'
      }
    }

    const shareIdenticalToMultiple = async () => {
      const withInvite = groupTargets.value.filter((t) => t.hasInvite)
      if (!withInvite.length) return
      const result = await openWhatsappShareText(withInvite[0].message)
      if (result?.prefilled) {
        groupClipboardNote.value =
          'Opened WhatsApp with the shared message — select each group manually, then Mark as Sent.'
      } else if (result?.copied) {
        groupClipboardNote.value =
          'Message copied with emoji intact. Open each group in WhatsApp and paste, then Mark as Sent.'
      } else {
        groupClipboardNote.value =
          'Could not copy automatically — emoji was omitted from the link.'
      }
    }

    const toggleGroupSent = (key) => {
      if (groupSentKeys.value.includes(key)) {
        groupSentKeys.value = groupSentKeys.value.filter((k) => k !== key)
      } else {
        groupSentKeys.value = [...groupSentKeys.value, key]
      }
    }

    return {
      activeTab,
      headerTitle,
      headerSubtitle,
      messageText,
      messageTextarea,
      selectedIds,
      queue,
      queueIndex,
      allCandidates,
      visibleCandidates,
      onlyEnrolledStudents,
      studentHasEnrolledClasses,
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
      reopenCurrent,
      clipboardNote,
      templates,
      placeholders,
      selectedTemplateId,
      applySelectedTemplate,
      insertPlaceholder,
      composerWarnings,
      isWarningStudent,
      deselectWarningStudents,
      previewOptions,
      previewPhone,
      showPreview,
      previewMessage,
      // groups
      groupPhase,
      groupMessageText,
      groupMessageTextarea,
      groupTemplateId,
      groupTemplates,
      groupPlaceholders,
      applyGroupTemplate,
      insertGroupPlaceholder,
      selectedClassIds,
      groupFilterLevel,
      groupFilterSubject,
      groupFilterTeacher,
      groupFilterLevelOptions,
      groupFilterSubjectOptions,
      groupFilterTeacherOptions,
      onlyClassesWithInvite,
      groupClassCandidates,
      visibleGroupClasses,
      selectedGroupPreviewCount,
      groupComposerWarnings,
      groupPreviewOptions,
      groupPreviewKey,
      showGroupPreview,
      groupPreviewMessage,
      canPrepareGroups,
      groupPrepareDisabledReason,
      prepareGroupSend,
      groupTargets,
      groupSentCount,
      groupClipboardNote,
      canShareIdenticalToMultiple,
      isGroupMarkedSent,
      toggleGroupSent,
      copyGroupMessage,
      openGroupInvite,
      shareGroupMessage,
      shareIdenticalToMultiple,
      backToGroupEditor,
      selectAllGroups,
      clearGroupSelection,
      toggleClass,
      classHasWhatsappGroupInvite,
      getClassWhatsappGroupName,
      formatClassTiming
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
  width: min(860px, 95vw);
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

.parent-message-tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 16px;
  padding: 4px;
  border-radius: 10px;
  background: #f1f5f9;
}

.parent-message-tab {
  appearance: none;
  flex: 1 1 0;
  border: none;
  background: transparent;
  color: var(--color-text-muted, #64748b);
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 0.875rem;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.parent-message-tab:hover {
  color: var(--color-text, #1e293b);
}

.parent-message-tab.active {
  background: #ffffff;
  color: var(--color-text, #1e293b);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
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

.parent-message-group-filters {
  align-items: flex-end;
}

.parent-message-filter-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  flex: 1 1 140px;
  min-width: 120px;
}

.parent-message-filter-field select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  font-family: inherit;
  font-size: 0.875rem;
  background: #fff;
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

.parent-message-enrolled-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--color-text, #1e293b);
  cursor: pointer;
  user-select: none;
}

.parent-message-enrolled-toggle input {
  margin: 0;
  accent-color: var(--color-primary, #e8872a);
}

.parent-message-selection-summary {
  font-size: 0.8125rem;
  color: var(--color-text-muted, #64748b);
  margin-left: auto;
}

.parent-message-no-enrolment {
  color: #b45309;
  font-weight: 600;
}

.parent-message-student-list {
  max-height: 220px;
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

.parent-message-student-row.schedule-issue {
  background: #fff7ed;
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

.parent-message-schedule-warning {
  margin-bottom: 14px;
  padding: 12px 14px;
  border-radius: 10px;
  background: #fff7ed;
  border: 1px solid #fdba74;
  color: #9a3412;
  font-size: 0.875rem;
}

.parent-message-schedule-warning-title {
  margin: 0 0 6px;
  font-weight: 700;
}

.parent-message-schedule-warning p {
  margin: 0 0 8px;
}

.parent-message-schedule-warning ul {
  margin: 0 0 10px;
  padding-left: 18px;
}

.parent-message-warning-reason {
  color: #c2410c;
}

.parent-message-template select,
.parent-message-preview-row select {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  font-family: inherit;
  font-size: 0.9375rem;
  background: #fff;
}

.parent-message-compose textarea {
  width: 100%;
  resize: vertical;
  min-height: 140px;
  font-family: inherit;
}

.parent-message-placeholders {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-top: 8px;
}

.parent-message-placeholders-label {
  font-size: 0.8125rem;
  color: var(--color-text-muted, #64748b);
}

.parent-message-placeholder-btn {
  appearance: none;
  border: 1px dashed var(--color-border, #e2e8f0);
  background: #f8fafc;
  color: var(--color-primary-hover, #d4731a);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 0.75rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  cursor: pointer;
}

.parent-message-placeholder-btn:hover {
  border-color: var(--color-primary, #e8872a);
  background: var(--color-primary-light, #fff3e6);
}

.parent-message-hint {
  margin: 8px 0 0;
  font-size: 0.8125rem;
  color: var(--color-text-muted, #64748b);
  line-height: 1.4;
}

.group-send-hint {
  margin: 0 0 12px;
}

.parent-message-clipboard-note {
  margin: 8px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
}

.parent-message-hint code {
  font-size: 0.75rem;
  background: #f1f5f9;
  padding: 1px 5px;
  border-radius: 4px;
}

.parent-message-preview-controls {
  margin-top: 4px;
  margin-bottom: 8px;
}

.parent-message-preview-controls > label {
  display: block;
  margin-bottom: 6px;
  font-size: 0.875rem;
  font-weight: 500;
}

.parent-message-preview-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.parent-message-preview-row select {
  flex: 1 1 220px;
}

.parent-message-preview-box {
  margin: 10px 0 0;
  padding: 12px;
  background: #f8fafc;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.45;
  max-height: 220px;
  overflow-y: auto;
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

.btn-sm {
  padding: 6px 10px;
  font-size: 0.8125rem;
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

.group-target-card.group-target-sent {
  border-color: #86efac;
  background: #f0fdf4;
}

.group-target-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}

.group-sent-badge {
  flex-shrink: 0;
  font-size: 0.75rem;
  font-weight: 700;
  color: #166534;
  background: #dcfce7;
  border: 1px solid #86efac;
  border-radius: 999px;
  padding: 3px 10px;
}

.group-target-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.group-multi-share {
  margin-bottom: 14px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid #bbf7d0;
  background: #f0fdf4;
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

  .group-target-actions .btn {
    flex: 1 1 calc(50% - 4px);
  }
}
</style>
