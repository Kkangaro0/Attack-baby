'use strict';

/*
 * 打堡 · AI 读招档案回传 GitHub Issues
 *
 * 安全边界：
 * - GitHub Token 只存在 Node 服务端（环境变量 GITHUB_RECORDS_TOKEN），绝不下发浏览器。
 * - 前端只能提交经过清洗的「一局对局记录 + 读招档案快照」，不能指定 Issue 标题/仓库/标签。
 * - 服务端负责校验、限流，然后以 Token 所属账号调用 GitHub REST API 新建 Issue。
 * - GitHub 的 Issue 正文上限约 64K 字符；读招档案与完整出招用 gzip+base64url 压缩后放入正文。
 */

const zlib = require('node:zlib');
const crypto = require('node:crypto');
const AI = require('../shared/ai.js');

const RECORD_VERSION = 1;
const MAX_TURNS = 2000;
const MAX_CLIENT_ID_LENGTH = 80;
const MAX_SUBMISSION_ID_LENGTH = 80;
const MAX_PLAYER_NAME_LENGTH = 12;
const MAX_TABLE_ROWS = 120;
const MAX_ARCHIVE_BYTES = 500 * 1024;
const GITHUB_API_VERSION = '2022-11-28';
const DEFAULT_API_BASE = 'https://api.github.com';
const DEFAULT_USER_AGENT = 'dabao-ai-record-uploader';

class RecordError extends Error {
  constructor(status, code, message, retryable) {
    super(message || code);
    this.name = 'RecordError';
    this.status = status || 500;
    this.code = code || 'internal_error';
    this.retryable = retryable !== false;
  }
}

function cleanDisplayName(raw) {
  let s = String(raw == null ? '' : raw)
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  s = Array.from(s).slice(0, MAX_PLAYER_NAME_LENGTH).join('');
  return s || '无名堡主';
}

function cleanToken(raw, maxLength) {
  const s = String(raw == null ? '' : raw).trim();
  return /^[A-Za-z0-9._-]+$/.test(s) && s.length <= maxLength ? s : '';
}

function sanitizeMoves(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_TURNS) return null;
  const out = [];
  for (const value of raw) {
    if (typeof value !== 'string' || value.length > 40) return null;
    if (AI.actionKey(value) !== value) return null;
    out.push(value);
  }
  return out;
}

function safeTimestamp(value, now) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return now;
  const lower = Date.UTC(2020, 0, 1);
  const upper = now + 24 * 60 * 60 * 1000;
  return Math.floor(Math.min(upper, Math.max(lower, n)));
}

function sanitizeSubmission(raw, now) {
  now = Number.isFinite(now) ? now : Date.now();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RecordError(400, 'bad_record', '对局记录格式有误。', false);
  }
  if (Number(raw.version) !== RECORD_VERSION) {
    throw new RecordError(400, 'bad_version', '对局记录版本不受支持。', false);
  }

  const difficulty = String(raw.difficulty || '');
  if (!AI.DIFFICULTIES.some(function (item) { return item.id === difficulty; })) {
    throw new RecordError(400, 'bad_difficulty', 'AI 难度无效。', false);
  }
  const result = raw.result === 'player' || raw.result === 'ai' ? raw.result : '';
  if (!result) {
    throw new RecordError(400, 'bad_result', '对局结果无效。', false);
  }

  const playerMoves = sanitizeMoves(raw.playerMoves);
  const aiMoves = sanitizeMoves(raw.aiMoves);
  if (!playerMoves || !aiMoves || playerMoves.length !== aiMoves.length) {
    throw new RecordError(400, 'bad_moves', '本局出招序列无效或长度不一致。', false);
  }

  const profile = AI.normalizeProfile(raw.profile);
  const rawSubmissionId = cleanToken(raw.submissionId, MAX_SUBMISSION_ID_LENGTH);
  const submissionId = rawSubmissionId || crypto.randomUUID();
  const clientId = cleanToken(raw.clientId, MAX_CLIENT_ID_LENGTH) || 'unknown';

  return {
    version: RECORD_VERSION,
    submissionId: submissionId,
    clientId: clientId,
    playerName: cleanDisplayName(raw.playerName),
    difficulty: difficulty,
    result: result,
    playedAt: safeTimestamp(raw.playedAt, now),
    receivedAt: now,
    turns: playerMoves.length,
    playerMoves: playerMoves,
    aiMoves: aiMoves,
    profile: profile
  };
}

