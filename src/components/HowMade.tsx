import { howMade, useWay } from '../lib/lazer'

/** How LAZER's numbers are made, by the model that made the ones in use. */
export const HowMade = () => <>{howMade(useWay())}</>
