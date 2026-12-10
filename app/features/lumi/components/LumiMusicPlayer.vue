<template>
  <section class="mt-3 border-t border-lumia-ink/10 pt-2.5" :aria-labelledby="titleId" :aria-busy="player.busy !== null">
    <template v-if="player.gone">
      <p class="text-[12px] leading-snug text-lumia-ink/60" role="status">
        La música ya no está sonando en el equipo.
      </p>
    </template>
    <template v-else>
      <div class="flex items-center gap-2">
        <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-lumia-cream" aria-hidden="true">
          <span v-if="!player.paused && !player.ad" class="flex h-3 items-end gap-[2px]">
            <span class="w-[2px] animate-pulse rounded-full bg-lumia-gold" style="height: 60%" />
            <span class="w-[2px] animate-pulse rounded-full bg-lumia-gold [animation-delay:150ms]" style="height: 100%" />
            <span class="w-[2px] animate-pulse rounded-full bg-lumia-gold [animation-delay:300ms]" style="height: 40%" />
          </span>
          <IconPlayerPauseFilled v-else class="h-3 w-3 text-lumia-ink/45" />
        </span>
        <p :id="titleId" class="min-w-0 flex-1 truncate text-[13px] font-medium text-lumia-ink">
          {{ player.ad ? 'Anuncio de YouTube' : player.title || 'Música de Lumia' }}
        </p>
      </div>

      <div class="mt-2">
        <div
          class="h-1 overflow-hidden rounded-full bg-lumia-ink/10"
          role="progressbar"
          :aria-valuemin="0"
          :aria-valuemax="Math.round(player.duration)"
          :aria-valuenow="Math.round(position)"
          :aria-valuetext="`${clock(position)} de ${clock(player.duration)}`"
          aria-label="Posición de la canción"
        >
          <div class="h-full rounded-full bg-lumia-gold transition-[width] duration-1000 ease-linear" :style="{ width: `${progress}%` }" />
        </div>
        <div class="mt-1 flex justify-between text-[10px] tabular-nums text-lumia-ink/55">
          <span>{{ clock(position) }}</span>
          <span>{{ player.duration > 0 ? clock(player.duration) : '--:--' }}</span>
        </div>
      </div>

      <div class="mt-1.5 flex items-center justify-between gap-1">
        <div class="flex items-center gap-0.5">
          <button
            v-for="button in buttons"
            :key="button.key"
            type="button"
            :class="[button.primary ? PRIMARY : SECONDARY]"
            :disabled="button.disabled"
            :aria-label="button.label"
            :title="button.hint ?? button.label"
            @click="emit('control', button.control)"
          >
            <span
              v-if="player.busy === button.control.action && button.control.action !== 'status'"
              class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
              aria-hidden="true"
            />
            <component :is="button.icon" v-else :class="button.primary ? 'h-4 w-4' : 'h-[18px] w-[18px]'" aria-hidden="true" />
          </button>
        </div>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            :class="SECONDARY"
            :disabled="busy"
            :aria-label="silent ? 'Activar el sonido' : 'Silenciar'"
            :title="silent ? 'Activar el sonido' : 'Silenciar'"
            @click="toggleMute"
          >
            <IconVolumeOff v-if="silent" class="h-[18px] w-[18px]" aria-hidden="true" />
            <IconVolume v-else class="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
          <input
            v-model.number="volumeDraft"
            type="range"
            min="0"
            max="100"
            step="5"
            class="h-1 w-20 cursor-pointer accent-lumia-gold disabled:cursor-not-allowed"
            :disabled="busy"
            aria-label="Volumen del reproductor"
            :aria-valuetext="`${volumeDraft} %`"
            @change="emit('control', { action: 'volume', volume: volumeDraft })"
          />
        </div>
      </div>
    </template>

    <p
      v-if="player.message"
      class="mt-1.5 text-[12px] leading-snug"
      :class="player.error ? 'text-status-danger' : 'text-lumia-ink/60'"
      role="status"
      aria-live="polite"
    >
      {{ player.message }}
    </p>
  </section>
</template>

