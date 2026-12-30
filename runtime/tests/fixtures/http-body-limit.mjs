// Use a separate server event loop. A client on the same event loop can miss
// an early socket close while it is still writing the POST.
import { createServer } from 'node:http';
import { parentPort, workerData } from 'node:worker_threads';
import { readBodyWithPolicy } from '../../dist/server/router.js';
import { sendJson } from '../../dist/server/http-security.js';

const server = createServer(async (req, res) => {
  try {
    const body = await readBodyWithPolicy(req, workerData);
    sendJson(res, 200, { bytes: body.length });
  } catch (error) {
    res.setHeader('connection', 'close');
    sendJson(res, error.httpStatus, { code: error.code, message: error.message });
  }
});
server.listen(0, '127.0.0.1', () => parentPort.postMessage('http://127.0.0.1:' + server.address().port));
