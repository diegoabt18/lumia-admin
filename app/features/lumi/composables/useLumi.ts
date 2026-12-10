import type {
  LumiContextInput,
  LumiConversationDetail,
  LumiConversationSummary,
  LumiMessage,
  LumiMusicControlAction,
  LumiMusicControlResult,
  LumiMusicPlayer,
  LumiMusicPlaybackEvent,
  LumiMusicPlaybackResult,
  LumiMusicPlaybackState,
  LumiPresence,
  LumiReference,
  LumiStreamEvent,
} from '#shared/schemas/lumi'
import {
  LUMI_MESSAGE_MAX,
  LUMI_RESPONSE_LENGTHS,
  lumiMusicPlaybackEventSchema,
  lumiMusicPlaybackResultSchema,
  lumiStreamEventSchema,
} from '#shared/schemas/lumi'
import { lumiContextForPath } from '~/features/lumi/utils/context'
import { parseSseBlock, splitSseBuffer } from '~/features/lumi/utils/sse'

/**
 * Estado de la elección: `pending` mientras el equipo responde; `playing` solo cuando el agente
 * comprobó que el vídeo avanza; `partial` si suena pero no se pudo minimizar el navegador. Los
 * demás vienen tal cual del Server.
 */
export type LumiMusicPlaybackStatus =
  | 'idle'
  | 'pending'
  | 'playing'
  | 'partial'
  | 'unverified'
  | 'failed'
  | 'offline'
  | 'expired'
  | 'busy'

const MUSIC_ERROR_STATES: readonly LumiMusicPlaybackState[] = [
  'BROWSER_UNAVAILABLE',
  'TAB_UNAVAILABLE',
  'NAVIGATION_FAILED',
  'VIDEO_UNAVAILABLE',
  'PLAYBACK_BLOCKED',
  'PLAYBACK_FAILED',
  'MINIMIZE_FAILED',
  'EXECUTION_TIMEOUT',
]

/** Progreso de la reproducción en el equipo, tal como lo informa el Server (estados verificados). */
export interface LumiMusicPlaybackView {
  /** Último estado recibido (puede ser de error). */
  state: LumiMusicPlaybackState | null
  /** Último estado alcanzado con éxito: hasta dónde llegó antes de un error. */
  reached: LumiMusicPlaybackState | null
  /** El agente reutilizó una pestaña o abrió una nueva. */
  tab: 'reused' | 'created' | null
}

/**
 * Reproductor de la tarjeta: lo último que verificó el agente y cuándo. Entre consultas la posición
 * avanza en el navegador; cada botón o refresco vuelve a sincronizarla con el equipo.
 */
export interface LumiMusicPlayerView {
  title: string
  videoId: string | null
  /** Segundos en `syncedAt`. */
  position: number
  duration: number
  paused: boolean
  volume: number | null
  muted: boolean
  ad: boolean
  /** Momento (ms) de la última lectura verificada. */
  syncedAt: number
  /** Acción en curso: los botones esperan su respuesta. */
  busy: LumiMusicControlAction | null
  /** Resultado de la última acción (o su error real). */
  message: string | null
  error: boolean
  /** Ya no hay música de Lumia en el equipo (navegador cerrado o sin vídeo). */
  gone: boolean
}

/** Un control del reproductor, con exactamente los valores de su acción. */
export interface LumiMusicControl {
  action: LumiMusicControlAction
  seconds?: number
  volume?: number
  change?: number
}

/** Vídeos de una búsqueda dudosa para que el usuario elija. Solo en pantalla. */
export interface LumiMusicCandidatesView {
  queryId: string
  query: string
  /** Conversación en la que se mostró la tarjeta: el Server comprueba que sea la misma. */
  conversationId: string
  deviceId: string | null
  candidates: Array<{
    id: string
    title: string
    artist: string
    duration: number
    thumbnailUrl: string | null
    type: 'song' | 'live' | 'cover' | 'remix' | 'official' | 'unknown'
  }>
  expiresAt: string
  selectedId: string | null
  status: LumiMusicPlaybackStatus
  statusMessage: string | null
  playback: LumiMusicPlaybackView | null
  /** Controles de la música elegida, cuando el equipo confirmó que suena. */
  player: LumiMusicPlayerView | null
}