<script setup lang="ts">
import {
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerSkipBackFilled,
  IconPlayerSkipForwardFilled,
  IconRewindBackward10,
  IconRewindForward10,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-vue'
import type { Component } from 'vue'
import type { LumiMusicControl, LumiMusicPlayerView } from '~/features/lumi/composables/useLumi'

/**
 * Controles de la música que Lumia puso en el equipo. Cada botón pide la acción al Server (la misma
 * que «pausa», «siguiente»… en el chat) y la tarjeta muestra lo que el agente verificó. Entre
 * lecturas la posición avanza aquí; con la pestaña visible se vuelve a leer cada 15 s.
 */
const props = defineProps<{ player: LumiMusicPlayerView }>()
const emit = defineEmits<{ control: [control: LumiMusicControl]; refresh: [] }>()

const titleId = useId()
const PRIMARY =
  'flex h-8 w-8 items-center justify-center rounded-full bg-lumia-ink text-white transition-colors hover:bg-lumia-ink/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lumia-gold disabled:cursor-not-allowed disabled:opacity-40'
const SECONDARY =
  'flex h-7 w-7 items-center justify-center rounded-full text-lumia-ink/70 transition-colors hover:bg-lumia-cream hover:text-lumia-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-lumia-gold disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent'
const REFRESH_MS = 15_000

const busy = computed(() => props.player.busy !== null)
const silent = computed(() => props.player.muted || props.player.volume === 0)

/** Hora actual, solo mientras suena y la pestaña se ve: la barra avanza sin consultar al equipo. */
const now = ref(Date.now())
const position = computed(() => {
  const p = props.player
  const running = !p.paused && !p.ad && p.syncedAt > 0 ? (now.value - p.syncedAt) / 1000 : 0
  const at = p.position + Math.max(0, running)
  return p.duration > 0 ? Math.min(at, p.duration) : at
})
const progress = computed(() => (props.player.duration > 0 ? (position.value / props.player.duration) * 100 : 0))

interface PlayerButton {
  key: string
  label: string
  hint?: string
  icon: Component
  control: LumiMusicControl
  disabled: boolean
  primary?: boolean
}

/** Durante un anuncio YouTube no deja adelantar ni cambiar de vídeo (pausa y volumen sí). */
const AD_HINT = 'No disponible mientras suena un anuncio de YouTube'

const buttons = computed<PlayerButton[]>(() => {
  const p = props.player
  const moves = busy.value || p.ad
  return [
    { key: 'previous', label: 'Canción anterior', icon: IconPlayerSkipBackFilled, control: { action: 'previous' }, disabled: moves, ...(p.ad ? { hint: AD_HINT } : {}) },
    { key: 'back', label: 'Retroceder 10 segundos', icon: IconRewindBackward10, control: { action: 'seek', seconds: -10 }, disabled: moves, ...(p.ad ? { hint: AD_HINT } : {}) },
    p.paused
      ? { key: 'toggle', label: 'Reanudar', icon: IconPlayerPlayFilled, control: { action: 'resume' }, disabled: busy.value, primary: true }
      : { key: 'toggle', label: 'Pausar', icon: IconPlayerPauseFilled, control: { action: 'pause' }, disabled: busy.value, primary: true },
    { key: 'forward', label: 'Adelantar 10 segundos', icon: IconRewindForward10, control: { action: 'seek', seconds: 10 }, disabled: moves, ...(p.ad ? { hint: AD_HINT } : {}) },
    { key: 'next', label: 'Siguiente canción', icon: IconPlayerSkipForwardFilled, control: { action: 'next' }, disabled: moves, ...(p.ad ? { hint: AD_HINT } : {}) },
  ]
})

/** El control deslizante sigue al reproductor, salvo mientras la persona lo mueve. */
const volumeDraft = ref(Math.round(props.player.volume ?? 100))
watch(
  () => props.player.volume,
  (v) => {
    if (v !== null) volumeDraft.value = Math.round(v)
  },
)

/** Volumen antes de silenciar, para recuperarlo al activar el sonido. */
const lastAudible = ref(50)
function toggleMute() {
  if (silent.value) {
    emit('control', { action: 'volume', volume: lastAudible.value })
  } else {
    lastAudible.value = Math.max(5, Math.round(props.player.volume ?? 50))
    emit('control', { action: 'volume', volume: 0 })
  }
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

let tick: ReturnType<typeof setInterval> | null = null
let poll: ReturnType<typeof setInterval> | null = null

function stopTimers() {
  if (tick) clearInterval(tick)
  if (poll) clearInterval(poll)
  tick = null
  poll = null
}

/** Sin timers con la pestaña oculta o sin música: no se consulta al equipo para nada. */
function startTimers() {
  stopTimers()
  if (props.player.gone || document.visibilityState !== 'visible') return
  tick = setInterval(() => {
    now.value = Date.now()
  }, 1000)
  poll = setInterval(() => emit('refresh'), REFRESH_MS)
}

function onVisibility() {
  if (document.visibilityState === 'visible' && !props.player.gone) {
    emit('refresh')
    startTimers()
  } else {
    stopTimers()
  }
}

watch(
  () => props.player.gone,
  (gone) => (gone ? stopTimers() : startTimers()),
)

onMounted(() => {
  startTimers()
  document.addEventListener('visibilitychange', onVisibility)
})

onBeforeUnmount(() => {
  stopTimers()
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>
