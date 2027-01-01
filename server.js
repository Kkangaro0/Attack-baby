'use strict';

/*
 * 打堡 · 零依赖游戏服务器
 * 启动：node server.js
 * 环境变量：PORT、HOST、TURN_MS、REVEAL_MS、GRACE_MS
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Rules = require('./shared/rules.js');
const { WebSocketHub } = require('./server/ws.js');
const { createGithubRecordsService, RecordError } = require('./server/github-records.js');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'shared');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_RE = /^[A-Z2-9]{4}$/;
const AI_RECORD_MAX_BODY = 256 * 1024;
const AI_RECORD_WINDOW_MS = 10 * 60 * 1000;
const AI_RECORD_HOUR_MS = 60 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws: wss:",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'"
].join('; ');

function toNonNegInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function toPositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

function cleanName(input) {
  let s = String(input == null ? '' : input)
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = Array.from(s).slice(0, 12).join('');
  return s || '无名堡主';
}

function getLanUrls(port) {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;
      urls.push('http://' + info.address + ':' + port + '/');
    }
  }
  return Array.from(new Set(urls));
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', CSP);
}

function sendJSON(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function createGameServer(options) {
  options = options || {};
  const config = {
    port: options.port !== undefined ? toNonNegInt(options.port, 3000) : toNonNegInt(process.env.PORT, 3000),
    host: options.host || process.env.HOST || '0.0.0.0',
    turnMs: options.turnMs !== undefined ? toNonNegInt(options.turnMs, 30000) : toNonNegInt(process.env.TURN_MS, 30000),
    revealMs: options.revealMs !== undefined ? toNonNegInt(options.revealMs, 4500) : toNonNegInt(process.env.REVEAL_MS, 4500),
    graceMs: options.graceMs !== undefined ? toNonNegInt(options.graceMs, 60000) : toNonNegInt(process.env.GRACE_MS, 60000),
    helloTimeoutMs: options.helloTimeoutMs !== undefined ? toNonNegInt(options.helloTimeoutMs, 10000) : 10000,
    silent: !!options.silent
  };
  const githubRecords = createGithubRecordsService(options.githubRecords || {
    token: process.env.GITHUB_RECORDS_TOKEN,
    repo: process.env.GITHUB_RECORDS_REPO,
    label: process.env.GITHUB_RECORDS_LABEL,
    apiBase: process.env.GITHUB_RECORDS_API
  });
  const aiRecordRate = options.aiRecordRate || {};
  const aiRecordMaxPerIp = toPositiveInt(
    aiRecordRate.maxPerIp !== undefined ? aiRecordRate.maxPerIp : process.env.AI_RECORD_MAX_PER_IP,
    10
  );
  const aiRecordMaxPerHour = toPositiveInt(
    aiRecordRate.maxPerHour !== undefined ? aiRecordRate.maxPerHour : process.env.AI_RECORD_MAX_PER_HOUR,
    300
  );

  const rooms = new Map();
  const sessions = new Map();
  const sessionsById = new Map();
  const connStates = new Map();
  const aiRecordIpHits = new Map();
  let aiRecordGlobalHits = [];
  let actualPort = config.port;
  let tickTimer = null;
  let closing = false;

  if (!config.silent && githubRecords.configProblem && options.githubRecords) {
    console.warn('  AI 读招回传未启用：' + githubRecords.configProblem);
  }

  const httpServer = http.createServer(handleHttp);
  const wss = new WebSocketHub({ path: '/ws', maxPayload: 32768, heartbeatMs: 25000 });
  wss.attach(httpServer);

  function log() {
    if (!config.silent) console.log.apply(console, arguments);
  }

  function lanUrls() {
    return getLanUrls(actualPort);
  }

  function makeSession(name) {
    return {
      token: crypto.randomBytes(24).toString('base64url'),
      id: crypto.randomBytes(8).toString('hex'),
      name: cleanName(name),
      ws: null,
      roomCode: null,
      disconnectTimer: null
    };
  }

  function makeSeat(session) {
    return {
      sessionId: session.id,
      name: session.name,
      connected: !!session.ws,
      wins: 0,
      state: null,
      submitted: null,
      autoPicked: false,
      rematch: false
    };
  }

  function seatIndexFor(room, sessionId) {
    for (let i = 0; i < 2; i++) {
      if (room.seats[i] && room.seats[i].sessionId === sessionId) return i;
    }
    return -1;
  }

  function roomFor(session) {
    return session.roomCode ? rooms.get(session.roomCode) || null : null;
  }

  function send(session, payload) {
    if (!session || !session.ws) return;
    try { session.ws.sendJSON(payload); } catch (_) {}
  }

  function sendError(session, code, message) {
    send(session, { type: 'error', code: code, message: message });
  }

  function publicRoomList() {
    const list = [];
    for (const room of rooms.values()) {
      if (room.visibility !== 'public' || room.status !== 'waiting') continue;
      if (!room.seats[0] || !room.seats[0].connected || room.seats[1]) continue;
      list.push({ code: room.code, hostName: room.seats[0].name, createdAt: room.createdAt });
    }
    list.sort(function (a, b) { return a.createdAt - b.createdAt; });
    return list;
  }

  function lobbyPayload() {
    let online = 0;
    for (const s of sessions.values()) if (s.ws) online += 1;
    return { type: 'lobby', rooms: publicRoomList(), online: online, serverNow: Date.now() };
  }

  function sendLobby(session) {
    if (session && session.ws && !session.roomCode) send(session, lobbyPayload());
  }

  function broadcastLobby() {
    const payload = JSON.stringify(lobbyPayload());
    for (const session of sessions.values()) {
      if (session.ws && !session.roomCode) {
        try { session.ws.send(payload); } catch (_) {}
      }
    }
  }

  function seatSnapshot(seat) {
    return { name: seat.name, connected: seat.connected, wins: seat.wins, submitted: !!seat.submitted, rematch: !!seat.rematch };
  }

  function buildRoomSnapshot(room, session) {
    const my = seatIndexFor(room, session.id);
    const other = my === 0 ? 1 : 0;
    const selfSeat = my >= 0 ? room.seats[my] : null;
    const oppSeat = room.seats[other] || null;
    const snapshot = {
      type: 'room',
      room: {
        code: room.code,
        visibility: room.visibility,
        hostId: room.hostId,
        status: room.status,
        turn: room.turn,
        serverNow: Date.now(),
        deadline: room.status === 'choosing' ? room.deadline : null,
        revealUntil: room.status === 'revealed' ? room.revealUntil : null,
        players: room.seats.map(function (seat, i) { return seat ? Object.assign({ seat: i, isHost: room.hostId === seat.sessionId }, seatSnapshot(seat)) : null; }).filter(Boolean),
        you: selfSeat ? {
          seat: my, name: selfSeat.name, connected: selfSeat.connected, wins: selfSeat.wins,
          state: selfSeat.state, submitted: !!selfSeat.submitted, rematch: !!selfSeat.rematch
        } : null,
        opponent: oppSeat ? {
          seat: other, name: oppSeat.name, connected: oppSeat.connected, wins: oppSeat.wins,
          state: oppSeat.state ? { bank: oppSeat.state.bank, ice: oppSeat.state.ice } : null,
          submitted: !!oppSeat.submitted, rematch: !!oppSeat.rematch
        } : null,
        lastRound: room.lastRound,
        winnerSeat: room.winnerSeat
      }
    };
    return snapshot;
  }

  function sendRoom(room, session) {
    if (!session || !session.ws) return;
    try { session.ws.sendJSON(buildRoomSnapshot(room, session)); }
    catch (err) { if (process.env.DABAO_DEBUG) console.error('sendRoom failed:', err); }
  }

  function broadcastRoom(room) {
    for (const seat of room.seats) {
      if (!seat) continue;
      const s = sessionsById.get(seat.sessionId);
      if (s) sendRoom(room, s);
    }
  }

  function newRoom(session, visibility) {
    let code;
    do {
      code = '';
      const bytes = crypto.randomBytes(4);
      for (let i = 0; i < 4; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    } while (rooms.has(code));
    const seat = makeSeat(session);
    const room = {
      code: code,
      visibility: visibility === 'private' ? 'private' : 'public',
      hostId: session.id,
      createdAt: Date.now(),
      seats: [seat, null],
      status: 'waiting',
      turn: 0,
      deadline: null,
      revealUntil: null,
      lastRound: null,
      winnerSeat: null
    };
    rooms.set(code, room);
    session.roomCode = code;
    return room;
  }

  function startGame(room) {
    const now = Date.now();
    for (const seat of room.seats) {
      if (!seat) continue;
      seat.state = Rules.freshState();
      seat.submitted = null;
      seat.autoPicked = false;
      seat.rematch = false;
    }
    room.turn = 1;
    room.status = 'choosing';
    room.winnerSeat = null;
    room.lastRound = null;
    room.revealUntil = null;
    room.deadline = config.turnMs > 0 ? now + config.turnMs : null;
  }

  function joinRoom(session, code) {
    if (session.roomCode) {
      sendError(session, 'already_in_room', '你已经在一个房间里了。');
      return false;
    }
    code = String(code == null ? '' : code).trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      sendError(session, 'room_not_found', '房间不存在或已结束。');
      return false;
    }
    if (room.status !== 'waiting' || room.seats[0] && room.seats[1]) {
      sendError(session, 'room_unavailable', '房间已满或对局已经开始。');
      return false;
    }
    const index = room.seats[0] ? 1 : 0;
    room.seats[index] = makeSeat(session);
    session.roomCode = code;
    if (session.disconnectTimer) { clearTimeout(session.disconnectTimer); session.disconnectTimer = null; }
    startGame(room);
    broadcastRoom(room);
    broadcastLobby();
    return true;
  }

  function leaveRoom(session) {
    const code = session.roomCode;
    if (session.disconnectTimer) { clearTimeout(session.disconnectTimer); session.disconnectTimer = null; }
    if (!code) {
      send(session, { type: 'left' });
      sendLobby(session);
      return;
    }
    const room = rooms.get(code);
    session.roomCode = null;
    if (room) {
      rooms.delete(code);
      for (const seat of room.seats) {
        if (!seat || seat.sessionId === session.id) continue;
        const other = sessionsById.get(seat.sessionId);
        if (!other) continue;
        other.roomCode = null;
        if (other.disconnectTimer) { clearTimeout(other.disconnectTimer); other.disconnectTimer = null; }
        send(other, { type: 'room_closed', reason: 'opponent_left' });
      }
    }
    send(session, { type: 'left' });
    broadcastLobby();
  }

  function resolveRoomRound(room, now) {
    const seat0 = room.seats[0];
    const seat1 = room.seats[1];
    if (!seat0 || !seat1 || !seat0.state || !seat1.state || !seat0.submitted || !seat1.submitted) return;
    const autoSeats = [];
    if (seat0.autoPicked) autoSeats.push(0);
    if (seat1.autoPicked) autoSeats.push(1);
    const result = Rules.resolveRound(seat0.state, seat1.state, seat0.submitted, seat1.submitted);
    seat0.state = result.stateA;
    seat1.state = result.stateB;
    const winnerSeat = result.winner === 'a' ? 0 : result.winner === 'b' ? 1 : null;
    room.lastRound = {
      turn: room.turn,
      actions: result.actions,
      winnerSeat: winnerSeat,
      summary: result.summary,
      autoSeats: autoSeats
    };
    seat0.submitted = null;
    seat1.submitted = null;
    seat0.autoPicked = false;
    seat1.autoPicked = false;
    if (winnerSeat !== null) {
      room.seats[winnerSeat].wins += 1;
      room.status = 'ended';
      room.winnerSeat = winnerSeat;
      room.deadline = null;
      room.revealUntil = null;
      seat0.rematch = false;
      seat1.rematch = false;
    } else {
      room.status = 'revealed';
      room.deadline = null;
      room.revealUntil = now + config.revealMs;
      room.winnerSeat = null;
    }
    broadcastRoom(room);
  }

  function nextTurn(room, now) {
    if (room.status !== 'revealed') return;
    room.turn += 1;
    room.status = 'choosing';
    room.lastRound = null;
    room.winnerSeat = null;
    room.revealUntil = null;
    room.deadline = config.turnMs > 0 ? now + config.turnMs : null;
    for (const seat of room.seats) {
      if (!seat) continue;
      seat.submitted = null;
      seat.autoPicked = false;
    }
    broadcastRoom(room);
  }

  function tick() {
    if (closing) return;
    const now = Date.now();
    for (const room of Array.from(rooms.values())) {
      if (!rooms.has(room.code)) continue;
      if (room.status === 'choosing' && room.deadline !== null && now >= room.deadline) {
        if (!room.seats[0] || !room.seats[1]) continue;
        let any = false;
        for (const seat of room.seats) {
          if (seat && seat.state && !seat.submitted) {
            seat.submitted = { id: 'bao' };
            seat.autoPicked = true;
            any = true;
          }
        }
        if (any) resolveRoomRound(room, now);
      } else if (room.status === 'revealed' && room.revealUntil !== null && now >= room.revealUntil) {
        nextTurn(room, now);
      }
    }
  }

  function handleHello(cs, msg) {
    const suppliedToken = typeof msg.token === 'string' ? msg.token.slice(0, 200) : '';
    let session = suppliedToken ? sessions.get(suppliedToken) || null : null;
    const givenName = typeof msg.name === 'string' && msg.name.trim() ? cleanName(msg.name) : null;
    if (!session) {
      session = makeSession(givenName || '无名堡主');
      sessions.set(session.token, session);
      sessionsById.set(session.id, session);
    } else if (givenName) {
      session.name = givenName;
    }

    if (session.ws && session.ws !== cs.conn) {
      const oldState = connStates.get(session.ws);
      if (oldState) oldState.session = null;
      const old = session.ws;
      session.ws = null;
      old.close(4001, 'session_replaced');
    }

    cs.session = session;
    session.ws = cs.conn;
    if (cs.helloTimer) { clearTimeout(cs.helloTimer); cs.helloTimer = null; }
    if (session.disconnectTimer) { clearTimeout(session.disconnectTimer); session.disconnectTimer = null; }

    let room = roomFor(session);
    if (session.roomCode && !room) session.roomCode = null;
    if (room) {
      const i = seatIndexFor(room, session.id);
      if (i >= 0) {
        room.seats[i].connected = true;
        room.seats[i].name = session.name;
      } else {
        session.roomCode = null;
        room = null;
      }
    }

    send(session, {
      type: 'welcome', token: session.token, name: session.name,
      room: room ? buildRoomSnapshot(room, session).room : null,
      info: { turnMs: config.turnMs, revealMs: config.revealMs, graceMs: config.graceMs }
    });
    if (room) broadcastRoom(room);
    else sendLobby(session);
    broadcastLobby();
  }

  function handleRoomCreate(session, msg) {
    if (session.roomCode) { sendError(session, 'already_in_room', '你已经在一个房间里了。'); return; }
    const room = newRoom(session, msg.visibility === 'private' ? 'private' : 'public');
    sendRoom(room, session);
    broadcastLobby();
  }

  function handleRoomQuick(session) {
    if (session.roomCode) { sendError(session, 'already_in_room', '你已经在一个房间里了。'); return; }
    let candidate = null;
    for (const room of rooms.values()) {
      if (room.visibility === 'public' && room.status === 'waiting' && room.seats[0] && room.seats[0].connected && !room.seats[1]) {
        if (!candidate || room.createdAt < candidate.createdAt) candidate = room;
      }
    }
    if (candidate) {
      joinRoom(session, candidate.code);
    } else {
      const room = newRoom(session, 'public');
      sendRoom(room, session);
      broadcastLobby();
    }
  }

  function handleSubmit(session, msg) {
    const room = roomFor(session);
    if (!room || room.status !== 'choosing') { sendError(session, 'not_choosing', '现在不能出招。'); return; }
    const seat = seatIndexFor(room, session.id);
    if (seat < 0) { sendError(session, 'not_in_room', '你不在这个房间里。'); return; }
    if (msg.turn !== undefined && msg.turn !== null && Number(msg.turn) !== room.turn) {
      sendError(session, 'turn_mismatch', '回合已经变化，请按最新回合出招。'); return;
    }
    const current = room.seats[seat];
    if (current.submitted) { sendError(session, 'already_submitted', '本回合你已经出过招了。'); return; }
    const action = Rules.normalizeAction(msg.action);
    if (!action || !Rules.isLegal(current.state, action)) {
      sendError(session, 'illegal_action', '这一招当前不能出（物资不足或选择无效）。'); return;
    }
    current.submitted = action;
    current.autoPicked = false;
    const other = room.seats[seat === 0 ? 1 : 0];
    if (other && other.submitted) resolveRoomRound(room, Date.now());
    else broadcastRoom(room);
  }

  function handleRematch(session) {
    const room = roomFor(session);
    if (!room || room.status !== 'ended') { sendError(session, 'not_ended', '现在不能请求再来一局。'); return; }
    const seat = seatIndexFor(room, session.id);
    if (seat < 0) return;
    if (room.seats[seat].rematch) return;
    room.seats[seat].rematch = true;
    if (room.seats[0] && room.seats[1] && room.seats[0].rematch && room.seats[1].rematch) {
      startGame(room);
    }
    broadcastRoom(room);
  }

  function handleProfileSet(session, msg) {
    const name = cleanName(msg.name);
    session.name = name;
    const room = roomFor(session);
    if (room) {
      const i = seatIndexFor(room, session.id);
      if (i >= 0) room.seats[i].name = name;
      send(session, { type: 'profile', name: name });
      broadcastRoom(room);
    } else {
      send(session, { type: 'profile', name: name });
      broadcastLobby();
    }
  }

  function handleMessage(cs, text) {
    const now = Date.now();
    if (now - cs.windowStart > 10000) { cs.windowStart = now; cs.windowCount = 0; }
    cs.windowCount += 1;
    if (cs.windowCount > 160) { cs.conn.close(1008, 'rate limit'); return; }
    if (typeof text !== 'string' || text.length > 30000) return;

    let msg;
    try { msg = JSON.parse(text); } catch (_) {
      cs.conn.sendJSON({ type: 'error', code: 'bad_json', message: '消息格式有误。' });
      return;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      cs.conn.sendJSON({ type: 'error', code: 'bad_message', message: '消息格式有误。' });
      return;
    }

    if (!cs.session) {
      if (msg.type === 'hello') handleHello(cs, msg);
      else cs.conn.sendJSON({ type: 'error', code: 'hello_required', message: '请先发送 hello。' });
      return;
    }
    const session = cs.session;

    switch (msg.type) {
      case 'hello':
        sendError(session, 'already_hello', '已经完成连接握手。');
        break;
      case 'room.create':
        handleRoomCreate(session, msg);
        break;
      case 'room.join':
        joinRoom(session, msg.code);
        break;
      case 'room.quick':
        handleRoomQuick(session);
        break;
      case 'room.leave':
        leaveRoom(session);
        break;
      case 'round.submit':
        handleSubmit(session, msg);
        break;
      case 'room.rematch':
        handleRematch(session);
        break;
      case 'profile.set':
        handleProfileSet(session, msg);
        break;
      case 'lobby.refresh':
        sendLobby(session);
        break;
      case 'ping':
        send(session, { type: 'pong' });
        break;
      default:
        sendError(session, 'unknown_type', '未知的消息类型。');
    }
  }

  function onConnection(conn) {
    const cs = {
      conn: conn,
      session: null,
      helloTimer: null,
      windowStart: Date.now(),
      windowCount: 0
    };
    connStates.set(conn, cs);
    cs.helloTimer = setTimeout(function () {
      if (!cs.session && !conn.closed) conn.close(1008, 'hello timeout');
    }, config.helloTimeoutMs);
    cs.helloTimer.unref();

    conn.on('message', function (text) { handleMessage(cs, text); });
    conn.on('close', function () {
      if (cs.helloTimer) { clearTimeout(cs.helloTimer); cs.helloTimer = null; }
      connStates.delete(conn);
      const session = cs.session;
      if (!session || session.ws !== conn) return;
      session.ws = null;
      const room = roomFor(session);
      if (room) {
        const i = seatIndexFor(room, session.id);
        if (i >= 0) room.seats[i].connected = false;
        broadcastRoom(room);
        if (session.disconnectTimer) clearTimeout(session.disconnectTimer);
        session.disconnectTimer = setTimeout(function () {
          session.disconnectTimer = null;
          if (!session.ws && session.roomCode) leaveRoom(session);
        }, config.graceMs);
        session.disconnectTimer.unref && session.disconnectTimer.unref();
      }
      broadcastLobby();
    });
  }

  wss.on('connection', onConnection);

  /* ------------------------------------------------------------------ *
   * AI 读招档案回传：POST /api/ai-records
   * 浏览器 → 本服务（校验 + 限流）→ GitHub Issues API（Token 只在服务端）
   * ------------------------------------------------------------------ */

  function aiRecordClientIp(req) {
    const forwarded = req.headers && req.headers['x-forwarded-for'];
    const first = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '').split(',')[0];
    const ip = first.trim();
    if (ip) return ip.slice(0, 100);
    return (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function sendAiRecordJSON(res, status, payload, extraHeaders) {
    const body = Buffer.from(JSON.stringify(payload));
    const headers = Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*'
    }, extraHeaders || {});
    res.writeHead(status, headers);
    res.end(body);
  }

  function readAiRecordBody(req) {
    return new Promise(function (resolve, reject) {
      const chunks = [];
      let size = 0;
      let settled = false;
      function fail(status, code, message) {
        if (settled) return;
        settled = true;
        reject(new RecordError(status, code, message, false));
      }
      req.on('data', function (chunk) {
        if (settled) return;
        size += chunk.length;
        if (size > AI_RECORD_MAX_BODY) {
          fail(413, 'too_large', '对局记录过大，无法回传。');
          try { req.resume(); } catch (_) {}
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', function () {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(chunks));
      });
      req.on('error', function () { fail(400, 'bad_request', '读取请求时出错。'); });
      req.on('aborted', function () { fail(400, 'bad_request', '请求被中断。'); });
    });
  }

  async function handleAiRecordsRequest(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        'Content-Length': '0'
      });
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      sendAiRecordJSON(res, 405, {
        ok: false, code: 'method_not_allowed', message: '这个接口只接受 POST。', retryable: false
      }, { 'Allow': 'POST, OPTIONS' });
      return;
    }
    if (!githubRecords.enabled) {
      sendAiRecordJSON(res, 503, {
        ok: false, code: 'not_configured', message: '服务端尚未配置 GitHub 回传。', retryable: false
      });
      return;
    }

    const now = Date.now();
    const ip = aiRecordClientIp(req);
    const recent = (aiRecordIpHits.get(ip) || []).filter(function (ts) { return now - ts < AI_RECORD_WINDOW_MS; });
    if (recent.length >= aiRecordMaxPerIp) {
      const retryAfter = Math.max(1, Math.ceil((recent[0] + AI_RECORD_WINDOW_MS - now) / 1000));
      sendAiRecordJSON(res, 429, {
        ok: false, code: 'rate_limited', message: '回传太频繁了，请稍后再试。', retryable: true
      }, { 'Retry-After': String(retryAfter) });
      return;
    }
    recent.push(now);
    aiRecordIpHits.set(ip, recent);
    if (aiRecordIpHits.size > 2000) {
      for (const entry of aiRecordIpHits) {
        if (!entry[1].some(function (ts) { return now - ts < AI_RECORD_WINDOW_MS; })) aiRecordIpHits.delete(entry[0]);
      }
    }

    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.indexOf('application/json') !== 0) {
      sendAiRecordJSON(res, 415, {
        ok: false, code: 'bad_content_type', message: '回传内容必须是 JSON。', retryable: false
      });
      return;
    }

    let parsed;
    try {
      const buf = await readAiRecordBody(req);
      if (!buf.length) throw new RecordError(400, 'bad_json', '回传内容为空。', false);
      try { parsed = JSON.parse(buf.toString('utf8')); } catch (_) {
        throw new RecordError(400, 'bad_json', '回传内容不是有效的 JSON。', false);
      }
    } catch (err) {
      if (err instanceof RecordError) {
        sendAiRecordJSON(res, err.status, { ok: false, code: err.code, message: err.message, retryable: false });
      } else {
        sendAiRecordJSON(res, 400, { ok: false, code: 'bad_request', message: '无法读取回传内容。', retryable: false });
      }
      return;
    }

    aiRecordGlobalHits = aiRecordGlobalHits.filter(function (ts) { return now - ts < AI_RECORD_HOUR_MS; });
    if (aiRecordGlobalHits.length >= aiRecordMaxPerHour) {
      const retryAfter = Math.max(1, Math.ceil((aiRecordGlobalHits[0] + AI_RECORD_HOUR_MS - now) / 1000));
      sendAiRecordJSON(res, 429, {
        ok: false, code: 'server_busy', message: '回传服务本小时额度已满，请稍后再试。', retryable: true
      }, { 'Retry-After': String(retryAfter) });
      return;
    }
    aiRecordGlobalHits.push(now);

    try {
      const result = await githubRecords.submit(parsed);
      sendAiRecordJSON(res, 201, { ok: true, number: result.number, url: result.url });
    } catch (err) {
      if (err instanceof RecordError) {
        if (!config.silent && err.status >= 500) console.warn('AI 对局回传失败：' + err.code + '（' + err.status + '）');
        sendAiRecordJSON(res, err.status, {
          ok: false, code: err.code, message: err.message, retryable: err.retryable
        });
      } else {
        if (!config.silent) console.error('AI 对局回传异常：', err);
        sendAiRecordJSON(res, 500, {
          ok: false, code: 'internal_error', message: '回传服务内部错误。', retryable: true
        });
      }
    }
  }

  function handleHttp(req, res) {
    setSecurityHeaders(res);
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (_) {
      res.writeHead(400); res.end('Bad Request'); return;
    }
    const pathname = url.pathname;

    if (pathname === '/api/ai-records') {
      handleAiRecordsRequest(req, res).catch(function (err) {
        if (!config.silent) console.error('AI 对局回传请求异常：', err);
        if (!res.headersSent) {
          sendAiRecordJSON(res, 500, { ok: false, code: 'internal_error', message: '回传服务内部错误。', retryable: true });
        } else {
          try { res.end(); } catch (_) {}
        }
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Allow': 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }

    if (pathname === '/healthz') {
      let online = 0;
      for (const s of sessions.values()) if (s.ws) online += 1;
      sendJSON(res, 200, { ok: true, rooms: rooms.size, online: online, now: Date.now() });
      return;
    }
    if (pathname === '/api/info') {
      sendJSON(res, 200, {
        port: actualPort,
        lanUrls: lanUrls(),
        turnMs: config.turnMs,
        revealMs: config.revealMs,
        graceMs: config.graceMs,
        aiRecordUpload: githubRecords.enabled
      });
      return;
    }

    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch (_) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Bad Request'); return;
    }
    if (decoded.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Bad Request'); return;
    }

    let baseDir;
    let relative;
    if (decoded === '/' || decoded === '') {
      baseDir = PUBLIC_DIR; relative = 'index.html';
    } else if (decoded === '/shared' || decoded === '/shared/') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return;
    } else if (decoded.startsWith('/shared/')) {
      baseDir = SHARED_DIR; relative = decoded.slice('/shared/'.length);
    } else {
      baseDir = PUBLIC_DIR; relative = decoded.replace(/^\/+/, '');
    }
    if (relative.split('/').some(function (seg) { return seg.startsWith('.'); })) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return;
    }
    const resolved = path.resolve(baseDir, relative);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Forbidden'); return;
    }
    fs.stat(resolved, function (err, stat) {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not Found'); return;
      }
      const ext = path.extname(resolved).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = fs.createReadStream(resolved);
      stream.on('error', function () { try { res.destroy(); } catch (_) {} });
      stream.pipe(res);
    });
  }

  function listen() {
    return new Promise(function (resolve, reject) {
      function onError(err) { httpServer.removeListener('listening', onListening); reject(err); }
      function onListening() {
        httpServer.removeListener('error', onError);
        actualPort = httpServer.address().port;
        if (!tickTimer) {
          tickTimer = setInterval(tick, 120);
          tickTimer.unref && tickTimer.unref();
        }
        if (!config.silent) {
          console.log('');
          console.log('  打堡 · 万象兵器谱');
          console.log('  ─────────────────────────────────────────');
          console.log('  本机游玩    http://localhost:' + actualPort + '/');
          for (const u of lanUrls()) console.log('  同一 Wi-Fi  ' + u);
          if (githubRecords.enabled) console.log('  AI 对局回传  GitHub Issues · ' + githubRecords.repo);
          console.log('  按 Ctrl+C 停止服务器');
          console.log('');
        }
        resolve({ port: actualPort, urls: ['http://localhost:' + actualPort + '/'].concat(lanUrls()) });
      }
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(config.port, config.host);
    });
  }

  function close() {
    if (closing) return Promise.resolve();
    closing = true;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    for (const session of sessions.values()) {
      if (session.disconnectTimer) { clearTimeout(session.disconnectTimer); session.disconnectTimer = null; }
    }
    for (const cs of connStates.values()) {
      if (cs.helloTimer) { clearTimeout(cs.helloTimer); cs.helloTimer = null; }
    }
    wss.close();
    for (const cs of Array.from(connStates.values())) {
      try { cs.conn.terminate(); } catch (_) {}
    }
    return new Promise(function (resolve) {
      let done = false;
      function finish() { if (!done) { done = true; resolve(); } }
      try {
        httpServer.close(finish);
        if (typeof httpServer.closeAllConnections === 'function') httpServer.closeAllConnections();
      } catch (_) { finish(); }
      const timer = setTimeout(finish, 500);
      timer.unref && timer.unref();
    });
  }

  return {
    config: config,
    server: httpServer,
    wss: wss,
    rooms: rooms,
    sessions: sessions,
    githubRecords: githubRecords,
    listen: listen,
    close: close,
    tick: tick
  };
}

if (require.main === module) {
  const instance = createGameServer({});
  instance.listen().catch(function (err) {
    console.error('服务器启动失败：' + (err && err.message ? err.message : err));
    process.exitCode = 1;
  });
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    instance.close().then(function () { process.exit(0); });
    setTimeout(function () { process.exit(0); }, 1000).unref();
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createGameServer: createGameServer, cleanName: cleanName, getLanUrls: getLanUrls };
