/**
 * Minimal RFC 6455 server: one HTTP listener that upgrades to WebSocket and hands each
 * connection a text-frame API. No masking on the server side, no extensions, no subprotocols.
 * @module figma-bridge/ws
 */

import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
// One reply carries at most a 2x PNG export of a desktop frame as base64.
const MAX_PAYLOAD = 16 * 1024 * 1024

/**
 * Start a WebSocket listener.
 * @param {object} options - listener options.
 * @param {number} options.port - TCP port to bind; `0` picks a free port shared by every host.
 * @param {string[]} [options.hosts] - loopback interfaces to bind; defaults to both IPv4 and IPv6 loopback so `localhost` reaches the relay.
 * @param {(conn: object) => void} options.onConnection - called once per accepted socket.
 * @returns {Promise<{port: number, close: () => Promise<void>}>} handle for the running listeners.
 */
export async function createWebSocketServer({ port, hosts = ['127.0.0.1', '::1'], onConnection }) {
  const respondNotFound = (req, res) => {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('figma-bridge: websocket endpoint only\n')
  }

  const sockets = new Set()

  const upgrade = (req, socket) => {
    const key = req.headers['sec-websocket-key']
    if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.destroy()
      return
    }
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    const accept = createHash('sha1').update(key + GUID).digest('base64')
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n'))
    onConnection(createConnection(socket))
  }

  const listen = (host, listenPort) => new Promise((resolve, reject) => {
    const server = createServer(respondNotFound)
    server.on('upgrade', upgrade)
    server.once('error', reject)
    server.listen(listenPort, host, () => {
      server.off('error', reject)
      resolve(server)
    })
  })

  const servers = []
  let resolvedPort = port
  for (const host of hosts) {
    try {
      const server = await listen(host, resolvedPort)
      servers.push(server)
      if (resolvedPort === 0) resolvedPort = server.address().port
    } catch (error) {
      const first = servers.length === 0
      const unavailable = ['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EADDRINUSE'].includes(error.code)
      if (first || !unavailable) throw error
    }
  }

  return {
    port: resolvedPort,
    close: () => {
      for (const socket of sockets) socket.destroy()
      return Promise.all(servers.map((server) => new Promise((resolve) => server.close(() => resolve()))))
    },
  }
}

/**
 * Wrap one upgraded socket.
 * @param {import('node:net').Socket} socket - the upgraded TCP socket.
 * @returns {object & {lastSeen: number, ping: () => void, terminate: () => void}} connection with `send`, `close`, `ping`, `terminate`, `onmessage`, `onclose`, and `lastSeen`.
 */
function createConnection(socket) {
  let buffer = Buffer.alloc(0)
  let fragments = []
  let closed = false
  let notified = false

  const conn = {
    onmessage: () => {},
    onclose: () => {},
    /** Epoch milliseconds of the last frame received from the client; a heartbeat with no frame past its deadline is a dead socket. */
    lastSeen: Date.now(),
    send(data) {
      if (closed) return
      const text = typeof data === 'string' ? data : JSON.stringify(data)
      socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8')))
    },
    /** Send a protocol-level ping; browsers answer with a pong without involving page script. */
    ping() {
      if (closed) return
      socket.write(encodeFrame(0x9, Buffer.from('ping', 'utf8')))
    },
    /** Drop the socket without a close handshake, for a peer that stopped answering. */
    terminate() {
      closed = true
      socket.destroy()
    },
    close(code = 1000, reason = '') {
      if (closed) return
      closed = true
      socket.write(encodeFrame(0x8, closePayload(code, reason)))
      socket.end()
    },
  }

  const notifyClose = () => {
    if (notified) return
    notified = true
    conn.onclose()
  }

  socket.on('data', (chunk) => {
    conn.lastSeen = Date.now()
    buffer = Buffer.concat([buffer, chunk])
    try {
      for (;;) {
        const frame = parseFrame(buffer)
        if (!frame) return
        conn.lastSeen = Date.now()
        buffer = buffer.subarray(frame.consumed)
        if (frame.opcode === 0x8) {
          conn.close()
          notifyClose()
          return
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeFrame(0xa, frame.payload))
          continue
        }
        if (frame.opcode === 0x1 || frame.opcode === 0x0) {
          fragments.push(frame.payload)
          if (!frame.fin) continue
          const text = Buffer.concat(fragments).toString('utf8')
          fragments = []
          let parsed
          try {
            parsed = JSON.parse(text)
          } catch {
            continue
          }
          conn.onmessage(parsed, text)
        }
      }
    } catch {
      conn.close(1002, 'protocol error')
    }
  })

  socket.on('close', () => {
    closed = true
    notifyClose()
  })
  socket.on('error', () => socket.destroy())

  return conn
}

/**
 * Parse one frame from the head of a buffer.
 * @param {Buffer} buffer - accumulated bytes.
 * @returns {{fin: boolean, opcode: number, payload: Buffer, consumed: number} | null} frame, or null when incomplete.
 */
function parseFrame(buffer) {
  if (buffer.length < 2) return null
  const fin = (buffer[0] & 0x80) !== 0
  const opcode = buffer[0] & 0x0f
  const masked = (buffer[1] & 0x80) !== 0
  let length = buffer[1] & 0x7f
  let offset = 2
  if (length === 126) {
    if (buffer.length < offset + 2) return null
    length = buffer.readUInt16BE(offset)
    offset += 2
  } else if (length === 127) {
    if (buffer.length < offset + 8) return null
    const high = buffer.readUInt32BE(offset)
    const low = buffer.readUInt32BE(offset + 4)
    if (high !== 0) throw new RangeError('frame too large')
    length = low
    offset += 8
  }
  if (length > MAX_PAYLOAD) throw new RangeError('frame too large')
  if (!masked) throw new RangeError('client frame must be masked')
  if (buffer.length < offset + 4 + length) return null
  const mask = buffer.subarray(offset, offset + 4)
  offset += 4
  const payload = Buffer.from(buffer.subarray(offset, offset + length))
  for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
  return { fin, opcode, payload, consumed: offset + length }
}

/**
 * Encode one unmasked server frame.
 * @param {number} opcode - frame opcode.
 * @param {Buffer} payload - frame payload.
 * @returns {Buffer} encoded frame.
 */
function encodeFrame(opcode, payload) {
  const length = payload.length
  let header
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length])
  } else if (length < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeUInt32BE(0, 2)
    header.writeUInt32BE(length, 6)
  }
  return Buffer.concat([header, payload])
}

/**
 * Build a close-frame payload.
 * @param {number} code - status code.
 * @param {string} reason - human-readable reason.
 * @returns {Buffer} payload with the code and UTF-8 reason.
 */
function closePayload(code, reason) {
  const text = Buffer.from(reason, 'utf8').subarray(0, 123)
  const payload = Buffer.alloc(2 + text.length)
  payload.writeUInt16BE(code, 0)
  text.copy(payload, 2)
  return payload
}