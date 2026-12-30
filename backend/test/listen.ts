import { createServer, type RequestListener, type Server } from 'node:http';

import { listenLocally } from './standard/api.js';

/** Serves `app` on a random port that `fetch` accepts: `listen(0)` alone sometimes gives a refused one ("bad port"). */
export async function listen(app: RequestListener): Promise<Server> {
  const server = createServer(app);
  await listenLocally(server);
  return server;
}
