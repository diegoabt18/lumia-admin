<template>
  <form class="shrink-0 border-t border-lumia-ink/[0.06] bg-white p-3" @submit.prevent="submit">
    <button
      type="button"
      class="mb-2 flex w-full items-center justify-between gap-2 rounded-lg border border-lumia-ink/10 bg-lumia-cream/40 px-3 py-1.5 text-left text-[12px] text-lumia-ink/75 transition-colors hover:bg-lumia-beige/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumia-gold/70"
      :aria-expanded="optionsOpen ? 'true' : 'false'"
      @click="optionsOpen = !optionsOpen"
    >
      <span class="truncate">Ajustes: {{ optionsSummary }}</span>
      <IconChevronDown
        class="h-3.5 w-3.5 shrink-0 transition-transform"
        :class="optionsOpen ? 'rotate-180' : ''"
        stroke-width="1.75"
        aria-hidden="true"
      />
    </button>
    <div v-if="optionsOpen" class="mb-2 space-y-3 rounded-lg border border-lumia-ink/10 bg-lumia-cream/30 p-3">
      <div role="group" aria-label="Razonamiento">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span class="mr-0.5 flex items-center gap-1 text-[12px] font-semibold text-lumia-ink/75">
            <IconBulb class="h-3.5 w-3.5" stroke-width="1.75" aria-hidden="true" />
            Razonamiento
          </span>
          <button
            v-for="option in REASONING_OPTIONS"
            :key="option.value"
            type="button"
            :class="chipClass(lumi.reasoningMode.value === option.value)"
            :aria-pressed="lumi.reasoningMode.value === option.value ? 'true' : 'false'"
            @click="setReasoning(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
        <p class="mt-1.5 text-[11px] leading-snug text-lumia-ink/55">{{ reasoningHelp }}</p>
      </div>
      <div role="group" aria-label="Longitud de la respuesta">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span class="mr-0.5 flex items-center gap-1 text-[12px] font-semibold text-lumia-ink/75">
            <IconRuler2 class="h-3.5 w-3.5" stroke-width="1.75" aria-hidden="true" />
            Longitud
          </span>
          <button
            v-for="length in LUMI_RESPONSE_LENGTHS"
            :key="length.value"
            type="button"
            :class="chipClass(lumi.maxTokens.value === length.value)"
            :aria-pressed="lumi.maxTokens.value === length.value ? 'true' : 'false'"
            @click="lumi.maxTokens.value = length.value"
          >
            {{ length.label }}
          </button>
        </div>
        <p class="mt-1.5 text-[11px] leading-snug text-lumia-ink/55">{{ lengthHelp }}</p>
      </div>
      <div v-if="canUseWeb" role="group" aria-label="Búsqueda web">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span class="mr-0.5 flex items-center gap-1 text-[12px] font-semibold text-lumia-ink/75">
            <IconWorld class="h-3.5 w-3.5" stroke-width="1.75" aria-hidden="true" />
            Búsqueda web
          </span>
          <button
            v-for="option in WEB_OPTIONS"
            :key="option.value"
            type="button"
            :class="chipClass(lumi.webMode.value === option.value)"
            :aria-pressed="lumi.webMode.value === option.value ? 'true' : 'false'"
            @click="lumi.webMode.value = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <p class="mt-1.5 text-[11px] leading-snug text-lumia-ink/55">{{ webHelp }}</p>
        <p v-if="lumi.webMode.value !== 'off'" class="mt-0.5 text-[11px] leading-snug text-lumia-ink/45">
          Solo tu pregunta sale a internet. No se consultan datos de la tienda.
        </p>
      </div>
    </div>
    <label for="lumi-input" class="sr-only">Mensaje para Lumi</label>
    <div class="relative flex items-end gap-2 overflow-visible">
      <div class="relative flex-1 overflow-visible">
        <textarea
          id="lumi-input"
          ref="textareaRef"
          v-model="lumi.draft.value"
          rows="2"
          :maxlength="LUMI_MESSAGE_MAX"
          placeholder="Escribe un mensaje… (prueba /play, /reproduce, /music)"
          class="min-h-[44px] max-h-40 w-full resize-none rounded-xl border border-lumia-ink/15 bg-white px-3.5 py-2.5 text-[14px] leading-relaxed text-lumia-ink placeholder:text-lumia-ink/40 focus:border-lumia-gold/60 focus:outline-none focus:ring-2 focus:ring-lumia-gold/20"
          :aria-describedby="showCounter ? 'lumi-counter' : undefined"
          @keydown="onKeydownComposer"
          @input="onInputChange"
        />
        <!-- Sugerencias de autocompletado -->
        <div
          v-if="autocomplete.state.isOpen && autocomplete.state.filteredSuggestions.length > 0"
          class="absolute left-0 bottom-full z-50 mb-1 max-h-48 w-full overflow-y-auto rounded-lg border border-lumia-ink/15 bg-white shadow-lg"
          role="listbox"
        >
          <button
            v-for="(suggestion, index) in autocomplete.state.filteredSuggestions"
            :key="suggestion.prefix"
            type="button"
            role="option"
            :aria-selected="index === autocomplete.state.selectedIndex"
            class="flex w-full flex-col gap-1 border-b border-lumia-ink/5 px-3 py-2 text-left transition-colors hover:bg-lumia-beige/40 focus-visible:bg-lumia-beige/60 focus-visible:outline-none last:border-b-0"
            :class="
              index === autocomplete.state.selectedIndex
                ? 'bg-lumia-beige/60'
                : ''
            "
            @click="selectSuggestion(suggestion)"
          >
            <span class="font-medium text-lumia-ink">{{ suggestion.example }}</span>
            <span class="text-[12px] text-lumia-ink/60">{{ suggestion.description }}</span>
          </button>
        </div>
      </div>
      <button
        v-if="lumi.sending.value"
        type="button"
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-lumia-ink/20 bg-white text-lumia-ink shadow-soft transition-opacity hover:bg-lumia-beige/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumia-gold/70"
        aria-label="Detener la respuesta"
        title="Detener"
        @click="lumi.stop()"
      >
        <IconPlayerStop class="h-[18px] w-[18px]" stroke-width="1.75" aria-hidden="true" />
      </button>
      <button
        v-else
        type="submit"
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-lumia-ink text-lumia-cream shadow-soft transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumia-gold/70 disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!canSend"
        aria-label="Enviar mensaje"
        title="Enviar (Enter)"
      >
        <IconSend class="h-[18px] w-[18px]" stroke-width="1.75" aria-hidden="true" />
      </button>
    </div>
    <p v-if="showCounter" id="lumi-counter" class="mt-1.5 text-right text-[11px] text-lumia-ink/55">
      {{ lumi.draft.value.length }}/{{ LUMI_MESSAGE_MAX }}
    </p>
  </form>
