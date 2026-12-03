import { AsyncLocalStorage } from 'node:async_hooks';

/** Ephemeral inbound authorization; never persisted with a turn or business record. */
export const requestCredentials = new AsyncLocalStorage<Readonly<{ cookie: string }>>();
