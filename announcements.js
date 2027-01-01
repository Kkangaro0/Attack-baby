/* 打堡 · 更新公告数据
 * 发布新版本时，把新公告放到 RELEASES 最前面（或让版本号更大即可），
 * 页面会按版本号从新到旧展示；公告脚本会随游戏一起打包，离线可用。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DabaoAnnouncements = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RELEASES = [
    {
      id: 'v0.3.2',
      version: '0.3.2',
      title: '新增「更新公告」',
      summary: '版本动态有了一处固定入口：新内容一眼可见，历史更新也能随时回看。',
      items: [
        {
          title: '双入口查看',
          detail: '页头的「更新公告」按钮和首页公告卡片，都能打开完整的更新记录。'
        },
        {
          title: '未读提醒',
          detail: '有新版本公告还没看过时，会显示醒目的「新」标记；打开公告后自动标记为已读。'
        },
        {
          title: '完整更新记录',
          detail: '最新版本置顶展示，往期的人机强化与功能更新也会按版本保留。'
        },
        {
          title: '离线也能看',
          detail: '公告随游戏文件一起提供，不依赖服务器；已读状态只保存在当前浏览器，不上传。'
        }
      ]
    },
    {
      id: 'v0.3.1',
      version: '0.3.1',
      title: '人机三倍强化',
      summary: '会学习的人机对手迎来一次全面提速：读招更快，算得更深，也更少失手。',
      items: [
        {
          title: '读招成型速度 ×3',
          detail: '读招档案从需要 24 回合形成稳定判断，缩短为 8 回合。'
        },
        {
          title: '博弈计算量 ×3',
          detail: '四档难度的零和混合策略迭代次数全部提升到原来的 3 倍。'
        },
        {
          title: '随机失误 ÷3',
          detail: '随机试探概率与 softmax 温度都降到原来的三分之一。'
        },
        {
          title: '更会读近期变化',
          detail: '小有名气与身经百战新增近 12 回合窗口和「上一招后爱接什么」的统计；一代宗师保留更稳的长线读招权重。'
        }
      ]
    },
    {
      id: 'v0.3.0',
      version: '0.3.0',
      title: '会学习的人机对战',
      summary: '四档难度的人机对手登场：它只看公开历史，在每回合开始先锁定自己的招，再等你选择。',
      items: [
        {
          title: '四档难度',
          detail: '初出茅庐、小有名气、身经百战、一代宗师。难度越高，越会使用局势估值、混合策略与读招模型。'
        },
        {
          title: '不作弊',
          detail: 'AI 在每回合开始、你出招之前就锁定招式，只读取此前公开的出招、物资与合法动作。'
        },
        {
          title: '本机读招档案',
          detail: '记录你的出招频率、物资上下文、连招与近期习惯；存在本机 localStorage，同一设备跨局、跨难度共用，可随时清空。'
        },
        {
          title: '越打越懂你',
          detail: '每回合揭晓后显示「AI 猜中了吗」与读招累计回合数，对局结束页也会显示读招档案成长。'
        }
      ]
    }
  ];

  function normalizeVersion(value) {
    if (typeof value !== 'string') return '';
    var match = value.trim().match(/^v?(\d+(?:\.\d+){1,3})$/i);
    return match ? match[1] : '';
  }

  function compareVersions(a, b) {
    var left = normalizeVersion(a);
    var right = normalizeVersion(b);
    if (!left || !right) return 0;
    var leftParts = left.split('.').map(Number);
    var rightParts = right.split('.').map(Number);
    var length = Math.max(leftParts.length, rightParts.length);
    for (var i = 0; i < length; i += 1) {
      var diff = (leftParts[i] || 0) - (rightParts[i] || 0);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
  }

  function isNewer(candidate, seen) {
    var version = normalizeVersion(candidate);
    if (!version) return false;
    var previous = normalizeVersion(seen);
    return previous ? compareVersions(version, previous) > 0 : true;
  }

  function normalizeRelease(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var version = normalizeVersion(raw.version);
    var title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!version || !title) return null;
    var items = Array.isArray(raw.items) ? raw.items.map(function (item) {
      if (!item || typeof item !== 'object') return null;
      var itemTitle = typeof item.title === 'string' ? item.title.trim() : '';
      var detail = typeof item.detail === 'string' ? item.detail.trim() : '';
      if (!itemTitle || !detail) return null;
      return Object.freeze({ title: itemTitle, detail: detail });
    }).filter(Boolean) : [];
    if (!items.length) return null;
    var summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
    var id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : 'v' + version;
    return Object.freeze({
      id: id,
      version: version,
      title: title,
      summary: summary,
      items: Object.freeze(items)
    });
  }

  var releases = Object.freeze(RELEASES.map(normalizeRelease).filter(Boolean).sort(function (a, b) {
    return compareVersions(b.version, a.version);
  }));

  return Object.freeze({
    releases: releases,
    latest: releases[0] || null,
    normalizeVersion: normalizeVersion,
    compareVersions: compareVersions,
    isNewer: isNewer
  });
});
