/*
 * 打堡规则引擎
 * 浏览器：window.DabaoRules；Node：require('./shared/rules.js')
 * 所有对局规则均以《规则确认.md》为准，这里是唯一的事实来源。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DabaoRules = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RESOURCE_IDS = ['bao', 'shun', 'dun', 'tao', 'xia', 'shang', 'guo'];
  const SPECIAL_IDS = ['tan', 'yao'];
  const WEAPON_IDS = ['ba', 'pai', 'bing', 'qiu', 'tie', 'zhu', 'gen', 'muci', 'lao', 'pia', 'xue', 'hong', 'dian'];

  const DEFS = {
    bao: {
      id: 'bao', name: '宝', token: '宝', glyph: '宝', kind: 'resource', tone: 'gold',
      tagline: '出后净 +1，可被“要”收走',
      detail: '开局有 1 个。出宝后宝数净 +1，可攒着兑换。宝能撞死弹；被任意兵器打中都会输。对方出“要”时，会被拿走库存里的全部宝和本回合新出的 1 个宝；若你已装备冰刺，则只破冰刺。'
    },
    shun: {
      id: 'shun', name: '瞬间', token: '瞬', glyph: '瞬', kind: 'resource', tone: 'violet',
      tagline: '出后净 +1，不惧多数兵器',
      detail: '开局为 0，出后瞬间净 +1。宝、拍、拔、冰刺、拄、弹、木刺、pia、电网都伤不到它；会被求、贴、跟踪弹、捞、削、轰击杀。'
    },
    dun: {
      id: 'dun', name: '木盾', token: '盾', glyph: '盾', kind: 'resource', tone: 'jade',
      tagline: '挡三级及以下兵器；没遇兵器则盾 +1',
      detail: '可无限出，不用库存。能挡三级及以下的普通兵器；拄、木刺专破盾，削、轰以及强化后等级超过 3 的兵器也会碎盾。电网、捞、pia 伤不到盾。对方出任何兵器时本回合盾不 +1；对方出任何非兵器动作时盾 +1。'
    },
    tao: {
      id: 'tao', name: '逃跑', token: '逃', glyph: '逃', kind: 'resource', tone: 'rose',
      tagline: '没被打死，逃跑 +1',
      detail: '不用库存，可直接出，占当回合动作。没被打死就获得 1 个逃跑。会被跟踪弹、捞、pia 击杀；其他兵器和所有非兵器动作都伤不到它。'
    },
    xia: {
      id: 'xia', name: '下地', token: '地', glyph: '地', kind: 'resource', tone: 'clay',
      tagline: '没被打死，下地 +1',
      detail: '不用库存，可直接出。没被打死就获得 1 个下地。会被跟踪弹、贴、pia、轰击杀；其他招式伤不到它。'
    },
    shang: {
      id: 'shang', name: '上天', token: '天', glyph: '天', kind: 'resource', tone: 'sky',
      tagline: '没被打死，上天 +1',
      detail: '不用库存，可直接出。没被打死就获得 1 个上天。只会被跟踪弹、pia 击杀；其他招式都伤不到它。'
    },
    guo: {
      id: 'guo', name: '锅', token: '锅', glyph: '锅', kind: 'resource', tone: 'orange',
      tagline: '没被破就锅 +1；扣到宝不计数；三级及以上会杀锅',
      detail: '不用库存，可直接出。没被打破或打死就获得 1 个锅；若对方出宝，锅扣到了宝，本回合不获得锅（宝方照常 +1），双方都不输。三级及以上兵器直接击杀；二级及以下兵器只能打破锅（锅消失、不 +1、人不输）；要也能破锅。弹伤不到锅。'
    },
    tan: {
      id: 'tan', name: '弹', token: '弹', glyph: '弹', kind: 'special', tone: 'silver',
      tagline: '不耗不增，反弹四类兵器',
      detail: '可直接出，不消耗、不增加，占当回合动作。弹看兵器种类，不看等级：拍、求、跟踪弹、贴都会被弹回去，出兵器者输。遇到其他兵器则弹被打死；宝会撞死弹。遇到瞬间、木盾、逃跑、下地、上天、锅、要、弹时双方无事（其中木盾 +1、锅 +1）。'
    },
    yao: {
      id: 'yao', name: '要', token: '要', glyph: '要', kind: 'special', tone: 'crimson',
      tagline: '可被所有兵器杀；破冰刺、破锅、收宝',
      detail: '不耗材料、自身不消耗、可无限出，占当回合动作。可被所有兵器击杀。对方身上有冰刺装备时，先破这 1 层冰刺，之后不再拿宝或破锅。否则：对方出宝，收走其库存全部宝 + 本回合新出的 1 个宝；对方出锅，破锅。对方出瞬间、木盾、逃跑、下地、上天、弹时双方无事。'
    },
    ba: {
      id: 'ba', name: '拔', glyph: '拔', kind: 'weapon', level: 0.5, cost: { bao: 1 }, stockGain: 2, tone: 'stone',
      tagline: '1 宝 → 2 拔，出一余一',
      detail: '0.5 级。1 宝兑换得 2 张拔：本回合出 1 张，另 1 张留在库存。可击杀宝；被拍及更高等级兵器压制；被弹撞死（弹不吃拔）。'
    },
    pai: {
      id: 'pai', name: '拍', glyph: '拍', kind: 'weapon', level: 1, cost: { bao: 1 }, stockGain: 1, tone: 'copper',
      tagline: '1 宝 → 1 拍，拍死宝',
      detail: '1 级。1 宝兑换，当回合出。可击杀宝；压制拔；被二级及以上兵器压制；被弹弹死。'
    },
    bing: {
      id: 'bing', name: '冰刺', glyph: '冰', kind: 'weapon', level: 2, cost: { bao: 2 }, tone: 'ice',
      tagline: '2 宝 → 1 冰刺，未分胜负可转装备',
      detail: '2 级。击杀宝、拍、拔、弹；对瞬间没有攻击效果；与求同级相杠；输给三级及以上兵器（同级强化后另算）。只要本回合没有分出胜负，就转为 1 层冰刺装备。已有冰刺装备时再出冰刺，会自动消耗原装备、使本次等级 +2，本次冰刺不再转为装备。'
    },
    qiu: {
      id: 'qiu', name: '求', glyph: '求', kind: 'weapon', level: 2, cost: { shun: 2 }, tone: 'emerald',
      tagline: '2 瞬间 → 1 求，二级兵器',
      detail: '2 级。击杀宝、瞬间、拍、拔；与冰刺同级相杠；被弹弹死；输给三级及以上兵器。'
    },
    tie: {
      id: 'tie', name: '贴', glyph: '贴', kind: 'weapon', level: 3, cost: { shun: 3 }, tone: 'azure',
      tagline: '3 瞬间 → 1 贴，贴住下地',
      detail: '3 级。击杀宝、瞬间、下地及更低级兵器；打不到逃跑、上天；被弹弹死；输给削、轰、电网。'
    },
    zhu: {
      id: 'zhu', name: '拄', glyph: '拄', kind: 'weapon', level: 3, cost: { bao: 3 }, tone: 'azure',
      tagline: '3 宝 → 1 拄，专破木盾',
      detail: '3 级。专破木盾，击杀弹；打不到瞬间、逃跑、下地、上天；能击杀宝与更低级兵器；输给削、轰、电网。'
    },
    gen: {
      id: 'gen', name: '跟踪弹', glyph: '踪', kind: 'weapon', level: 3, cost: { bao: 3 }, tone: 'azure',
      tagline: '3 宝 → 1 跟踪弹，锁定瞬移类',
      detail: '3 级。击杀宝、瞬间、逃跑、下地、上天、锅及更低级兵器；被弹弹死；木盾能挡下它；输给削、轰、电网。'
    },
    muci: {
      id: 'muci', name: '木刺', glyph: '刺', kind: 'weapon', level: 3, cost: { dun: 3 }, tone: 'azure',
      tagline: '3 盾 → 1 木刺，破盾杀弹',
      detail: '3 级。专破木盾，击杀弹；打不到瞬间、逃跑、下地、上天；能击杀宝、锅与更低级兵器；输给削、轰、电网。'
    },
    lao: {
      id: 'lao', name: '捞', glyph: '捞', kind: 'weapon', level: 3, cost: { tao: 3 }, tone: 'azure',
      tagline: '3 逃跑 → 1 捞，捞死快招',
      detail: '3 级。击杀宝、瞬间、逃跑、锅、弹及更低级兵器；对木盾平局（捞消耗、盾不 +1）；伤不到下地、上天；输给削、轰、电网。'
    },
    pia: {
      id: 'pia', name: 'pia', glyph: 'P', kind: 'weapon', level: 3, cost: { shang: 1, xia: 1, guo: 1 }, tone: 'azure',
      tagline: '天 + 地 + 锅 → pia，全能三级兵器',
      detail: '3 级。击杀宝、上天、下地、逃跑、锅、弹及更低级兵器；打不死瞬间；打不到木盾（盾不 +1）；输给削、轰、电网。'
    },
    xue: {
      id: 'xue', name: '削', glyph: '削', kind: 'weapon', level: 4, cost: { guo: 4 }, tone: 'violet',
      tagline: '4 锅 → 1 削，四级重器',
      detail: '4 级。击杀宝、瞬间、木盾、锅、弹与三级及以下兵器；打不到逃跑、下地、上天；输给轰、电网。'
    },
    hong: {
      id: 'hong', name: '轰', glyph: '轰', kind: 'weapon', level: 5, cost: { shun: 5 }, tone: 'ember',
      tagline: '5 瞬间 → 1 轰，轰穿下地',
      detail: '5 级。击杀宝、瞬间、木盾、锅、弹、下地及四级及以下兵器；打不到逃跑、上天；输给电网。'
    },
    dian: {
      id: 'dian', name: '电网', glyph: '电', kind: 'weapon', level: 6, cost: { shang: 3, xia: 3 }, tone: 'thunder',
      tagline: '3 天 + 3 地 → 电网，最高六级',
      detail: '6 级。电死所有比它低级的兵器（同级电网相杠）、宝、要、锅、弹；伤不到木盾、瞬间、逃跑、下地、上天。'
    }
  };

  const ALL_IDS = RESOURCE_IDS.concat(SPECIAL_IDS, WEAPON_IDS);
  const REFLECT = new Set(['pai', 'qiu', 'gen', 'tie']);
  const SHUN_KILLERS = new Set(['qiu', 'tie', 'gen', 'lao', 'xue', 'hong']);
  const TAO_KILLERS = new Set(['gen', 'lao', 'pia']);
  const XIA_KILLERS = new Set(['gen', 'tie', 'pia', 'hong']);
  const SHANG_KILLERS = new Set(['gen', 'pia']);

  for (const id of ALL_IDS) {
    const def = DEFS[id];
    if (!def.kind) def.kind = WEAPON_IDS.includes(id) ? 'weapon' : (SPECIAL_IDS.includes(id) ? 'special' : 'resource');
    def.kind = def.kind;
    def.id = id;
    if (def.kind === 'weapon') def.levelText = formatLevel(def.level);
  }

  function formatLevel(level) {
    return Number.isInteger(level) ? String(level) : String(level);
  }

  function costText(cost) {
    if (!cost) return '';
    return Object.keys(cost).map(function (rid) { return cost[rid] + ' ' + DEFS[rid].token; }).join(' + ');
  }

  for (const id of ALL_IDS) {
    if (DEFS[id].cost) DEFS[id].costText = costText(DEFS[id].cost);
  }

  function freshState() {
    const bank = {};
    for (const rid of RESOURCE_IDS) bank[rid] = 0;
    bank.bao = 1;
    const stock = {};
    for (const wid of WEAPON_IDS) stock[wid] = 0;
    stock.ba = 1;
    stock.pai = 1;
    return { bank: bank, stock: stock, ice: 0 };
  }

  function cloneState(state) {
    const bank = {};
    for (const rid of RESOURCE_IDS) bank[rid] = (state.bank && state.bank[rid]) || 0;
    const stock = {};
    for (const wid of WEAPON_IDS) stock[wid] = (state.stock && state.stock[wid]) || 0;
    return { bank: bank, stock: stock, ice: state.ice || 0 };
  }

  function canAfford(bank, cost) {
    if (!cost) return true;
    for (const rid of Object.keys(cost)) {
      if ((bank[rid] || 0) < cost[rid]) return false;
    }
    return true;
  }

  function missingFor(bank, cost) {
    const out = [];
    if (!cost) return out;
    for (const rid of Object.keys(cost)) {
      const have = bank[rid] || 0;
      if (have < cost[rid]) out.push({ id: rid, need: cost[rid], have: have, short: cost[rid] - have });
    }
    return out;
  }

  function normalizeAction(action) {
    if (!action || typeof action !== 'object') return null;
    const def = DEFS[action.id];
    if (!def) return null;
    if (def.kind === 'weapon') {
      if (action.mode !== 'stock' && action.mode !== 'craft') return null;
      return { id: action.id, mode: action.mode };
    }
    return { id: action.id };
  }

  function isLegal(state, action) {
    if (!state || !state.bank || !state.stock) return false;
    const normalized = normalizeAction(action);
    if (!normalized) return false;
    const def = DEFS[normalized.id];
    if (def.kind !== 'weapon') return true;
    if (normalized.mode === 'stock') return (state.stock[normalized.id] || 0) >= 1;
    return canAfford(state.bank, def.cost);
  }

  function legalActions(state) {
    const list = [];
    for (const id of RESOURCE_IDS) list.push({ id: id });
    for (const id of SPECIAL_IDS) list.push({ id: id });
    for (const wid of WEAPON_IDS) {
      if ((state.stock[wid] || 0) >= 1) list.push({ id: wid, mode: 'stock' });
      if (canAfford(state.bank, DEFS[wid].cost)) list.push({ id: wid, mode: 'craft' });
    }
    return list;
  }

  function prepSide(state, action, notes, side) {
    const def = DEFS[action.id];
    const info = { id: action.id, mode: action.mode || null, isWeapon: def.kind === 'weapon', level: null, enhanced: false };
    if (info.isWeapon) {
      if (action.mode === 'stock') {
        state.stock[action.id] -= 1;
      } else {
        for (const rid of Object.keys(def.cost)) state.bank[rid] -= def.cost[rid];
        // 1 宝 → 2 拔：兑换得到 2 张，当前回合用掉 1 张，库存净 +1。
        // 其他兵器都是兑换后立即使用，不在库存里留下数量。
        if (action.id === 'ba') state.stock.ba = (state.stock.ba || 0) + 1;
      }
      let level = def.level;
      if (state.ice > 0) {
        state.ice -= 1;
        level += 2;
        info.enhanced = true;
        notes.push({ type: 'enhance', actor: side, weapon: action.id, level: level });
      }
      info.level = level;
    }
    return info;
  }

  function weaponVsNonWeapon(weapon, level, target) {
    switch (target) {
      case 'bao':
        return { loser: 'def', reason: 'kills_bao' };
      case 'shun':
        return SHUN_KILLERS.has(weapon) ? { loser: 'def', reason: 'kills_shun' } : { loser: null };
      case 'dun': {
        if (weapon === 'dian' || weapon === 'pia' || weapon === 'lao') return { loser: null };
        if (weapon === 'zhu' || weapon === 'muci') return { loser: 'def', reason: 'shield_pierced' };
        if (level > 3) return { loser: 'def', reason: 'shield_shattered', level: level };
        return { loser: null, shieldBlocked: true };
      }
      case 'tao':
        return TAO_KILLERS.has(weapon) ? { loser: 'def', reason: 'kills_tao' } : { loser: null };
      case 'xia':
        return XIA_KILLERS.has(weapon) ? { loser: 'def', reason: 'kills_xia' } : { loser: null };
      case 'shang':
        return SHANG_KILLERS.has(weapon) ? { loser: 'def', reason: 'kills_shang' } : { loser: null };
      case 'guo':
        return level >= 3 ? { loser: 'def', reason: 'kills_guo' } : { loser: null, potBrokenLow: true };
      case 'tan':
        return REFLECT.has(weapon) ? { loser: 'att', reason: 'reflected' } : { loser: 'def', reason: 'kills_tan' };
      case 'yao':
        return { loser: 'def', reason: 'kills_yao' };
      default:
        return { loser: null };
    }
  }

  function baseOutcome(a, b, ia, ib) {
    if (ia.isWeapon && ib.isWeapon) {
      if (ia.level > ib.level) {
        return { loser: 'b', reason: 'higher_level', winnerAction: a.id, loserAction: b.id, winnerLevel: ia.level, loserLevel: ib.level };
      }
      if (ia.level < ib.level) {
        return { loser: 'a', reason: 'higher_level', winnerAction: b.id, loserAction: a.id, winnerLevel: ib.level, loserLevel: ia.level };
      }
      return { loser: null, tieWeapon: true, tieLevel: ia.level };
    }

    if (ia.isWeapon) {
      const r = weaponVsNonWeapon(a.id, ia.level, b.id);
      if (r.loser === 'def') {
        return { loser: 'b', reason: r.reason, winnerAction: a.id, loserAction: b.id, winnerLevel: ia.level, loserLevel: DEFS[b.id].level || null };
      }
      if (r.loser === 'att') {
        return { loser: 'a', reason: r.reason, winnerAction: b.id, loserAction: a.id, winnerLevel: null, loserLevel: ia.level };
      }
      return {
        loser: null,
        shieldBlocked: !!r.shieldBlocked, shieldPlayer: 'b',
        potBrokenLow: !!r.potBrokenLow, potOwner: 'b'
      };
    }

    if (ib.isWeapon) {
      const r = weaponVsNonWeapon(b.id, ib.level, a.id);
      if (r.loser === 'def') {
        return { loser: 'a', reason: r.reason, winnerAction: b.id, loserAction: a.id, winnerLevel: ib.level, loserLevel: DEFS[a.id].level || null };
      }
      if (r.loser === 'att') {
        return { loser: 'b', reason: r.reason, winnerAction: a.id, loserAction: b.id, winnerLevel: null, loserLevel: ib.level };
      }
      return {
        loser: null,
        shieldBlocked: !!r.shieldBlocked, shieldPlayer: 'a',
        potBrokenLow: !!r.potBrokenLow, potOwner: 'a'
      };
    }

    if (a.id === 'bao' && b.id === 'tan') {
      return { loser: 'b', reason: 'bao_kills_tan', winnerAction: 'bao', loserAction: 'tan' };
    }
    if (a.id === 'tan' && b.id === 'bao') {
      return { loser: 'a', reason: 'bao_kills_tan', winnerAction: 'bao', loserAction: 'tan' };
    }
    return { loser: null };
  }

  function other(side) { return side === 'a' ? 'b' : 'a'; }

  function resolveRound(stateA, stateB, rawActionA, rawActionB) {
    const na = normalizeAction(rawActionA);
    const nb = normalizeAction(rawActionB);
    if (!na) throw new Error('甲方的出招不合法。');
    if (!nb) throw new Error('乙方的出招不合法。');
    if (!isLegal(stateA, na)) throw new Error('甲方的出招在当前物资下不合法：' + na.id);
    if (!isLegal(stateB, nb)) throw new Error('乙方的出招在当前物资下不合法：' + nb.id);

    const a = cloneState(stateA);
    const b = cloneState(stateB);
    const states = { a: a, b: b };
    const actions = { a: na, b: nb };
    const notes = [];

    const ia = prepSide(a, na, notes, 'a');
    const ib = prepSide(b, nb, notes, 'b');
    const infos = { a: ia, b: ib };

    // “要”先破对方已经装备的冰刺；只破冰刺，之后不再拿宝/破锅。
    const iceBrokenByYao = { a: false, b: false };
    if (na.id === 'yao' && b.ice > 0) {
      b.ice -= 1;
      iceBrokenByYao.b = true;
      notes.push({ type: 'yao_ice', actor: 'a', target: 'b' });
    }
    if (nb.id === 'yao' && a.ice > 0) {
      a.ice -= 1;
      iceBrokenByYao.a = true;
      notes.push({ type: 'yao_ice', actor: 'b', target: 'a' });
    }

    const base = baseOutcome(na, nb, ia, ib);

    const makeResult = function (winner, loser) {
      return {
        stateA: a,
        stateB: b,
        winner: winner,
        loser: loser,
        actions: [ia, ib],
        notes: notes,
        summary: summarizeNotes(notes)
      };
    };

    if (base.loser) {
      const winner = other(base.loser);
      notes.push({
        type: 'death', loser: base.loser, winner: winner, reason: base.reason,
        winnerAction: base.winnerAction, loserAction: base.loserAction,
        winnerLevel: base.winnerLevel == null ? null : base.winnerLevel,
        loserLevel: base.loserLevel == null ? null : base.loserLevel
      });
      return makeResult(winner, base.loser);
    }

    if (base.tieWeapon) notes.push({ type: 'tie_weapon', level: base.tieLevel });
    if (base.shieldBlocked) {
      const attacker = other(base.shieldPlayer);
      notes.push({ type: 'shield_blocked', actor: base.shieldPlayer, weapon: actions[attacker].id });
    }
    if (base.potBrokenLow) {
      const attacker = other(base.potOwner);
      notes.push({ type: 'pot_broken_low', actor: attacker, weapon: actions[attacker].id, target: base.potOwner });
    }

    // 先把双方原本库存的宝记下来：出宝被“要”时，连本回合新出的 1 个宝一并拿走。
    const preBao = { a: a.bank.bao, b: b.bank.bao };

    for (const side of ['a', 'b']) {
      const opp = other(side);
      const mine = states[side];
      const theirs = states[opp];
      const id = actions[side].id;
      const oppId = actions[opp].id;
      const oppIsWeapon = infos[opp].isWeapon;
      const sword = iceBrokenByYao[side];

      if (id === 'bao') {
        if (oppId === 'yao' && !sword) {
          const amount = preBao[side] + 1;
          mine.bank.bao = 0;
          theirs.bank.bao += amount;
          notes.push({ type: 'yao_steal_bao', actor: opp, target: side, amount: amount });
        } else {
          mine.bank.bao += 1;
        }
      } else if (id === 'shun') {
        mine.bank.shun += 1;
      } else if (id === 'tao') {
        mine.bank.tao += 1;
      } else if (id === 'xia') {
        mine.bank.xia += 1;
      } else if (id === 'shang') {
        mine.bank.shang += 1;
      } else if (id === 'guo') {
        if (oppId === 'yao' && !sword) {
          notes.push({ type: 'yao_break_pot', actor: opp, target: side });
        } else if (oppId === 'bao') {
          notes.push({ type: 'guo_caught_bao', actor: side, target: opp });
        } else if (!(base.potBrokenLow && base.potOwner === side)) {
          mine.bank.guo += 1;
        }
      } else if (id === 'dun') {
        // 对方出任何兵器时，木盾不计数（无论挡住、打不到还是被规则挡下）。
        // 其他所有非兵器动作都让木盾 +1。
        if (!oppIsWeapon) mine.bank.dun += 1;
      }
    }

    // 冰刺若本回合没有分出胜负且自身没有被冰刺装备强化过，就转为 1 层冰刺装备。
    for (const side of ['a', 'b']) {
      if (infos[side].isWeapon && actions[side].id === 'bing' && !infos[side].enhanced) {
        states[side].ice = Math.min(1, states[side].ice + 1);
        notes.push({ type: 'ice_equip', actor: side });
      }
    }

    return makeResult(null, null);
  }

  function summarizeNotes(notes) {
    const lines = [];
    for (const n of notes) {
      const wname = function (id) { return DEFS[id] ? DEFS[id].name : id; };
      switch (n.type) {
        case 'enhance':
          lines.push('冰刺装备被消耗，本次【' + wname(n.weapon) + '】等级 +2，变为 ' + n.level + ' 级。');
          break;
        case 'yao_ice':
          lines.push('【要】先破掉了对方的一层冰刺装备。');
          break;
        case 'tie_weapon':
          lines.push('两件 ' + n.level + ' 级兵器同级相杠，互相抵消。');
          break;
        case 'shield_blocked':
          lines.push('木盾挡下了【' + wname(n.weapon) + '】，双方无事。');
          break;
        case 'pot_broken_low':
          lines.push('【' + wname(n.weapon) + '】只打破了【锅】，对方不输，也没有获得锅。');
          break;
        case 'yao_steal_bao':
          lines.push('【要】收走了对方的全部 ' + n.amount + ' 个宝。');
          break;
        case 'yao_break_pot':
          lines.push('【要】破掉了【锅】。');
          break;
        case 'guo_caught_bao':
          lines.push('【锅】扣到了【宝】：锅不计数，【宝】照常 +1。');
          break;
        case 'ice_equip':
          lines.push('【冰刺】未分胜负，转为 1 层冰刺装备。');
          break;
        case 'death': {
          const win = wname(n.winnerAction);
          const lose = wname(n.loserAction);
          if (n.reason === 'higher_level') {
            lines.push('【' + win + '】的等级 ' + n.winnerLevel + ' 高于【' + lose + '】的 ' + n.loserLevel + '，正面压制。');
          } else if (n.reason === 'reflected') {
            lines.push('【弹】把【' + lose + '】弹了回去，出招者落败。');
          } else if (n.reason === 'bao_kills_tan') {
            lines.push('【宝】撞死了【弹】。');
          } else if (n.reason === 'shield_pierced') {
            lines.push('【' + win + '】专破木盾，盾方落败。');
          } else if (n.reason === 'shield_shattered') {
            lines.push('【' + win + '】达到 ' + n.winnerLevel + ' 级，击碎了木盾。');
          } else if (n.reason === 'kills_guo') {
            lines.push('【' + win + '】达到 ' + n.winnerLevel + ' 级，击杀了【锅】。');
          } else if (n.reason === 'kills_bao') {
            lines.push('【' + win + '】击杀了【宝】。');
          } else if (n.reason === 'kills_shun') {
            lines.push('【' + win + '】击杀了【瞬间】。');
          } else if (n.reason === 'kills_tao') {
            lines.push('【' + win + '】击杀了【逃跑】。');
          } else if (n.reason === 'kills_xia') {
            lines.push('【' + win + '】击杀了【下地】。');
          } else if (n.reason === 'kills_shang') {
            lines.push('【' + win + '】击杀了【上天】。');
          } else if (n.reason === 'kills_yao') {
            lines.push('【' + win + '】击杀了【要】。');
          } else if (n.reason === 'kills_tan') {
            lines.push('【' + win + '】击杀了【弹】。');
          } else {
            lines.push('【' + win + '】击杀了【' + lose + '】。');
          }
          break;
        }
        default:
          break;
      }
    }
    if (!lines.length) lines.push('两招相安无事。');
    return lines;
  }

  function describeAction(action) {
    const def = DEFS[action.id];
    if (!def) return '';
    if (def.kind === 'weapon') {
      return def.name + '（' + def.level + '级，' + (action.mode === 'stock' ? '库存' : def.costText) + '）';
    }
    return def.name;
  }

  return {
    VERSION: 2,
    RESOURCE_IDS: RESOURCE_IDS,
    SPECIAL_IDS: SPECIAL_IDS,
    WEAPON_IDS: WEAPON_IDS,
    ALL_IDS: ALL_IDS,
    DEFS: DEFS,
    REFLECT_IDS: Array.from(REFLECT),
    freshState: freshState,
    cloneState: cloneState,
    canAfford: canAfford,
    missingFor: missingFor,
    normalizeAction: normalizeAction,
    isLegal: isLegal,
    legalActions: legalActions,
    resolveRound: resolveRound,
    describeAction: describeAction,
    summarizeNotes: summarizeNotes
  };
});
