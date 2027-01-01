/*
 * 打堡 · 人机对战大脑
 * 浏览器：window.DabaoAI；Node：require('./shared/ai.js')
 *
 * 设计原则：
 * 1. AI 只读取公开过的历史出招与当前双方物资；本回合的玩家选择在 AI 锁定前不可见。
 * 2. 四档难度不是简单改随机数：难度越高，越会利用读招模型与混合策略。
 * 3. 「读招档案」只包含出招统计，由客户端保存在 localStorage，不上传服务器。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rules.js'));
  else root.DabaoAI = factory(root.DabaoRules);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (R) {
  'use strict';

  if (!R) throw new Error('DabaoAI 需要先加载 DabaoRules。');

  const PROFILE_VERSION = 1;
  const WIN_VALUE = 20;
  const POSITION_CAP = 5;
  // v0.3.1 三倍强化：读招档案最快 8 回合就能形成稳定判断（原 24 回合）。
  const LEARN_SPEED = 8;

  const DIFFICULTIES = [
    {
      id: 'novice',
      name: '初出茅庐',
      tier: 1,
      stars: 1,
      tagline: '随性试探 · 偶尔露破绽',
      description: '出招更随性，会边打边记你的习惯；适合先熟悉人机节奏。',
      params: {
        epsilon: 0.113, temperature: 0.83, trust: 0.1, iterations: 84, safeMix: 0,
        weights: { prior: 0.72, global: 0.24, context: 0, after: 0.04, pattern: 0 }
      }
    },
    {
      id: 'adept',
      name: '小有名气',
      tier: 2,
      stars: 2,
      tagline: '记住偏爱 · 开始针对',
      description: '会根据你常用的招式调整出招，也会攒物资、兑兵器。',
      params: {
        epsilon: 0.05, temperature: 0.45, trust: 0.5, iterations: 300, safeMix: 0.18,
        weights: { prior: 0.2, global: 0.2, context: 0.15, after: 0.18, pattern: 0.06, recent: 0.15, afterAi: 0.06 }
      }
    },
    {
      id: 'veteran',
      name: '身经百战',
      tier: 3,
      stars: 3,
      tagline: '读前招 · 算局势',
      description: '结合你的上回合动作和当前物资预判，混合出招，少给破绽。',
      params: {
        epsilon: 0.015, temperature: 0.22, trust: 0.78, iterations: 2100, safeMix: 0.3,
        weights: { prior: 0.08, global: 0.15, context: 0.2, after: 0.22, pattern: 0.15, recent: 0.12, afterAi: 0.08 }
      }
    },
    {
      id: 'master',
      name: '一代宗师',
      tier: 4,
      stars: 4,
      tagline: '博弈计算 · 越打越准',
      description: '用混合策略防针对，再借连招预测持续反制——最难对付。',
      params: {
        epsilon: 0.004, temperature: 0.12, trust: 0.93, iterations: 4200, safeMix: 0.28,
        weights: { prior: 0.05, global: 0.16, context: 0.26, after: 0.3, pattern: 0.23 }
      }
    }
  ];

  const DIFFICULTY_MAP = {};
  DIFFICULTIES.forEach(function (d) { DIFFICULTY_MAP[d.id] = d; });

  const ACTION_IDS = R.ALL_IDS;
  const ACTION_ID_SET = new Set(ACTION_IDS);
  const RESOURCE_SET = new Set(R.RESOURCE_IDS);
  const SPECIAL_SET = new Set(R.SPECIAL_IDS);

  // 读招先验：开局只有公开规则，没有玩家资料。先验只帮助 AI 不把“要”这类冷门动作当主流。
  const PRIOR_WEIGHTS = {
    bao: 1.0, shun: 0.86, dun: 0.46, tao: 0.36, xia: 0.34, shang: 0.34, guo: 0.38,
    tan: 0.44, yao: 0.42,
    ba: 0.34, pai: 0.4, bing: 0.48, qiu: 0.44, tie: 0.42, zhu: 0.42, gen: 0.46,
    muci: 0.38, lao: 0.36, pia: 0.35, xue: 0.35, hong: 0.36, dian: 0.3
  };

  // 局势估值：只用于平局时判断“这一回合换来了多少本钱”，不替代规则胜负。
  const BANK_WEIGHTS = { bao: 0.6, shun: 0.42, dun: 0.35, tao: 0.3, xia: 0.28, shang: 0.28, guo: 0.22 };
  const STOCK_WEIGHTS = {
    ba: 0.2, pai: 0.45, bing: 0.75, qiu: 0.65, tie: 0.65, zhu: 0.65, gen: 0.75,
    muci: 0.6, lao: 0.6, pia: 0.75, xue: 0.9, hong: 0.95, dian: 1.05
  };

  const IDLE_PROFILE = function () {
    return {
      version: PROFILE_VERSION,
      rounds: 0,
      games: 0,
      playerWins: 0,
      aiWins: 0,
      moves: {},
      contexts: {},
      after: {},
      afterAi: {},
      patterns: {},
      updatedAt: 0
    };
  };

  function freshProfile() { return IDLE_PROFILE(); }

  function getDifficulty(id) {
    return DIFFICULTY_MAP[id] || DIFFICULTY_MAP.adept;
  }

  function validActionKey(key) {
    if (typeof key !== 'string') return false;
    const parts = key.split(':');
    if (parts.length > 2) return false;
    if (!ACTION_ID_SET.has(parts[0])) return false;
    if (parts.length === 2 && parts[1] !== 'stock' && parts[1] !== 'craft') return false;
    if (R.DEFS[parts[0]].kind === 'weapon' && parts.length !== 2) return false;
    if (parts.length === 2 && R.DEFS[parts[0]].kind !== 'weapon') return false;
    return true;
  }

  function actionKey(action) {
    if (typeof action === 'string') return validActionKey(action) ? action : '';
    const n = R.normalizeAction(action);
    if (!n) return '';
    return n.mode ? n.id + ':' + n.mode : n.id;
  }

  function actionId(key) {
    return String(key || '').split(':')[0];
  }

  function actionLabel(key) {
    const id = actionId(key);
    const def = R.DEFS[id];
    if (!def) return '未知动作';
    if (def.kind === 'weapon') return def.name + (String(key).endsWith(':stock') ? '（库存）' : '（兑换）');
    return def.name;
  }

  function contextKey(state, turn) {
    const bank = (state && state.bank) || {};
    const t = Math.max(1, Math.floor(Number(turn) || 1));
    const turnBucket = t === 1 ? 1 : t <= 4 ? 2 : t <= 9 ? 3 : 4;
    return 't' + turnBucket +
      '|b' + Math.min(3, Math.max(0, Number(bank.bao) || 0)) +
      '|s' + Math.min(3, Math.max(0, Number(bank.shun) || 0)) +
      '|g' + Math.min(3, Math.max(0, Number(bank.guo) || 0)) +
      '|i' + ((state && Number(state.ice) > 0) ? 1 : 0);
  }

  function safeCount(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 1000000) : 0;
  }

  function sanitizeCountMap(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const key of Object.keys(raw)) {
      if (!validActionKey(key)) continue;
      const value = safeCount(raw[key]);
      if (value > 0) out[key] = value;
    }
    return out;
  }

  function sanitizeNested(raw, keyValidator) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const group of Object.keys(raw)) {
      if (!keyValidator(group)) continue;
      const counts = sanitizeCountMap(raw[group]);
      if (Object.keys(counts).length) out[group] = counts;
    }
    return out;
  }

  function normalizeProfile(raw) {
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch (_) { return freshProfile(); }
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return freshProfile();
    const out = freshProfile();
    out.rounds = Math.floor(safeCount(raw.rounds));
    out.games = Math.floor(safeCount(raw.games));
    out.playerWins = Math.floor(safeCount(raw.playerWins));
    out.aiWins = Math.floor(safeCount(raw.aiWins));
    const stamp = Number(raw.updatedAt);
    out.updatedAt = Number.isFinite(stamp) && stamp > 0 ? Math.floor(Math.min(stamp, 9999999999999)) : 0;
    out.moves = sanitizeCountMap(raw.moves);
    out.contexts = sanitizeNested(raw.contexts, function (key) {
      return /^t[1-4]\|b[0-3]\|s[0-3]\|g[0-3]\|i[01]$/.test(key);
    });
    out.after = sanitizeNested(raw.after, validActionKey);
    out.afterAi = sanitizeNested(raw.afterAi, validActionKey);
    out.patterns = sanitizeNested(raw.patterns, function (key) {
      const parts = key.split('|');
      return parts.length === 2 && validActionKey(parts[0]) && validActionKey(parts[1]);
    });
    return out;
  }

  function addCount(map, key) {
    map[key] = safeCount(map[key]) + 1;
  }

  function addNestedCount(map, group, key) {
    if (!map[group] || typeof map[group] !== 'object') map[group] = {};
    addCount(map[group], key);
  }

  function profileMoveTotal(profile) {
    let total = 0;
    const moves = profile.moves || {};
    for (const key of Object.keys(moves)) total += safeCount(moves[key]);
    return total;
  }

  function halveMap(map) {
    for (const key of Object.keys(map)) {
      const next = map[key] * 0.5;
      if (next < 0.02) delete map[key]; else map[key] = next;
    }
  }

  function compressIfNeeded(profile) {
    if (profileMoveTotal(profile) <= 420) return;
    halveMap(profile.moves);
    for (const group of Object.keys(profile.contexts)) {
      halveMap(profile.contexts[group]);
      if (!Object.keys(profile.contexts[group]).length) delete profile.contexts[group];
    }
    for (const group of Object.keys(profile.after)) {
      halveMap(profile.after[group]);
      if (!Object.keys(profile.after[group]).length) delete profile.after[group];
    }
    for (const group of Object.keys(profile.afterAi || {})) {
      halveMap(profile.afterAi[group]);
      if (!Object.keys(profile.afterAi[group]).length) delete profile.afterAi[group];
    }
    for (const group of Object.keys(profile.patterns)) {
      halveMap(profile.patterns[group]);
      if (!Object.keys(profile.patterns[group]).length) delete profile.patterns[group];
    }
  }

  /*
   * 玩家出招后立刻调用：把这一回合的公开动作记入档案。
   * previousKeys 是本局此前玩家的出招 key（旧 -> 新），不包含本回合。
   * previousAiKeys 是本局此前 AI 的出招 key，用来学习「我出招后玩家爱接什么」。
   * state 是出招前玩家的物资状态。
   */
  function recordPlayerMove(profile, input) {
    if (!profile || typeof profile !== 'object') return profile;
    if (!input || typeof input !== 'object') return profile;
    const key = actionKey(input.action);
    if (!key || !input.state) return profile;

    if (!profile.moves) profile.moves = {};
    if (!profile.contexts) profile.contexts = {};
    if (!profile.after) profile.after = {};
    if (!profile.afterAi) profile.afterAi = {};
    if (!profile.patterns) profile.patterns = {};

    profile.rounds = Math.floor(safeCount(profile.rounds)) + 1;
    addCount(profile.moves, key);

    const ctx = contextKey(input.state, input.turn);
    addNestedCount(profile.contexts, ctx, key);

    const previous = Array.isArray(input.previousKeys) ? input.previousKeys.filter(validActionKey) : [];
    const prev1 = previous.length ? previous[previous.length - 1] : '';
    const prev2 = previous.length > 1 ? previous[previous.length - 2] : '';
    if (prev1) addNestedCount(profile.after, prev1, key);
    if (prev1 && prev2) addNestedCount(profile.patterns, prev2 + '|' + prev1, key);

    const previousAi = Array.isArray(input.previousAiKeys) ? input.previousAiKeys.filter(validActionKey) : [];
    const aiPrev1 = previousAi.length ? previousAi[previousAi.length - 1] : '';
    if (aiPrev1) addNestedCount(profile.afterAi, aiPrev1, key);

    profile.updatedAt = Date.now();
    compressIfNeeded(profile);
    return profile;
  }

  function recordGame(profile, playerWon) {
    if (!profile || typeof profile !== 'object') return profile;
    profile.games = Math.floor(safeCount(profile.games)) + 1;
    if (playerWon) profile.playerWins = Math.floor(safeCount(profile.playerWins)) + 1;
    else profile.aiWins = Math.floor(safeCount(profile.aiWins)) + 1;
    profile.updatedAt = Date.now();
    return profile;
  }

  function legalActionList(state) {
    return R.legalActions(state).map(function (action) {
      const n = R.normalizeAction(action);
      return { action: n, key: actionKey(n) };
    }).filter(function (item) { return !!item.key; });
  }

  function priorDistribution(keys) {
    let total = 0;
    const weights = keys.map(function (key) {
      const def = R.DEFS[actionId(key)];
      const w = (PRIOR_WEIGHTS[def.id] || 0.3) * (String(key).includes(':stock') ? 0.82 : 1);
      total += w;
      return w;
    });
    return weights.map(function (w) { return total > 0 ? w / total : 0; });
  }

  function sourceDistribution(counts, keys, prior, smooth) {
    let total = 0;
    const raw = keys.map(function (key) {
      const n = safeCount(counts && counts[key]);
      total += n;
      return n;
    });
    if (total <= 0) return null;
    return raw.map(function (n, i) { return (n + smooth * prior[i]) / (total + smooth); });
  }

  /*
   * 预测玩家下一步的混合分布。只使用合法动作，返回顺序与 legalActions 一致。
   */
  function predict(profile, input) {
    const safeProfile = profile && typeof profile === 'object' ? profile : freshProfile();
    const diff = getDifficulty(input && input.difficulty);
    const state = input && input.state;
    if (!state) return { items: [], probabilities: [], keys: [], confidence: 0, top: null };

    const legal = legalActionList(state);
    const keys = legal.map(function (a) { return a.key; });
    const prior = priorDistribution(keys);
    const w = diff.params.weights;

    const ctx = contextKey(state, input.turn);
    const previous = Array.isArray(input.previousKeys) ? input.previousKeys.filter(validActionKey) : [];
    const prev1 = previous.length ? previous[previous.length - 1] : '';
    const prev2 = previous.length > 1 ? previous[previous.length - 2] : '';

    const sources = [];
    let priorWeight = w.prior || 0;
    let priorTotal = priorWeight;

    function addSource(counts, weight, smooth) {
      if (!(weight > 0)) return;
      const dist = sourceDistribution(counts, keys, prior, smooth);
      if (!dist) { priorWeight += weight; priorTotal += weight; return; }
      sources.push({ weight: weight, dist: dist });
      priorTotal += weight;
    }

    addSource(safeProfile.moves, w.global, 3);
    addSource(safeProfile.contexts && safeProfile.contexts[ctx], w.context, 4);
    addSource(prev1 && safeProfile.after ? safeProfile.after[prev1] : null, w.after, 3);
    const patternKey = prev2 && prev1 ? prev2 + '|' + prev1 : '';
    addSource(patternKey && safeProfile.patterns ? safeProfile.patterns[patternKey] : null, w.pattern, 2.5);
    const recent = previous.slice(-12);
    const recentCounts = {};
    for (const key of recent) recentCounts[key] = (recentCounts[key] || 0) + 1;
    addSource(recentCounts, w.recent, 2.5);
    const previousAi = Array.isArray(input.previousAiKeys) ? input.previousAiKeys.filter(validActionKey) : [];
    const aiPrev1 = previousAi.length ? previousAi[previousAi.length - 1] : '';
    addSource(aiPrev1 && safeProfile.afterAi ? safeProfile.afterAi[aiPrev1] : null, w.afterAi, 3);

    let probabilities = prior.map(function (p) { return priorTotal > 0 ? p * priorWeight / priorTotal : 0; });
    for (const source of sources) {
      const weight = source.weight / priorTotal;
      probabilities = probabilities.map(function (p, i) { return p + source.dist[i] * weight; });
    }
    const sum = probabilities.reduce(function (a, b) { return a + b; }, 0);
    if (!(sum > 0)) probabilities = keys.map(function () { return 1 / Math.max(1, keys.length); });
    else probabilities = probabilities.map(function (p) { return p / sum; });

    const items = legal.map(function (item, i) {
      return { action: item.action, key: item.key, prob: probabilities[i] };
    });
    let top = items[0] || null;
    for (const item of items) if (top === null || item.prob > top.prob) top = item;

    return {
      items: items,
      probabilities: probabilities,
      keys: keys,
      confidence: top ? top.prob : 0,
      top: top,
      difficulty: diff.id
    };
  }

  function stateStrength(state) {
    if (!state) return 0;
    let total = 0;
    const bank = state.bank || {};
    for (const id of R.RESOURCE_IDS) total += safeCount(bank[id]) * BANK_WEIGHTS[id];
    const stock = state.stock || {};
    for (const id of R.WEAPON_IDS) total += safeCount(stock[id]) * STOCK_WEIGHTS[id];
    total += safeCount(state.ice) * 0.55;
    return total;
  }

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

  function buildPayoffMatrix(aiState, playerState, aiActions, playerActions) {
    return aiActions.map(function (aiAction) {
      return playerActions.map(function (playerAction) {
        let result;
        try {
          result = R.resolveRound(aiState, playerState, aiAction, playerAction);
        } catch (_) {
          return -WIN_VALUE;
        }
        if (result.winner === 'a') return WIN_VALUE;
        if (result.winner === 'b') return -WIN_VALUE;
        const advantage = stateStrength(result.stateA) - stateStrength(result.stateB);
        return clamp(advantage, -POSITION_CAP, POSITION_CAP);
      });
    });
  }

  function positiveStrategy(regrets) {
    let total = 0;
    const out = regrets.map(function (v) {
      const x = v > 0 ? v : 0;
      total += x;
      return x;
    });
    if (total <= 0) return regrets.map(function () { return 1 / Math.max(1, regrets.length); });
    return out.map(function (x) { return x / total; });
  }

  /*
   * 零和矩阵的 Regret Matching+（双方同时改进）。返回双方的平均混合策略。
   * 行 = AI（最大化），列 = 玩家（最小化）。没有线性规划依赖。
   */
  function solveZeroSum(matrix, iterations) {
    const rows = matrix.length;
    const cols = rows ? matrix[0].length : 0;
    if (!rows || !cols) return { row: [], col: [], value: 0, iterations: 0 };
    const nIterations = Math.max(1, Math.floor(Number(iterations) || 1));
    const rowRegret = new Array(rows).fill(0);
    const colRegret = new Array(cols).fill(0);
    const rowAvg = new Array(rows).fill(0);
    const colAvg = new Array(cols).fill(0);
    let value = 0;

    for (let t = 0; t < nIterations; t += 1) {
      const p = positiveStrategy(rowRegret);
      const q = positiveStrategy(colRegret);
      const rowExpected = new Array(rows).fill(0);
      for (let i = 0; i < rows; i += 1) {
        let sum = 0;
        for (let j = 0; j < cols; j += 1) sum += matrix[i][j] * q[j];
        rowExpected[i] = sum;
      }
      value = 0;
      for (let i = 0; i < rows; i += 1) value += p[i] * rowExpected[i];

      const colExpected = new Array(cols).fill(0);
      for (let j = 0; j < cols; j += 1) {
        let sum = 0;
        for (let i = 0; i < rows; i += 1) sum += matrix[i][j] * p[i];
        colExpected[j] = sum;
      }

      for (let i = 0; i < rows; i += 1) {
        rowAvg[i] += p[i];
        rowRegret[i] = Math.max(0, rowRegret[i] + rowExpected[i] - value);
      }
      for (let j = 0; j < cols; j += 1) {
        colAvg[j] += q[j];
        colRegret[j] = Math.max(0, colRegret[j] + value - colExpected[j]);
      }
    }

    const rowSum = rowAvg.reduce(function (a, b) { return a + b; }, 0);
    const colSum = colAvg.reduce(function (a, b) { return a + b; }, 0);
    return {
      row: rowSum > 0 ? rowAvg.map(function (v) { return v / rowSum; }) : new Array(rows).fill(1 / rows),
      col: colSum > 0 ? colAvg.map(function (v) { return v / colSum; }) : new Array(cols).fill(1 / cols),
      value: value,
      iterations: nIterations
    };
  }

  function softmaxDistribution(values, temperature) {
    const temp = Math.max(0.001, Number(temperature) || 1);
    let max = -Infinity;
    for (const v of values) if (v > max) max = v;
    const weights = values.map(function (v) { return Math.exp((v - max) / temp); });
    let total = 0;
    for (const w of weights) total += w;
    if (!(total > 0)) return values.map(function () { return 1 / Math.max(1, values.length); });
    return weights.map(function (w) { return w / total; });
  }

  function sampleDistribution(probabilities, random) {
    let pick = random();
    for (let i = 0; i < probabilities.length; i += 1) {
      pick -= probabilities[i];
      if (pick <= 0) return i;
    }
    return probabilities.length - 1;
  }

  /*
   * 计算 AI 本回合的出招。应在玩家出招前调用，调用后再等待玩家选择。
   * 返回的 predicted 是 AI 对玩家本回合的预测（只用于赛后反馈，不参与规则）。
   */
  function chooseAction(input) {
    if (!input || !input.aiState || !input.playerState) throw new Error('chooseAction 需要双方当前物资。');
    const diff = getDifficulty(input.difficulty);
    const params = diff.params;
    const random = typeof input.random === 'function' ? input.random : Math.random;
    const aiActions = legalActionList(input.aiState);
    const playerActions = legalActionList(input.playerState);
    if (!aiActions.length || !playerActions.length) throw new Error('没有可出的合法招式。');

    const matrix = buildPayoffMatrix(
      input.aiState, input.playerState,
      aiActions.map(function (a) { return a.action; }),
      playerActions.map(function (a) { return a.action; })
    );
    const equilibrium = solveZeroSum(matrix, params.iterations);
    const prediction = predict(input.profile, {
      state: input.playerState,
      turn: input.turn,
      previousKeys: input.previousKeys,
      previousAiKeys: input.previousAiKeys,
      difficulty: diff.id
    });

    const observed = Math.max(0, Number(input.profile && input.profile.rounds) || 0);
    const evidence = Math.min(1, observed / LEARN_SPEED);
    let trust = params.trust * (0.35 + 0.65 * evidence);
    let safeMix = Math.max(0, Math.min(1, Number(params.safeMix) || 0));
    if (diff.tier >= 2) {
      // 读招是否真的比瞎猜准？预测越分散、越无法区分，越应该退回稳健的混合策略。
      const uniform = 1 / Math.max(1, prediction.probabilities.length);
      const sharpness = clamp((prediction.confidence - uniform) / Math.max(1e-6, 1 - uniform), 0, 1);
      const quality = evidence * Math.min(1, sharpness * 1.8);
      trust = params.trust * (0.25 + 0.75 * quality);
      safeMix = params.safeMix + (1 - params.safeMix) * (1 - quality);
    }

    // 稳健底牌 + 对玩家模型的针对性判断；信任随观察回合增长。
    const playerMix = equilibrium.col.map(function (prob, j) {
      const modelProb = prediction.probabilities[j] == null ? 0 : prediction.probabilities[j];
      return (1 - trust) * prob + trust * modelProb;
    });
    const expected = matrix.map(function (row) {
      let value = 0;
      for (let j = 0; j < row.length; j += 1) value += row[j] * playerMix[j];
      return value;
    });

    // 难度越高，越会把「针对模型的出招」与「防针对的混合策略」揉在一起。
    const adaptiveMix = softmaxDistribution(expected, params.temperature);
    const strategyMix = adaptiveMix.map(function (prob, i) {
      return (1 - safeMix) * prob + safeMix * equilibrium.row[i];
    });

    let index;
    if (random() < params.epsilon) {
      index = Math.min(aiActions.length - 1, Math.floor(random() * aiActions.length));
    } else {
      index = sampleDistribution(strategyMix, random);
    }
    if (index < 0 || index >= aiActions.length) index = 0;
    const picked = aiActions[index];

    return {
      action: picked.action,
      key: picked.key,
      difficulty: diff.id,
      predicted: prediction,
      trust: trust,
      equilibriumValue: equilibrium.value,
      expectedValue: expected[index],
      iterations: equilibrium.iterations
    };
  }

  const INSIGHT_LEVELS = [
    { at: 0, label: '初次见面' },
    { at: 1, label: '初识' },
    { at: 10, label: '熟悉' },
    { at: 30, label: '知根知底' },
    { at: 80, label: '洞若观火' }
  ];

  function insightLevel(profile) {
    const rounds = Math.max(0, Number(profile && profile.rounds) || 0);
    let index = 0;
    for (let i = 0; i < INSIGHT_LEVELS.length; i += 1) {
      if (rounds >= INSIGHT_LEVELS[i].at) index = i;
    }
    const current = INSIGHT_LEVELS[index];
    const next = INSIGHT_LEVELS[index + 1] || null;
    let progress = 1;
    if (next) {
      const span = next.at - current.at;
      progress = span > 0 ? Math.min(1, (rounds - current.at) / span) : 1;
    }
    return {
      level: index,
      label: current.label,
      rounds: rounds,
      nextLabel: next ? next.label : null,
      nextAt: next ? next.at : null,
      progress: progress
    };
  }

  function describeStyle(profile) {
    const moves = (profile && profile.moves) || {};
    const totals = { resource: 0, special: 0, weapon: 0 };
    const byId = {};
    let total = 0;

    for (const key of Object.keys(moves)) {
      if (!validActionKey(key)) continue;
      const count = safeCount(moves[key]);
      if (!count) continue;
      const id = actionId(key);
      total += count;
      if (RESOURCE_SET.has(id)) totals.resource += count;
      else if (SPECIAL_SET.has(id)) totals.special += count;
      else totals.weapon += count;
      byId[id] = (byId[id] || 0) + count;
    }

    let topId = '';
    let topCount = 0;
    for (const id of Object.keys(byId)) {
      if (byId[id] > topCount) { topId = id; topCount = byId[id]; }
    }
    const topShare = total > 0 ? topCount / total : 0;
    const topName = topId && R.DEFS[topId] ? R.DEFS[topId].name : '';

    let label = '仍在观察';
    let detail = '再多打几回合，它就能总结你的出招习惯。';
    if (total >= 3) {
      const weaponRatio = totals.weapon / total;
      const specialRatio = totals.special / total;
      const resourceRatio = totals.resource / total;
      if (weaponRatio >= 0.38) {
        label = '兑器强攻型';
      } else if (specialRatio >= 0.18) {
        label = '奇招扰乱型';
      } else if (resourceRatio >= 0.62) {
        label = '稳守蓄势型';
      } else if (topShare >= 0.32) {
        label = '独门偏爱型';
      } else {
        label = '均衡多变型';
      }
      detail = '偏爱「' + topName + '」' +
        ' · 蓄势 ' + Math.round(resourceRatio * 100) + '%' +
        ' · 兵器 ' + Math.round(weaponRatio * 100) + '%' +
        ' · 奇招 ' + Math.round(specialRatio * 100) + '%';
    }

    return {
      label: label,
      detail: detail,
      topId: topId,
      topName: topName,
      topShare: topShare,
      total: total,
      categories: {
        resource: total > 0 ? totals.resource / total : 0,
        weapon: total > 0 ? totals.weapon / total : 0,
        special: total > 0 ? totals.special / total : 0
      }
    };
  }

  return {
    VERSION: PROFILE_VERSION,
    LEARN_SPEED: LEARN_SPEED,
    DIFFICULTIES: DIFFICULTIES,
    getDifficulty: getDifficulty,
    freshProfile: freshProfile,
    normalizeProfile: normalizeProfile,
    actionKey: actionKey,
    actionId: actionId,
    actionLabel: actionLabel,
    contextKey: contextKey,
    recordPlayerMove: recordPlayerMove,
    recordGame: recordGame,
    predict: predict,
    stateStrength: stateStrength,
    buildPayoffMatrix: buildPayoffMatrix,
    solveZeroSum: solveZeroSum,
    chooseAction: chooseAction,
    insightLevel: insightLevel,
    describeStyle: describeStyle
  };
});