</template>

<script setup lang="ts">
import { IconBulb, IconChevronDown, IconPlayerStop, IconRuler2, IconSend, IconWorld } from '@tabler/icons-vue'
import { PERMISSIONS } from '#shared/auth/permissions'
import { LUMI_MESSAGE_MAX, LUMI_RESPONSE_LENGTHS } from '#shared/schemas/lumi'
import type { LumiMode } from '~/features/lumi/composables/useLumi'
import { useCommandAutocomplete } from '~/features/lumi/composables/useCommandAutocomplete'

const REASONING_OPTIONS = [
  { value: 'auto', label: 'Automático' },
  { value: 'on', label: 'Activado' },
  { value: 'off', label: 'Desactivado' },
] as const satisfies ReadonlyArray<{ value: LumiMode; label: string }>

const WEB_OPTIONS = [
  { value: 'auto', label: 'Automática' },
  { value: 'on', label: 'Activada' },
  { value: 'off', label: 'Desactivada' },
] as const satisfies ReadonlyArray<{ value: LumiMode; label: string }>

const lumi = useLumi()
const auth = useAuth()
const autocomplete = useCommandAutocomplete()
const textareaRef = ref<HTMLTextAreaElement>()

const canUseWeb = computed(() => auth.can(PERMISSIONS.LUMI_WEB))

/** Ayuda dinámica: describe en una línea qué hace la opción elegida en cada ajuste. */
const reasoningHelp = computed(() => {
  if (lumi.reasoningMode.value === 'on') return 'Lumi siempre razona antes de responder (más lento).'
  if (lumi.reasoningMode.value === 'off') return 'Respuestas directas, sin razonar (más rápido).'
  return 'Lumi decide cuándo pensar más a fondo según la pregunta.'
})

