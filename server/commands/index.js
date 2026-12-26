import { org } from './org.js';
import { events } from './events.js';
import { cash } from './cash.js';
import { trade } from './trade.js';
import { admin } from './admin.js';
import { prep } from './prep.js';
import { scanCommands } from '../scan.js';
import { agent } from './agent.js';
export const COMMANDS = { ...org, ...events, ...cash, ...trade, ...prep, ...admin, ...scanCommands, ...agent };
