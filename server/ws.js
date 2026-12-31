'use strict';

/*
 * 轻量 WebSocket 服务端（RFC 6455），零第三方依赖。
 * 只支持文本帧、分片、ping/pong、close；拒绝扩展与二进制帧。
 */
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { TextDecoder } = require('node:util');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const utf8 = new TextDecoder('utf-8', { fatal: true });

function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || '');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | (opcode & 0x0f);
  return Buffer.concat([header, data]);
}

class WsConnection extends EventEmitter {
  constructor(socket, options) {
    super();
    this.socket = socket;
    this.options = Object.assign({ maxPayload: 32 * 1024 }, options || {});
    this.buffer = Buffer.alloc(0);
    this.fragments = null;
    this.fragmentOpcode = null;
    this.fragmentSize = 0;
    this.closed = false;
    this.closeSent = false;
    this.lastSeen = Date.now();
    this.isAlive = true;
    this.remoteAddress = socket.remoteAddress || '';

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', () => this._finishClose());
    socket.on('close', () => this._finishClose());
    socket.on('end', () => this._finishClose());
  }

  _finishClose() {
    if (this.closed) return;
    this.closed = true;
    this.isAlive = false;
    this.emit('close');
  }

  _fail(code, reason) {
    if (this.closed) return;
    this.close(code, reason || '');
    // 给关闭帧一点时间写出，再强制断开。
    setTimeout(() => {
      if (!this.socket.destroyed) this.socket.destroy();
    }, 200).unref();
  }

  _onData(chunk) {
    if (this.closed) return;
    this.lastSeen = Date.now();
    this.isAlive = true;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;

    try {
      while (!this.closed && this._parseOne()) { /* keep parsing */ }
    } catch (err) {
      this._fail(1011, 'internal error');
      this.emit('error', err);
    }
  }

  _parseOne() {
    const buf = this.buffer;
    if (buf.length < 2) return false;
    const b0 = buf[0];
    const b1 = buf[1];
    const fin = (b0 & 0x80) !== 0;
    const rsv = b0 & 0x70;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let offset = 2;

    if (rsv !== 0) {
      this._fail(1002, 'reserved bits set');
      return false;
    }
    if (!masked) {
      this._fail(1002, 'client frames must be masked');
      return false;
    }
    if (payloadLen === 126) {
      if (buf.length < 4) return false;
      payloadLen = buf.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (buf.length < 10) return false;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
        this._fail(1009, 'payload too large');
        return false;
      }
      payloadLen = Number(big);
      offset = 10;
    }
    if (payloadLen > this.options.maxPayload) {
      this._fail(1009, 'payload too large');
      return false;
    }
    if (buf.length < offset + 4) return false;
    const mask = buf.subarray(offset, offset + 4);
    offset += 4;
    if (buf.length < offset + payloadLen) return false;

    const payload = Buffer.allocUnsafe(payloadLen);
    for (let i = 0; i < payloadLen; i++) payload[i] = buf[offset + i] ^ mask[i & 3];
    this.buffer = buf.subarray(offset + payloadLen);

    // 控制帧必须 FIN 且负载不超过 125 字节。
    if (opcode >= 0x8 && (!fin || payloadLen > 125)) {
      this._fail(1002, 'invalid control frame');
      return false;
    }