const lengthHelp = computed(() => {
  const label = LUMI_RESPONSE_LENGTHS.find((l) => l.value === lumi.maxTokens.value)?.label
  if (label === 'Larga') return 'Respuestas detalladas; tardan un poco más.'
  if (label === 'Media') return 'Respuestas equilibradas.'
  return 'Respuestas breves y al grano.'
})

const webHelp = computed(() => {
  if (lumi.webMode.value === 'on') return 'Lumi busca en internet en cada mensaje.'
  if (lumi.webMode.value === 'off') return 'No busca en internet; responde con lo que gestiona de la tienda.'
  return 'Lumi busca en internet solo cuando tu pregunta lo necesita.'
})

const showCounter = computed(() => lumi.draft.value.length > LUMI_MESSAGE_MAX * 0.75)
const canSend = computed(() => !lumi.sending.value && lumi.draft.value.trim().length > 0)

const LONGEST_LENGTH = LUMI_RESPONSE_LENGTHS.reduce((max, length) => Math.max(max, length.value), 0)

/** Ajustes plegados por defecto para no ocupar espacio en el chat. */
const optionsOpen = ref(false)

const optionsSummary = computed(() => {
  const reasoning = REASONING_OPTIONS.find((o) => o.value === lumi.reasoningMode.value)?.label ?? ''
  const length = LUMI_RESPONSE_LENGTHS.find((l) => l.value === lumi.maxTokens.value)?.label ?? ''
  const web = WEB_OPTIONS.find((o) => o.value === lumi.webMode.value)?.label ?? ''
  const reasoningText = `razonamiento ${reasoning}`
  const lengthText = `respuesta ${length}`
  return canUseWeb.value ? `${reasoningText} · ${lengthText} · web ${web}` : `${reasoningText} · ${lengthText}`
})

/** Con razonamiento activado, la respuesta necesita margen: se pasa a la longitud más larga. */
function setReasoning(mode: LumiMode) {
  lumi.reasoningMode.value = mode
  if (mode === 'on') lumi.maxTokens.value = LONGEST_LENGTH
}

function chipClass(active: boolean): string {
  return `rounded-full border px-3 py-1 text-[12px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumia-gold/70 ${active ? 'border-lumia-ink bg-lumia-ink text-lumia-cream' : 'border-lumia-ink/15 bg-white text-lumia-ink/75 hover:bg-lumia-beige/40'}`
}

function submit() {
  if (!canSend.value) return
  autocomplete.state.isOpen = false
  void lumi.send()
}

/** Detecta cambios en el input para actualizar sugerencias. */
function onInputChange() {
  if (!textareaRef.value) return
  const cursorPos = textareaRef.value.selectionStart
  autocomplete.updateSuggestions(lumi.draft.value, cursorPos)
}

/** Selecciona una sugerencia y completa el comando. */
function selectSuggestion(suggestion: { prefix: string }) {
  if (!textareaRef.value) return
  const cursorPos = textareaRef.value.selectionStart
  const newText = autocomplete.completeCommand(lumi.draft.value, cursorPos, suggestion as any)
  lumi.draft.value = newText

  // Mover cursor después del comando completado
  nextTick(() => {
    if (textareaRef.value) {
      const newPos = newText.indexOf(' ', newText.lastIndexOf('/')) + 1
      textareaRef.value.setSelectionRange(newPos, newPos)
      textareaRef.value.focus()
      autocomplete.state.isOpen = false
    }
  })
}

/** Enter envía; Shift+Enter inserta salto de línea. Tab completa comando. Respeta la composición de IME. */
function onKeydownComposer(event: KeyboardEvent) {
  // Manejar navegación de sugerencias
  if (autocomplete.handleKeydown(event, lumi.draft.value, textareaRef.value?.selectionStart ?? 0)) {
    const selected = autocomplete.getSelectedSuggestion()
    if (event.key === 'Tab' || event.key === 'Enter') {
      if (selected) selectSuggestion(selected)
    }
    return
  }

  // Manejar Enter para enviar
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  submit()
}

onMounted(() => {
  document.getElementById('lumi-input')?.focus()
})
</script>
