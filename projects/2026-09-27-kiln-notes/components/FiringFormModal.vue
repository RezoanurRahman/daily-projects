<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { Firing, FiringStatus } from '~/shared/types'
import type { FiringDraft } from '~/composables/useKilnApi'
import { FIRING_STATUSES, STATUS_LABELS } from '~/composables/useKilnApi'

const PEAK_MIN = 800
const PEAK_MAX = 2600
const PIECES_MIN = 1
const PIECES_MAX = 5000

const props = withDefaults(
  defineProps<{
    firing?: Firing | null
    saving?: boolean
  }>(),
  { firing: null, saving: false }
)

const emit = defineEmits<{
  close: []
  save: [draft: FiringDraft]
}>()

function toLocalInput(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const existingGlazes = Array.isArray(props.firing?.glazes) ? (props.firing?.glazes ?? []) : []

const form = reactive<{
  name: string
  kiln: string
  clayBody: string
  cone: string
  peakTemperature: string
  pieces: string
  startedAt: string
  status: FiringStatus
  glazes: string
  notes: string
}>({
  name: props.firing?.name ?? '',
  kiln: props.firing?.kiln ?? 'Kiln 1',
  clayBody: props.firing?.clayBody ?? '',
  cone:
    typeof props.firing?.cone === 'number' && props.firing.cone > 0
      ? String(props.firing.cone)
      : '',
  peakTemperature:
    typeof props.firing?.peakTemperature === 'number' && props.firing.peakTemperature > 0
      ? String(props.firing.peakTemperature)
      : '',
  pieces:
    typeof props.firing?.pieces === 'number' && props.firing.pieces > 0
      ? String(props.firing.pieces)
      : '',
  startedAt: toLocalInput(props.firing?.startedAt ?? null),
  status: (props.firing?.status ?? 'planned') as FiringStatus,
  glazes: existingGlazes.join(', '),
  notes: props.firing?.notes ?? ''
})

const errors = reactive<Record<string, string>>({
  name: '',
  kiln: '',
  clayBody: '',
  cone: '',
  peakTemperature: '',
  pieces: '',
  startedAt: ''
})

const dialogRef = ref<HTMLElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
let previouslyFocused: HTMLElement | null = null

/** Parses a numeric input into a finite, positive number, or null when it is not one. */
function parsePositive(value: string): number | null {
  const raw = value.trim()
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function parsePeak(value: string): number | null {
  const peak = parsePositive(value)
  return peak !== null && peak >= PEAK_MIN && peak <= PEAK_MAX ? peak : null
}

function parsePieces(value: string): number | null {
  const pieces = parsePositive(value)
  return pieces !== null && Number.isInteger(pieces) && pieces >= PIECES_MIN && pieces <= PIECES_MAX
    ? pieces
    : null
}

function validate(): boolean {
  const next: Record<string, string> = {
    name: '',
    kiln: '',
    clayBody: '',
    cone: '',
    peakTemperature: '',
    pieces: '',
    startedAt: ''
  }

  if (!form.name.trim()) next.name = 'Give this firing a name.'
  if (!form.kiln.trim()) next.kiln = 'Which kiln is running this firing?'
  if (!form.clayBody.trim()) next.clayBody = 'Add the clay body loaded in this firing.'

  if (!form.cone.trim()) {
    next.cone = 'Add the cone you fired to.'
  } else if (parsePositive(form.cone) === null) {
    next.cone = 'Use a positive cone number, like 6 or 04.'
  }

  if (!form.peakTemperature.trim()) {
    next.peakTemperature = 'Add the peak temperature.'
  } else if (parsePeak(form.peakTemperature) === null) {
    next.peakTemperature = 'Use a peak between 800 and 2600 °F.'
  }

  if (!form.pieces.trim()) {
    next.pieces = 'Add how many pieces went in.'
  } else if (parsePieces(form.pieces) === null) {
    next.pieces = 'Use a whole number between 1 and 5000.'
  }

  if (!form.startedAt) {
    next.startedAt = 'Add when the kiln started.'
  } else if (Number.isNaN(Date.parse(form.startedAt))) {
    next.startedAt = 'Pick a valid date and time.'
  }

  Object.assign(errors, next)
  return !Object.values(next).some(Boolean)
}

watch(
  () => [
    form.name,
    form.kiln,
    form.clayBody,
    form.cone,
    form.peakTemperature,
    form.pieces,
    form.startedAt
  ],
  () => {
    if (form.name.trim()) errors.name = ''
    if (form.kiln.trim()) errors.kiln = ''
    if (form.clayBody.trim()) errors.clayBody = ''
    if (parsePositive(form.cone) !== null) errors.cone = ''
    if (parsePeak(form.peakTemperature) !== null) errors.peakTemperature = ''
    if (parsePieces(form.pieces) !== null) errors.pieces = ''
    if (form.startedAt && !Number.isNaN(Date.parse(form.startedAt))) errors.startedAt = ''
  }
)

function buildDraft(): FiringDraft {
  const cone = parsePositive(form.cone)
  const peakTemperature = parsePeak(form.peakTemperature)
  const pieces = parsePieces(form.pieces)
  const startedAt = new Date(form.startedAt)
  if (
    cone === null ||
    peakTemperature === null ||
    pieces === null ||
    Number.isNaN(startedAt.getTime())
  ) {
    throw new Error('Cannot build a firing draft from invalid form values.')
  }

  const glazes = form.glazes
    .split(',')
    .map((glaze) => glaze.trim())
    .filter(Boolean)

  const draft: FiringDraft = {
    name: form.name.trim(),
    kiln: form.kiln.trim(),
    status: form.status,
    clayBody: form.clayBody.trim(),
    cone,
    peakTemperature,
    pieces,
    startedAt: startedAt.toISOString(),
    glazes,
    notes: form.notes.trim()
  }

  return draft
}

function submit() {
  if (props.saving) return
  if (!validate()) {
    const firstError = Object.keys(errors).find((key) => Boolean(errors[key]))
    if (firstError) {
      const field = dialogRef.value?.querySelector<HTMLElement>(`[data-field="${firstError}"]`)
      field?.focus()
    }
    return
  }
  emit('save', buildDraft())
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key !== 'Tab') return

  const root = dialogRef.value
  if (!root) return

  const focusable = Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
    )
  ).filter((element) => element.offsetParent !== null)

  if (focusable.length === 0) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (!first || !last) return

  const active = document.activeElement
  if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.addEventListener('keydown', onKeydown)
  nameInput.value?.focus()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  previouslyFocused?.focus()
})
</script>