/** Mensaje mostrado en el panel. Los estados transitorios solo existen en el navegador. */

export interface LumiViewMessage {
  key: string
  role: 'user' | 'assistant'
  content: string
  state: 'done' | 'pending' | 'streaming' | 'stopped' | 'failed'
  /** Razonamiento del modelo, solo para mostrar. No se guarda en el historial. */
  thinking?: string
  /** Pregunta enviada con búsqueda web activa. Solo para mostrar. */
  webSearch?: boolean
  /** Razonamiento aplicado al turno (también en modo automático). Solo para mostrar. */
  reasoning?: boolean
  /** Herramienta del Server usada en el turno (datos de Lumia). Solo para mostrar. */
  tool?: { name: string; label: string; rows: number; denied: boolean }
  /**
   * Registros, módulos y fuentes web de la respuesta (los arma el Server con datos reales). Se
   * guardan con el mensaje, así que también llegan al abrir una conversación del historial.
   */
  references?: LumiReference[]
  /** Acción en un equipo esperando respuesta: el chat la muestra con botones. Solo en pantalla. */
  confirmation?: LumiDesktopConfirmation
  /** Candidatos de música para seleccionar (CONFIRM level). Solo en pantalla. */
  musicCandidates?: LumiMusicCandidatesView
}

/** Confirmación de una acción del equipo (Lumia Desktop Agent) y cómo la respondió el usuario. */
export interface LumiDesktopConfirmation {
  id: string
  summary: string
  device: string
  /** Alcance de «no volver a preguntar» («abrir páginas de example.com»). */
  scope: string
  expiresAt: string
  answer?: 'yes' | 'yes_remember' | 'no'
}

/** Texto que se envía (y se ve en el chat) al pulsar cada botón. El Server lo entiende igual que escrito. */
const CONFIRMATION_TEXT = {
  yes: 'Sí',
  yes_remember: 'Sí, no vuelvas a preguntar',
  no: 'No',
} as const

export type LumiView = 'chat' | 'history' | 'review'
export type LumiMode = 'auto' | 'on' | 'off'
export type LumiConnection = 'idle' | 'ok' | 'error'

const HISTORY_LIMIT = 50
const INTERRUPTED_MESSAGE = 'La respuesta se interrumpió. Inténtalo de nuevo.'

/**
 * Estado y acciones de Lumi. Vive en useState y no persiste en el navegador: el historial real
 * está en el Server, por usuario.
 *
 * `generation` invalida los streams en vuelo cuando el usuario cambia de conversación:
 * un stream tardío no debe escribir en otra conversación.
 * El turno solo se guarda en el Server si llega `done`. Al detener, la respuesta parcial se
 * conserva en pantalla, pero no entra en el historial.
 */
function toViewMessage(m: LumiMessage): LumiViewMessage {
  return {
    key: `h-${m.id}`,
    role: m.role,
    content: m.content,
    state: 'done',
    ...(m.references.length ? { references: m.references } : {}),
  }
}

