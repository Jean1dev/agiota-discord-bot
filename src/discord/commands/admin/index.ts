import { AdminGuard } from '../../guards/AdminGuard'
import { ConfigAuthorizationService } from '../../guards/AuthorizationService'
import { RestartCommand } from './RestartCommand'
import { MeConecteiCommand } from './MeConecteiCommand'
import { UpdateMonthlySpendingCommand } from './UpdateMonthlySpendingCommand'
import { SyncCommand } from './SyncCommand'

const auth = new ConfigAuthorizationService(process.env.ADMIN_DISCORD_USER_IDS ?? '')
const adminGuard = new AdminGuard(auth)

const restartCommand = adminGuard.protect(new RestartCommand())
const meConecteiCommand = adminGuard.protect(new MeConecteiCommand())
const updateMonthlySpendingCommand = adminGuard.protect(new UpdateMonthlySpendingCommand())
const syncCommand = adminGuard.protect(new SyncCommand())

export const restartHandler = restartCommand.asNoArgsHandler()
export const meconecteiHandler = meConecteiCommand.asHandler()
export const updateMonthlySpendingHandler = updateMonthlySpendingCommand.asNoArgsHandler()
export const syncHandler = syncCommand.asNoArgsHandler()
