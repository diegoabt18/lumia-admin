import { lumiMusicControlInputSchema, lumiMusicControlResultSchema } from '#shared/schemas/lumi'
import { parseUpstream } from '../../../../utils/request-input'
import { serverApi } from '../../../../utils/server-api'
import { toBffError } from '../../../../utils/upstream'
import { readValidatedJson } from '../../../../utils/validation'

/**
 * POST /api/admin/lumi/music/control (Server: lumi.use + permiso de controlar el navegador del
 * equipo). Botones del reproductor de la tarjeta musical: pausa, reanudar, siguiente, anterior,
 * adelantar, volumen o estado. El Server hace lo mismo que la orden del chat y responde con el
 * estado que verificó el agente.
 */
export default defineEventHandler(async (event) => {
  const input = await readValidatedJson(event, lumiMusicControlInputSchema)
  try {
    return parseUpstream(
      lumiMusicControlResultSchema,
      await serverApi(event, '/api/admin/lumi/music/control', { method: 'POST', body: input }),
      'POST /admin/lumi/music/control',
    )
  } catch (error) {
    toBffError(error)
  }
})