export function useLumi() {
  const open = useState<boolean>('lumi-open', () => false)
  const expanded = useState<boolean>('lumi-expanded', () => false)
  const minimized = useState<boolean>('lumi-minimized', () => false)
  const view = useState<LumiView>('lumi-view', () => 'chat')

  const messages = useState<LumiViewMessage[]>('lumi-messages', () => [])
  const conversationId = useState<string | null>('lumi-conversation-id', () => null)
  const draft = useState<string>('lumi-draft', () => '')
  const sending = useState<boolean>('lumi-sending', () => false)
  const connection = useState<LumiConnection>('lumi-connection', () => 'idle')
  const generation = useState<number>('lumi-generation', () => 0)
  const activeStream = useState<AbortController | null>('lumi-stream', () => null)
  /**
   * Controles del chat. "auto" deja la decisión al servidor; "on"/"off" la fuerzan.
   * En búsqueda web, solo la pregunta sale a internet, sin contexto de pantalla.
   */
  const webMode = useState<LumiMode>('lumi-web-mode', () => 'auto')
  /** Incluir los datos de la pantalla actual en el próximo mensaje. Activado por defecto. */
  const pageContextEnabled = useState<boolean>('lumi-page-context-enabled', () => true)
  const reasoningMode = useState<LumiMode>('lumi-reasoning-mode', () => 'auto')
  /** Longitud máxima de la respuesta (tokens) para los próximos mensajes. */
  const maxTokens = useState<number>('lumi-max-tokens', () => LUMI_RESPONSE_LENGTHS[0].value)

  const conversations = useState<LumiConversationSummary[]>('lumi-conversations', () => [])
  const historyLoading = useState<boolean>('lumi-history-loading', () => false)
  const historyError = useState<string | null>('lumi-history-error', () => null)
  /** Lo que Lumi está haciendo para este usuario en cualquier dispositivo (canal de sesión). */
  const remotePresence = useState<LumiPresence | null>('lumi-remote-presence', () => null)

  const { request } = useAdminApi()
  const auth = useAuth()
  const toast = useToast()
  const { confirm } = useConfirm()
  const route = useRoute()
  /** Pantalla actual, traducida a contexto de Lumi (null si no aplica). */
  const pageContext = computed<LumiContextInput | null>(() => lumiContextForPath(route.path))

  let keySeq = 0
  const nextKey = () => `m-${Date.now().toString(36)}-${(keySeq++).toString(36)}`

  function errorText(error: unknown): string {
    return toUiError(error).message || 'No se pudo completar la solicitud.'
  }

  function startNewGeneration() {
    generation.value += 1
    activeStream.value?.abort()
    activeStream.value = null
  }

  function newChat() {
    startNewGeneration()
    messages.value = []
    conversationId.value = null
    connection.value = 'idle'
    sending.value = false
    view.value = 'chat'
  }

  function replaceMessage(key: string, patch: Partial<Omit<LumiViewMessage, 'key' | 'role'>>) {
    messages.value = messages.value.map((m) => (m.key === key ? { ...m, ...patch } : m))
  }

  /**
   * Lee el stream SSE del BFF. Los errores previos al stream llegan como JSON y se lanzan con
   * la forma que entiende toUiError. Una sesión caducada cierra la sesión del admin.
   */
  async function streamChat(
    body: {
      message: string
      conversationId?: string
      context?: LumiContextInput
      reasoningMode: LumiMode
      webMode: LumiMode
      maxTokens: number
      confirmationId?: string
    },
    signal: AbortSignal,
    onEvent: (event: LumiStreamEvent) => void,
  ): Promise<void> {
    await postSse('/api/admin/lumi/chat/stream', body, signal, (name, json) => {
      const event = lumiStreamEventSchema.safeParse({
        type: name,
        ...(typeof json === 'object' && json !== null ? json : {}),
      })
      if (event.success) onEvent(event.data)
    })
  }

  /** POST que responde en SSE: entrega cada evento (`event:` + JSON de `data:`) en orden. */
  async function postSse(
    url: string,
    body: unknown,
    signal: AbortSignal | undefined,
    onMessage: (name: string, json: unknown) => void,
  ): Promise<void> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(body),
      signal,
    })

    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { code?: string; message?: string } | null
      const error = {
        statusCode: response.status,
        data: {
          code: data?.code ?? `HTTP_${response.status}`,
          message: data?.message ?? 'No se pudo completar la solicitud.',
        },
      }
      if (isSessionError(toUiError(error))) await auth.handleSessionLost()
      throw error
    }
    if (!response.body) throw new Error('Sin respuesta del asistente.')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const { blocks, rest } = splitSseBuffer(buffer)
        buffer = rest
        for (const block of blocks) {
          const parsed = parseSseBlock(block)
          if (!parsed) continue
          let json: unknown
          try {
            json = JSON.parse(parsed.data)
          } catch {
            continue
          }
          onMessage(parsed.event, json)
        }
      }
    } finally {
      reader.releaseLock()
    }
  }

  async function send(text?: string, options: { confirmationId?: string } = {}) {
    const content = (text ?? draft.value).trim()
    if (!content || sending.value || content.length > LUMI_MESSAGE_MAX) return

    const gen = generation.value
    const pendingKey = nextKey()
    messages.value = [
      ...messages.value,
      { key: nextKey(), role: 'user', content, state: 'done' },
      { key: pendingKey, role: 'assistant', content: '', state: 'pending' },
    ]
    if (text === undefined) draft.value = ''
    sending.value = true

    // «/music X», «/play X» y «/reproduce X» van por el chat como cualquier mensaje: el Server los
    // resuelve con la herramienta `device.play_music` (equipo, permisos, confirmación y verificación).

    // El contexto se toma al enviar: refleja la pantalla en la que el administrador escribió.
    // En modo web no se envía ningún contexto: solo la pregunta. Con el contexto desactivado,
    // tampoco se envía: Lumi responde sin datos de la pantalla.
    const context =
      webMode.value === 'on' || !pageContextEnabled.value ? undefined : (pageContext.value ?? undefined)
    const controller = new AbortController()
    activeStream.value = controller
    let answer = ''
    let thinking = ''
    let finished = false

    try {
      await streamChat(
        {
          message: content,
          ...(conversationId.value ? { conversationId: conversationId.value } : {}),
          ...(context ? { context } : {}),
          reasoningMode: reasoningMode.value,
          webMode: webMode.value,
          maxTokens: maxTokens.value,
          ...(options.confirmationId ? { confirmationId: options.confirmationId } : {}),
        },
        controller.signal,
        (event) => {
          if (gen !== generation.value) return
          if (event.type === 'mode') {
            replaceMessage(pendingKey, { webSearch: event.webSearch, reasoning: event.reasoning })
          } else if (event.type === 'tool') {
            replaceMessage(pendingKey, { tool: { name: event.name, label: event.label, rows: event.rows, denied: event.denied } })
          } else if (event.type === 'thinking') {
            thinking += event.text
            replaceMessage(pendingKey, { thinking, state: 'streaming' })
          } else if (event.type === 'token') {
            answer += event.text
            replaceMessage(pendingKey, { content: answer, state: 'streaming' })
          } else if (event.type === 'confirmation') {
            const { type: _type, ...confirmation } = event
            replaceMessage(pendingKey, { confirmation })
          } else if (event.type === 'music_candidates') {
            const { type: _type, deviceId, ...candidates } = event
            replaceMessage(pendingKey, {
              musicCandidates: {
                ...candidates,
                deviceId: deviceId ?? null,
                selectedId: null,
                status: 'idle',
                statusMessage: null,
                playback: null,
                player: null,
              },
            })
          } else if (event.type === 'references') {
            // Llega justo antes de `done`; se muestran cuando el mensaje queda terminado.
            replaceMessage(pendingKey, { references: event.references })
          } else if (event.type === 'done') {
            finished = true
            conversationId.value = event.conversationId
            replaceMessage(pendingKey, { content: answer, state: 'done' })
            connection.value = 'ok'
          } else if (event.type === 'error') {
            finished = true
            replaceMessage(pendingKey, { content: event.message, state: 'failed' })
            connection.value = 'error'
          }
        },
      )
      if (gen === generation.value && !finished) {
        replaceMessage(pendingKey, { content: answer || INTERRUPTED_MESSAGE, state: 'failed' })
        connection.value = 'error'
      }
    } catch (error) {
      if (gen !== generation.value) return
      if (controller.signal.aborted) {
        replaceMessage(pendingKey, { content: answer, state: 'stopped' })
      } else {
        replaceMessage(pendingKey, { content: errorText(error), state: 'failed' })
        connection.value = 'error'
      }
    } finally {
      if (activeStream.value === controller) activeStream.value = null
      if (gen === generation.value) sending.value = false
    }
  }

  /**
   * Responde a la tarjeta de confirmación del equipo. Envía el mismo texto que se podría escribir,
   * con el identificador de la acción: el Server solo ejecuta esa (una tarjeta antigua no confirma
   * otra más reciente). «No volver a preguntar» solo existe para el «sí».
   */
  async function answerConfirmation(messageKey: string, answer: 'yes' | 'yes_remember' | 'no') {
    const message = messages.value.find((m) => m.key === messageKey)
    const confirmation = message?.confirmation
    if (!confirmation || confirmation.answer || sending.value) return
    replaceMessage(messageKey, { confirmation: { ...confirmation, answer } })
    await send(CONFIRMATION_TEXT[answer], { confirmationId: confirmation.id })
  }

  function patchMusicCandidates(messageKey: string, patch: Partial<LumiMusicCandidatesView>) {
    const current = messages.value.find((m) => m.key === messageKey)?.musicCandidates
    if (current) replaceMessage(messageKey, { musicCandidates: { ...current, ...patch } })
  }

  /** Avanza el progreso de la tarjeta con un estado verificado. */
  function applyPlaybackState(messageKey: string, event: LumiMusicPlaybackEvent) {
    const current = messages.value.find((m) => m.key === messageKey)?.musicCandidates
    if (!current) return
    const previous = current.playback ?? { state: null, reached: null, tab: null }
    const failed = MUSIC_ERROR_STATES.includes(event.state)
    const tab = event.stage === 'tab.reused' ? 'reused' : event.stage === 'tab.created' ? 'created' : previous.tab
    patchMusicCandidates(messageKey, {
      playback: { state: event.state, reached: failed ? previous.reached : event.state, tab },
    })
  }

  /**
   * Pone el vídeo elegido en la tarjeta. Una sola elección a la vez por tarjeta. El progreso llega por
   * SSE en la respuesta de esta misma petición y solo se aplica si sus identificadores (búsqueda,
   * candidato, mensaje y conversación) son los de esta tarjeta: un evento de otra no la cambia.
   */
  async function selectMusicCandidate(messageKey: string, candidateId: string) {
    const view = messages.value.find((m) => m.key === messageKey)?.musicCandidates
    if (!view || view.status === 'pending' || view.status === 'expired') return
    if (Date.parse(view.expiresAt) <= Date.now()) {
      patchMusicCandidates(messageKey, {
        status: 'expired',
        statusMessage: 'Esta búsqueda ya caducó. Vuelve a pedir la canción.',
      })
      return
    }
    patchMusicCandidates(messageKey, {
      selectedId: candidateId,
      status: 'pending',
      statusMessage: null,
      playback: { state: null, reached: null, tab: null },
    })
    const ours = (ids: { queryId: string; candidateId: string; messageId: string | null; conversationId: string | null }) =>
      ids.queryId === view.queryId &&
      ids.candidateId === candidateId &&
      ids.messageId === messageKey &&
      (ids.conversationId === null || ids.conversationId === view.conversationId)

    let final: LumiMusicPlaybackResult | null = null
    try {
      await postSse(
        `/api/admin/lumi/music/selection/${view.queryId}/stream`,
        { candidateId, conversationId: view.conversationId, messageId: messageKey },
        undefined,
        (name, json) => {
          if (name === 'music_playback') {
            const event = lumiMusicPlaybackEventSchema.safeParse(json)
            if (event.success && ours(event.data)) applyPlaybackState(messageKey, event.data)
          } else if (name === 'music_playback_result') {
            const result = lumiMusicPlaybackResultSchema.safeParse(json)
            if (result.success && ours(result.data)) final = result.data
          }
        },
      )
    } catch (error) {
      patchMusicCandidates(messageKey, { status: 'failed', statusMessage: errorText(error) })
      return
    }
    const result = final as LumiMusicPlaybackResult | null
    if (!result) {
      patchMusicCandidates(messageKey, {
        status: 'failed',
        statusMessage: 'Se cortó la conexión antes de saber el resultado. Revisa el equipo antes de volver a intentarlo.',
      })
      return
    }
    if (result.state) applyPlaybackState(messageKey, { ...result, state: result.state })
    patchMusicCandidates(messageKey, { status: result.status, statusMessage: result.message })
    // Suena: la tarjeta pasa a ser el reproductor, con el estado real del equipo.
    if (result.status === 'playing' || result.status === 'partial') {
      await controlMusic(messageKey, { action: 'status' }, { silent: true })
    }
  }

  const EMPTY_PLAYER: LumiMusicPlayerView = {
    title: '',
    videoId: null,
    position: 0,
    duration: 0,
    paused: false,
    volume: null,
    muted: false,
    ad: false,
    syncedAt: 0,
    busy: null,
    message: null,
    error: false,
    gone: false,
  }

  function patchMusicPlayer(messageKey: string, patch: Partial<LumiMusicPlayerView>) {
    const current = messages.value.find((m) => m.key === messageKey)?.musicCandidates
    if (current) patchMusicCandidates(messageKey, { player: { ...(current.player ?? EMPTY_PLAYER), ...patch } })
  }

  /** Estado verificado por el agente → reproductor de la tarjeta. */
  function playerFrom(player: LumiMusicPlayer): Partial<LumiMusicPlayerView> {
    return {
      ...(player.title !== undefined ? { title: player.title } : {}),
      ...(player.video_id !== undefined ? { videoId: player.video_id } : {}),
      ...(player.position_s !== undefined ? { position: player.position_s } : {}),
      ...(player.duration_s !== undefined ? { duration: player.duration_s } : {}),
      ...(player.paused !== undefined && player.paused !== null ? { paused: player.paused } : {}),
      ...(player.volume !== undefined ? { volume: player.volume } : {}),
      ...(player.muted !== undefined ? { muted: player.muted } : {}),
      ...(player.ad !== undefined ? { ad: player.ad } : {}),
      syncedAt: Date.now(),
      gone: false,
    }
  }

  /**
   * Botón del reproductor (o refresco de su estado). Una acción a la vez por tarjeta; la tarjeta solo
   * muestra lo que el agente verificó. `silent`: refresco periódico, sin mensaje salvo que la música
   * ya no esté en el equipo.
   */
  async function controlMusic(messageKey: string, control: LumiMusicControl, options: { silent?: boolean } = {}) {
    const view = messages.value.find((m) => m.key === messageKey)?.musicCandidates
    if (!view?.deviceId || view.player?.busy) return
    patchMusicPlayer(messageKey, {
      busy: control.action,
      ...(options.silent ? {} : { message: null, error: false }),
    })
    try {
      const result = await request<LumiMusicControlResult>('/api/admin/lumi/music/control', {
        method: 'POST',
        body: { deviceId: view.deviceId, ...control },
      })
      if (result.ok && result.player) {
        patchMusicPlayer(messageKey, {
          ...playerFrom(result.player),
          busy: null,
          ...(options.silent || control.action === 'status' ? {} : { message: result.message, error: false }),
        })
        return
      }
      const gone = result.code === 'NO_MEDIA_TAB'
      patchMusicPlayer(messageKey, {
        busy: null,
        gone,
        ...(options.silent && !gone ? {} : { message: result.message, error: true }),
      })
    } catch (error) {
      patchMusicPlayer(messageKey, {
        busy: null,
        ...(options.silent ? {} : { message: errorText(error), error: true }),
      })
    }
  }

  /** Detiene la respuesta en curso. El Server cancela la generación y no guarda el turno. */
  function stop() {
    activeStream.value?.abort()
  }

  /** Reintenta la última pregunta que falló: quita la respuesta fallida y vuelve a enviar. */
  async function retryLast() {
    if (sending.value) return
    const list = messages.value
    const failedIndex = list.findIndex((m) => m.state === 'failed')
    if (failedIndex < 1) return
    const question = list[failedIndex - 1]
    if (!question || question.role !== 'user') return
    messages.value = list.filter((_, i) => i !== failedIndex - 1 && i !== failedIndex)
    await send(question.content)
  }

  async function loadHistory() {
    if (historyLoading.value) return
    historyLoading.value = true
    historyError.value = null
    try {
      conversations.value = await request<LumiConversationSummary[]>('/api/admin/lumi/conversations', {
        query: { limit: HISTORY_LIMIT, offset: 0 },
      })
    } catch (error) {
      historyError.value = errorText(error)
    } finally {
      historyLoading.value = false
    }
  }

  async function openConversation(id: string) {
    startNewGeneration()
    const gen = generation.value
    sending.value = false
    try {
      const detail = await request<LumiConversationDetail>(`/api/admin/lumi/conversations/${id}`)
      if (gen !== generation.value) return
      messages.value = detail.messages.map(toViewMessage)
      conversationId.value = detail.id
      connection.value = 'idle'
      view.value = 'chat'
    } catch (error) {
      toast.error('No se pudo abrir la conversación', errorText(error))
    }
  }

  /**
   * Otro dispositivo (LumiChat u otra pestaña) guardó un turno en la conversación abierta. Solo se
   * recarga si el Server tiene más respuestas que las que se ven: los turnos de esta pestaña ya están
   * en pantalla con sus tarjetas (confirmaciones, música), que no se guardan y se perderían.
   */
  async function syncConversation(id: string) {
    if (conversationId.value !== id || sending.value) return
    const gen = generation.value
    try {
      const detail = await request<LumiConversationDetail>(`/api/admin/lumi/conversations/${id}`)
      if (gen !== generation.value || sending.value || conversationId.value !== id) return
      const saved = detail.messages.filter((m) => m.role === 'assistant').length
      const shown = messages.value.filter((m) => m.role === 'assistant' && m.state === 'done').length
      if (saved > shown) messages.value = detail.messages.map(toViewMessage)
    } catch {
      // Sin cambios en pantalla: la conversación se recupera al volver a abrirla.
    }
  }

  /**
   * Se borró una conversación en otro dispositivo. Devuelve true si era la abierta (y se cerró).
   * Con un turno en curso no se toca la pantalla: el Server rechazará guardarlo y lo mostrará.
   */
  function forgetConversation(id: string): boolean {
    conversations.value = conversations.value.filter((c) => c.id !== id)
    if (conversationId.value !== id || sending.value) return false
    newChat()
    return true
  }

  async function deleteConversation(id: string) {
    const ok = await confirm({
      title: '¿Eliminar esta conversación?',
      description: 'Se borrarán sus mensajes. Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await request<{ ok: true }>(`/api/admin/lumi/conversations/${id}`, { method: 'DELETE' })
      conversations.value = conversations.value.filter((c) => c.id !== id)
      if (conversationId.value === id) newChat()
      toast.success('Conversación eliminada')
    } catch (error) {
      toast.error('No se pudo eliminar la conversación', errorText(error))
    }
  }

  /** Limpia todo al cambiar de usuario o cerrar sesión: nada de una sesión pasa a otra. */
  function reset() {
    newChat()
    conversations.value = []
    historyError.value = null
    remotePresence.value = null
    draft.value = ''
    reasoningMode.value = 'auto'
    webMode.value = 'auto'
    pageContextEnabled.value = true
    maxTokens.value = LUMI_RESPONSE_LENGTHS[0].value
    open.value = false
    expanded.value = false
    minimized.value = false
    view.value = 'chat'
  }

  function toggleOpen() {
    open.value = !open.value
    if (open.value) minimized.value = false
  }

  function close() {
    open.value = false
  }

  return {
    open,
    expanded,
    minimized,
    view,
    messages,
    conversationId,
    draft,
    sending,
    connection,
    conversations,
    historyLoading,
    historyError,
    pageContext,
    webMode,
    pageContextEnabled,
    reasoningMode,
    maxTokens,
    send,
    answerConfirmation,
    selectMusicCandidate,
    controlMusic,
    stop,
    retryLast,
    newChat,
    loadHistory,
    openConversation,
    deleteConversation,
    remotePresence,
    syncConversation,
    forgetConversation,
    reset,
    toggleOpen,
    close,
  }
}
