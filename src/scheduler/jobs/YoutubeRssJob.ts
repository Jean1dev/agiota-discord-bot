import { IJob } from '../IJob'
import { LIXO_CHANNEL } from '../../discord/DiscordConstants'
import { isFeriadoHoje } from '../../shared/utils/feriados-br'
import { saveYoutubeVideos, findTopWatchedYoutubeChannels } from '../../infrastructure/database/MongoRepository'
import { youtubeRssService, sendToChannel } from '../../services'
import { appEvents } from '../../shared/events/AppEvents'
import captureException from '../../observability/Sentry'
import { createLogger } from '../../shared/logger/Logger'

const log = createLogger('YoutubeRssJob')

/**
 * Runs daily at 08:16 (including Sunday). Skips Brazilian holidays.
 * On Sundays, the top 10 most-watched channels are excluded from the search.
 * Fetches YouTube RSS feed, persists new videos, and sends a Telegram notification.
 */
export class YoutubeRssJob implements IJob {
  readonly cronExpression = '16 8 * * *'

  async run(): Promise<void> {
    if (await isFeriadoHoje()) return
    try {
      const isSunday = new Date().getDay() === 0
      const excluded = isSunday ? await findTopWatchedYoutubeChannels(10) : []
      const videos = await youtubeRssService.runAndNotify(excluded) as any[]
      if (videos.length) {
        await saveYoutubeVideos(videos)
        appEvents.emit('enviar-mensagem-telegram', `seus videos estao prontos https://my-youtube-manager.vercel.app/`)
      }
      
    } catch (err) {
      const msg = `[YouTube RSS] Erro no processamento: ${(err as Error).message}`
      log.error({ err }, msg)
      captureException(err, true)
      sendToChannel(LIXO_CHANNEL, msg)
    }
  }
}
