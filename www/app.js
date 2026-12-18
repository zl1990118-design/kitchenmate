/* =========================================================
   掌勺 KitchenMate 2.0 — 全家共享家庭点菜助手
   点菜 → 全家可见 → 自动购物清单 → 掌勺 → 上桌
   数据层：与同步中枢实时同步；断线自动降级为单机模式
   ========================================================= */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const DISHES = window.KITCHEN_DISHES || [];

  /* ---------- 超市分区 ---------- */
  const ZONES = [
    { id: 'veg', name: '蔬菜水果', ico: '🥬' },
    { id: 'meat', name: '肉禽蛋', ico: '🥩' },
    { id: 'sea', name: '水产海鲜', ico: '🐟' },
    { id: 'bean', name: '豆制品', ico: '🥛' },
    { id: 'staple', name: '米面粮油', ico: '🍚' },
    { id: 'season', name: '调味料', ico: '🧂' },
    { id: 'other', name: '其它', ico: '🛒' }
  ];
  // 菜系按优先级排列；数量为从数据动态生成，新增菜/新分类自动出现
  const CAT_ORDER = ['湘菜', '长沙风味', '春季时令', '夏季时令', '秋季时令', '冬季时令', '川菜', '粤菜', '鲁菜', '苏菜', '浙菜', '闽菜', '徽菜', '家常快手', '经典硬菜', '汤羹', '主食', '凉菜', '甜品饮品'];
  const CATS = ['全部']
    .concat(CAT_ORDER.filter(c => DISHES.some(d => d.cat === c)))
    .concat(Array.from(new Set(DISHES.map(d => d.cat))).filter(c => !CAT_ORDER.includes(c)));
  const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  /* ---------- 食材/叫法别名：让"红萝卜"能搜到"胡萝卜" ---------- */
  const ALIASES = {
    '红萝卜': '胡萝卜', '胡萝卜': '胡萝卜', '甘笋': '胡萝卜',
    '西红柿': '番茄', '洋柿子': '番茄',
    '马铃薯': '土豆', '洋芋': '土豆', '山药蛋': '土豆',
    '包菜': '卷心菜', '圆白菜': '卷心菜', '结球甘蓝': '卷心菜', '高丽菜': '卷心菜',
    '花菜': '菜花', '花椰菜': '菜花',
    '青瓜': '黄瓜', '王瓜': '黄瓜',
    '柿子椒': '青椒', '菜椒': '青椒', '灯笼椒': '青椒',
    '芫荽': '香菜', '胡荽': '香菜',
    '苞谷': '玉米', '玉蜀黍': '玉米', '棒子': '玉米',
    '花生仁': '花生', '落花生': '花生',
    '鸡蛋白': '蛋白', '鸡蛋黄': '蛋黄',
    '瘦猪肉': '猪肉', '五花肉': '猪肉', '里脊肉': '猪肉',
    '牛肉片': '牛肉', '牛腩': '牛肉',
    '虾仁': '虾', '基围虾': '虾',
    '粉丝': '粉条', '宽粉': '粉条',
    '豆腐干': '香干', '豆干': '香干',
    '皮蛋': '松花蛋', '变蛋': '松花蛋',
    '蚝豉': '蚝干'
  };
  function canon(s) { // 归一化：去空格、别名替换为标准叫法
    let t = String(s == null ? '' : s).toLowerCase().replace(/\s+/g, '');
    for (const k in ALIASES) t = t.split(k).join(ALIASES[k]);
    return t;
  }
  // 菜品可搜索文本：菜名+描述+分类+全部食材（都归一化）
  function searchBlob(d) {
    return canon(d.name + '|' + (d.desc || '') + '|' + (d.cat || '') + '|' + (d.ingredients || []).map(i => i.name).join('|'));
  }
  // 命中了哪些食材（用于卡片提示），返回原文食材名数组
  function matchedIngredients(d, terms) {
    const hit = [];
    (d.ingredients || []).forEach(i => {
      const ci = canon(i.name);
      if (terms.some(t => ci.includes(t))) hit.push(i.name);
    });
    return hit;
  }

  /* ---------- 随机身份 ---------- */
  const NICKNAMES = ['干饭达人','馋嘴小猫','大胃王','厨房小白','老饕','美食家','小吃货','夜宵党','米其林大厨','挑食鬼','汤达人','甜品控','无辣不欢','养生达人','掌勺师傅','吃货本货'];
  const EMOJIS = ['😀','😎','🤤','🐱','🐶','🐼','🦊','🐯','👨','👩','🧓','👧','👦','🍜','🍚','🥘'];
  const COLORS = ['#c1502e','#d97a5e','#3b7a57','#4a6fa5','#b07a3c','#7a6ba5','#c05a7a','#2f8f83'];
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }

  /* ---------- 身份与本地身份缓存 ---------- */
  const DEVICE_KEY = 'kitchenmate.device.v1';
  let me;
  try { me = JSON.parse(localStorage.getItem(DEVICE_KEY)); } catch (e) {}
  if (!me || !me.deviceId) {
    me = { deviceId: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      name: pick(NICKNAMES), emoji: pick(EMOJIS), color: pick(COLORS) };
    localStorage.setItem(DEVICE_KEY, JSON.stringify(me));
  }

  /* ---------- 共享状态（服务端真相的本地镜像） ---------- */
  function defaultTable() {
    return {
      rev: 0,
      members: [],
      order: [],
      bought: {},
      fridge: [],
      plan: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] },
      history: {}
    };
  }
  let table = defaultTable();
  let online = false;       // 是否连上同步中枢
  let pollTimer = null;
  let currentPage = 'menu';
  let currentCat = '全部';
  let dishQuery = '';

  /* ---------- 成员辅助 ---------- */
  function myMember() { return table.members.find(m => m.id === me.deviceId); }
  function memberById(id) { return table.members.find(m => m.id === id); }
  function myName() { const m = myMember(); return m ? m.name : me.name; }
  function myEmoji() { const m = myMember(); return m ? m.emoji : me.emoji; }
  function myFavs() { const m = myMember(); return m ? (m.favs || []) : []; }
  function mySpicy() { const m = myMember(); return m && m.spicy != null ? m.spicy : 1; }

  /* ---------- 工具 ---------- */
  function uid() { return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1900);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function dishById(id) { return DISHES.find(d => d.id === id); }
  function ingKey(i) { return i.name.trim(); }
  function timeAgo(ts) {
    if (!ts) return '';
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + '分钟前';
    return Math.floor(s / 3600) + '小时前';
  }

  /* ---------- 弹窗 ---------- */
  function openModal(html) { $('#modal').innerHTML = html; $('#modalMask').classList.add('open'); }
  function closeModal() { $('#modalMask').classList.remove('open'); }
  $('#modalMask').addEventListener('click', e => { if (e.target.id === 'modalMask') closeModal(); });

  /* =========================================================
     同步引擎
     ========================================================= */
  // 同步中枢地址：Web 端同源为空；原生 App 需指向家里那台跑 server.js 的电脑
  const HUB_KEY = 'kitchenmate.hub.v1';
  let hubBase = '';
  try { hubBase = localStorage.getItem(HUB_KEY) || ''; } catch (e) {}
  // 是否为 Capacitor 原生环境
  const IS_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  function apiUrl(path) {
    // 已是绝对地址直接用；否则拼中枢地址（原生）或走同源（Web）
    if (/^https?:\/\//i.test(path)) return path;
    if (hubBase) return hubBase.replace(/\/+$/, '') + path;
    return path;
  }
  function api(path, opts) {
    return fetch(apiUrl(path), Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}))
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function applyTable(t) {
    if (!t) return;
    table = Object.assign(defaultTable(), t);
    table.rev = t.rev || table.rev;
    // 本地身份信息以服务端为准（昵称可能被改过）
    const m = myMember();
    if (m && m.name) { me.name = m.name; me.emoji = m.emoji; me.color = m.color; }
  }
  function setOnline(on) {
    online = on;
    const dot = $('#syncDot');
    if (!dot) return;
    dot.className = 'sync-dot ' + (on ? 'on' : 'off');
    dot.querySelector('span').textContent = on ? '已同步' : '单机';
    dot.title = on ? '已连接家庭同步中枢，全家实时共享' : '未连接同步中枢，当前仅本机可用';
  }
  // 写操作：本地乐观更新（由调用方先改好），再发到服务端，用返回覆盖
  function act(payload, localMutate) {
    if (localMutate) { localMutate(); renderCurrent(); }
    if (!online) { toast('单机模式：已保存到本机'); return; }
    api('/api/act', { method: 'POST', body: JSON.stringify(Object.assign({ deviceId: me.deviceId }, payload)) })
      .then(t => { applyTable(t); renderCurrent(); })
      .catch(() => { setOnline(false); toast('连接断开，切换单机模式'); });
  }
  function poll() {
    if (!online) return;
    // 附加时间戳破坏浏览器缓存，确保每次拿到服务端最新状态
    api('/api/state?mid=' + me.deviceId + '&_t=' + Date.now())
      .then(t => { applyTable(t); renderCurrent(); })
      .catch(() => { setOnline(false); toast('连接断开，切换单机模式'); });
  }
  // 页面从后台切回前台时立即同步一次（避免移动端后台定时器被节流导致滞后）
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && online) poll();
  });

  function initSync() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    // 未配置中枢地址：原生 App 直接单机，不必发跨域请求
    if (!hubBase && IS_NATIVE) { enterOffline(); return; }
    api('/api/join', {
      method: 'POST',
      body: JSON.stringify({ deviceId: me.deviceId, name: me.name, emoji: me.emoji, color: me.color })
    }).then(t => {
      applyTable(t); setOnline(true); renderCurrent();
      pollTimer = setInterval(poll, 1200);
    }).catch(() => { enterOffline(); });
  }
  function enterOffline() {
    setOnline(false);
    // 离线模式：用一份空桌，功能照常（本地乐观更新）
    table = defaultTable();
    table.members = [{ id: me.deviceId, name: me.name, emoji: me.emoji, color: me.color, online: true, favs: [], spicy: 1 }];
    renderCurrent();
  }
  function reconnect() { initSync(); }

  /* ---------- 渲染当前页 ---------- */
  function renderCurrent() {
    renderMemberStrip();
    if (currentPage === 'menu') renderMenu();
    else if (currentPage === 'shopping') renderShopping();
    else if (currentPage === 'cook') renderCook();
    else if (currentPage === 'plan') renderPlan();
    else if (currentPage === 'me') renderMe();
  }

  /* ---------- 导航 ---------- */
  function go(page) {
    currentPage = page;
    $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.page === page));
    renderCurrent();
  }
  $$('.tab').forEach(t => t.addEventListener('click', () => go(t.dataset.page)));
  $('#switchToMenu').onclick = () => go('menu');
  $('#goOrder').onclick = () => go('menu');
  $('#menuBanner').onclick = () => go('me');

  /* ---------- 安卓物理返回键分层处理（由原生 MainActivity 调用） ----------
     优先级：灶台模式 → 弹窗 → 非点菜页回首页 → 首页交还原生双击退出。
     返回 true 表示页面已消费该次返回；false 表示未消费（原生将提示"再按一次退出"）。 */
  window.__kitchenBack = function () {
    if ($('#cookmode').classList.contains('open')) { closeCookMode(); return true; }
    if ($('#modalMask').classList.contains('open')) { closeModal(); return true; }
    if (currentPage !== 'menu') { go('menu'); return true; }
    return false;
  };
  // 网页/PWA 预览时： Esc 键与安卓返回等效，方便无真机测试
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && window.__kitchenBack && window.__kitchenBack()) e.preventDefault();
  });

  /* ---------- 成员动态条 ---------- */
  function renderMemberStrip() {
    const box = $('#memberStrip'); if (!box) return;
    box.innerHTML = table.members.map(m => `
      <div class="mchip ${m.id === me.deviceId ? 'me' : ''}" title="${esc(m.name)}${m.online ? ' · 在线' : ' · 离线'}">
        <span class="mc-emoji">${esc(m.emoji || '🙂')}</span>
        <span class="mc-name">${esc(m.name)}</span>
        ${m.id === me.deviceId ? '<span class="mc-me">我</span>' : ''}
        <i class="mc-online ${m.online ? 'on' : ''}"></i>
      </div>`).join('');
  }

  /* ---------- 点菜页 ---------- */
  function renderMenu() {
    $('#menuBannerEmoji').textContent = myEmoji();
    $('#menuBannerName').textContent = myName() + '的点菜页';
    $('#todayBadge').textContent = '今日 ' + table.order.length + ' 道';
    $('#dishCount').textContent = DISHES.length + ' 道';
    $('#dishFilters').innerHTML = CATS.map(c => {
      const n = c === '全部' ? DISHES.length : DISHES.filter(d => d.cat === c).length;
      return `<button class="chip ${c === currentCat ? 'active' : ''}" data-cat="${c}">${c}<span class="chip-n">${n}</span></button>`;
    }).join('');
    $$('.chip', $('#dishFilters')).forEach(b => b.onclick = () => { currentCat = b.dataset.cat; renderMenu(); });

    // 多关键词（空格分隔）+ 别名归一化；每个词都要命中菜名/描述/分类/食材
    const terms = dishQuery.trim().toLowerCase().split(/\s+/).filter(Boolean).map(canon).filter(Boolean);
    const list = DISHES.filter(d => {
      if (currentCat !== '全部' && d.cat !== currentCat) return false;
      if (!terms.length) return true;
      const blob = searchBlob(d);
      return terms.every(t => blob.includes(t));
    });
    const favs = myFavs();
    $('#dishGrid').innerHTML = list.map(d => {
      const ordered = table.order.some(o => o.id === d.id);
      // 若搜索命中食材（而非菜名），在卡片上标注，方便"按食材找菜"
      let hitTag = '';
      if (terms.length && !terms.some(t => canon(d.name).includes(t))) {
        const mi = matchedIngredients(d, terms);
        if (mi.length) hitTag = `<div class="dc-hit">含 ${esc(mi.slice(0, 3).join('、'))}</div>`;
      }
      return `<div class="dish-card" data-id="${d.id}">
        <div class="dish-cover" style="background:linear-gradient(135deg,${d.color[0]},${d.color[1]})">
          <span class="dc-emoji">${esc(d.icon)}</span>
          ${favs.includes(d.id) ? '<span class="dish-fav">💖</span>' : ''}
          ${ordered ? '<span class="dc-check">✓</span>' : ''}
        </div>
        <div class="dish-info">
          <div class="dish-name">${esc(d.name)}</div>
          <div class="dish-meta"><span>⏱${d.time}分</span><span>${esc(d.difficulty)}</span>${d.spicy ? '<span class="spicy">🌶️</span>' : ''}</div>
          ${hitTag}
        </div>
      </div>`;
    }).join('') || '<div style="grid-column:1/-1;text-align:center;color:var(--ink-2);padding:30px 0;font-size:13px">没找到相关菜品，试试食材名（如 红萝卜、鸡蛋）</div>';
    $$('.dish-card', $('#dishGrid')).forEach(c => c.onclick = () => showDish(c.dataset.id));
  }
  $('#dishSearch').addEventListener('input', e => { dishQuery = e.target.value; renderMenu(); });

  function showDish(id) {
    const d = dishById(id); if (!d) return;
    const orderItem = table.order.find(o => o.id === id);
    const fav = myFavs().includes(id);
    const orderByName = orderItem ? (memberById(orderItem.by) ? memberById(orderItem.by).name : '家人') : '';
    openModal(`
      <div class="detail-emoji">${esc(d.icon)}</div>
      <h3>${esc(d.name)}</h3>
      <div class="m-sub">${esc(d.desc)} · ⏱ ${d.time} 分钟 · ${d.difficulty}${orderByName ? ` · <b style="color:var(--brand)">${esc(orderByName)}点的</b>` : ''}</div>
      <div class="ing-list">
        ${d.ingredients.map(i => `<div class="ing-row"><span>${esc(i.name)}</span><b>${esc(i.qty)}</b></div>`).join('')}
      </div>
      <div class="step-preview">${d.steps.map(s => `<div>${esc(s.text)}${s.timer ? ` <span style="color:var(--brand);font-weight:700">(${Math.round(s.timer/60)}分钟)</span>` : ''}</div>`).join('')}</div>
      ${d.tip ? `<div class="d-tip">💡 ${esc(d.tip)}</div>` : ''}
      <div class="modal-actions">
        <button class="btn-ghost" id="favBtn">${fav ? '💖 已收藏' : '🤍 收藏'}</button>
        <button class="btn-primary" id="orderBtn">${orderItem ? '从今日菜单移除' : '+ 加入今日菜单'}</button>
      </div>
    `);
    $('#favBtn').onclick = () => {
      const has = myFavs().includes(id);
      act({ type: 'toggleFav', dishId: id }, () => {
        const m = myMember(); if (!m) return;
        m.favs = m.favs || [];
        const i = m.favs.indexOf(id);
        if (i >= 0) m.favs.splice(i, 1); else m.favs.push(id);
      });
      closeModal(); toast(has ? '已取消收藏' : '已收藏');
    };
    $('#orderBtn').onclick = () => {
      act({ type: orderItem ? 'removeOrder' : 'addOrder', dishId: id }, () => {
        if (orderItem) table.order = table.order.filter(o => o.id !== id);
        else { table.order.push({ id, qty: 1, by: me.deviceId, at: Date.now() }); table.history[id] = (table.history[id] || 0) + 1; }
      });
      closeModal();
      toast(orderItem ? '已从今日菜单移除' : '已加入今日菜单，全家可见');
    };
  }

  /* ---------- 购物清单 ---------- */
  function buildShoppingList() {
    const map = {};
    table.order.forEach(o => {
      const d = dishById(o.id); if (!d) return;
      d.ingredients.forEach(i => {
        const k = ingKey(i);
        if (!map[k]) map[k] = { name: k, zone: i.zone || 'other', qty: [], from: [] };
        map[k].qty.push(i.qty);
        map[k].from.push(d.name);
        map[k].zone = i.zone || map[k].zone;
      });
    });
    const fridgeNames = table.fridge.filter(f => f.have).map(f => f.name);
    Object.values(map).forEach(item => {
      // 同名食材合并数量：去重数量文本
      item.qtyText = Array.from(new Set(item.qty)).join(' + ');
      item.have = fridgeNames.includes(item.name);
    });
    return Object.values(map);
  }
  function renderShopping() {
    const items = buildShoppingList();
    const haveCount = items.filter(i => i.have).length;
    const needBuy = items.filter(i => !i.have);
    const boughtCount = needBuy.filter(i => table.bought[i.name]).length;
    const pct = needBuy.length ? Math.round(boughtCount / needBuy.length * 100) : 0;
    $('#shoppingPct').textContent = pct + '%';
    $('#shoppingFrom').textContent = table.order.length ? `来自 ${table.order.length} 道菜 · 共 ${items.length} 种食材` : '还没点菜';
    const tip = $('#fridgeTip');
    const haveNames = table.fridge.filter(f => f.have).map(f => f.name);
    if (haveCount) { tip.classList.add('show'); tip.textContent = `🧊 已扣除 ${haveCount} 种常备食材（${haveNames.join('、')}）`; }
    else tip.classList.remove('show');

    if (!table.order.length) {
      $('#shoppingGroups').innerHTML = '';
      $('#shoppingEmpty').style.display = 'block';
      return;
    }
    $('#shoppingEmpty').style.display = 'none';
    let html = '';
    ZONES.forEach(z => {
      const zs = items.filter(i => i.zone === z.id);
      if (!zs.length) return;
      html += `<div class="group-block"><div class="group-head"><span class="gh-ico">${z.ico}</span>${z.name}<span class="gh-count">${zs.length} 项</span></div>`;
      zs.forEach(i => {
        const done = table.bought[i.name];
        const label = i.from.length > 2 ? i.from.slice(0,2).join('、') + ` 等${i.from.length}道` : i.from.join('、');
        html += `<div class="shop-item">
          <div class="checkbox ${done ? 'checked' : ''}" data-name="${esc(i.name)}">${done ? '✓' : ''}</div>
          <div class="si-main">
            <div class="si-name ${done ? 'done' : ''}">${esc(i.name)}${i.have ? '<span class="have-tag">冰箱有</span>' : ''}</div>
            <div class="si-from">用于：${esc(label)}</div>
          </div>
          <div class="si-qty">${esc(i.qty)}</div>
        </div>`;
      });
      html += '</div>';
    });
    $('#shoppingGroups').innerHTML = html;
    $$('.checkbox', $('#shoppingGroups')).forEach(c => c.onclick = () => {
      const n = c.dataset.name;
      act({ type: 'toggleBought', name: n }, () => {
        if (table.bought[n]) delete table.bought[n]; else table.bought[n] = true;
      });
    });
  }
  $('#btnClearBought').onclick = () => {
    if (!Object.keys(table.bought).length) { toast('没有已购项'); return; }
    act({ type: 'clearBought' }, () => { table.bought = {}; });
    toast('已重置勾选');
  };

  /* ---------- 掌勺页 ---------- */
  function renderCook() {
    $('#cookCount').textContent = table.order.length + ' 道';
    const list = $('#cookList');
    if (!table.order.length) {
      list.innerHTML = '';
      $('#cookEmpty').style.display = 'block';
      $('#orderPlan').style.display = 'none';
      $('#cookSubtitle').textContent = '还没人点菜';
      return;
    }
    $('#cookEmpty').style.display = 'none';
    const who = Array.from(new Set(table.order.map(o => (memberById(o.by) || {}).name || '家人')));
    $('#cookSubtitle').textContent = `${who.join('、')} 共点了 ${table.order.length} 道菜`;
    const sorted = table.order.map(o => dishById(o.id)).filter(Boolean).sort((a, b) => b.time - a.time);
    $('#orderPlan').style.display = 'block';
    $('#orderPlanBody').innerHTML = sorted.map((d, i) => `${i ? '<span class="op-arrow">→</span>' : ''}<span class="op-step"><b>${i + 1}</b>${esc(d.name)} ${d.time}分</span>`).join('');
    list.innerHTML = table.order.map(o => {
      const d = dishById(o.id); if (!d) return '';
      const by = memberById(o.by);
      const ingTxt = d.ingredients.map(i => i.name).slice(0, 5).join('、');
      return `<div class="cook-card">
        <div class="cc-head">
          <div class="cc-emoji" style="background:linear-gradient(135deg,${d.color[0]},${d.color[1]})">${esc(d.icon)}</div>
          <div class="cc-info">
            <div class="cc-name">${esc(d.name)}</div>
            <div class="cc-meta"><span>⏱ ${d.time} 分钟</span><span>🔥 ${d.difficulty}</span></div>
            <div class="cc-ing">🛒 ${esc(ingTxt)}…</div>
          </div>
          ${by ? `<div class="cc-by"><span>${esc(by.emoji || '🙂')}</span>${esc(by.name)}</div>` : ''}
        </div>
        <div class="cc-actions">
          <button data-act="detail" data-id="${d.id}">看食材</button>
          <button class="primary" data-act="cook" data-id="${d.id}">👨‍🍳 开始做</button>
        </div>
      </div>`;
    }).join('');
    $$('.cc-actions button', list).forEach(b => b.onclick = () => {
      if (b.dataset.act === 'cook') openCookMode(b.dataset.id);
      else showDish(b.dataset.id);
    });
  }

  /* ---------- 灶台模式 ---------- */
  let cmDish = null, cmStep = 0, timerSec = 0, timerId = null, timerRunning = false;
  function openCookMode(id) {
    cmDish = dishById(id); if (!cmDish) return;
    cmStep = 0;
    $('#cookmode').classList.add('open');
    $('#cmTitle').textContent = cmDish.name;
    renderCookStep();
  }
  function closeCookMode() { $('#cookmode').classList.remove('open'); stopTimer(); }
  function renderCookStep() {
    const steps = cmDish.steps;
    const s = steps[cmStep];
    $('#cmStepNum').textContent = cmStep + 1;
    $('#cmStepCount').textContent = (cmStep + 1) + ' / ' + steps.length;
    $('#cmProgress').style.width = ((cmStep + 1) / steps.length * 100) + '%';
    $('#cmStepText').textContent = s.text;
    $('#cmPrev').disabled = cmStep === 0;
    $('#cmNext').textContent = cmStep === steps.length - 1 ? '✓ 完成' : '下一步 →';
    const box = $('#cmTimerBox');
    if (s.timer && s.timer > 0) { box.style.display = 'flex'; timerSec = s.timer; stopTimer(); updateTimerDisplay(); }
    else { box.style.display = 'none'; stopTimer(); }
    if (cmStep === steps.length - 1 && cmDish.tip) showCmTip('💡 ' + cmDish.tip, 4000);
  }
  function updateTimerDisplay() {
    const m = String(Math.floor(timerSec / 60)).padStart(2, '0');
    const s = String(timerSec % 60).padStart(2, '0');
    $('#cmTimerVal').textContent = m + ':' + s;
    $('.cmt-ring').classList.toggle('running', timerRunning);
    $('#cmTimerToggle').textContent = timerRunning ? '暂停' : (timerSec < (cmDish.steps[cmStep].timer || 0) ? '继续' : '开始计时');
  }
  function stopTimer() { if (timerId) clearInterval(timerId); timerId = null; timerRunning = false; }
  function toggleTimer() {
    if (timerRunning) stopTimer();
    else {
      timerRunning = true;
      timerId = setInterval(() => {
        timerSec--;
        if (timerSec <= 0) { timerSec = 0; stopTimer(); showCmTip('⏰ 时间到！', 3000); if (navigator.vibrate) navigator.vibrate([200,100,200]); }
        updateTimerDisplay();
      }, 1000);
    }
    updateTimerDisplay();
  }
  function showCmTip(msg, ms) {
    const t = $('#cmTip'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), ms || 1800);
  }
  $('#cmBack').onclick = closeCookMode;
  $('#cmPrev').onclick = () => { if (cmStep > 0) { cmStep--; renderCookStep(); } };
  $('#cmNext').onclick = () => {
    if (cmStep < cmDish.steps.length - 1) { cmStep++; renderCookStep(); }
    else { closeCookMode(); toast('🎉 ' + cmDish.name + ' 完成，可以上桌啦！'); }
  };
  $('#cmTimerToggle').onclick = toggleTimer;
  $('#cmTimerReset').onclick = () => { stopTimer(); timerSec = cmDish.steps[cmStep].timer || 0; updateTimerDisplay(); };

  /* ---------- 计划页 ---------- */
  function renderPlan() {
    const todayIdx = (new Date().getDay() + 6) % 7;
    $('#weekList').innerHTML = WEEK.map((w, i) => {
      const ids = table.plan[i] || [];
      const dishes = ids.map(dishById).filter(Boolean);
      return `<div class="day-card">
        <div class="day-head">
          <div class="day-title ${i === todayIdx ? 'today' : ''}">${w}${i === todayIdx ? ' · 今天' : ''}</div>
          <button class="day-add" data-day="${i}">+ 加菜</button>
        </div>
        <div class="day-dishes">
          ${dishes.length ? dishes.map(d => `<span class="day-dish">${esc(d.icon)} ${esc(d.name)}<button class="dd-x" data-day="${i}" data-id="${d.id}">×</button></span>`).join('') : '<span class="day-empty">还没安排</span>'}
        </div>
      </div>`;
    }).join('');
    $$('.day-add').forEach(b => b.onclick = () => showPlanPicker(parseInt(b.dataset.day)));
    $$('.dd-x').forEach(b => b.onclick = () => {
      const day = b.dataset.day, id = b.dataset.id;
      act({ type: 'removePlan', day, dishId: id }, () => {
        table.plan[day] = (table.plan[day] || []).filter(x => x !== id);
      });
    });
  }
  function showPlanPicker(day) {
    openModal(`<h3>${WEEK[day]} 加菜</h3>
      <div class="m-sub">选一道菜加入这天的菜单，全家可见。共 ${DISHES.length} 道。</div>
      <div class="picker-search"><input id="planSearch" placeholder="搜菜名或食材…" autocomplete="off"></div>
      <div id="planPickList">${DISHES.map(d => `<div class="ing-row" style="cursor:pointer" data-pick="${d.id}"><span>${esc(d.icon)} ${esc(d.name)}</span><b>${d.time}分</b></div>`).join('')}</div>
    `);
    const bind = () => $$('[data-pick]').forEach(r => r.onclick = () => {
      const id = r.dataset.pick;
      act({ type: 'addPlan', day, dishId: id }, () => {
        if (!table.plan[day]) table.plan[day] = [];
        if (!table.plan[day].includes(id)) table.plan[day].push(id);
      });
      closeModal(); toast('已加入' + WEEK[day]);
    });
    bind();
    $('#planSearch').addEventListener('input', e => {
      const terms = e.target.value.trim().toLowerCase().split(/\s+/).filter(Boolean).map(canon).filter(Boolean);
      $$('[data-pick]').forEach(r => {
        const d = dishById(r.dataset.pick);
        const blob = searchBlob(d);
        r.style.display = (!terms.length || terms.every(t => blob.includes(t))) ? '' : 'none';
      });
    });
  }
  $('#btnClearPlan').onclick = () => {
    openModal(`<h3>清空一周菜单？</h3><div class="m-sub">将清除全家所有日期已安排的菜。</div>
      <div class="modal-actions"><button class="btn-ghost" id="plcNo">取消</button><button class="btn-primary" id="plcYes">清空</button></div>`);
    $('#plcNo').onclick = closeModal;
    $('#plcYes').onclick = () => { act({ type: 'clearPlan' }, () => { table.plan = {0:[],1:[],2:[],3:[],4:[],5:[],6:[]}; }); closeModal(); toast('已清空'); };
  };

  /* ---------- 我的页 ---------- */
  function renderMe() {
    const emoji = myEmoji(), name = myName();
    $('#myAvatar').textContent = emoji;
    $('#myName').textContent = name;
    $('#mySub').textContent = (myMember() && myMember().online) ? '在线 · 点我编辑昵称' : '点我编辑昵称';
    $('#favCount').textContent = myFavs().length + ' 道';
    $$('#spicySeg button').forEach(b => b.classList.toggle('active', parseInt(b.dataset.s) === mySpicy()));
    const hubDesc = $('#hubAddrDesc');
    if (hubDesc) hubDesc.textContent = hubBase ? hubBase : '未设置 · 当前单机模式';

    const onlineCount = table.members.filter(m => m.online).length;
    $('#onlineCount').textContent = onlineCount + ' 人在线';
    $('#memberList').innerHTML = table.members.map(m => `
      <div class="member-item ${m.id === me.deviceId ? 'me' : ''}">
        <div class="mi-avatar" style="background:${m.color || '#c1502e'}">${esc(m.emoji || '🙂')}</div>
        <div class="mi-info"><div class="mi-name">${esc(m.name)}${m.id === me.deviceId ? ' <span class="mi-tag">我</span>' : ''}</div>
          <div class="mi-status">${m.online ? '🟢 在线' : '⚪ 离线'}</div></div>
        <div class="mi-count">${table.order.filter(o => o.by === m.id).length} 道菜</div>
      </div>`).join('');

    $('#fridgeManage').innerHTML = table.fridge.map((f, i) => `
      <div class="fridge-item">
        <div class="fi-check ${f.have ? 'on' : ''}" data-fri="${i}">${f.have ? '✓' : ''}</div>
        <div class="fi-name">${esc(f.name)}</div>
        <button class="fi-del" data-fridel="${i}">×</button>
      </div>`).join('') || '<div style="font-size:11px;color:var(--ink-2);padding:8px 0">还没有常备食材</div>';
    $$('.fi-check').forEach(c => c.onclick = () => {
      const i = parseInt(c.dataset.fri);
      act({ type: 'toggleFridge', index: i }, () => { table.fridge[i].have = !table.fridge[i].have; });
    });
    $$('.fi-del').forEach(b => b.onclick = () => {
      const i = parseInt(b.dataset.fridel);
      act({ type: 'delFridge', index: i }, () => { table.fridge.splice(i, 1); });
      toast('已删除');
    });
  }
  $('#btnEditName').onclick = () => openEditName();
  $('#profileCard').onclick = e => { if (e.target.id !== 'btnEditName' && !e.target.closest('#btnEditName')) openEditName(); };
  function openEditName() {
    openModal(`
      <h3>编辑我的昵称</h3>
      <div class="m-sub">家人会在各自的手机上看到这个名字，也会显示在"谁点的菜"上。</div>
      <div class="form-field"><label>昵称</label><input id="edName" maxlength="12" value="${esc(myName())}" placeholder="给我起个名字"></div>
      <div class="form-field"><label>选个头像</label><div class="emoji-pick" id="emojiPick">${EMOJIS.map(e => `<button data-e="${e}" class="${e === myEmoji() ? 'sel' : ''}">${e}</button>`).join('')}</div></div>
      <div class="modal-actions"><button class="btn-ghost" id="edCancel">取消</button><button class="btn-primary" id="edSave">保存</button></div>
    `);
    let chosenEmoji = myEmoji();
    $$('#emojiPick button').forEach(b => b.onclick = () => {
      chosenEmoji = b.dataset.e;
      $$('#emojiPick button').forEach(x => x.classList.toggle('sel', x === b));
    });
    $('#edCancel').onclick = closeModal;
    $('#edSave').onclick = () => {
      const n = $('#edName').value.trim(); if (!n) { toast('请输入昵称'); return; }
      me.name = n; me.emoji = chosenEmoji;
      localStorage.setItem(DEVICE_KEY, JSON.stringify(me));
      if (online) api('/api/rename', { method: 'POST', body: JSON.stringify({ deviceId: me.deviceId, name: n, emoji: chosenEmoji }) })
        .then(t => { applyTable(t); renderCurrent(); }).catch(() => {});
      else { const m = myMember(); if (m) { m.name = n; m.emoji = chosenEmoji; } renderCurrent(); }
      closeModal(); toast('昵称已更新');
    };
  }
  $$('#spicySeg button').forEach(b => b.onclick = () => {
    const v = parseInt(b.dataset.s);
    act({ type: 'setSpicy', value: v }, () => { const m = myMember(); if (m) m.spicy = v; });
    toast('口味已更新');
  });
  $('#btnAddFridge').onclick = () => {
    openModal(`
      <h3>添加常备食材</h3>
      <div class="m-sub">家里常备的调料/食材，勾选后全家购物清单都会自动扣除。</div>
      <div class="form-field"><label>食材名称</label><input id="frName" placeholder="例如：蚝油"></div>
      <div class="modal-actions"><button class="btn-ghost" id="frCancel">取消</button><button class="btn-primary" id="frSave">添加</button></div>
    `);
    $('#frCancel').onclick = closeModal;
    $('#frSave').onclick = () => {
      const n = $('#frName').value.trim(); if (!n) { toast('请输入名称'); return; }
      act({ type: 'addFridge', name: n }, () => { table.fridge.push({ name: n, have: true }); });
      closeModal(); toast('已添加');
    };
  };
  $('#btnHubSetting').onclick = () => {
    openModal(`
      <h3>设置家庭同步中枢</h3>
      <div class="m-sub">在一台常开的电脑上运行同步服务后，把它的地址填到这里。全家手机填同一个地址，就能实时共享点菜。留空则单机使用。</div>
      <div class="form-field"><label>中枢地址（含 http:// 和端口）</label><input id="hubUrl" value="${esc(hubBase)}" placeholder="http://192.168.1.10:8081" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <div class="m-sub" style="margin-top:2px">小提示：电脑和手机要连同一个 WiFi；地址里的 IP 是电脑的局域网 IP，不是 127.0.0.1。</div>
      <div class="modal-actions"><button class="btn-ghost" id="hubTest">测试连接</button><button class="btn-ghost" id="hubCancel">取消</button><button class="btn-primary" id="hubSave">保存并重连</button></div>
    `);
    $('#hubCancel').onclick = closeModal;
    const readUrl = () => $('#hubUrl').value.trim().replace(/\/+$/, '');
    $('#hubTest').onclick = () => {
      const u = readUrl();
      if (!u) { toast('请先填写地址'); return; }
      toast('正在测试…');
      fetch(u.replace(/\/$/, '') + '/api/health').then(r => r.ok ? r.json() : Promise.reject())
        .then(() => toast('✅ 连接成功')).catch(() => toast('❌ 连接失败，请检查地址与 WiFi'));
    };
    $('#hubSave').onclick = () => {
      hubBase = readUrl();
      try { localStorage.setItem(HUB_KEY, hubBase); } catch (e) {}
      closeModal();
      renderMe();
      reconnect();
      toast(hubBase ? '正在连接中枢…' : '已切换为单机模式');
    };
  };
  $('#btnReset').onclick = () => {
    openModal(`<h3>清空全家今日数据？</h3><div class="m-sub">将清除全家点菜、清单、一周菜单。不可恢复。</div>
      <label class="check-line"><input type="checkbox" id="rsMembers"> 同时移除所有成员（换人/重组家庭时用）</label>
      <div class="modal-actions"><button class="btn-ghost" id="rsNo">取消</button><button class="btn-primary" id="rsYes" style="background:#c1502e">确认清空</button></div>`);
    $('#rsNo').onclick = closeModal;
    $('#rsYes').onclick = () => {
      const clearMembers = $('#rsMembers').checked;
      act({ type: 'reset', clearMembers }, () => {
        table.order = []; table.bought = {}; table.plan = {0:[],1:[],2:[],3:[],4:[],5:[],6:[]}; table.history = {};
        if (clearMembers) table.members = [];
      });
      closeModal(); toast('已清空今日数据' + (clearMembers ? '与成员' : ''));
    };
  };

  /* ---------- 状态栏时间 ---------- */
  function tick() { const d = new Date(); $('#sbTime').textContent = String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); }
  tick(); setInterval(tick, 10000);

  /* ---------- 启动 ---------- */
  renderMenu();
  initSync();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