<template>
  <Teleport to="body">
    <div class="modal" @click.self="emit('close')">
      <div
        ref="dialogRef"
        class="modal__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="firing-modal-title"
        aria-describedby="firing-modal-hint"
      >
        <header class="modal__header">
          <div class="modal__heading">
            <p class="eyebrow">{{ props.firing ? 'Edit firing' : 'New firing' }}</p>
            <h2 id="firing-modal-title" class="modal__title">
              {{ props.firing ? props.firing.name : 'Log a firing' }}
            </h2>
            <p id="firing-modal-hint" class="modal__hint">
              Note what went in the kiln, how hot it went, and what to remember next time.
            </p>
          </div>
          <button
            type="button"
            class="icon-btn"
            title="Close dialog"
            aria-label="Close dialog"
            @click="emit('close')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </button>
        </header>

        <form class="modal__form" novalidate :aria-busy="props.saving" @submit.prevent="submit">
          <div class="form-grid">
            <div class="field field--wide">
              <label class="field__label" for="firing-name">Firing name</label>
              <input
                id="firing-name"
                ref="nameInput"
                v-model="form.name"
                class="input"
                data-field="name"
                type="text"
                autocomplete="off"
                placeholder="Autumn glaze test"
                :aria-invalid="Boolean(errors.name)"
                aria-describedby="firing-name-error"
              />
              <p v-if="errors.name" id="firing-name-error" class="field__error" role="alert">
                {{ errors.name }}
              </p>
            </div>

            <div class="field">
              <label class="field__label" for="firing-kiln">Kiln</label>
              <input
                id="firing-kiln"
                v-model="form.kiln"
                class="input"
                data-field="kiln"
                type="text"
                list="kiln-options"
                autocomplete="off"
                placeholder="Kiln 1"
                :aria-invalid="Boolean(errors.kiln)"
                aria-describedby="firing-kiln-error"
              />
              <datalist id="kiln-options">
                <option value="Kiln 1" />
                <option value="Kiln 2" />
                <option value="Kiln 3" />
                <option value="Raku drum" />
              </datalist>
              <p v-if="errors.kiln" id="firing-kiln-error" class="field__error" role="alert">
                {{ errors.kiln }}
              </p>
            </div>

            <div class="field">
              <label class="field__label" for="firing-status">Status</label>
              <select id="firing-status" v-model="form.status" class="input select">
                <option v-for="status in FIRING_STATUSES" :key="status" :value="status">
                  {{ STATUS_LABELS[status] }}
                </option>
              </select>
            </div>

            <div class="field">
              <label class="field__label" for="firing-clay">Clay body</label>
              <input
                id="firing-clay"
                v-model="form.clayBody"
                class="input"
                data-field="clayBody"
                type="text"
                autocomplete="off"
                placeholder="Speckled stoneware"
                :aria-invalid="Boolean(errors.clayBody)"
                aria-describedby="firing-clay-error"
              />
              <p v-if="errors.clayBody" id="firing-clay-error" class="field__error" role="alert">
                {{ errors.clayBody }}
              </p>
            </div>

            <div class="field">
              <label class="field__label" for="firing-cone">Cone</label>
              <input
                id="firing-cone"
                v-model="form.cone"
                class="input"
                data-field="cone"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                placeholder="6 or 04"
                :aria-invalid="Boolean(errors.cone)"
                aria-describedby="firing-cone-error"
              />
              <p v-if="errors.cone" id="firing-cone-error" class="field__error" role="alert">
                {{ errors.cone }}
              </p>
            </div>

            <div class="field">
              <label class="field__label" for="firing-peak">Peak temperature (°F)</label>
              <input
                id="firing-peak"
                v-model="form.peakTemperature"
                class="input"
                data-field="peakTemperature"
                type="number"
                inputmode="decimal"
                min="800"
                max="2600"
                step="5"
                placeholder="2232"
                :aria-invalid="Boolean(errors.peakTemperature)"
                aria-describedby="firing-peak-error"
              />
              <p
                v-if="errors.peakTemperature"
                id="firing-peak-error"
                class="field__error"
                role="alert"
              >
                {{ errors.peakTemperature }}
              </p>
            </div>

            <div class="field">
              <label class="field__label" for="firing-pieces">Pieces</label>
              <input
                id="firing-pieces"
                v-model="form.pieces"
                class="input"
                data-field="pieces"
                type="number"
                inputmode="numeric"
                min="1"
                max="5000"
                step="1"
                placeholder="24"
                :aria-invalid="Boolean(errors.pieces)"
                aria-describedby="firing-pieces-error"
              />
              <p v-if="errors.pieces" id="firing-pieces-error" class="field__error" role="alert">
                {{ errors.pieces }}
              </p>
            </div>

            <div class="field">
              <label class="field__label" for="firing-started">Kiln started</label>
              <input
                id="firing-started"
                v-model="form.startedAt"
                class="input"
                data-field="startedAt"
                type="datetime-local"
                :aria-invalid="Boolean(errors.startedAt)"
                aria-describedby="firing-started-error"
              />
              <p
                v-if="errors.startedAt"
                id="firing-started-error"
                class="field__error"
                role="alert"
              >
                {{ errors.startedAt }}
              </p>
            </div>

            <div class="field field--wide">
              <label class="field__label" for="firing-glazes">Glazes</label>
              <input
                id="firing-glazes"
                v-model="form.glazes"
                class="input"
                type="text"
                autocomplete="off"
                placeholder="Tenmoku, Celadon, Clear"
              />
              <p class="field__hint">Separate glazes with commas.</p>
            </div>

            <div class="field field--wide">
              <label class="field__label" for="firing-notes">Studio notes</label>
              <textarea
                id="firing-notes"
                v-model="form.notes"
                class="input textarea"
                rows="4"
                placeholder="Slow ramp to 2232 °F, 20 minute hold, vents cracked at 900 °F."
              />
            </div>
          </div>

          <footer class="modal__footer">
            <p class="modal__footer-note">
              {{
                props.firing
                  ? 'Changes land in the studio log right away.'
                  : 'You can edit any of this later.'
              }}
            </p>
            <div class="modal__actions">
              <button
                type="button"
                class="btn btn--ghost"
                title="Cancel and close"
                @click="emit('close')"
              >
                Cancel
              </button>
              <button
                type="submit"
                class="btn btn--primary"
                :disabled="props.saving"
                :title="props.saving ? 'Saving firing' : 'Save firing'"
              >
                {{ props.saving ? 'Saving…' : props.firing ? 'Save changes' : 'Log firing' }}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  </Teleport>
</template>
