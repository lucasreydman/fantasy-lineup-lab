// Works out the league picker's lines off the main thread, so the list can be used meanwhile.
import { checkDesk, type CheckMessage } from './leagueCheck'

const desk = checkDesk((r) => self.postMessage(r))
self.onmessage = (e: MessageEvent<CheckMessage>) => desk(e.data)
