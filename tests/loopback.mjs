import { randomInt } from 'node:crypto'
import { once } from 'node:events'

// A custom OS ephemeral range can include ports blocked by fetch and Chromium.
// Bind directly in the high range so parallel tests never race a free-port probe.
export async function listenLoopback(server) {
  for (let attempt = 0; ; attempt++) {
    try {
      server.listen(randomInt(49152, 65536), '127.0.0.1')
      await once(server, 'listening')
      return 'http://127.0.0.1:' + server.address().port
    } catch (error) {
      if (attempt >= 7 || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
    }
  }
}