    switch (opcode) {
      case 0x0: { // continuation
        if (!this.fragments) { this._fail(1002, 'unexpected continuation'); return false; }
        this.fragments.push(payload);
        this.fragmentSize += payload.length;
        if (this.fragmentSize > this.options.maxPayload) { this._fail(1009, 'payload too large'); return false; }
        if (fin) {
          const full = Buffer.concat(this.fragments);
          const fragOpcode = this.fragmentOpcode;
          this.fragments = null; this.fragmentOpcode = null; this.fragmentSize = 0;
          if (fragOpcode === 0x1) this._deliverText(full);
          else { this._fail(1003, 'binary not supported'); return false; }
        }
        return true;
      }
      case 0x1: { // text
        if (this.fragments) { this._fail(1002, 'new data frame during fragmented message'); return false; }
        if (fin) {
          this._deliverText(payload);
        } else {
          this.fragments = [payload];
          this.fragmentOpcode = 0x1;
          this.fragmentSize = payload.length;
        }
        return true;
      }
      case 0x2: // binary
        this._fail(1003, 'binary not supported');
        return false;
      case 0x8: { // close
        let code = 1000;
        if (payload.length === 1) { this._fail(1002, 'bad close payload'); return false; }
        if (payload.length >= 2) code = payload.readUInt16BE(0);
        if (!this.closeSent) {
          this.closeSent = true;
          try { this.socket.write(encodeFrame(0x8, payload.subarray(0, 125))); } catch (_) {}
        }
        this.closed = true;
        this.emit('close');
        try { this.socket.end(); } catch (_) {}
        return false;
      }
      case 0x9: // ping
        this._sendFrame(0xA, payload);
        return true;
      case 0xA: // pong
        this.isAlive = true;
        this.emit('pong', payload);
        return true;
      default:
        this._fail(1002, 'unknown opcode');
        return false;
    }
  }

  _deliverText(buffer) {
    let text;
    try {
      text = utf8.decode(buffer);
    } catch (_) {
      this._fail(1007, 'invalid utf8');
      return;
    }
    this.emit('message', text);
  }

  _sendFrame(opcode, payload) {
    if (this.closed || this.closeSent || this.socket.destroyed) return false;
    try {
      this.socket.write(encodeFrame(opcode, payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  send(text) {
    return this._sendFrame(0x1, Buffer.from(String(text), 'utf8'));
  }

  sendJSON(value) {
    return this.send(JSON.stringify(value));
  }

  ping() {
    return this._sendFrame(0x9, Buffer.alloc(0));
  }

  close(code, reason) {
    if (this.closeSent || this.socket.destroyed) {
      this._finishClose();
      return;
    }
    this.closeSent = true;
    const c = Number.isFinite(code) ? code : 1000;
    const r = Buffer.from(String(reason || ''), 'utf8').subarray(0, 123);
    const payload = Buffer.alloc(2 + r.length);
    payload.writeUInt16BE(c, 0);
    r.copy(payload, 2);
    try { this.socket.write(encodeFrame(0x8, payload)); } catch (_) {}
    try { this.socket.end(); } catch (_) {}
    setTimeout(() => { if (!this.socket.destroyed) this.socket.destroy(); }, 300).unref();
  }

  terminate() {
    this.closeSent = true;
    try { this.socket.destroy(); } catch (_) {}
    this._finishClose();
  }
}

class WebSocketHub extends EventEmitter {
  constructor(options) {
    super();
    this.options = Object.assign({ path: '/ws', maxPayload: 32 * 1024, heartbeatMs: 25000 }, options || {});
    this.connections = new Set();
    this._heartbeat = null;
  }

  attach(server) {
    server.on('upgrade', (req, socket, head) => this.handleUpgrade(req, socket, head));
    this._heartbeat = setInterval(() => this._checkHeartbeat(), this.options.heartbeatMs);
    this._heartbeat.unref();
    return this;
  }

  _reject(socket, status, body) {
    try {
      socket.write('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
    } catch (_) {}
    try { socket.destroy(); } catch (_) {}
  }

  handleUpgrade(req, socket, head) {
    socket.on('error', () => {});
    let pathname;
    try { pathname = new URL(req.url, 'http://localhost').pathname; } catch (_) { pathname = ''; }
    if (pathname !== this.options.path) return this._reject(socket, '404 Not Found', 'WebSocket endpoint not found');
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    const key = req.headers['sec-websocket-key'];
    const version = req.headers['sec-websocket-version'];
    if (upgrade !== 'websocket' || !key || version !== '13') return this._reject(socket, '400 Bad Request', 'Bad WebSocket handshake');
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
    );
    const conn = new WsConnection(socket, { maxPayload: this.options.maxPayload });
    this.connections.add(conn);
    conn.on('close', () => this.connections.delete(conn));
    this.emit('connection', conn, req);
    if (head && head.length) conn._onData(head);
  }

  _checkHeartbeat() {
    const now = Date.now();
    for (const conn of this.connections) {
      if (now - conn.lastSeen > this.options.heartbeatMs * 2.6) {
        conn.terminate();
      } else if (!conn.isAlive) {
        conn.terminate();
      } else {
        conn.isAlive = false;
        conn.ping();
      }
    }
  }

  close() {
    if (this._heartbeat) clearInterval(this._heartbeat);
    for (const conn of Array.from(this.connections)) conn.close(1001, 'server shutting down');
  }
}

module.exports = { WebSocketHub, WsConnection, encodeFrame };
