/* 打堡 · 万象兵器谱 — 客户端 */
(function () {
  'use strict';

  const R = window.DabaoRules;
  const AI = window.DabaoAI;
  const ANN = window.DabaoAnnouncements || null;
  const ANNOUNCEMENT_SEEN_KEY = 'dabao.announcements.seen.v1';
  const screenEl = document.getElementById('screen');
  const modalRoot = document.getElementById('modalRoot');
  const toastRoot = document.getElementById('toastRoot');

  if (!R || !AI) {
    const missing = [R ? 'shared/ai.js' : 'shared/rules.js'];
    const hint = location.protocol === 'file:'
      ? '你正在直接打开 HTML 文件，浏览器不会自动去找上层的 shared 文件夹。请改用 http://localhost:3000/（先双击启动游戏.cmd），或使用压缩包里的静态版。'
      : '请确认 index.html 同级的 shared 文件夹里同时有 rules.js 和 ai.js，并把整个 shared 文件夹一起上传到网站或 GitHub Pages 根目录。';
    const pill = document.getElementById('netPill');
    if (pill) {
      pill.className = 'net-pill is-offline';
      const span = pill.querySelector('span');
      if (span) span.textContent = '加载失败';
    }
    screenEl.innerHTML = '<div class="boot-screen"><span class="boot-seal">堡</span>' +
      '<p>游戏脚本加载失败：缺少 ' + missing.join('、') + '。</p>' +
      '<p class="boot-help">' + hint + '</p></div>';
    return;
  }

  /* ------------------------------------------------------------------ *
   * 基础工具
   * ------------------------------------------------------------------ */

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function cleanPlayerName(raw) {
    let s = String(raw == null ? '' : raw).normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
      .replace(/\s+/g, ' ').trim();
    s = Array.from(s).slice(0, 12).join('');
    return s || '无名堡主';
  }

  function stringStore(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (_) { return fallback; }
  }

  function storeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }

  function announcementReleases() {
    return ANN && Array.isArray(ANN.releases) ? ANN.releases : [];
  }

  function latestAnnouncement() {
    return ANN && ANN.latest ? ANN.latest : null;
  }

  function loadAnnouncementSeenVersion() {
    if (!ANN) return '';
    return ANN.normalizeVersion(stringStore(ANNOUNCEMENT_SEEN_KEY, ''));
  }

  function hasUnreadAnnouncement() {
    const latest = latestAnnouncement();
    if (!latest || !ANN) return false;
    return ANN.isNewer(latest.version, loadAnnouncementSeenVersion());
  }

  function markAnnouncementsSeen() {
    const latest = latestAnnouncement();
    if (!latest || !hasUnreadAnnouncement()) return;
    storeSet(ANNOUNCEMENT_SEEN_KEY, latest.version);
  }

  function syncAnnouncementUI() {
    const latest = latestAnnouncement();
    const unread = !!latest && hasUnreadAnnouncement();
    const noticeBtn = document.getElementById('noticeBtn');
    if (noticeBtn) {
      noticeBtn.hidden = !latest;
      noticeBtn.classList.toggle('is-unread', unread);
      noticeBtn.setAttribute('aria-label', unread ? '更新公告（有新内容）' : '更新公告');
    }
    const homeNotice = document.getElementById('homeNotice');
    if (homeNotice) {
      homeNotice.classList.toggle('is-unread', unread);
      const flag = homeNotice.querySelector('.home-notice-flag');
      if (flag) flag.hidden = !unread;
    }
  }

  function validAiDifficulty(id) {
    for (const d of AI.DIFFICULTIES) if (d.id === id) return id;
    return 'adept';
  }

  function loadAiProfile() {
    const raw = stringStore('dabao.ai.profile.v1', '');
    if (!raw) return AI.freshProfile();
    return AI.normalizeProfile(raw);
  }

  function persistAiProfile() {
    storeSet('dabao.ai.profile.v1', JSON.stringify(app.aiProfile));
  }

  const AI_UPLOAD_QUEUE_KEY = 'dabao.ai.upload.queue.v1';
  const AI_UPLOAD_META_KEY = 'dabao.ai.upload.meta.v1';
  const AI_UPLOAD_CONSENT_KEY = 'dabao.ai.upload.consent.v1';
  const AI_UPLOAD_CLIENT_KEY = 'dabao.ai.upload.client.v1';
  const AI_UPLOAD_MAX_QUEUE = 8;

  function randomLocalId(prefix) {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (_) {}
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function loadAiUploadConsent() {
    return stringStore(AI_UPLOAD_CONSENT_KEY, '1') !== '0';
  }

  function loadAiUploadClientId() {
    let id = stringStore(AI_UPLOAD_CLIENT_KEY, '');
    if (!/^[A-Za-z0-9._-]{8,80}$/.test(id)) {
      id = 'device-' + randomLocalId('device');
      storeSet(AI_UPLOAD_CLIENT_KEY, id);
    }
    return id;
  }

  function loadAiUploadQueue() {
    const raw = stringStore(AI_UPLOAD_QUEUE_KEY, '');
    if (!raw) return [];
    try {
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        return item && typeof item === 'object' && Number(item.version) === 1 &&
          Array.isArray(item.playerMoves) && Array.isArray(item.aiMoves);
      }).slice(-AI_UPLOAD_MAX_QUEUE);
    } catch (_) {
      return [];
    }
  }

  function loadAiUploadMeta() {
    const meta = { okCount: 0, lastOkAt: 0, lastIssueUrl: '' };
    const raw = stringStore(AI_UPLOAD_META_KEY, '');
    if (!raw) return meta;
    try {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        meta.okCount = Math.max(0, Math.floor(Number(saved.okCount) || 0));
        meta.lastOkAt = Number(saved.lastOkAt) > 0 ? Number(saved.lastOkAt) : 0;
        if (typeof saved.lastIssueUrl === 'string' && /^https?:\/\//i.test(saved.lastIssueUrl)) {
          meta.lastIssueUrl = saved.lastIssueUrl;
        }
      }
    } catch (_) {}
    return meta;
  }

  function firstChar(name) {
    const arr = Array.from(String(name || '堡'));
    return arr[0] || '堡';
  }

  function isLocalOrigin() {
    const host = location.hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
      host.startsWith('192.168.') || host.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  }

  function isAppShell() {
    return location.protocol === 'file:';
  }

  function isGithubPagesHost() {
    return /\.github\.io$/i.test(location.hostname);
  }

  function $(selector, root) { return (root || document).querySelector(selector); }

  function toast(message, tone) {
    if (!toastRoot) return;
    const el = document.createElement('div');
    el.className = 'toast' + (tone ? ' is-' + tone : '');
    el.textContent = String(message);
    toastRoot.appendChild(el);
    while (toastRoot.children.length > 3) toastRoot.removeChild(toastRoot.firstElementChild);
    setTimeout(function () {
      el.classList.add('is-leaving');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
    }, 3300);
  }

  async function copyText(text, okMessage) {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_) {}
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try { ok = document.execCommand('copy'); } catch (_) {}
      ta.remove();
    }
    toast(ok ? (okMessage || '已复制。') : '复制失败，请手动选择复制。', ok ? 'success' : 'error');
  }

  function levelLabel(level) {
    return Number.isInteger(level) ? String(level) : String(level);
  }

  function sealHtml(def, extraClass) {
    return '<span class="seal seal--' + escapeHtml(def.tone) + (extraClass ? ' ' + extraClass : '') + '">' + escapeHtml(def.glyph) + '</span>';
  }

  /* ------------------------------------------------------------------ *
   * 应用状态
   * ------------------------------------------------------------------ */

  function freshUi(extra) {
    return Object.assign({
      menu: 'root', selectedId: null, selectedMode: null,
      phaseKey: '', submitting: false
    }, extra || {});
  }

  const app = {
    screen: 'home',
    name: cleanPlayerName(stringStore('dabao.name', '')),
    token: stringStore('dabao.token', '') || null,
    ws: null,
    connected: false,
    connecting: false,
    reconnectTimer: null,
    reconnectAttempt: 0,
    reconnectEnabled: true,
    replaced: false,
    lobby: { rooms: [], online: 0 },
    info: { lanUrls: [], turnMs: 30000, revealMs: 4500, graceMs: 60000, port: 0 },
    infoLoaded: false,
    staticHost: false,
    room: null,
    local: null,
    ai: null,
    aiProfile: loadAiProfile(),
    aiDifficulty: validAiDifficulty(stringStore('dabao.ai.difficulty', 'adept')),
    aiUpload: {
      consent: loadAiUploadConsent(),
      clientId: loadAiUploadClientId(),
      queue: loadAiUploadQueue(),
      meta: loadAiUploadMeta(),
      uploading: false,
      lastError: '',
      lastErrorCode: '',
      retryCount: 0,
      retryTimer: null,
      lastAttemptAt: 0
    },
    localNames: {
      a: cleanPlayerName(stringStore('dabao.local.a', '') || '青岚'),
      b: cleanPlayerName(stringStore('dabao.local.b', '') || '赤焰')
    },
    pendingRoomCode: null,
    ui: freshUi(),
    modal: null,
    clockOffset: 0,
    lastScreen: ''
  };

  /* ------------------------------------------------------------------ *
   * 联网
   * ------------------------------------------------------------------ */

  const Net = {
    connect: function () {
      if (app.ws && (app.ws.readyState === 0 || app.ws.readyState === 1)) return;
      if (location.protocol === 'file:') {
        app.connecting = false;
        app.connected = false;
        updateNetUI();
        return;
      }
      if (app.staticHost) {
        app.connecting = false;
        app.connected = false;
        updateNetUI();
        return;
      }
      if (app.reconnectTimer) { clearTimeout(app.reconnectTimer); app.reconnectTimer = null; }
      if (!app.reconnectEnabled) return;
      app.connecting = true;
      updateNetUI();

      let ws;
      try {
        ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
      } catch (_) {
        app.connecting = false;
        scheduleReconnect();
        updateNetUI();
        return;
      }
      app.ws = ws;

      ws.addEventListener('open', function () {
        if (app.ws !== ws) return;
        app.connected = true;
        app.connecting = false;
        app.reconnectAttempt = 0;
        ws.send(JSON.stringify({ type: 'hello', token: app.token || undefined, name: app.name }));
        updateNetUI();
      });

      ws.addEventListener('message', function (ev) {
        if (app.ws !== ws) return;
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (!msg || typeof msg.type !== 'string') return;
        handleServerMessage(msg);
      });

      ws.addEventListener('close', function (ev) {
        if (app.ws !== ws) return;
        app.ws = null;
        app.connected = false;
        app.connecting = false;
        updateNetUI();
        if (ev.code === 4001) {
          app.reconnectEnabled = false;
          app.replaced = true;
          showReconnectOverlay('replaced');
          return;
        }
        if (app.reconnectEnabled) {
          if (app.room || app.screen === 'online') showReconnectOverlay('waiting');
          scheduleReconnect();
        }
      });

      ws.addEventListener('error', function () {});
    },

    send: function (payload) {
      if (!app.connected || !app.ws || app.ws.readyState !== 1) {
        toast('还没有连上服务器，请稍等片刻再试。', 'error');
        return false;
      }
      try {
        app.ws.send(JSON.stringify(payload));
        return true;
      } catch (_) {
        toast('发送失败，请检查网络连接。', 'error');
        return false;
      }
    }
  };

  function scheduleReconnect() {
    if (!app.reconnectEnabled || app.reconnectTimer) return;
    if (location.protocol === 'file:') return;
    if (app.staticHost) return;
    const delay = Math.min(8000, 650 * Math.pow(2, Math.min(app.reconnectAttempt, 4)));
    app.reconnectAttempt += 1;
    app.reconnectTimer = setTimeout(function () {
      app.reconnectTimer = null;
      Net.connect();
    }, delay);
  }

  function hideReconnectOverlay() {
    const overlay = document.getElementById('reconnectOverlay');
    if (overlay) overlay.hidden = true;
  }

  function showReconnectOverlay(mode) {
    const overlay = document.getElementById('reconnectOverlay');
    if (!overlay) return;
    const title = document.getElementById('reconnectTitle');
    const text = document.getElementById('reconnectText');
    const btn = document.getElementById('reconnectBtn');
    overlay.hidden = false;
    overlay.classList.toggle('is-stopped', mode === 'replaced');
    if (mode === 'replaced') {
      if (title) title.textContent = '已在新窗口继续游戏';
      if (text) text.textContent = '这个窗口的连接已被另一个窗口接管。点下面的按钮可在这里重新连接。';
      if (btn) btn.textContent = '在这里继续';
    } else {
      if (title) title.textContent = '连接断开了';
      if (text) text.textContent = '正在重新连接服务器，对局会为你保留一小会儿。';
      if (btn) btn.textContent = '立即重新连接';
    }
  }

  function requireOnline() {
    if (app.connected) return true;
    if (app.staticHost) {
      toast('当前是纯静态网站：可以玩人机对战和同屏双人；实时联机需要部署 Node 服务器。', 'error');
      return false;
    }
    toast(app.connecting ? '还在连接服务器，请稍等…' : '未连接到联机服务器。本地同屏仍然可以玩。', 'error');
    if (!app.connecting && app.reconnectEnabled && location.protocol !== 'file:') Net.connect();
    return false;
  }

  /* ------------------------------------------------------------------ *
   * AI 读招档案回传（每局结束 → 服务端 → GitHub Issues）
   * Token 只存在服务端；这里只发送一份可公开的对局记录快照。
   * ------------------------------------------------------------------ */

  function aiUploadConfiguredEndpoint() {
    const raw = typeof window.DABAO_AI_UPLOAD_ENDPOINT === 'string' ? window.DABAO_AI_UPLOAD_ENDPOINT.trim() : '';
    if (!raw) return '';
    try {
      const url = new URL(raw, location.href);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (/\/$/.test(url.pathname)) url.pathname += 'api/ai-records';
      return url.href;
    } catch (_) { return ''; }
  }

  function aiUploadEndpoint() {
    const configured = aiUploadConfiguredEndpoint();
    if (configured) return configured;
    if (isAppShell() || app.staticHost) return '';
    return location.origin + '/api/ai-records';
  }

  function aiUploadAvailable() {
    if (aiUploadConfiguredEndpoint()) return true;
    if (isAppShell() || app.staticHost) return false;
    return !!(app.infoLoaded && app.info.aiRecordUpload === true);
  }

  function aiUploadStatusInfo() {
    const up = app.aiUpload;
    if (!aiUploadAvailable()) {
      return { tone: 'off', title: '云端回传未开启', detail: '读招档案只保存在这台设备的浏览器里。' };
    }
    if (!up.consent) {
      return { tone: 'off', title: '自动回传已关闭', detail: '读招档案只保存在本机。重新开启后，下一局打完才会回传。' };
    }
    if (up.uploading) {
      return { tone: 'busy', title: '正在回传上一局…', detail: '本机档案已经保存，回传不会影响继续对战。' };
    }
    if (up.lastError) {
      let detail = '原因：' + up.lastError + ' 本地读招档案不受影响。';
      if (up.queue.length) detail += ' 还有 ' + up.queue.length + ' 局待回传。';
      return { tone: 'error', title: '回传失败', detail: detail };
    }
    if (up.meta.okCount > 0) {
      return { tone: 'ok', title: '已回传 ' + up.meta.okCount + ' 局', detail: '读招档案同时保存在本机，每局结束都会继续自动回传。' };
    }
    return {
      tone: 'idle',
      title: '每局结束自动回传 GitHub',
      detail: '会发送称号、难度、胜负、本局出招与读招档案快照到开发者配置的仓库；公开仓库中的记录任何人都能看到。'
    };
  }

  function aiUploadStatusHtml() {
    const up = app.aiUpload;
    const info = aiUploadStatusInfo();
    let actions = '';
    if (aiUploadAvailable()) {
      if (up.consent && up.lastError && up.queue.length) {
        actions += '<button class="text-btn" type="button" data-action="retry-ai-upload">重试回传</button>';
      }
      actions += '<button class="text-btn" type="button" data-action="toggle-ai-upload">' +
        (up.consent ? '关闭自动回传' : '开启自动回传') + '</button>';
    }
    const link = up.meta.lastIssueUrl
      ? '<a class="ai-upload-link" href="' + escapeHtml(up.meta.lastIssueUrl) + '" target="_blank" rel="noopener noreferrer">查看最近一次记录 ↗</a>'
      : '';
    return '<div class="ai-upload-note is-' + info.tone + '" role="status">' +
      '<div class="ai-upload-copy"><strong>' + escapeHtml(info.title) + '</strong><small>' + escapeHtml(info.detail) + '</small>' + link + '</div>' +
      (actions ? '<div class="ai-upload-actions">' + actions + '</div>' : '') +
    '</div>';
  }

  function aiUploadPanelHtml() {
    return '<div id="aiUploadStatus" class="ai-upload-status" aria-live="polite">' + aiUploadStatusHtml() + '</div>';
  }

  function aiPrivacyTextHtml() {
    let lead;
    if (aiUploadAvailable()) {
      lead = app.aiUpload.consent
        ? '云端回传已开启：每局结束后会把你的称号、难度、胜负、本局出招与当前读招档案快照提交到开发者配置的 GitHub 仓库（公开仓库中的记录任何人都能看到）。'
        : '自动回传已关闭：读招档案只保存在这台设备的浏览器里。';
    } else {
      lead = '读招档案只保存在这台设备的浏览器里。';
    }
    return lead + ' AI 本回合的出招在你确认前已经锁定，读取不到你的选择。';
  }

  function updateAiUploadStatusDom() {
    const host = document.getElementById('aiUploadStatus');
    if (host) host.innerHTML = aiUploadStatusHtml();
    const privacy = document.getElementById('aiPrivacyNote');
    if (privacy) privacy.textContent = aiPrivacyTextHtml();
  }

  function saveAiUploadQueue() {
    try {
      storeSet(AI_UPLOAD_QUEUE_KEY, app.aiUpload.queue.length ? JSON.stringify(app.aiUpload.queue) : '');
    } catch (_) {}
  }

  function saveAiUploadMeta() {
    try { storeSet(AI_UPLOAD_META_KEY, JSON.stringify(app.aiUpload.meta)); } catch (_) {}
  }

  function buildAiUploadRecord(L, winnerSeat) {
    return {
      version: 1,
      submissionId: 'sub-' + randomLocalId('sub'),
      clientId: app.aiUpload.clientId,
      playerName: cleanPlayerName(L.names && L.names[0]),
      difficulty: L.difficulty,
      result: winnerSeat === 0 ? 'player' : 'ai',
      playedAt: Date.now(),
      turns: L.history.length,
      playerMoves: L.history.slice(),
      aiMoves: L.aiHistory.slice(),
      profile: AI.normalizeProfile(app.aiProfile)
    };
  }

  function scheduleAiUploadRetry() {
    const up = app.aiUpload;
    if (up.retryTimer || !up.consent || !up.queue.length) return;
    const delay = Math.min(30000, 5000 * Math.pow(2, Math.max(0, up.retryCount - 1)));
    up.retryTimer = setTimeout(function () {
      up.retryTimer = null;
      if (app.aiUpload.consent && app.aiUpload.queue.length) flushAiUploadQueue();
    }, delay);
  }

  function failAiUpload(retryable, code, message) {
    const up = app.aiUpload;
    up.lastError = message || '回传失败。';
    up.lastErrorCode = code || 'unknown';
    if (!retryable) {
      if (['not_configured', 'github_auth', 'github_forbidden', 'github_not_found'].indexOf(code) !== -1) {
        up.queue = [];
      } else {
        up.queue.shift();
      }
      saveAiUploadQueue();
      up.retryCount = 0;
      return;
    }
    up.retryCount = (up.retryCount || 0) + 1;
    if (up.retryCount <= 3) scheduleAiUploadRetry();
  }

  function enqueueAiUpload(L, winnerSeat) {
    const up = app.aiUpload;
    if (!up.consent || !aiUploadAvailable()) return;
    if (!L || !Array.isArray(L.history) || !L.history.length) return;
    if (!Array.isArray(L.aiHistory) || L.aiHistory.length !== L.history.length) return;
    up.queue.push(buildAiUploadRecord(L, winnerSeat));
    while (up.queue.length > AI_UPLOAD_MAX_QUEUE) up.queue.shift();
    up.retryCount = 0;
    saveAiUploadQueue();
    flushAiUploadQueue();
  }

  async function flushAiUploadQueue() {
    const up = app.aiUpload;
    if (up.uploading || !up.consent || !up.queue.length) return;
    const endpoint = aiUploadEndpoint();
    if (!endpoint) return;
    if (up.retryTimer) { clearTimeout(up.retryTimer); up.retryTimer = null; }

    up.uploading = true;
    up.lastError = '';
    up.lastErrorCode = '';
    up.lastAttemptAt = Date.now();
    updateAiUploadStatusDom();

    let timer = null;
    let controller = null;
    let succeeded = false;
    try {
      if (typeof AbortController !== 'undefined') controller = new AbortController();
      if (controller) timer = setTimeout(function () { try { controller.abort(); } catch (_) {} }, 15000);
      const item = up.queue[0];
      let response = null;
      let data = null;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify(item),
          signal: controller ? controller.signal : undefined
        });
        try { data = await response.json(); } catch (_) {}
      } catch (_) {
        if (up.consent && up.queue[0] === item) {
          failAiUpload(true, 'network_error', '连接不上回传服务（可能离线，或回传服务尚未启动）。');
        }
      }
      if (response && up.consent && up.queue[0] === item) {
        if (response.ok && data && data.ok) {
          up.queue.shift();
          saveAiUploadQueue();
          up.meta.okCount = (up.meta.okCount || 0) + 1;
          up.meta.lastOkAt = Date.now();
          if (data.url && /^https?:\/\//i.test(String(data.url))) up.meta.lastIssueUrl = String(data.url);
          saveAiUploadMeta();
          up.lastError = '';
          up.lastErrorCode = '';
          up.retryCount = 0;
          succeeded = true;
        } else if (response.ok) {
          failAiUpload(false, 'bad_response', '回传服务返回了无法识别的内容。');
        } else {
          const code = data && typeof data.code === 'string' ? data.code : 'http_' + response.status;
          const message = data && typeof data.message === 'string' && data.message
            ? data.message.slice(0, 200)
            : '回传服务返回错误（HTTP ' + response.status + '）。';
          const retryable = data && typeof data.retryable === 'boolean'
            ? data.retryable
            : (response.status === 429 || response.status >= 500);
          failAiUpload(retryable, code, message);
        }
      }
    } finally {
      if (timer) clearTimeout(timer);
      up.uploading = false;
      updateAiUploadStatusDom();
    }
    if (succeeded && up.consent && up.queue.length) flushAiUploadQueue();
  }

  function roomUiKey(room) {
    return [room.code, room.status, room.turn, room.you ? (room.you.submitted ? 's' : 'u') : '-', room.you ? (room.you.rematch ? 'r' : 'n') : '-', room.opponent ? (room.opponent.rematch ? 'r' : 'n') : '-'].join('|');
  }

  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'welcome': handleWelcome(msg); break;
      case 'lobby':
        app.lobby = { rooms: Array.isArray(msg.rooms) ? msg.rooms : [], online: Number(msg.online) || 0 };
        updateLobbyView();
        updateNetUI();
        break;
      case 'room':
        hideReconnectOverlay();
        applyRoom(msg.room);
        break;
      case 'room_closed':
        hideReconnectOverlay();
        app.room = null;
        app.screen = 'home';
        app.ui = freshUi();
        app.local = null;
        closeModal();
        render();
        toast('对手已离开，房间已解散。');
        break;
      case 'left':
        hideReconnectOverlay();
        if (app.screen === 'online' || app.room) {
          app.room = null;
          app.screen = 'home';
          app.ui = freshUi();
          closeModal();
          render();
        }
        break;
      case 'profile':
        if (msg.name) {
          app.name = msg.name;
          storeSet('dabao.name', app.name);
          syncNameInput();
        }
        break;
      case 'error':
        app.ui.submitting = false;
        showToast(msg.message || '操作没有成功。', 'error');
        if (app.screen === 'online' || app.screen === 'local-game') render();
        break;
      case 'pong': break;
      default: break;
    }
  }

  function handleWelcome(msg) {
    hideReconnectOverlay();
    if (msg.token) {
      app.token = msg.token;
      storeSet('dabao.token', msg.token);
    }
    if (msg.info) app.info = Object.assign({}, app.info, msg.info);
    if (msg.name) {
      app.name = msg.name;
      storeSet('dabao.name', app.name);
      syncNameInput();
    }
    if (msg.room) {
      app.pendingRoomCode = null;
      applyRoom(msg.room);
      return;
    }
    const wasInRoom = !!app.room || app.screen === 'online';
    if (wasInRoom) {
      app.room = null;
      app.screen = 'home';
      app.ui = freshUi();
      toast('房间已解散，已回到大厅。');
      render();
    }
    if (app.pendingRoomCode) {
      const code = app.pendingRoomCode;
      app.pendingRoomCode = null;
      Net.send({ type: 'room.join', code: code });
    }
  }

  function applyRoom(room) {
    if (!room) return;
    app.room = room;
    app.clockOffset = (Number(room.serverNow) || Date.now()) - Date.now();
    if (app.screen !== 'online') {
      app.screen = 'online';
      app.local = null;
      app.modal = null;
      renderModal();
    }
    const key = roomUiKey(room);
    if (key !== app.ui.phaseKey) {
      app.ui = freshUi({ phaseKey: key });
    }
    render();
  }

  /* ------------------------------------------------------------------ *
   * 首页、等待室、本地双人
   * ------------------------------------------------------------------ */

  function lobbyListHtml() {
    const rooms = app.lobby.rooms || [];
    if (!rooms.length) {
      return '<div class="lobby-empty"><span class="lobby-empty-icon">擂</span><div><strong>大厅静悄悄，还没有人设擂。</strong><span>创建一个房间，或点“快速匹配”等对手上门。</span></div></div>';
    }
    return rooms.map(function (room, index) {
      return '<div class="lobby-item">' +
        '<span class="lobby-avatar">' + escapeHtml(firstChar(room.hostName)) + '</span>' +
        '<div class="lobby-info"><strong>' + escapeHtml(room.hostName) + '</strong><small>房间码 ' + escapeHtml(room.code) + ' · 等待应战</small></div>' +
        '<button class="btn btn-primary btn-small" type="button" data-action="join-lobby" data-code="' + escapeHtml(room.code) + '">应战</button>' +
        '</div>';
    }).join('');
  }

  function lanChipsHtml() {
    if (app.staticHost) return '<span class="status-note">静态托管 · 无联机服务器</span>';
    if (!isLocalOrigin()) return '<span class="status-note">公网联机 · 分享首页链接或房间码即可加入</span>';
    const urls = (app.info && app.info.lanUrls) || [];
    if (!urls.length) return '<span class="status-note">正在读取本机局域网地址…</span>';
    return urls.map(function (url) {
      const shown = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
      return '<button class="lan-chip" type="button" data-action="copy-text" data-text="' + escapeHtml(url) + '" data-ok="局域网地址已复制。"><span>' + escapeHtml(shown) + '</span><em>复制</em></button>';
    }).join('');
  }

  function updateLanStrip() {
    const el = document.getElementById('lanList');
    if (el) el.innerHTML = lanChipsHtml();
  }

  function updateLobbyView() {
    const list = document.getElementById('lobbyList');
    if (list) list.innerHTML = lobbyListHtml();
    const count = document.getElementById('lobbyCount');
    if (count) count.textContent = (app.lobby.online || 0) + ' 人在线';
    updateNetUI();
  }

  function staticHomePanelsHtml() {
    const rounds = app.aiProfile.rounds || 0;
    const cloudEnabled = aiUploadAvailable();
    return '<div class="home-grid">' +
      '<article class="panel app-panel">' +
        '<div class="panel-head"><div><div class="panel-kicker">SOLO · ADAPTIVE AI</div><h2>会学习的人机对战</h2></div><span class="pill">静态可用</span></div>' +
        '<p class="app-panel-desc">四档难度，从“初出茅庐”到“一代宗师”。AI 会记住你的公开出招习惯，下一次再用同一本读招笔记对付你。</p>' +
        '<ul class="app-points"><li>AI 先锁定自己的招，不会偷看本回合选择</li><li>本机已观察 ' + rounds + ' 回合，读招档案可随时清空</li><li>' + (cloudEnabled ? '离线可玩；读招档案每局结束自动回传 GitHub，可在设置里关闭' : '离线可玩，不需要联网或登录') + '</li></ul>' +
        '<button class="btn btn-teal btn-lg btn-block" type="button" data-action="open-ai-setup">打开人机对战</button>' +
      '</article>' +
      '<article class="panel app-panel">' +
        '<div class="panel-head"><div><div class="panel-kicker">STATIC HOSTING</div><h2>实时联机需要 Node 服务器</h2></div><span class="pill">不含后端</span></div>' +
        '<p class="app-panel-desc">GitHub Pages 只能托管静态文件，不能运行 <code>server.js</code> 或 WebSocket。公开大厅、房间码、快速匹配在这里不会工作；需要实时联机时，请把完整项目部署到 Render 或云主机。</p>' +
        '<ul class="app-points"><li>这个页面可以直接玩人机对战、同屏双人与规则图鉴</li><li>' + (cloudEnabled ? '读招档案本机保存，并自动回传 GitHub' : '读招档案只保存在当前浏览器') + '</li><li>同屏双人仍是同一台设备轮流暗选，不需要联网</li></ul>' +
        '<button class="btn btn-primary btn-lg btn-block" type="button" data-action="open-local-setup">开始同屏双人</button>' +
      '</article>' +
    '</div>';
  }

  function homeAnnouncementHtml() {
    const latest = latestAnnouncement();
    if (!latest) return '';
    const unread = hasUnreadAnnouncement();
    return '<section class="home-notice' + (unread ? ' is-unread' : '') + '" id="homeNotice" aria-label="更新公告">' +
      '<button class="home-notice-btn" type="button" data-action="open-announcements" aria-label="查看更新公告：v' + escapeHtml(latest.version) + ' ' + escapeHtml(latest.title) + '">' +
        '<span class="home-notice-seal" aria-hidden="true">告</span>' +
        '<span class="home-notice-copy">' +
          '<span class="home-notice-kicker"><span>更新公告</span><b class="home-notice-version">v' + escapeHtml(latest.version) + '</b><em class="home-notice-flag"' + (unread ? '' : ' hidden') + '>新内容</em></span>' +
          '<strong class="home-notice-title">' + escapeHtml(latest.title) + '</strong>' +
          '<span class="home-notice-desc">' + escapeHtml(latest.summary) + '</span>' +
        '</span>' +
        '<span class="home-notice-more" aria-hidden="true"><span class="home-notice-more-text">查看详情</span><i>→</i></span>' +
      '</button>' +
    '</section>';
  }

  function renderHome() {
    const appShell = isAppShell();
    const staticHost = app.staticHost;
    const localContext = isLocalOrigin();
    const lanTitle = staticHost ? '这是纯静态托管' : localContext ? '同一 Wi-Fi 双设备联机' : '公网联机已就绪';
    const lanDesc = staticHost
      ? '人机对战与同屏双人可直接玩；实时联机需要支持 Node + WebSocket 的服务器（Render / 云主机等）。'
      : localContext
        ? '让朋友连同一个 Wi-Fi，在浏览器打开下面的地址，再输入房间码或从大厅应战。'
        : '把本页链接或房间码发给朋友，对方用浏览器打开就能加入对战。';
    const heroActions = appShell
      ? '<button class="btn btn-teal btn-xl" type="button" data-action="open-ai-setup">人机对战 <span aria-hidden="true">→</span></button>' +
        '<button class="btn btn-primary btn-xl" type="button" data-action="open-local-setup">同屏双人</button>' +
        '<a class="btn btn-outline btn-xl" href="dabao://online">联网对战</a>'
      : staticHost
        ? '<button class="btn btn-teal btn-xl" type="button" data-action="open-ai-setup">人机对战 <span aria-hidden="true">→</span></button>' +
          '<button class="btn btn-primary btn-xl" type="button" data-action="open-local-setup">同屏双人</button>'
      : '<button class="btn btn-teal btn-xl" type="button" data-action="open-ai-setup">人机对战 <span aria-hidden="true">→</span></button>' +
        '<button class="btn btn-primary btn-xl" type="button" data-action="quick-match">快速匹配</button>' +
        '<button class="btn btn-outline btn-xl" type="button" data-action="open-local-setup">同屏双人</button>';
    const heroDesc = appShell
      ? '安卓离线版已内置全部玩法：人机对战与同屏双人无需联网；联网对战时填写已部署的打堡服务器地址，即可进入大厅与别人对战。'
      : staticHost
        ? '当前是 GitHub Pages 静态版：人机对战、同屏双人与规则都能离线玩。<br>实时联机需要另把完整项目部署到支持 Node 的服务器。'
      : '宝可梦式战斗舞台，换成一场斗智斗勇的兵器克制对决。<br>攒物资、兑兵器、破木盾、捉瞬间；也能和会读招、越打越懂你的 AI 过招。';
    const heroTags = appShell
      ? '<span>安卓离线版</span><span>卡通汉堡角色</span><span>人机对战</span><span>同屏双人</span><span>联网对战</span>'
      : staticHost
        ? '<span>GitHub Pages 静态版</span><span>人机对战 · 四档难度</span><span>会学习的 AI</span><span>本地同屏双人</span><span>触屏出招</span>'
      : '<span>电脑与手机浏览器</span><span>人机对战 · 四档难度</span><span>会学习的 AI</span><span>触屏出招</span><span>本地同屏双人</span><span>房间码与公开大厅</span>';
    const homePanels = appShell
      ? '<div class="home-grid home-grid--app">' +
          '<article class="panel app-panel">' +
            '<div class="panel-head"><div><div class="panel-kicker">OFFLINE PASS &amp; PLAY</div><h2>离线同屏双人</h2></div><span class="pill">无需联网</span></div>' +
            '<p class="app-panel-desc">一台设备就能开打：青方先暗选，交到赤方手里再选；两边都锁定后同时亮招。</p>' +
            '<ul class="app-points"><li>两位玩家轮流暗选，有交接遮挡页</li><li>默认 30 秒出招计时（联机模式）</li><li>全部规则、兵器与角色资源已内置于 APK</li></ul>' +
            '<button class="btn btn-primary btn-lg btn-block" type="button" data-action="open-local-setup">开始同屏双人</button>' +
          '</article>' +
          '<article class="panel app-panel">' +
            '<div class="panel-head"><div><div class="panel-kicker">ONLINE PLAY</div><h2>联网对战</h2></div><span class="pill">需服务器</span></div>' +
            '<p class="app-panel-desc">与朋友实时对战需要打堡服务器。没有公网服务器时，也可以在同一 Wi-Fi 下连接电脑上运行的服务器。</p>' +
            '<a class="btn btn-gold btn-lg btn-block" href="dabao://online">打开联机服务器设置</a>' +
            '<p class="app-help">点击后填写服务器地址，例如 <code>https://你的域名/</code> 或局域网 <code>http://电脑IP:3000/</code>。进入联机页面后，按系统返回键可回到离线版。</p>' +
          '</article>' +
        '</div>'
      : staticHost ? staticHomePanelsHtml()
      : '<div class="home-grid">' +
          '<article class="panel lobby-panel">' +
            '<div class="panel-head"><div><div class="panel-kicker">LIVE LOBBY</div><h2>公开大厅</h2></div><div class="online-counter"><i></i><span id="lobbyCount">' + (app.lobby.online || 0) + ' 人在线</span></div></div>' +
            '<div id="lobbyList" class="lobby-list">' + lobbyListHtml() + '</div>' +
          '</article>' +
          '<article class="panel play-panel">' +
            '<div class="panel-head"><div><div class="panel-kicker">PLAY TOGETHER</div><h2>约战与开房</h2></div></div>' +
            '<label class="field-label" for="nicknameInput">你的称号</label>' +
            '<div class="nickname-row"><input class="name-input" id="nicknameInput" type="text" maxlength="12" autocomplete="nickname" value="' + escapeHtml(app.name) + '" aria-label="你的称号"><button class="mini-btn" type="button" data-action="save-name">保存</button></div>' +
            '<div class="play-actions-row">' +
              '<button class="btn btn-gold" type="button" data-action="create-room" data-visibility="public">创建公开房</button>' +
              '<button class="btn btn-outline" type="button" data-action="create-room" data-visibility="private">创建私密房</button>' +
            '</div>' +
            '<div class="divider"><span>或输入 4 位房间码</span></div>' +
            '<div class="join-row"><input class="code-input" id="joinCodeInput" type="text" maxlength="4" placeholder="如 A7K9" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-label="房间码"><button class="btn btn-teal" type="button" data-action="join-code">加入房间</button></div>' +
            '<div class="play-foot"><button class="text-btn" type="button" data-action="open-local-setup">同屏双人（一台设备轮流暗选）</button><button class="text-btn" type="button" data-action="open-ai-setup">人机对战（会读招的本地 AI）</button><span class="status-note" id="playStatusNote"></span></div>' +
          '</article>' +
        '</div>';
    const homeStrip = appShell
      ? '<div class="lan-strip">' +
          '<span class="lan-icon" aria-hidden="true">堡</span>' +
          '<div class="lan-copy"><strong>打堡安卓版</strong><small>游戏资源已内置于 APK，首次进入无需联网；同屏双人完全离线。联网模式会打开你填写的服务器页面，按系统返回键可回到离线版。</small></div>' +
        '</div>'
      : '<div class="lan-strip">' +
          '<span class="lan-icon" aria-hidden="true">局</span>' +
          '<div class="lan-copy"><strong>' + lanTitle + '</strong><small>' + lanDesc + '</small></div>' +
          '<div class="lan-list" id="lanList">' + lanChipsHtml() + '</div>' +
        '</div>';
    const homeFoot = appShell
      ? '<div class="home-foot"><span>打堡 · 万象兵器谱 — 安卓版</span><span>支持 Android 7.0 及以上 · 横竖屏均可游玩</span></div>'
      : staticHost
        ? '<div class="home-foot"><span>打堡 · 万象兵器谱 — GitHub Pages 静态版</span><span>人机对战、同屏双人与规则可用 · 实时联机需 Node 服务器</span></div>'
      : '<div class="home-foot"><span>打堡 · 万象兵器谱 — 规则已按对局确认稿实现</span><span>本地开战：双击「启动游戏.cmd」或运行 node server.js</span></div>';
    screenEl.innerHTML =
      '<section class="home">' +
        '<div class="home-hero">' +
          '<div class="hero-copy">' +
            '<div class="eyebrow">同时出招 · 一招定乾坤</div>' +
            '<div class="hero-title-wrap"><h1 class="hero-title" aria-label="打堡"><span>打</span><span>堡</span></h1><div class="hero-stamp" aria-hidden="true"><b>万象</b><b>兵器谱</b></div></div>' +
            '<p class="hero-lead">猜中对手的下一招，<br><em>一击定胜负。</em></p>' +
            '<p class="hero-desc">' + heroDesc + '</p>' +
            '<div class="hero-actions">' + heroActions + '</div>' +
            '<div class="hero-tags">' + heroTags + '</div>' +
          '</div>' +
          '<div class="hero-art" aria-hidden="true">' +
            '<div class="hero-art-frame">' +
              '<span class="floating-seal float-a">宝</span><span class="floating-seal float-b">盾</span><span class="floating-seal float-c">瞬</span>' +
              '<img class="hero-battler hero-battler--red" src="assets/battler-red.svg" alt="">' +
              '<img class="hero-battler hero-battler--teal" src="assets/battler-teal.svg" alt="">' +
              '<div class="hero-vs">VS</div><div class="hero-caption">一出招，便知高下</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        homeAnnouncementHtml() +
        homePanels +
        homeStrip +
        homeFoot +
      '</section>';
    if (appShell) updateNetUI(); else updateLobbyView();
  }

  function renderLocalSetup() {
    screenEl.innerHTML =
      '<section class="setup-page">' +
        '<div class="panel setup-card">' +
          '<button class="back-link" type="button" data-action="back-home">← 返回首页</button>' +
          '<div class="panel-kicker">PASS &amp; PLAY</div>' +
          '<h1 class="setup-title">同屏双人</h1>' +
          '<p class="setup-intro">一台设备、两位玩家、轮流暗选。青方先选，选完把设备交给赤方；两边都锁定后，同时揭晓。</p>' +
          '<div class="setup-names">' +
            '<label class="setup-player setup-player--teal"><span class="seat-avatar teal">青</span><span><small>青方 · 先手暗选</small><input id="localNameA" type="text" maxlength="12" value="' + escapeHtml(app.localNames.a) + '" aria-label="青方称号"></span></label>' +
            '<label class="setup-player setup-player--red"><span class="seat-avatar red">赤</span><span><small>赤方 · 后手暗选</small><input id="localNameB" type="text" maxlength="12" value="' + escapeHtml(app.localNames.b) + '" aria-label="赤方称号"></span></label>' +
          '</div>' +
          '<ol class="setup-steps">' +
            '<li><span class="step-num">01</span><span class="step-text">青方接过设备，暗选第一招</span></li>' +
            '<li><span class="step-num">02</span><span class="step-text">交接遮挡页，把设备交给赤方</span></li>' +
            '<li><span class="step-num">03</span><span class="step-text">赤方暗选，不让青方偷看</span></li>' +
            '<li><span class="step-num">04</span><span class="step-text">双方同时亮招，一招定胜负</span></li>' +
          '</ol>' +
          '<div class="setup-buttons">' +
            '<button class="btn btn-primary btn-xl" type="button" data-action="start-local">开始对战</button>' +
            '<button class="btn btn-outline btn-lg" type="button" data-action="back-home">返回首页</button>' +
          '</div>' +
          '<div class="setup-rule-link"><button class="text-btn" type="button" data-action="open-rules" data-tab="basics">先看看规则</button></div>' +
        '</div>' +
      '</section>';
  }

  function difficultyStarsHtml(diff) {
    let stars = '';
    for (let i = 1; i <= 4; i += 1) stars += i <= diff.stars ? '◆' : '◇';
    return '<span class="ai-diff-stars" aria-label="难度 ' + diff.stars + ' / 4">' + stars + '</span>';
  }

  function renderAiSetup() {
    const profile = app.aiProfile;
    const rounds = profile.rounds || 0;
    const style = AI.describeStyle(profile);
    const insight = AI.insightLevel(profile);
    const nextText = insight.nextAt === null
      ? '它已经把你的出招习惯看得分明。'
      : '再观察 ' + Math.max(1, insight.nextAt - rounds) + ' 回合，进入「' + escapeHtml(insight.nextLabel) + '」。';
    const cards = AI.DIFFICULTIES.map(function (diff) {
      const selected = diff.id === app.aiDifficulty;
      return '<button class="ai-diff-card' + (selected ? ' is-selected' : '') + '" type="button" role="radio" aria-checked="' + selected + '" data-action="select-ai-difficulty" data-difficulty="' + diff.id + '">' +
        '<span class="ai-diff-top"><span class="ai-diff-index">阶段 0' + diff.tier + '</span>' + difficultyStarsHtml(diff) + '</span>' +
        '<strong class="ai-diff-name">' + escapeHtml(diff.name) + '</strong>' +
        '<span class="ai-diff-tagline">' + escapeHtml(diff.tagline) + '</span>' +
        '<span class="ai-diff-detail">' + escapeHtml(diff.description) + '</span>' +
      '</button>';
    }).join('');
    const scoreLine = (profile.games || 0) > 0
      ? '已交手 ' + profile.games + ' 局 · 你胜 ' + (profile.playerWins || 0) + ' · AI 胜 ' + (profile.aiWins || 0)
      : '还没有正式交手记录';
    const resetButton = (rounds > 0 || (profile.games || 0) > 0)
      ? '<button class="text-btn ai-reset-btn" type="button" data-action="ask-reset-ai-profile">清空读招档案</button>'
      : '';
    const growthSmall = aiUploadAvailable() ? '本机保留，可自动回传 GitHub' : '笔记只存本机，随时可清空';

    screenEl.innerHTML =
      '<section class="setup-page ai-setup-page">' +
        '<div class="panel setup-card ai-setup-card">' +
          '<button class="back-link" type="button" data-action="back-home">← 返回首页</button>' +
          '<div class="ai-setup-head">' +
            '<div class="ai-setup-copy">' +
              '<div class="panel-kicker">SOLO · ADAPTIVE AI</div>' +
              '<h1 class="setup-title">人机对战</h1>' +
              '<p class="setup-intro">选一位会读招的对手。它只看公开过的历史与当前物资，不会偷看你这回合选什么；每次交手都会更新本机的「读招档案」，越打越懂你。</p>' +
              '<div class="ai-boost-note"><b>v0.3.1 三倍强化</b><span>读招成型速度 ×3 · 博弈计算量 ×3 · 随机失误 ÷3</span></div>' +
            '</div>' +
            '<div class="ai-orb" aria-hidden="true"><span>AI</span><b>读招中</b></div>' +
          '</div>' +
          '<div class="ai-feature-row">' +
            '<span><b>不作弊</b><small>先锁定自己的招，再等你选</small></span>' +
            '<span><b>离线可用</b><small>断网也能打，不需要登录</small></span>' +
            '<span><b>本地成长</b><small>' + growthSmall + '</small></span>' +
          '</div>' +
          '<div class="ai-section-label"><span>选择难度</span><em>选好后也可以在对局里换</em></div>' +
          '<div class="ai-difficulty-grid" role="radiogroup" aria-label="AI 难度">' + cards + '</div>' +
          '<section class="ai-profile-card" aria-label="AI 读招档案">' +
            '<div class="ai-profile-head">' +
              '<div><div class="panel-kicker">AI 读招档案</div><strong>' + escapeHtml(style.label) + '</strong></div>' +
              '<span class="ai-memory-level">' + escapeHtml(insight.label) + ' · ' + rounds + ' 回合</span>' +
            '</div>' +
            '<p class="ai-profile-detail">' + escapeHtml(style.detail) + '</p>' +
            '<div class="ai-memory-meter" role="progressbar" aria-label="读招成长进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(insight.progress * 100) + '"><i style="width:' + Math.round(insight.progress * 100) + '%"></i></div>' +
            '<div class="ai-profile-foot"><span>' + escapeHtml(nextText) + ' · ' + escapeHtml(scoreLine) + '</span>' + resetButton + '</div>' +
          '</section>' +
          aiUploadPanelHtml() +
          '<label class="ai-name-field" for="aiPlayerName"><span>你的称号</span><input id="aiPlayerName" type="text" maxlength="12" autocomplete="nickname" value="' + escapeHtml(app.name) + '"></label>' +
          '<div class="setup-buttons">' +
            '<button class="btn btn-primary btn-xl" type="button" data-action="start-ai">开始对战 <span aria-hidden="true">→</span></button>' +
            '<button class="btn btn-outline btn-lg" type="button" data-action="back-home">返回首页</button>' +
          '</div>' +
          '<p class="ai-privacy-note" id="aiPrivacyNote">' + escapeHtml(aiPrivacyTextHtml()) + '</p>' +
        '</div>' +
      '</section>';
  }

  function renderWaitingRoom() {
    const room = app.room;
    if (!room) return;
    const isPublic = room.visibility === 'public';
    const you = room.you;
    const invite = location.origin + location.pathname + '?room=' + encodeURIComponent(room.code);
    const wifiTarget = (isLocalOrigin() && app.info.lanUrls && app.info.lanUrls.length) ? app.info.lanUrls[0] : location.origin;
    screenEl.innerHTML =
      '<section class="waiting-page">' +
        '<div class="waiting-top"><button class="back-link" type="button" data-action="leave-room">← 离开房间</button><span class="pill">' + (isPublic ? '公开房间 · 已在大厅展示' : '私密房间 · 凭房间码加入') + '</span></div>' +
        '<div class="panel waiting-card">' +
          '<div class="waiting-kicker">ROOM CODE</div>' +
          '<h1 class="waiting-title">' + (isPublic ? '等候挑战者' : '只等你来') + '</h1>' +
          '<p class="waiting-desc">把房间码或邀请链接发给朋友。对方一加入，战斗就会自动开始。</p>' +
          '<button class="room-code-btn" type="button" data-action="copy-text" data-text="' + escapeHtml(room.code) + '" data-ok="房间码已复制。" title="点击复制房间码">' + escapeHtml(room.code) + '</button>' +
          '<div class="waiting-actions">' +
            '<button class="btn btn-gold" type="button" data-action="copy-text" data-text="' + escapeHtml(invite) + '" data-ok="邀请链接已复制。">复制邀请链接</button>' +
            '<button class="btn btn-outline" type="button" data-action="copy-text" data-text="' + escapeHtml(room.code) + '" data-ok="房间码已复制。">复制房间码</button>' +
          '</div>' +
          '<div class="waiting-seats">' +
            '<div class="seat-card seat-card--you">' +
              '<span class="seat-avatar teal">' + escapeHtml(firstChar(you.name)) + '</span>' +
              '<div class="seat-info"><small>东道主 · 已入座</small><strong>' + escapeHtml(you.name) + '</strong></div><span class="seat-ready">就绪</span>' +
            '</div>' +
            '<div class="seat-card seat-card--empty">' +
              '<span class="seat-avatar empty">?</span>' +
              '<div class="seat-info"><small>客席</small><strong>等待对手加入…</strong></div>' +
              '<span class="spinner-dots" aria-hidden="true"><i></i><i></i><i></i></span>' +
            '</div>' +
          '</div>' +
          '<p class="waiting-hint">把上面的邀请链接发给朋友最省事。也可以让朋友打开 <code>' + escapeHtml(wifiTarget) + '</code> 后输入房间码加入。</p>' +
        '</div>' +
      '</section>';
  }

  function resetLocalUi() {
    app.ui = freshUi();
  }

  function startLocalGame(nameA, nameB) {
    app.local = {
      names: [nameA, nameB],
      states: [R.freshState(), R.freshState()],
      wins: [0, 0],
      turn: 1,
      phase: 'handoff',
      activeSeat: 0,
      pending: [null, null],
      lastRound: null,
      winnerSeat: null
    };
    app.screen = 'local-game';
    app.room = null;
    resetLocalUi();
    app.modal = null;
    renderModal();
    render();
  }

  function renderLocalHandoff() {
    const L = app.local;
    if (!L) { app.screen = 'home'; render(); return; }
    const seat = L.activeSeat;
    const isTeal = seat === 0;
    const name = L.names[seat];
    screenEl.innerHTML =
      '<section class="handoff-page ' + (isTeal ? 'handoff--teal' : 'handoff--red') + '">' +
        '<div class="handoff-card">' +
          '<div class="handoff-avatar" aria-hidden="true">' + (isTeal ? '青' : '赤') + '</div>' +
          '<div class="handoff-kicker">同屏双人 · 第 ' + L.turn + ' 回合</div>' +
          '<h1 class="handoff-title">把设备交给<br><span>' + escapeHtml(name) + '</span></h1>' +
          '<p class="handoff-desc">' + (isTeal
            ? '青方先手暗选。对方请先别看屏幕，选完后再把设备交给赤方。'
            : '赤方后手暗选。青方的招式已经锁定，揭晓之前不会显示。选完立即同时亮招。') + '</p>' +
          '<div class="handoff-meta">当前比分 · 青方 ' + L.wins[0] + ' 胜 · 赤方 ' + L.wins[1] + ' 胜</div>' +
          '<div class="handoff-actions">' +
            '<button class="btn btn-primary btn-xl" type="button" data-action="local-ready">我准备好了，开始选招</button>' +
            '<button class="text-btn" type="button" data-action="go-home">结束本地对局</button>' +
          '</div>' +
          '<p class="handoff-note">两边都确认出招后才会同时亮招；选招期间请不要让对方看到屏幕。</p>' +
        '</div>' +
      '</section>';
  }

  function resolveLocalRound() {
    const L = app.local;
    if (!L || !L.pending[0] || !L.pending[1]) return;
    const result = R.resolveRound(L.states[0], L.states[1], L.pending[0], L.pending[1]);
    L.states = [result.stateA, result.stateB];
    const winnerSeat = result.winner === 'a' ? 0 : result.winner === 'b' ? 1 : null;
    L.lastRound = {
      turn: L.turn, actions: result.actions, winnerSeat: winnerSeat,
      summary: result.summary, autoSeats: []
    };
    L.pending = [null, null];
    if (winnerSeat !== null) {
      L.wins[winnerSeat] += 1;
      L.phase = 'ended';
      L.winnerSeat = winnerSeat;
      closeModal();
    } else {
      L.phase = 'revealed';
      L.winnerSeat = null;
    }
    resetLocalUi();
    render();
  }

  function clearAiTimer() {
    if (app.ai && app.ai.thinkTimer) {
      clearTimeout(app.ai.thinkTimer);
      app.ai.thinkTimer = null;
    }
  }

  function aiThinkMs(diff) {
    return 360 + diff.tier * 130;
  }

  function prepareAiTurn(L) {
    if (!L || app.ai !== L || L.phase !== 'choosing' || L.pending[0]) return;
    const diff = AI.getDifficulty(L.difficulty);
    let plan;
    try {
      plan = AI.chooseAction({
        aiState: L.states[1],
        playerState: L.states[0],
        turn: L.turn,
        previousKeys: L.history,
        previousAiKeys: L.aiHistory,
        profile: app.aiProfile,
        difficulty: diff.id
      });
    } catch (_) {
      // 保底：哪怕估值或读招模型出现异常，也绝不卡住对局或让 AI 看见玩家本回合选择。
      const legal = R.legalActions(L.states[1]);
      const action = legal[Math.floor(Math.random() * legal.length)] || { id: 'bao' };
      plan = {
        action: action,
        key: AI.actionKey(action),
        difficulty: diff.id,
        predicted: AI.predict(app.aiProfile, {
          state: L.states[0], turn: L.turn, previousKeys: L.history, previousAiKeys: L.aiHistory, difficulty: diff.id
        })
      };
    }
    L.aiAction = plan.action;
    L.aiPlan = plan;
  }

  function startAiGame() {
    clearAiTimer();
    const diff = AI.getDifficulty(app.aiDifficulty);
    app.aiDifficulty = diff.id;
    storeSet('dabao.ai.difficulty', diff.id);
    app.ai = {
      difficulty: diff.id,
      names: [app.name, diff.name],
      states: [R.freshState(), R.freshState()],
      turn: 1,
      phase: 'choosing',
      pending: [null, null],
      aiAction: null,
      aiPlan: null,
      history: [],
      aiHistory: [],
      lastRound: null,
      winnerSeat: null,
      sessionObserved: 0,
      thinkTimer: null
    };
    app.screen = 'ai-game';
    app.room = null;
    app.local = null;
    app.modal = null;
    resetLocalUi();
    renderModal();
    prepareAiTurn(app.ai);
    render();
  }

  function finishAiRound(L) {
    if (!L || app.ai !== L || app.screen !== 'ai-game' || L.phase !== 'choosing' || !L.pending[0] || !L.aiAction) return;
    L.thinkTimer = null;
    const playerAction = L.pending[0];
    const aiAction = L.aiAction;
    const beforePlayer = R.cloneState(L.states[0]);
    const result = R.resolveRound(L.states[0], L.states[1], playerAction, aiAction);

    // AI 的出招在玩家确认前就已锁定；这里才把玩家的选择写进公开历史与读招档案。
    AI.recordPlayerMove(app.aiProfile, {
      state: beforePlayer,
      turn: L.turn,
      action: playerAction,
      previousKeys: L.history,
      previousAiKeys: L.aiHistory
    });
    const playerKey = AI.actionKey(playerAction);
    const aiKey = AI.actionKey(aiAction);
    L.history.push(playerKey);
    L.aiHistory.push(aiKey);
    L.sessionObserved += 1;

    const top = L.aiPlan && L.aiPlan.predicted && L.aiPlan.predicted.top;
    const aiRead = top ? {
      predictedKey: top.key,
      predictedName: AI.actionLabel(top.key),
      confidence: top.prob,
      actualKey: playerKey,
      actualName: AI.actionLabel(playerKey),
      hit: AI.actionId(top.key) === AI.actionId(playerKey)
    } : null;

    L.states = [result.stateA, result.stateB];
    const winnerSeat = result.winner === 'a' ? 0 : result.winner === 'b' ? 1 : null;
    L.lastRound = {
      turn: L.turn, actions: result.actions, winnerSeat: winnerSeat,
      summary: result.summary, autoSeats: [], aiRead: aiRead
    };
    L.pending = [null, null];
    L.aiAction = null;
    L.aiPlan = null;
    if (winnerSeat !== null) {
      L.phase = 'ended';
      L.winnerSeat = winnerSeat;
      AI.recordGame(app.aiProfile, winnerSeat === 0);
    } else {
      L.phase = 'revealed';
      L.winnerSeat = null;
    }
    persistAiProfile();
    if (winnerSeat !== null) enqueueAiUpload(L, winnerSeat);
    resetLocalUi();
    render();
  }

  /* ------------------------------------------------------------------ *
   * 战斗视图模型
   * ------------------------------------------------------------------ */

  function buildOnlineModel() {
    const room = app.room;
    if (!room || !room.you || !room.opponent || !room.you.state || !room.opponent.state) return null;
    const me = room.you;
    const opp = room.opponent;
    const namesBySeat = [];
    namesBySeat[me.seat] = me.name;
    namesBySeat[opp.seat] = opp.name;
    return {
      mode: 'online', phase: room.status, turn: room.turn,
      bottom: {
        seat: me.seat, name: me.name, bank: me.state.bank, ice: me.state.ice,
        submitted: !!me.submitted, connected: !!me.connected, wins: me.wins, role: '你', tone: 'teal'
      },
      top: {
        seat: opp.seat, name: opp.name, bank: opp.state.bank, ice: opp.state.ice,
        submitted: !!opp.submitted, connected: !!opp.connected, wins: opp.wins, role: '对手', tone: 'red'
      },
      activeSeat: room.status === 'choosing' ? me.seat : null,
      activeState: room.status === 'choosing' ? me.state : null,
      activeName: room.status === 'choosing' ? '你' : null,
      canChoose: room.status === 'choosing' && !me.submitted && app.connected && !app.ui.submitting,
      lastRound: room.lastRound, winnerSeat: room.winnerSeat,
      namesBySeat: namesBySeat, connected: app.connected,
      rematch: { you: !!me.rematch, opp: !!opp.rematch }
    };
  }

  function buildLocalModel() {
    const L = app.local;
    return {
      mode: 'local', phase: L.phase, turn: L.turn,
      bottom: {
        seat: 0, name: L.names[0], bank: L.states[0].bank, ice: L.states[0].ice,
        submitted: !!L.pending[0], connected: true, wins: L.wins[0], role: '青方', tone: 'teal'
      },
      top: {
        seat: 1, name: L.names[1], bank: L.states[1].bank, ice: L.states[1].ice,
        submitted: !!L.pending[1], connected: true, wins: L.wins[1], role: '赤方', tone: 'red'
      },
      activeSeat: L.phase === 'choosing' ? L.activeSeat : null,
      activeState: L.phase === 'choosing' ? L.states[L.activeSeat] : null,
      activeName: L.phase === 'choosing' ? L.names[L.activeSeat] : null,
      canChoose: L.phase === 'choosing',
      lastRound: L.lastRound, winnerSeat: L.winnerSeat,
      namesBySeat: [L.names[0], L.names[1]], connected: true,
      rematch: null
    };
  }

  function buildAiModel() {
    const L = app.ai;
    const profile = app.aiProfile;
    const diff = AI.getDifficulty(L.difficulty);
    const canChoose = L.phase === 'choosing' && !L.pending[0];
    return {
      mode: 'ai', phase: L.phase, turn: L.turn,
      bottom: {
        seat: 0, name: L.names[0], bank: L.states[0].bank, ice: L.states[0].ice,
        submitted: !!L.pending[0], connected: true, wins: profile.playerWins || 0, role: '你', tone: 'teal'
      },
      top: {
        seat: 1, name: L.names[1], bank: L.states[1].bank, ice: L.states[1].ice,
        submitted: false, connected: true, wins: profile.aiWins || 0, role: 'AI', tone: 'red'
      },
      activeSeat: canChoose ? 0 : null,
      activeState: canChoose ? L.states[0] : null,
      activeName: canChoose ? '你' : null,
      canChoose: canChoose,
      lastRound: L.lastRound, winnerSeat: L.winnerSeat,
      namesBySeat: [L.names[0], L.names[1]], connected: true,
      rematch: null,
      ai: {
        id: diff.id, name: diff.name, tier: diff.tier,
        rounds: profile.rounds || 0,
        style: AI.describeStyle(profile)
      }
    };
  }

  function getActiveState() {
    if (app.screen === 'online') {
      return app.room && app.room.status === 'choosing' ? app.room.you.state : null;
    }
    if (app.screen === 'local-game' && app.local && app.local.phase === 'choosing') {
      return app.local.states[app.local.activeSeat];
    }
    if (app.screen === 'ai-game' && app.ai && app.ai.phase === 'choosing' && !app.ai.pending[0]) {
      return app.ai.states[0];
    }
    return null;
  }

  function getWeaponModes(state, id) {
    const modes = [];
    if (!state) return modes;
    if ((state.stock[id] || 0) > 0) modes.push('stock');
    if (R.canAfford(state.bank, R.DEFS[id].cost)) modes.push('craft');
    return modes;
  }

  function canInteractNow() {
    if (app.ui.submitting) return false;
    if (app.screen === 'online') {
      return !!(app.room && app.room.status === 'choosing' && app.room.you && !app.room.you.submitted && app.connected);
    }
    if (app.screen === 'local-game') {
      return !!(app.local && app.local.phase === 'choosing');
    }
    if (app.screen === 'ai-game') {
      return !!(app.ai && app.ai.phase === 'choosing' && !app.ai.pending[0]);
    }
    return false;
  }

  /* ------------------------------------------------------------------ *
   * 战斗 HTML 片段
   * ------------------------------------------------------------------ */

  function materialsHtml(bank) {
    return R.RESOURCE_IDS.map(function (id) {
      const def = R.DEFS[id];
      const count = (bank && bank[id]) || 0;
      return '<span class="mat mat--' + def.tone + (count === 0 ? ' is-zero' : '') + '" title="' + escapeHtml(def.name + '：' + count) + '" aria-label="' + escapeHtml(def.name + ' ' + count) + '"><b>' + escapeHtml(def.token) + '</b><i>' + count + '</i></span>';
    }).join('');
  }

  function fighterPlateHtml(side, position, model) {
    const avatarText = model.mode === 'local'
      ? (side.seat === 0 ? '青' : '赤')
      : model.mode === 'ai' ? (position === 'top' ? 'AI' : firstChar(side.name))
        : firstChar(side.name);
    const avatarClass = position === 'top' ? 'fighter-avatar--red' : 'fighter-avatar--teal';
    let chip = '';
    if (model.phase === 'choosing') {
      if (side.submitted) chip = '<span class="lock-chip is-locked">已出招</span>';
      else if (!side.connected) chip = '<span class="lock-chip is-offline">掉线</span>';
      else {
        let waitingLabel;
        if (model.mode === 'local') waitingLabel = model.activeSeat === side.seat ? '待出招' : '等待中';
        else if (model.mode === 'ai') waitingLabel = position === 'top' ? '读招中' : '待你出招';
        else waitingLabel = position === 'top' ? '思考中' : '待出招';
        chip = '<span class="lock-chip">' + waitingLabel + '</span>';
      }
    }
    const iceBadge = side.ice > 0
      ? '<span class="ice-badge" title="已装备冰刺：下次出任意兵器会自动消耗，本次兵器等级 +2；仍需正常兑换或用库存出兵器，强化后超过 3 级才能击碎木盾"><b>冰</b>冰刺×' + side.ice + '</span>'
      : '';
    return '<div class="fighter-plate fighter-plate--' + position + '">' +
      '<div class="fighter-head">' +
        '<span class="fighter-avatar ' + avatarClass + '">' + escapeHtml(avatarText) + '</span>' +
        '<span class="fighter-name" title="' + escapeHtml(side.name) + '">' + escapeHtml(side.name) + '</span>' +
        '<span class="fighter-role">' + escapeHtml(side.role) + '</span>' +
        '<span class="wins-chip">胜 ' + side.wins + '</span>' +
        iceBadge + chip +
      '</div>' +
      '<div class="materials" aria-label="' + escapeHtml(side.role + '的物资') + '">' + materialsHtml(side.bank) + '</div>' +
    '</div>';
  }

  function playedCardHtml(side, position, model) {
    let cls = '';
    let inner = '';
    if (model.phase === 'choosing') {
      const locked = !!side.submitted;
      let label;
      if (locked) label = '已出招';
      else if (model.mode === 'local') label = model.activeSeat === side.seat ? '待你出招' : '等待中';
      else if (model.mode === 'ai') label = position === 'bottom' ? '待你出招' : '暗中读招';
      else label = position === 'bottom' ? '待你出招' : '思考中';
      cls = locked ? ' is-locked' : ' is-hidden';
      inner = '<div class="card-back"><span class="card-back-label">' + label + '</span></div>';
    } else if (model.lastRound) {
      const lr = model.lastRound;
      const act = lr.actions[side.seat];
      const def = R.DEFS[act.id];
      if (lr.winnerSeat !== null && lr.winnerSeat !== undefined) {
        cls = lr.winnerSeat === side.seat ? ' is-win' : ' is-lose';
      } else {
        cls = '';
      }
      let badge = act.enhanced ? '<span class="reveal-plus">+2</span>' : '';
      let auto = (lr.autoSeats && lr.autoSeats.indexOf(side.seat) !== -1) ? '<span class="auto-tag">超时 · 自动出宝</span>' : '';
      let meta;
      if (def.kind === 'weapon') {
        const levelText = act.enhanced
          ? levelLabel(def.level) + '→' + levelLabel(act.level == null ? def.level + 2 : act.level)
          : levelLabel(def.level);
        meta = '<span class="reveal-level">' + escapeHtml(levelText) + ' 级' + (act.mode === 'stock' ? ' · 库存' : '') + '</span>';
      } else {
        meta = '<span class="reveal-level">' + (def.kind === 'special' ? '奇招' : '物资动作') + '</span>';
      }
      inner = '<div class="reveal-card">' + sealHtml(def) +
        '<span class="reveal-name">' + escapeHtml(def.name) + '</span>' + meta + badge + auto + '</div>';
    }
    return '<div class="played-card played-card--' + position + cls + '">' + inner + '</div>';
  }

  function roundPillHtml(model) {
    if (model.phase === 'choosing') {
      if (model.mode === 'online') {
        return '<div class="round-pill"><span>第 ' + model.turn + ' 回合</span><span class="timer-text" id="turnTimerText">--</span><span class="timer-track"><span class="timer-fill" id="turnTimerFill"></span></span><button class="round-exit" type="button" data-action="confirm-leave" aria-label="离开对局" title="离开对局">×</button></div>';
      }
      if (model.mode === 'ai') {
        return '<div class="round-pill"><span>第 ' + model.turn + ' 回合</span><span class="mode-mini">人机对战 · ' + escapeHtml(model.ai.name) + '</span><button class="round-exit" type="button" data-action="confirm-leave" aria-label="结束人机对局" title="结束人机对局">×</button></div>';
      }
      return '<div class="round-pill"><span>第 ' + model.turn + ' 回合</span><span class="mode-mini">本地同屏 · 轮流暗选</span><button class="round-exit" type="button" data-action="confirm-leave" aria-label="结束本地对局" title="结束本地对局">×</button></div>';
    }
    const aiTag = model.mode === 'ai' ? ' · 人机' : '';
    return '<div class="round-pill"><span>第 ' + model.turn + ' 回合 · ' + (model.phase === 'revealed' ? '揭晓' : '终局') + aiTag + '</span><button class="round-exit" type="button" data-action="confirm-leave" aria-label="离开对局" title="离开对局">×</button></div>';
  }

  function dialogInfo(model) {
    if (model.phase === 'choosing') {
      if (model.mode === 'online') {
        if (!model.connected) return { html: '连接断开了，正在重新连接服务器…', tone: '' };
        if (app.ui.submitting) return { html: '<strong>正在出招…</strong><span class="dialog-sub"> 请稍等。</span>', tone: '' };
        if (model.bottom.submitted) {
          return { html: '<strong>已出招。</strong>落子无悔，' + (model.top.submitted ? '正在揭晓…' : '等对手亮招。'), tone: '' };
        }
        if (app.ui.selectedId) {
          const def = R.DEFS[app.ui.selectedId];
          return { html: '已选 <strong>【' + escapeHtml(def.name) + '】</strong>，确认后就不能更改。', tone: '' };
        }
        if (app.ui.menu === 'weapons') return { html: '选一件兵器，再看下面的详情。', tone: '' };
        if (app.ui.menu === 'resources') return { html: '选一种物资动作，攒下下一件兵器的本钱。', tone: '' };
        if (app.ui.menu === 'specials') return { html: '选一种奇招：弹，或者要。', tone: '' };
        return { html: '<strong>第 ' + model.turn + ' 回合</strong>，你要怎么做？' + (model.top.submitted ? ' <span class="dialog-sub">对手已经出招了。</span>' : ''), tone: '' };
      }
      if (model.mode === 'ai') {
        if (model.bottom.submitted) {
          return { html: '<strong>已出招。</strong><span class="dialog-sub"> AI 正在读你的招，马上揭晓。</span>', tone: '' };
        }
        if (app.ui.selectedId) {
          const def = R.DEFS[app.ui.selectedId];
          return { html: '已选 <strong>【' + escapeHtml(def.name) + '】</strong>，确认后就不能更改。', tone: '' };
        }
        if (app.ui.menu === 'weapons') return { html: '选一件兵器，再看下面的详情。', tone: '' };
        if (app.ui.menu === 'resources') return { html: '选一种物资动作，攒下下一件兵器的本钱。', tone: '' };
        if (app.ui.menu === 'specials') return { html: '选一种奇招：弹，或者要。', tone: '' };
        const style = model.ai.style;
        const memory = model.ai.rounds > 0
          ? ' <span class="dialog-sub">AI 已观察你 ' + model.ai.rounds + ' 回合，觉得你偏爱【' + escapeHtml(style.topName) + '】。</span>'
          : ' <span class="dialog-sub">AI 正在记你的第一回合。</span>';
        return { html: '<strong>第 ' + model.turn + ' 回合</strong>，你要怎么做？' + memory, tone: '' };
      }
      const who = '<strong>' + escapeHtml(model.activeName || '') + '</strong><span class="dialog-sub">（' + (model.activeSeat === 0 ? '青方' : '赤方') + '）</span>';
      if (app.ui.selectedId) {
        const def = R.DEFS[app.ui.selectedId];
        return { html: '已选 <strong>【' + escapeHtml(def.name) + '】</strong>，确认后就不能更改。', tone: '' };
      }
      if (app.ui.menu === 'weapons') return { html: who + '，选一件兵器。', tone: '' };
      if (app.ui.menu === 'resources') return { html: who + '，选一种物资动作。', tone: '' };
      if (app.ui.menu === 'specials') return { html: who + '，选一种奇招。', tone: '' };
      return { html: who + '，你要怎么做？', tone: '' };
    }

    if (model.phase === 'revealed' || model.phase === 'ended') {
      const lr = model.lastRound;
      if (!lr) return { html: '', tone: '' };
      let title = '';
      let tone = '';
      if (model.mode === 'online' || model.mode === 'ai') {
        if (lr.winnerSeat === null || lr.winnerSeat === undefined) { title = '平分秋色'; tone = 'draw'; }
        else if (lr.winnerSeat === model.bottom.seat) { title = '你赢了！'; tone = 'win'; }
        else { title = '惜败一招'; tone = 'lose'; }
      } else {
        if (lr.winnerSeat === null || lr.winnerSeat === undefined) { title = '平分秋色'; tone = 'draw'; }
        else { title = escapeHtml(model.namesBySeat[lr.winnerSeat]) + ' 获胜！'; tone = ''; }
      }
      const lines = (lr.summary || []).map(function (line) { return '<span class="dialog-line">' + escapeHtml(line) + '</span>'; }).join('');
      let auto = '';
      if (model.mode === 'online' && lr.autoSeats && lr.autoSeats.length) {
        auto = '<span class="dialog-line dialog-sub">' + (lr.autoSeats.indexOf(model.bottom.seat) !== -1 ? '你超时未出招，自动出了【宝】。' : '对手超时未出招，自动出了【宝】。') + '</span>';
      }
      return { html: '<span class="dialog-title">' + title + '</span>' + lines + auto, tone: tone };
    }
    return { html: '', tone: '' };
  }

  function commandGridHtml() {
    return '<div class="command-grid">' +
      '<button class="cmd-btn cmd-fight" type="button" data-action="open-menu" data-menu="weapons"><span class="cmd-label">出招</span><span class="cmd-sub">兑兵器 · 决胜负</span></button>' +
      '<button class="cmd-btn cmd-stock" type="button" data-action="open-menu" data-menu="resources"><span class="cmd-label">蓄势</span><span class="cmd-sub">攒物资 · 布大局</span></button>' +
      '<button class="cmd-btn cmd-trick" type="button" data-action="open-menu" data-menu="specials"><span class="cmd-label">奇招</span><span class="cmd-sub">弹 · 要</span></button>' +
      '<button class="cmd-btn cmd-guide" type="button" data-action="open-rules" data-tab="basics"><span class="cmd-label">要诀</span><span class="cmd-sub">规则速查</span></button>' +
    '</div>';
  }

  function submenuHtml(menu, model) {
    const state = model.activeState;
    const config = {
      weapons: { title: '出招 · 兵器库', hint: '库存可直接用，也可兑换', ids: R.WEAPON_IDS, grid: '' },
      resources: { title: '蓄势 · 物资动作', hint: '不耗库存，直接出', ids: R.RESOURCE_IDS, grid: ' pick-grid--resources' },
      specials: { title: '奇招 · 弹与要', hint: '不耗物资，各有用处', ids: R.SPECIAL_IDS, grid: ' pick-grid--specials' }
    }[menu];
    if (!config) return commandGridHtml();
    const iceArmed = menu === 'weapons' && state && state.ice > 0;
    const iceBanner = iceArmed
      ? '<div class="ice-boost-banner"><b>冰</b><span>已装备冰刺：本次出任意兵器会自动消耗，<strong>等级 +2</strong>。兵器的兑换/库存消耗照常；强化后超过 3 级才能击碎木盾。</span></div>'
      : '';
    const tiles = config.ids.map(function (id) {
      const def = R.DEFS[id];
      let unavailable = false;
      let meta = '';
      let levelTag = '';
      if (def.kind === 'weapon') {
        const modes = getWeaponModes(state, id);
        unavailable = modes.length === 0;
        const stock = state.stock[id] || 0;
        if (state.ice > 0) {
          const boostedLevel = def.level + 2;
          levelTag = '<span class="pick-level is-ice-boost" title="冰刺装备自动强化：' + escapeHtml(levelLabel(def.level)) + ' 级 → ' + escapeHtml(levelLabel(boostedLevel)) + ' 级">' + escapeHtml(levelLabel(def.level)) + '→' + escapeHtml(levelLabel(boostedLevel)) + '级</span>';
        } else {
          levelTag = '<span class="pick-level">' + escapeHtml(levelLabel(def.level)) + '级</span>';
        }
        meta = '<span class="pick-cost">' + escapeHtml(def.costText) + (def.id === 'ba' ? ' · 出1余1' : '') + (stock > 0 ? ' · 库存×' + stock : '') + '</span>';
      } else {
        meta = '<span class="pick-tagline">' + escapeHtml(def.tagline) + '</span>';
      }
      return '<button class="pick-btn' + (unavailable ? ' is-unavailable' : '') + '" type="button" data-action="pick" data-id="' + id + '"' + (unavailable ? ' aria-disabled="true"' : '') + '>' +
        sealHtml(def) +
        '<span class="pick-body"><span class="pick-name-row"><span class="pick-name">' + escapeHtml(def.name) + '</span>' + levelTag + '</span>' + meta + '</span>' +
      '</button>';
    }).join('');
    return '<div class="submenu">' +
      '<div class="submenu-head"><button class="submenu-back" type="button" data-action="menu-back">← 返回</button><h3 class="submenu-title">' + config.title + '</h3><span class="submenu-hint">' + config.hint + '</span></div>' +
      iceBanner +
      '<div class="pick-grid' + config.grid + '">' + tiles + '</div>' +
    '</div>';
  }

  function confirmHtml(model) {
    const id = app.ui.selectedId;
    const def = id ? R.DEFS[id] : null;
    const state = model.activeState;
    if (!def || !state) return commandGridHtml();
    let modes = [];
    if (def.kind === 'weapon') {
      modes = getWeaponModes(state, id);
      if (!modes.length) return submenuHtml(app.ui.menu, model);
      if (modes.indexOf(app.ui.selectedMode) === -1) app.ui.selectedMode = modes[0];
    }
    const mode = app.ui.selectedMode;
    const iceArmed = def.kind === 'weapon' && state.ice > 0;
    const boostedLevel = def.level + 2;
    let options = '';
    let note = '';
    let costShort = '';
    if (def.kind === 'weapon') {
      if (modes.length > 1) {
        options = '<div class="confirm-options">' + modes.map(function (m) {
          return '<button class="mode-chip' + (mode === m ? ' is-active' : '') + '" type="button" data-action="select-mode" data-mode="' + m + '">' +
            (m === 'stock' ? '用库存（余 ' + (state.stock[id] || 0) + '）' : '兑换：' + escapeHtml(def.costText)) + '</button>';
        }).join('') + '</div>';
      }
      if (mode === 'stock') {
        note = '将消耗库存中的 1 张【' + escapeHtml(def.name) + '】。';
        costShort = '库存 ×1';
      } else {
        note = def.id === 'ba'
          ? '兑换 2 张【拔】，本回合出一张，余 1 张留在库存。'
          : '兑换 1 张，当回合立即打出。';
        costShort = '消耗 ' + def.costText;
      }
      if (iceArmed) {
        note += ' 冰刺装备自动消耗：本次等级 ' + escapeHtml(levelLabel(def.level)) + ' → ' + escapeHtml(levelLabel(boostedLevel)) + '。' +
          (boostedLevel > 3 ? '已超过 3 级，可击碎木盾。' : '还没超过 3 级，打不碎木盾。');
      }
    } else {
      note = '此动作不消耗库存，会占用本回合唯一动作。';
      costShort = '不耗库存';
    }
    let levelTag = def.kind === 'weapon' ? '<span class="rule-level">' + escapeHtml(levelLabel(def.level)) + ' 级</span>' : '';
    if (iceArmed) levelTag = '<span class="rule-level is-ice">' + escapeHtml(levelLabel(def.level)) + ' → ' + escapeHtml(levelLabel(boostedLevel)) + ' 级</span>';
    return '<div class="confirm-panel">' +
      '<div class="confirm-head">' + sealHtml(def) +
        '<div class="confirm-head-text"><strong class="confirm-title">' + escapeHtml(def.name) + ' ' + levelTag + '</strong><span class="confirm-tagline">' + escapeHtml(def.tagline) + '</span></div>' +
        '<button class="mini-btn" type="button" data-action="menu-back">重选</button>' +
      '</div>' +
      '<p class="confirm-detail">' + escapeHtml(def.detail) + '</p>' +
      options +
      '<div class="confirm-note">' + escapeHtml(note) + '</div>' +
      '<div class="confirm-foot"><span class="status-note">' + escapeHtml(costShort) + ' · 确认前可重选</span><button class="btn btn-primary" type="button" data-action="confirm-action"' + (app.ui.submitting ? ' disabled' : '') + '>确认出招</button></div>' +
    '</div>';
  }

  function waitingBoxHtml(title, sub, spinner) {
    return '<div class="waiting-box">' + (spinner ? '<span class="spinner" aria-hidden="true"></span>' : '') +
      '<div><strong>' + escapeHtml(title) + '</strong><small>' + escapeHtml(sub) + '</small></div></div>';
  }

  function reportResourceChipsHtml(bank) {
    return R.RESOURCE_IDS.map(function (id) {
      const def = R.DEFS[id];
      const count = (bank && bank[id]) || 0;
      return '<span class="report-res-chip mat--' + def.tone + (count === 0 ? ' is-zero' : '') + '"><b>' + escapeHtml(def.token) + '</b>' + count + '</span>';
    }).join('');
  }

  function roundReportHtml(model) {
    const lr = model.lastRound;
    if (!lr || !lr.actions) return '';
    const makeMove = function (side) {
      const act = lr.actions[side.seat];
      if (!act) return '';
      const def = R.DEFS[act.id];
      let detail;
      if (def.kind === 'weapon') detail = act.enhanced
        ? levelLabel(def.level) + '→' + levelLabel(act.level == null ? def.level + 2 : act.level) + ' 级'
        : levelLabel(def.level) + ' 级';
      else detail = def.kind === 'special' ? '奇招' : '物资动作';
      const auto = (lr.autoSeats && lr.autoSeats.indexOf(side.seat) !== -1) ? '<em class="report-auto">超时自动</em>' : '';
      return '<div class="report-move">' +
        '<div class="report-owner"><span class="report-role">' + escapeHtml(side.role) + '</span><b class="report-owner-name" title="' + escapeHtml(side.name) + '">' + escapeHtml(side.name) + '</b></div>' +
        '<div class="report-action">' + sealHtml(def) + '<span class="report-action-text"><strong>' + escapeHtml(def.name) + '</strong><small>' + detail + auto + '</small></span></div>' +
      '</div>';
    };
    const makeRes = function (side) {
      return '<div class="report-res-row"><b class="report-res-name" title="' + escapeHtml(side.name) + '">' + escapeHtml(side.name) + '</b>' +
        '<span class="report-res-chips">' + reportResourceChipsHtml(side.bank) + '</span></div>';
    };
    return '<section class="round-report" aria-label="本回合战报">' +
      '<div class="report-moves">' + makeMove(model.bottom) + '<span class="report-vs" aria-hidden="true">VS</span>' + makeMove(model.top) + '</div>' +
      '<div class="report-resources">' + makeRes(model.bottom) + makeRes(model.top) + '</div>' +
    '</section>';
  }

  function endedConsoleHtml(model) {
    if (model.mode === 'online') {
      const youR = model.rematch.you;
      const oppR = model.rematch.opp;
      const label = youR ? '已同意 · 等待对手' : (oppR ? '再来一局 · 对手在等你' : '再来一局');
      return '<div class="ended-box">' +
        '<div class="ended-actions">' +
          '<button class="btn btn-primary" type="button" data-action="rematch"' + (youR ? ' disabled' : '') + '>' + label + '</button>' +
          '<button class="btn btn-outline" type="button" data-action="leave-room">离开房间</button>' +
        '</div>' +
        '<p class="score-line">本局比分：你 ' + model.bottom.wins + ' 胜 · 对手 ' + model.top.wins + ' 胜。双方都同意后再来一局。</p>' +
      '</div>';
    }
    if (model.mode === 'ai') {
      const profile = app.aiProfile;
      const observed = app.ai && app.ai.sessionObserved ? app.ai.sessionObserved : 0;
      return '<div class="ended-box">' +
        '<div class="ended-actions">' +
          '<button class="btn btn-primary" type="button" data-action="ai-again">再来一局</button>' +
          '<button class="btn btn-outline" type="button" data-action="ai-change">换难度</button>' +
          '<button class="btn btn-outline" type="button" data-action="go-home">返回首页</button>' +
        '</div>' +
        '<p class="score-line">读招档案：已观察 ' + (profile.rounds || 0) + ' 回合 · 交手 ' + (profile.games || 0) + ' 局（你 ' + (profile.playerWins || 0) + ' 胜 · AI ' + (profile.aiWins || 0) + ' 胜）。</p>' +
        '<p class="score-line ai-ended-note">这局它又记下你 ' + observed + ' 回合的出招，读招笔记已更新；同一难度再来一局，它会带着新记忆上场。</p>' +
        aiUploadPanelHtml() +
      '</div>';
    }
    return '<div class="ended-box">' +
      '<div class="ended-actions">' +
        '<button class="btn btn-primary" type="button" data-action="local-again">再来一局</button>' +
        '<button class="btn btn-outline" type="button" data-action="go-home">返回首页</button>' +
      '</div>' +
      '<p class="score-line">本局比分：' + escapeHtml(model.bottom.name) + ' ' + model.bottom.wins + ' 胜 · ' + escapeHtml(model.top.name) + ' ' + model.top.wins + ' 胜。</p>' +
    '</div>';
  }

  function consoleHtml(model) {
    if (model.phase === 'ended') return roundReportHtml(model) + endedConsoleHtml(model);
    if (model.phase === 'revealed') {
      const report = roundReportHtml(model);
      if (model.mode === 'local') {
        return report + '<div class="next-box"><div><strong>两招已揭晓</strong><small>看完战报后，把设备交回青方开始下一回合。</small></div><button class="btn btn-primary" type="button" data-action="local-next">下一回合 →</button></div>';
      }
      if (model.mode === 'ai') {
        const read = model.lastRound.aiRead;
        let title = 'AI 正在更新读招笔记';
        let detail = '读招笔记已更新 · 累计 ' + model.ai.rounds + ' 回合';
        if (read) {
          title = read.hit
            ? 'AI 猜中了你出【' + escapeHtml(read.actualName) + '】'
            : '它以为你会出【' + escapeHtml(read.predictedName) + '】，猜偏了';
          detail = (read.hit
            ? '这一猜的把握 ' + Math.round((read.confidence || 0) * 100) + '%'
            : '你出了【' + escapeHtml(read.actualName) + '】') +
            ' · 读招笔记已更新（累计 ' + model.ai.rounds + ' 回合）';
        }
        return report + '<div class="next-box ai-next-box"><div><strong>' + title + '</strong><small>' + detail + '</small></div><button class="btn btn-primary" type="button" data-action="ai-next">下一回合 →</button></div>';
      }
      return report + '<div class="waiting-box"><span class="spinner" aria-hidden="true"></span><div><strong>下一回合即将开始…</strong><small>双方都未落败。看完这回合的战报，准备再出招。</small><div class="waiting-line"><span class="inline-progress"><i id="revealFill"></i></span></div></div></div>';
    }

    // choosing
    if (model.mode === 'online') {
      if (!model.connected) return waitingBoxHtml('正在重新连接…', '对局会为你保留一小会儿。', true);
      if (app.ui.submitting) return waitingBoxHtml('正在出招…', '确认你的招式，马上就好。', true);
      if (model.bottom.submitted) {
        return waitingBoxHtml('已出招', model.top.submitted ? '双方都已锁定，正在揭晓…' : '落子无悔，等待对手出招…', true);
      }
    }
    if (model.mode === 'ai' && model.bottom.submitted) {
      return waitingBoxHtml('AI 正在读招…', '你的出手已锁定；它亮招后马上揭晓。', true);
    }
    if (!model.canChoose) return waitingBoxHtml('请稍候…', '当前不能出招。', true);
    if (app.ui.selectedId) return confirmHtml(model);
    if (app.ui.menu === 'root') return commandGridHtml();
    return submenuHtml(app.ui.menu, model);
  }

  function renderBattleView(model) {
    const dialog = dialogInfo(model);
    const sceneClass = 'battle-scene' + (model.phase === 'revealed' ? ' is-revealed' : model.phase === 'ended' ? ' is-ended' : '');
    const burst = (model.phase !== 'choosing' && model.lastRound) ? '<div class="clash-burst" aria-hidden="true"></div>' : '';
    screenEl.innerHTML =
      '<section class="battle-screen" data-mode="' + model.mode + '" data-phase="' + model.phase + '">' +
        '<div class="battle-frame">' +
          '<div class="' + sceneClass + '">' +
            fighterPlateHtml(model.top, 'top', model) +
            roundPillHtml(model) +
            '<div class="battler battler--opponent" aria-hidden="true"><img src="assets/battler-red.svg" alt=""></div>' +
            '<div class="battler battler--player" aria-hidden="true"><img src="assets/battler-teal.svg" alt=""></div>' +
            playedCardHtml(model.top, 'opponent', model) +
            playedCardHtml(model.bottom, 'player', model) +
            burst +
            fighterPlateHtml(model.bottom, 'bottom', model) +
          '</div>' +
          '<section class="battle-console">' +
            '<div id="dialogBox" class="dialog-box' + (dialog.tone ? ' is-' + dialog.tone : '') + '" aria-live="polite">' + dialog.html + '</div>' +
            '<div class="console-panel" id="consolePanel">' + consoleHtml(model) + '</div>' +
          '</section>' +
        '</div>' +
      '</section>';
    tickTimers();
  }

  function renderLocalGame() {
    const L = app.local;
    if (!L) { app.screen = 'home'; render(); return; }
    if (L.phase === 'handoff') { renderLocalHandoff(); return; }
    renderBattleView(buildLocalModel());
  }

  function renderAiGame() {
    if (!app.ai) { app.screen = 'ai-setup'; render(); return; }
    renderBattleView(buildAiModel());
  }

  function renderOnline() {
    if (!app.room) { app.screen = 'home'; renderHome(); return; }
    if (app.room.status === 'waiting') { renderWaitingRoom(); return; }
    const model = buildOnlineModel();
    if (!model) { renderWaitingRoom(); return; }
    renderBattleView(model);
  }

  function tickTimers() {
    if (app.screen !== 'online' || !app.room) return;
    const room = app.room;
    const now = Date.now() + app.clockOffset;
    if (room.status === 'choosing' && room.deadline) {
      const left = Math.max(0, room.deadline - now);
      const total = Math.max(1, Number(app.info.turnMs) || 30000);
      const text = document.getElementById('turnTimerText');
      const fill = document.getElementById('turnTimerFill');
      if (text) {
        text.textContent = left <= 0 ? '结算中' : Math.ceil(left / 1000) + ' 秒';
        text.classList.toggle('is-urgent', left <= 10000);
      }
      if (fill) {
        fill.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + '%';
        fill.classList.toggle('is-urgent', left <= 10000);
      }
    } else if (room.status === 'revealed' && room.revealUntil) {
      const left = Math.max(0, room.revealUntil - now);
      const total = Math.max(1, Number(app.info.revealMs) || 4500);
      const fill = document.getElementById('revealFill');
      if (fill) fill.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + '%';
    }
  }

  /* ------------------------------------------------------------------ *
   * 规则弹窗
   * ------------------------------------------------------------------ */

  function ruleItemHtml(def) {
    const tags = [];
    if (def.kind === 'weapon') tags.push('<span class="rule-level">' + escapeHtml(levelLabel(def.level)) + ' 级</span>');
    if (def.kind === 'weapon') tags.push('<span class="rule-cost">' + escapeHtml(def.costText) + '</span>');
    if (def.kind === 'resource' || def.kind === 'special') tags.push('<span class="rule-cost">' + (def.kind === 'special' ? '奇招' : '物资动作') + '</span>');
    return '<div class="rule-item">' + sealHtml(def) +
      '<div class="rule-item-body"><div class="rule-item-head"><span class="rule-item-name">' + escapeHtml(def.name) + '</span>' + tags.join('') + '</div>' +
      '<div class="rule-tagline">' + escapeHtml(def.tagline) + '</div>' +
      '<div class="rule-detail">' + escapeHtml(def.detail) + '</div></div></div>';
  }

  function basicsRulesHtml() {
    const turnSec = Math.max(1, Math.round((Number(app.info.turnMs) || 30000) / 1000));
    const graceSec = Math.max(1, Math.round((Number(app.info.graceMs) || 60000) / 1000));
    return '<p class="rules-lead">双方同时暗出一招；谁出的东西被击败或打死，谁就输掉这一局。没分胜负就继续下一回合，可以一直循环。</p>' +
      '<h3>一、每回合怎么走</h3>' +
      '<ol>' +
        '<li>双方各选<strong>且只选一个动作</strong>：可以直接出物资动作或奇招，也可以使用一件兵器。</li>' +
        '<li>确认后本回合不能更改；两边都确认后同时亮招，立刻结算。不能空过。</li>' +
        '<li>亮招后，下方战报会列出<strong>双方本回合出的招式</strong>和<strong>双方当前物资统计</strong>；双方都锁定前不会显示对方的选择。</li>' +
        '<li>整局只由这一招的结算决定输赢：<strong>不扣血，不打消耗战</strong>。同级兵器“杠”、双方无事或平局，都进入下一回合。</li>' +
        '<li>你出的东西被打败/打死（包括木盾或锅被击破）的人<strong>立刻输掉这一局</strong>。</li>' +
      '</ol>' +
      '<h3>二、开局、库存与兵器</h3>' +
      '<ul>' +
        '<li>开局固定物资：<strong>宝 ×1、拍 ×1、拔 ×1</strong>，其余为 0。拍、拔各只能用一次，用掉就消失。</li>' +
        '<li><strong>兑换兵器就是为了出招</strong>：除了拔，其他兵器只能在使用它的回合兑换，并当回合立即打出，不能提前存进库存。</li>' +
        '<li><strong>1 宝 → 2 拔</strong>：本回合出一张，剩余一张留在库存；以后可继续用库存出拔，也可继续兑换累积。新换兵器当回合可出。</li>' +
        '<li>开局固定资源可以直接用；每回合只能做一个动作，不能把“兑换”和“出招”拆成两个动作。</li>' +
        '<li>只有拔（以及开局的拍）会留下库存兵器；主战斗界面只显示物资，不显示对方或自己的兵器库存，点“出招”后才会看到可用的兵器。</li>' +
      '</ul>' +
      '<h3>三、物资怎么涨</h3>' +
      '<ul>' +
        '<li><strong>宝</strong>：开局 1 个；出宝且没输后净 +1，可攒着兑换。宝能撞死弹；被任意兵器打中会输。</li>' +
        '<li><strong>瞬间</strong>：开局 0；出瞬间且没输后净 +1。</li>' +
        '<li><strong>逃跑 / 下地 / 上天 / 锅</strong>：不用库存，可直接出。逃跑/下地/上天没被打死，各 +1；锅没被打破、没被打死且没有扣到宝，+1。</li>' +
        '<li><strong>木盾</strong>：不用库存，可直接出。对方出的是<strong>非兵器</strong>动作时盾 +1；对方出<strong>任何兵器</strong>时盾不 +1（不管是被挡住、打不到，还是电网这类打不到盾的兵器）。</li>' +
        '<li>锅被二级及以下兵器只“打破”：锅消失、不 +1、人不输；三级及以上兵器直接击杀锅；要也能破锅。强化后达到三级算三级。</li>' +
      '</ul>' +
      '<h3>四、容易记错的判定</h3>' +
      '<div class="rules-two">' +
        '<div class="rule-note"><strong>弹只看种类，不看等级</strong><span>拍、求、跟踪弹、贴被弹反弹，出兵器者输；强化后也照弹。其他兵器都能击杀弹；宝撞死弹；瞬间、木盾、逃跑、下地、上天、锅、要、弹对弹均无事。</span></div>' +
        '<div class="rule-note"><strong>木盾与捞</strong><span>木盾挡三级及以下；拄、木刺专破盾；削、轰及强化后超过 3 级的兵器碎盾。电网、捞、pia 伤不到盾。捞与盾平局时捞消耗、盾不 +1；对方出 pia 盾也不 +1。</span></div>' +
        '<div class="rule-note"><strong>冰刺装备没有防御</strong><span>只要本回合没分胜负（未命中、被盾挡、同级杠、只打破锅等），未强化的冰刺就转为 1 层冰刺装备。最多 1 层。</span></div>' +
        '<div class="rule-note"><strong>冰刺强化是自动的</strong><span>身上有冰刺装备时，只要出任意兵器（包括冰刺）就自动消耗它，本次等级 +2，不能不强化。本次出的冰刺不会再装备。不出兵器则保留冰刺装备。强化后超过 3 级可碎盾、杀锅；弹仍按种类反弹。</span></div>' +
        '<div class="rule-note"><strong>冰刺不再克制瞬间</strong><span>冰刺 对 瞬间没有攻击效果：双方不落败，瞬间照常 +1；未被强化的冰刺按一般规则转为 1 层冰刺装备（已强化则本次不再装备）。</span></div>' +
        '<div class="rule-note"><strong>锅扣到了宝</strong><span>锅 对 宝：锅方本回合不获得锅（不算输，也不算被打破）；宝方照常 +1。</span></div>' +
        '<div class="rule-note"><strong>“要”</strong><span>免费、无限、占回合，可被所有兵器击杀。对方有冰刺装备时，先只破这 1 层冰刺，之后不再拿宝/破锅。否则：对方出宝→拿走其库存全部宝 + 本回合新出的 1 个宝；对方出锅→破锅。其余动作与要无事。</span></div>' +
        '<div class="rule-note"><strong>削、轰、贴、pia 的例外</strong><span>削、轰都能击杀瞬间；削打不到逃跑、下地、上天，轰打不到逃跑、上天但能打下地。贴打不到上天与逃跑；pia 打不死瞬间、打不到木盾。拄、木刺打不到瞬间、逃跑、下地、上天。</span></div>' +
      '</div>' +
      '<h3>五、联网、超时与同屏</h3>' +
      '<ul>' +
        '<li>联机对局默认每回合 <strong>' + turnSec + ' 秒</strong>（以战斗界面顶部的倒计时为准）。超时未出招的一方自动出【宝】。</li>' +
        '<li>联机断线后保留约 ' + graceSec + ' 秒：刷新页面或用同一浏览器重新打开会自动恢复房间。对手离开则房间解散。</li>' +
        '<li>一局结束后，双方都点“再来一局”才会重开；胜场会保留。</li>' +
        '<li>本地同屏双人：一台设备轮流暗选，没有计时。青方先选，选完把设备交给赤方，中间有遮挡页；两边锁定后同时揭晓。</li>' +
      '</ul>' +
      '<p class="rules-footnote">规则来源：你分享的规则归档与后续逐条判定，详见项目内《规则确认.md》。界面中的“物资”为宝、瞬间、木盾、逃跑、下地、上天、锅；冰刺装备以状态徽记显示。</p>';
  }

  function rulesBodyHtml(tab) {
    if (tab === 'moves') {
      return '<h3>物资动作与奇招</h3>' +
        '<p>这九种动作都不需要兵器库存，也不耗物资；选中即占本回合的唯一动作。数值增减看结算后的战报。</p>' +
        R.RESOURCE_IDS.concat(R.SPECIAL_IDS).map(function (id) { return ruleItemHtml(R.DEFS[id]); }).join('');
    }
    if (tab === 'weapons') {
      return '<h3>兵器图鉴</h3>' +
        '<p>兵器分 0.5–6 级。两件兵器相撞，等级高者胜；同级为“杠”，双方不输、兵器都消耗。特殊命中关系写在每件兵器的说明里。</p>' +
        R.WEAPON_IDS.map(function (id) { return ruleItemHtml(R.DEFS[id]); }).join('');
    }
    return basicsRulesHtml();
  }

  function rulesModalHtml() {
    const tab = app.modal && app.modal.tab ? app.modal.tab : 'basics';
    const tabs = [
      { id: 'basics', label: '对局规则' },
      { id: 'moves', label: '物资与奇招' },
      { id: 'weapons', label: '兵器图鉴' }
    ];
    return '<div class="modal-backdrop" id="modalBackdrop">' +
      '<section class="rules-modal" role="dialog" aria-modal="true" aria-labelledby="rulesTitle">' +
        '<div class="rules-head"><h2 class="rules-title" id="rulesTitle">要诀 · 万象兵器谱</h2><button class="rules-close" type="button" data-action="close-rules" aria-label="关闭规则">×</button></div>' +
        '<div class="rules-tabs" role="tablist">' + tabs.map(function (t) {
          return '<button class="rules-tab' + (tab === t.id ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (tab === t.id) + '" data-action="rules-tab" data-tab="' + t.id + '">' + t.label + '</button>';
        }).join('') + '</div>' +
        '<div class="rules-body">' + rulesBodyHtml(tab) + '</div>' +
      '</section>' +
    '</div>';
  }

  function leaveModalHtml() {
    const online = app.screen === 'online';
    const message = online
      ? '离开后当前房间会立即解散，对手也会回到大厅；本局比分不会保留。'
      : app.screen === 'ai-game'
        ? '当前人机对局会立即结束并返回首页。AI 已经记下的读招笔记会保留。'
      : '当前本地对局会立即结束，并返回首页。';
    return '<div class="modal-backdrop" id="modalBackdrop">' +
      '<section class="rules-modal leave-modal" role="dialog" aria-modal="true" aria-labelledby="leaveTitle">' +
        '<div class="rules-head"><h2 class="rules-title" id="leaveTitle">离开对局？</h2><button class="rules-close" type="button" data-action="close-modal" aria-label="继续对局">×</button></div>' +
        '<div class="leave-body"><p>' + message + '</p><div class="leave-actions">' +
          '<button class="btn btn-outline" type="button" data-action="close-modal">继续对局</button>' +
          '<button class="btn btn-primary" type="button" data-action="do-leave">确认离开</button>' +
        '</div></div>' +
      '</section>' +
    '</div>';
  }

  function resetAiModalHtml() {
    const cloudNote = app.aiUpload.meta.okCount > 0 ? ' 已回传到 GitHub 的记录不会随之删除。' : '';
    return '<div class="modal-backdrop" id="modalBackdrop">' +
      '<section class="rules-modal leave-modal" role="dialog" aria-modal="true" aria-labelledby="resetAiTitle">' +
        '<div class="rules-head"><h2 class="rules-title" id="resetAiTitle">清空读招档案？</h2><button class="rules-close" type="button" data-action="close-modal" aria-label="取消清空">×</button></div>' +
        '<div class="leave-body"><p>AI 会忘记已经记住的 ' + (app.aiProfile.rounds || 0) + ' 回合出招习惯，重新从「初次见面」开始。此操作只会清空这台设备上的本机档案，清空后无法恢复。' + cloudNote + '</p><div class="leave-actions">' +
          '<button class="btn btn-outline" type="button" data-action="close-modal">保留档案</button>' +
          '<button class="btn btn-primary" type="button" data-action="do-reset-ai-profile">确认清空</button>' +
        '</div></div>' +
      '</section>' +
    '</div>';
  }

  function announcementCardHtml(release, index) {
    const isLatest = index === 0;
    return '<article class="announcement-card' + (isLatest ? ' is-latest' : '') + '" data-announcement-id="' + escapeHtml(release.id) + '">' +
      '<div class="announcement-version-row"><span class="announcement-version">v' + escapeHtml(release.version) + '</span>' + (isLatest ? '<span class="announcement-latest">最新版本</span>' : '') + '</div>' +
      '<h3>' + escapeHtml(release.title) + '</h3>' +
      (release.summary ? '<p class="announcement-summary">' + escapeHtml(release.summary) + '</p>' : '') +
      '<ul class="announcement-items">' + release.items.map(function (item) {
        return '<li><strong>' + escapeHtml(item.title) + '</strong><span>' + escapeHtml(item.detail) + '</span></li>';
      }).join('') + '</ul>' +
    '</article>';
  }

  function announcementsModalHtml() {
    const releases = announcementReleases();
    if (!releases.length) return '';
    return '<div class="modal-backdrop" id="modalBackdrop">' +
      '<section class="rules-modal announcement-modal" role="dialog" aria-modal="true" aria-labelledby="announcementTitle">' +
        '<div class="rules-head announcement-head">' +
          '<div class="announcement-head-copy"><div class="panel-kicker">UPDATE LOG</div><h2 class="rules-title" id="announcementTitle">更新公告</h2></div>' +
          '<button class="rules-close" type="button" data-action="close-modal" aria-label="关闭更新公告">×</button>' +
        '</div>' +
        '<div class="rules-body announcement-body">' +
          '<p class="rules-lead">这里收录打堡的版本更新。最新公告置顶展示，往期内容也会按版本保留。</p>' +
          '<div class="announcement-list">' + releases.map(announcementCardHtml).join('') + '</div>' +
        '</div>' +
        '<div class="announcement-foot"><span>已读状态仅保存在当前浏览器，不会上传</span><button class="btn btn-primary" type="button" data-action="close-modal">我知道了</button></div>' +
      '</section>' +
    '</div>';
  }

  function openAnnouncementsModal() {
    if (!latestAnnouncement()) return;
    app.modal = { type: 'announcements' };
    markAnnouncementsSeen();
    renderModal();
    syncAnnouncementUI();
    const close = modalRoot && modalRoot.querySelector('.rules-close');
    if (close) close.focus();
  }

  function renderModal() {
    if (!modalRoot) return;
    if (app.modal && app.modal.type === 'announcements') {
      modalRoot.innerHTML = announcementsModalHtml();
      document.body.classList.add('modal-open');
    } else if (app.modal && app.modal.type === 'rules') {
      modalRoot.innerHTML = rulesModalHtml();
      document.body.classList.add('modal-open');
    } else if (app.modal && app.modal.type === 'confirm-leave') {
      modalRoot.innerHTML = leaveModalHtml();
      document.body.classList.add('modal-open');
    } else if (app.modal && app.modal.type === 'confirm-reset-ai') {
      modalRoot.innerHTML = resetAiModalHtml();
      document.body.classList.add('modal-open');
    } else {
      modalRoot.innerHTML = '';
      document.body.classList.remove('modal-open');
    }
  }

  function closeModal() {
    app.modal = null;
    renderModal();
  }

  /* ------------------------------------------------------------------ *
   * 输入、按钮与出招
   * ------------------------------------------------------------------ */

  function syncNameInput() {
    const input = document.getElementById('nicknameInput');
    if (input && document.activeElement !== input) input.value = app.name;
  }

  function captureNameFromInput() {
    const input = document.getElementById('nicknameInput');
    if (!input) return;
    const next = cleanPlayerName(input.value);
    input.value = next;
    if (next !== app.name) {
      app.name = next;
      storeSet('dabao.name', next);
      if (app.connected && !app.room) Net.send({ type: 'profile.set', name: next });
    }
  }

  function captureAiName() {
    const input = document.getElementById('aiPlayerName');
    if (!input) return;
    const next = cleanPlayerName(input.value);
    input.value = next;
    if (next !== app.name) {
      app.name = next;
      storeSet('dabao.name', next);
      if (app.connected && !app.room) Net.send({ type: 'profile.set', name: next });
    }
  }

  function handlePick(id) {
    if (!canInteractNow()) return;
    const def = R.DEFS[id];
    if (!def) return;
    const state = getActiveState();
    if (!state) return;
    if (def.kind === 'weapon') {
      const modes = getWeaponModes(state, id);
      if (!modes.length) {
        const missing = R.missingFor(state.bank, def.cost);
        const msg = missing.length
          ? '材料不足：' + missing.map(function (m) { return R.DEFS[m.id].token + ' 还差 ' + m.short; }).join('、') + '。'
          : '现在没有这张兵器的库存，也兑换不了。';
        toast(msg, 'error');
        return;
      }
      app.ui.selectedId = id;
      app.ui.selectedMode = modes[0];
    } else {
      app.ui.selectedId = id;
      app.ui.selectedMode = null;
    }
    render();
  }

  function handleConfirm() {
    if (!canInteractNow()) return;
    const id = app.ui.selectedId;
    if (!id) return;
    const def = R.DEFS[id];
    if (!def) return;
    let action;
    if (def.kind === 'weapon') {
      const state = getActiveState();
      const modes = getWeaponModes(state, id);
      const mode = modes.indexOf(app.ui.selectedMode) !== -1 ? app.ui.selectedMode : modes[0];
      if (!mode) { toast('这张兵器现在出不了。', 'error'); return; }
      action = { id: id, mode: mode };
    } else {
      action = { id: id };
    }

    if (app.screen === 'online') {
      if (!requireOnline()) return;
      const ok = Net.send({ type: 'round.submit', turn: app.room.turn, action: action });
      if (!ok) return;
      app.ui.submitting = true;
      app.ui.selectedId = null;
      app.ui.selectedMode = null;
      app.ui.menu = 'root';
      render();
      return;
    }

    if (app.screen === 'local-game') {
      const L = app.local;
      if (!L || L.phase !== 'choosing') return;
      L.pending[L.activeSeat] = action;
      resetLocalUi();
      if (L.activeSeat === 0) {
        L.activeSeat = 1;
        L.phase = 'handoff';
        render();
      } else {
        resolveLocalRound();
      }
      return;
    }

    if (app.screen === 'ai-game') {
      const L = app.ai;
      if (!L || L.phase !== 'choosing' || L.pending[0]) return;
      clearAiTimer();
      L.pending[0] = action;
      resetLocalUi();
      const diff = AI.getDifficulty(L.difficulty);
      L.thinkTimer = setTimeout(function () { finishAiRound(L); }, aiThinkMs(diff));
      render();
    }
  }

  function handleAction(action, el, ev) {
    switch (action) {
      case 'brand-home':
        if (app.screen === 'home') return;
        if (app.screen === 'online') return;
        clearAiTimer();
        app.ai = null;
        app.screen = 'home';
        render();
        return;
      case 'back-home':
        clearAiTimer();
        app.ai = null;
        app.screen = 'home';
        render();
        return;
      case 'open-local-setup':
        captureNameFromInput();
        app.screen = 'local-setup';
        app.local = null;
        render();
        return;
      case 'open-ai-setup':
        captureNameFromInput();
        clearAiTimer();
        app.ai = null;
        app.screen = 'ai-setup';
        resetLocalUi();
        render();
        return;
      case 'quick-match':
        captureNameFromInput();
        if (!requireOnline()) return;
        Net.send({ type: 'room.quick' });
        return;
      case 'create-room':
        captureNameFromInput();
        if (!requireOnline()) return;
        Net.send({ type: 'room.create', visibility: el.dataset.visibility === 'private' ? 'private' : 'public' });
        return;
      case 'join-code': {
        captureNameFromInput();
        if (!requireOnline()) return;
        const input = document.getElementById('joinCodeInput');
        const code = (input && input.value ? input.value : '').trim().toUpperCase();
        if (!/^[A-Z0-9]{4}$/.test(code)) {
          toast('请输入 4 位房间码。', 'error');
          if (input) input.focus();
          return;
        }
        Net.send({ type: 'room.join', code: code });
        return;
      }
      case 'join-lobby':
        captureNameFromInput();
        if (!requireOnline()) return;
        Net.send({ type: 'room.join', code: el.dataset.code || '' });
        return;
      case 'save-name':
        captureNameFromInput();
        toast('称号已保存。', 'success');
        return;
      case 'open-rules':
        app.modal = { type: 'rules', tab: el.dataset.tab || 'basics' };
        renderModal();
        return;
      case 'open-announcements':
        openAnnouncementsModal();
        return;
      case 'rules-tab':
        if (app.modal) { app.modal.tab = el.dataset.tab || 'basics'; renderModal(); }
        return;
      case 'close-rules':
        closeModal();
        return;
      case 'close-modal':
        closeModal();
        return;
      case 'confirm-leave':
        app.modal = { type: 'confirm-leave' };
        renderModal();
        return;
      case 'do-leave':
        closeModal();
        if (app.screen === 'ai-game') {
          clearAiTimer();
          app.ai = null;
          app.screen = 'home';
          app.ui = freshUi();
          render();
          return;
        }
        if (app.screen === 'local-game') {
          app.local = null;
          app.screen = 'home';
          app.ui = freshUi();
          render();
          return;
        }
        if (app.screen === 'online') {
          if (app.room && app.connected) Net.send({ type: 'room.leave' });
          else {
            app.room = null;
            app.screen = 'home';
            app.ui = freshUi();
            render();
          }
        }
        return;
      case 'copy-text':
        copyText(el.dataset.text || '', el.dataset.ok || '已复制。');
        return;
      case 'start-local': {
        const a = cleanPlayerName($('#localNameA') ? $('#localNameA').value : app.localNames.a);
        const b = cleanPlayerName($('#localNameB') ? $('#localNameB').value : app.localNames.b);
        app.localNames = { a: a, b: b };
        storeSet('dabao.local.a', a);
        storeSet('dabao.local.b', b);
        startLocalGame(a, b);
        return;
      }
      case 'local-ready':
        if (app.local && app.local.phase === 'handoff') {
          app.local.phase = 'choosing';
          resetLocalUi();
          render();
        }
        return;
      case 'local-next':
        if (app.local && app.local.phase === 'revealed') {
          const L = app.local;
          L.phase = 'handoff';
          L.activeSeat = 0;
          L.turn += 1;
          L.pending = [null, null];
          L.lastRound = null;
          L.winnerSeat = null;
          resetLocalUi();
          render();
        }
        return;
      case 'local-again':
        if (app.local) {
          const names = app.local.names;
          startLocalGame(names[0], names[1]);
        }
        return;
      case 'select-ai-difficulty':
        captureAiName();
        app.aiDifficulty = validAiDifficulty(el.dataset.difficulty);
        storeSet('dabao.ai.difficulty', app.aiDifficulty);
        render();
        return;
      case 'toggle-ai-upload': {
        const up = app.aiUpload;
        up.consent = !up.consent;
        storeSet(AI_UPLOAD_CONSENT_KEY, up.consent ? '1' : '0');
        if (!up.consent) {
          up.queue = [];
          saveAiUploadQueue();
          if (up.retryTimer) { clearTimeout(up.retryTimer); up.retryTimer = null; }
          up.lastError = '';
          up.lastErrorCode = '';
          up.retryCount = 0;
          toast('自动回传已关闭，读招档案只保存在本机。', 'success');
        } else {
          up.retryCount = 0;
          toast('自动回传已开启，下一局打完开始回传。', 'success');
          if (up.queue.length) flushAiUploadQueue();
        }
        updateAiUploadStatusDom();
        return;
      }
      case 'retry-ai-upload':
        if (app.aiUpload.consent) {
          app.aiUpload.retryCount = 0;
          app.aiUpload.lastError = '';
          app.aiUpload.lastErrorCode = '';
          flushAiUploadQueue();
        }
        return;
      case 'start-ai':
        captureAiName();
        startAiGame();
        return;
      case 'ai-next':
        if (app.ai && app.ai.phase === 'revealed') {
          app.ai.phase = 'choosing';
          app.ai.turn += 1;
          app.ai.pending = [null, null];
          app.ai.lastRound = null;
          app.ai.winnerSeat = null;
          app.ai.aiAction = null;
          app.ai.aiPlan = null;
          resetLocalUi();
          prepareAiTurn(app.ai);
          render();
        }
        return;
      case 'ai-again':
        if (app.ai) startAiGame();
        return;
      case 'ai-change':
        if (app.ai) {
          app.aiDifficulty = validAiDifficulty(app.ai.difficulty);
          storeSet('dabao.ai.difficulty', app.aiDifficulty);
          clearAiTimer();
          app.ai = null;
          app.screen = 'ai-setup';
          resetLocalUi();
          render();
        }
        return;
      case 'ask-reset-ai-profile':
        app.modal = { type: 'confirm-reset-ai' };
        renderModal();
        return;
      case 'do-reset-ai-profile':
        app.modal = null;
        renderModal();
        app.aiProfile = AI.freshProfile();
        storeSet('dabao.ai.profile.v1', '');
        app.aiUpload.queue = [];
        saveAiUploadQueue();
        app.aiUpload.lastError = '';
        app.aiUpload.lastErrorCode = '';
        app.aiUpload.retryCount = 0;
        if (app.aiUpload.retryTimer) { clearTimeout(app.aiUpload.retryTimer); app.aiUpload.retryTimer = null; }
        if (app.screen === 'ai-setup') render();
        toast('AI 读招档案已清空。', 'success');
        return;
      case 'go-home':
        clearAiTimer();
        app.ai = null;
        app.local = null;
        app.screen = 'home';
        render();
        return;
      case 'leave-room':
        if (app.room && app.connected) {
          Net.send({ type: 'room.leave' });
        } else {
          app.room = null;
          app.screen = 'home';
          app.ui = freshUi();
          render();
        }
        return;
      case 'rematch':
        if (app.screen === 'online' && app.room && app.room.status === 'ended' && app.connected) {
          if (!app.room.you.rematch) Net.send({ type: 'room.rematch' });
        }
        return;
      case 'open-menu':
        if (!canInteractNow()) return;
        if (['weapons', 'resources', 'specials'].indexOf(el.dataset.menu) === -1) return;
        app.ui.menu = el.dataset.menu;
        app.ui.selectedId = null;
        app.ui.selectedMode = null;
        render();
        return;
      case 'pick':
        handlePick(el.dataset.id);
        return;
      case 'select-mode':
        if (!canInteractNow()) return;
        app.ui.selectedMode = el.dataset.mode === 'stock' ? 'stock' : 'craft';
        render();
        return;
      case 'menu-back':
        if (!canInteractNow()) return;
        if (app.ui.selectedId) { app.ui.selectedId = null; app.ui.selectedMode = null; }
        else { app.ui.menu = 'root'; }
        render();
        return;
      case 'confirm-action':
        handleConfirm();
        return;
      case 'force-reconnect':
        hideReconnectOverlay();
        app.reconnectEnabled = true;
        app.replaced = false;
        app.reconnectAttempt = 0;
        app.connecting = false;
        if (app.ws) { try { app.ws.close(); } catch (_) {} }
        app.ws = null;
        Net.connect();
        return;
      default:
        return;
    }
  }

  /* ------------------------------------------------------------------ *
   * 事件监听
   * ------------------------------------------------------------------ */

  document.addEventListener('click', function (ev) {
    const target = ev.target;
    if (target && target.classList && target.classList.contains('modal-backdrop')) {
      closeModal();
      return;
    }
    const el = target && target.closest ? target.closest('[data-action]') : null;
    if (!el) return;
    if (el.disabled) return;
    handleAction(el.dataset.action, el, ev);
  });

  document.addEventListener('input', function (ev) {
    const t = ev.target;
    if (!t) return;
    if (t.id === 'joinCodeInput') {
      const next = t.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      if (next !== t.value) t.value = next;
    }
  });

  document.addEventListener('change', function (ev) {
    if (ev.target && ev.target.id === 'nicknameInput') captureNameFromInput();
    if (ev.target && ev.target.id === 'aiPlayerName') captureAiName();
  });

  document.addEventListener('keydown', function (ev) {
    const t = ev.target;
    if (ev.key === 'Escape' && app.modal) { closeModal(); return; }
    if (!t) return;
    if (t.id === 'joinCodeInput' && ev.key === 'Enter') {
      ev.preventDefault();
      handleAction('join-code', t, ev);
    } else if (t.id === 'nicknameInput' && ev.key === 'Enter') {
      ev.preventDefault();
      captureNameFromInput();
      t.blur();
    } else if (t.id === 'localNameA' && ev.key === 'Enter') {
      ev.preventDefault();
      const b = document.getElementById('localNameB');
      if (b) b.focus();
    } else if (t.id === 'localNameB' && ev.key === 'Enter') {
      ev.preventDefault();
      handleAction('start-local', t, ev);
    } else if (t.id === 'aiPlayerName' && ev.key === 'Enter') {
      ev.preventDefault();
      handleAction('start-ai', t, ev);
    }
  });

  /* ------------------------------------------------------------------ *
   * 渲染与启动
   * ------------------------------------------------------------------ */

  function updateNetUI() {
    const pill = document.getElementById('netPill');
    if (pill) {
      if (isAppShell()) {
        pill.className = 'net-pill is-app';
        const span = pill.querySelector('span');
        if (span) span.textContent = '安卓离线版';
        return;
      }
      let cls = 'is-offline';
      let text = '离线 · 重连中';
      if (app.staticHost) { cls = 'is-app'; text = '静态版 · 仅本地玩法'; }
      else if (app.connected) { cls = 'is-online'; text = '在线 · ' + (app.lobby.online || 0) + ' 人'; }
      else if (app.connecting) { cls = 'is-connecting'; text = '连接中…'; }
      else if (!app.reconnectEnabled) { cls = 'is-offline'; text = '连接被接管'; }
      pill.className = 'net-pill ' + cls;
      const span = pill.querySelector('span');
      if (span) span.textContent = text;
    }
    const note = document.getElementById('playStatusNote');
    if (note) {
      if (app.staticHost) note.textContent = '静态托管 · 联机需 Node 服务器';
      else if (app.connected) note.textContent = '已连接 · 实时对局';
      else if (app.connecting) note.textContent = '正在连接服务器…';
      else note.textContent = '未连接 · 正在重试';
    }
  }

  function render() {
    if (app.screen === 'online' && !app.room) {
      app.screen = 'home';
    }
    if (app.screen === 'ai-game' && !app.ai) {
      app.screen = 'ai-setup';
    }
    const nextBattle = app.screen === 'online' || app.screen === 'local-game' || app.screen === 'ai-game';
    document.body.classList.toggle('in-battle', nextBattle);

    if (app.screen === 'home') renderHome();
    else if (app.screen === 'local-setup') renderLocalSetup();
    else if (app.screen === 'ai-setup') renderAiSetup();
    else if (app.screen === 'local-game') renderLocalGame();
    else if (app.screen === 'ai-game') renderAiGame();
    else if (app.screen === 'online') renderOnline();

    if (app.lastScreen !== app.screen) {
      app.lastScreen = app.screen;
      try { window.scrollTo(0, 0); } catch (_) {}
    }
    updateNetUI();
    syncAnnouncementUI();
  }

  function markStaticHost() {
    const first = !app.staticHost;
    app.staticHost = true;
    app.infoLoaded = false;
    app.connecting = false;
    app.connected = false;
    updateNetUI();
    updateAiUploadStatusDom();
    if (first && app.screen === 'home') render();
    else updateLanStrip();
  }

  function fetchInfo() {
    if (location.protocol === 'file:') return Promise.resolve(false);
    return fetch('api/info', { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (info) {
        if (!info) { markStaticHost(); return false; }
        app.info = Object.assign({}, app.info, info);
        app.infoLoaded = true;
        app.staticHost = false;
        updateLanStrip();
        updateAiUploadStatusDom();
        return true;
      })
      .catch(function () {
        markStaticHost();
        return false;
      });
  }

  function boot() {
    try {
      const params = new URLSearchParams(location.search);
      const roomParam = String(params.get('room') || '').trim().toUpperCase();
      if (/^[A-Z0-9]{4}$/.test(roomParam)) {
        app.pendingRoomCode = roomParam;
        params.delete('room');
        const qs = params.toString();
        try {
          history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
        } catch (_) {}
      }
    } catch (_) {}

    if (isGithubPagesHost()) app.staticHost = true;
    render();
    if (!isAppShell() && !app.staticHost) {
      fetchInfo().then(function (ok) {
        if (ok) Net.connect();
        if (app.aiUpload.consent && app.aiUpload.queue.length) flushAiUploadQueue();
      });
    } else if (app.aiUpload.consent && app.aiUpload.queue.length) {
      flushAiUploadQueue();
    }
    window.addEventListener('online', function () {
      if (app.aiUpload.consent && app.aiUpload.queue.length) {
        app.aiUpload.retryCount = 0;
        flushAiUploadQueue();
      }
    });
    setInterval(tickTimers, 200);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