function escapeMarkdown(value) {
  return String(value == null ? '' : value).replace(/([\\`*_{}\[\]()#+\-.!|><])/g, '\\$1');
}

function formatCount(value) {
  const n = Number(value) || 0;
  if (Math.abs(n - Math.round(n)) < 0.005) return String(Math.round(n));
  return (Math.round(n * 10) / 10).toString();
}

function topHabits(profile) {
  const moves = (profile && profile.moves) || {};
  const rows = [];
  let total = 0;
  for (const key of Object.keys(moves)) {
    const count = Number(moves[key]);
    if (!Number.isFinite(count) || count <= 0) continue;
    total += count;
    rows.push({ key: key, count: count });
  }
  rows.sort(function (a, b) { return b.count - a.count; });
  return {
    total: total,
    rows: rows.slice(0, 6).map(function (row) {
      return {
        label: AI.actionLabel(row.key),
        count: formatCount(row.count),
        share: total > 0 ? Math.round((row.count / total) * 100) : 0
      };
    })
  };
}

function compactRecord(record) {
  return {
    version: record.version,
    submissionId: record.submissionId,
    clientId: record.clientId,
    playerName: record.playerName,
    difficulty: record.difficulty,
    result: record.result,
    playedAt: record.playedAt,
    turns: record.turns,
    playerMoves: record.playerMoves,
    aiMoves: record.aiMoves,
    profile: record.profile
  };
}

function encodeArchive(record) {
  const json = JSON.stringify(compactRecord(record));
  if (Buffer.byteLength(json, 'utf8') > MAX_ARCHIVE_BYTES) {
    throw new RecordError(413, 'record_too_large', '对局记录过大，无法回传。', false);
  }
  return zlib.gzipSync(Buffer.from(json, 'utf8')).toString('base64url');
}

function decodeArchive(payload) {
  const raw = zlib.gunzipSync(Buffer.from(String(payload || '').replace(/\s+/g, ''), 'base64url'));
  if (!raw) throw new Error('empty archive');
  return JSON.parse(raw.toString('utf8'));
}

function buildMoveTable(record) {
  const turns = record.turns;
  let indexes = [];
  if (turns <= MAX_TABLE_ROWS) {
    for (let i = 0; i < turns; i += 1) indexes.push(i);
  } else {
    const half = Math.floor(MAX_TABLE_ROWS / 2);
    for (let i = 0; i < half; i += 1) indexes.push(i);
    indexes.push(-1);
    for (let i = turns - half; i < turns; i += 1) indexes.push(i);
  }
  const lines = ['| 回合 | 你 | AI |', '| ---: | --- | --- |'];
  for (const i of indexes) {
    if (i === -1) {
      lines.push('| … | … | … |');
      continue;
    }
    lines.push('| ' + (i + 1) + ' | ' + AI.actionLabel(record.playerMoves[i]) + ' | ' + AI.actionLabel(record.aiMoves[i]) + ' |');
  }
  return lines.join('\n');
}

function buildIssue(record) {
  const diff = AI.getDifficulty(record.difficulty);
  const resultText = record.result === 'player' ? '玩家胜' : 'AI 胜';
  const profile = record.profile;
  const style = AI.describeStyle(profile);
  const insight = AI.insightLevel(profile);
  const habits = topHabits(profile);
  const archive = encodeArchive(record);
  const title = '[打堡AI对局] ' + record.playerName + ' vs ' + diff.name + ' · ' + resultText + ' · ' + record.turns + ' 回合';

  const lines = [
    '<!-- dabao-ai-record:v1 -->',
    '## 打堡 · AI 对局回传',
    '',
    '- **玩家称号**：' + escapeMarkdown(record.playerName),
    '- **难度**：' + diff.name + '（`' + diff.id + '`）',
    '- **结果**：' + resultText + '（你 ' + (profile.playerWins || 0) + ' 胜 · AI ' + (profile.aiWins || 0) + ' 胜）',
    '- **本局回合数**：' + record.turns,
    '- **对局时间**：' + new Date(record.playedAt).toISOString() + '（UTC）',
    '- **收到时间**：' + new Date(record.receivedAt || Date.now()).toISOString() + '（UTC）',
    '- **本机标识**：`' + record.clientId + '`（本机随机生成，不是账号）',
    '- **提交编号**：`' + record.submissionId + '`',
    '',
    '### 本局出招',
    '',
    buildMoveTable(record),
    '',
    '### 读招档案摘要',
    '',
    '- 累计观察：' + (profile.rounds || 0) + ' 回合 · ' + (profile.games || 0) + ' 局',
    '- 成长等级：' + insight.label,
    '- 玩家风格：' + style.label + ' — ' + style.detail
  ];

  if (habits.rows.length) {
    const habitsText = habits.rows.map(function (row) {
      return row.label + ' ' + row.count + ' 次（' + row.share + '%）';
    }).join(' · ');
    lines.push('- 常用出招（前 ' + habits.rows.length + '）：' + habitsText);
  } else {
    lines.push('- 常用出招：暂无');
  }

  lines.push(
    '',
    '<details>',
    '<summary>完整读招档案 + 本局出招数据（gzip + base64url）</summary>',
    '',
    '```text',
    archive,
    '```',
    '',
    '</details>',
    '',
    '<sub>由打堡自动回传。玩家可在本机人机设置页关闭自动回传，但关闭不会删除这里已有的记录。</sub>',
    ''
  );

  const body = lines.join('\n');
  if (Buffer.byteLength(body, 'utf8') > 65000) {
    throw new RecordError(413, 'record_too_large', '对局记录生成的内容过大，无法回传。', false);
  }
  return { title: title, body: body };
}

function createGithubRecordsService(options) {
  options = options || {};
  const token = typeof options.token === 'string' ? options.token.trim() : '';
  const repo = typeof options.repo === 'string' ? options.repo.trim() : '';
  const repoValid = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo);
  const labels = String(options.label || '')
    .split(',')
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return s && s.length <= 50; })
    .slice(0, 4);
  const apiBase = String(options.apiBase || DEFAULT_API_BASE).replace(/\/+$/, '');
  const fetchImpl = options.fetch || globalThis.fetch;
  const enabled = !!(token && repoValid);
  const configProblem = !token
    ? '缺少 GITHUB_RECORDS_TOKEN'
    : (!repoValid ? 'GITHUB_RECORDS_REPO 需为 owner/repo' : '');

  async function submit(rawRecord) {
    if (!enabled) {
      throw new RecordError(503, 'not_configured', '服务端尚未配置 GitHub 回传。', false);
    }
    const record = sanitizeSubmission(rawRecord, Date.now());
    const issue = buildIssue(record);
    const payload = { title: issue.title, body: issue.body };
    if (labels.length) payload.labels = labels;

    let response;
    try {
      response = await fetchImpl(apiBase + '/repos/' + repo + '/issues', {
        method: 'POST',
        headers: {
          'Accept': 'application/vnd.github+json',
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'User-Agent': DEFAULT_USER_AGENT
        },
        body: JSON.stringify(payload),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
      });
    } catch (_) {
      throw new RecordError(502, 'github_unreachable', 'GitHub 暂时无法连接。', true);
    }

    let data = null;
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) {
      const ghStatus = response.status;
      const remaining = response.headers && response.headers.get ? response.headers.get('x-ratelimit-remaining') : null;
      if (ghStatus === 401) {
        throw new RecordError(502, 'github_auth', 'GitHub Token 无效或已过期。', false);
      }
      if (ghStatus === 403 && remaining === '0') {
        throw new RecordError(503, 'github_rate_limited', 'GitHub API 调用额度已用完。', true);
      }
      if (ghStatus === 403) {
        throw new RecordError(502, 'github_forbidden', 'GitHub Token 没有写入该仓库 Issue 的权限。', false);
      }
      if (ghStatus === 404) {
        throw new RecordError(502, 'github_not_found', '找不到目标 GitHub 仓库。', false);
      }
      if (ghStatus === 429) {
        throw new RecordError(503, 'github_rate_limited', 'GitHub API 请求过于频繁。', true);
      }
      if (ghStatus === 422) {
        throw new RecordError(502, 'github_rejected', 'GitHub 拒绝了对局记录（内容或标签未通过校验）。', false);
      }
      throw new RecordError(502, 'github_error', 'GitHub 返回了错误（HTTP ' + ghStatus + '）。', ghStatus >= 500);
    }

    return {
      ok: true,
      number: data && Number.isFinite(Number(data.number)) ? Number(data.number) : 0,
      url: data && typeof data.html_url === 'string' && /^https?:\/\//i.test(data.html_url) ? data.html_url : ''
    };
  }

  return {
    enabled: enabled,
    repo: enabled ? repo : '',
    configProblem: configProblem,
    submit: submit
  };
}

module.exports = {
  RECORD_VERSION: RECORD_VERSION,
  MAX_TURNS: MAX_TURNS,
  RecordError: RecordError,
  sanitizeSubmission: sanitizeSubmission,
  buildIssue: buildIssue,
  encodeArchive: encodeArchive,
  decodeArchive: decodeArchive,
  createGithubRecordsService: createGithubRecordsService
};
