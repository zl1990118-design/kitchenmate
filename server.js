/* =========================================================
   掌勺 KitchenMate 2.0 — 家庭同步中枢（零依赖 Node 服务）
   - 静态托管 App 本身
   - REST API：成员加入/改名、状态增量拉取、操作同步
   - 数据落盘 data.json，rev 版本号增量同步
   启动：node server.js  （可用 PORT 环境变量指定端口，默认 8081）
   ========================================================= */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT, 10) || 8081;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'data.json');
const ONLINE_MS = 20000;      // 20 秒内有活动算在线
const MEMBER_TTL_MS = 10 * 60 * 1000; // 成员离线超过 10 分钟自动移除（避免无痕/换设备累积）

/* ---------- 数据表（服务端唯一真相） ---------- */
function defaultTable() {
  return {
    rev: 1,
    members: {},   // deviceId -> {id,name,emoji,color,lastSeen,favs:[],spicy:1}
    order: [],     // [{id, qty, by, at}]
    bought: {},    // {nameKey:true}
    fridge: [
      { name: '盐', have: true }, { name: '生抽', have: true }, { name: '食用油', have: true },
      { name: '白糖', have: true }, { name: '姜', have: true }, { name: '大蒜', have: true }
    ],
    plan: { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] },
    history: {}
  };
}
let table;
try {
  table = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const d = defaultTable();
  // 兼容旧数据补齐字段
  ['members','order','bought','fridge','plan','history'].forEach(k => { if (table[k] == null) table[k] = d[k]; });
  if (!table.rev) table.rev = 1;
} catch (e) {
  table = defaultTable();
}
let writeTimer = null;
function persist() {
  // 合并写，降低磁盘 IO
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(table, null, 2)); } catch (e) { console.error('写盘失败', e.message); }
  }, 120);
}
function bump() { table.rev++; persist(); }

/* ---------- HTTP 工具 ---------- */
const MIME = {
  '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8',
  '.png':'image/png', '.jpg':'image/jpeg', '.ico':'image/x-icon', '.svg':'image/svg+xml',
  '.webmanifest':'application/manifest+json'
};
function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'Pragma': 'no-cache',
    'Expires': '0'
  });
  res.end(body);
}
function sendJson(res, code, obj) { send(res, code, JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function safeFile(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  const full = path.normalize(path.join(ROOT, p));
  if (!full.startsWith(ROOT)) return null; // 防目录穿越
  return full;
}
function publicState() {
  const now = Date.now();
  // 清理长期离线成员（保留最近活跃的一批）
  let cleaned = false;
  Object.keys(table.members).forEach(id => {
    if (now - (table.members[id].lastSeen || 0) > MEMBER_TTL_MS) { delete table.members[id]; cleaned = true; }
  });
  if (cleaned) persist();
  const members = Object.values(table.members).map(m => ({
    id: m.id, name: m.name, emoji: m.emoji, color: m.color,
    online: (now - (m.lastSeen || 0)) < ONLINE_MS,
    favs: m.favs || [], spicy: m.spicy == null ? 1 : m.spicy
  })).sort((a, b) => a.id.localeCompare(b.id));
  return { rev: table.rev, members, order: table.order, bought: table.bought,
    fridge: table.fridge, plan: table.plan, history: table.history };
}

/* ---------- API 操作 ---------- */
function getMember(id) {
  if (!table.members[id]) {
    table.members[id] = { id, name: '家人' + Math.floor(Math.random()*90+10), emoji: '🍽️',
      color: '#c1502e', lastSeen: 0, favs: [], spicy: 1 };
  }
  return table.members[id];
}
function handleAct(a, memberId) {
  const m = getMember(memberId);
  m.lastSeen = Date.now();
  let changed = true;
  switch (a.type) {
    case 'addOrder':
      if (!table.order.some(o => o.id === a.dishId)) {
        table.order.push({ id: a.dishId, qty: 1, by: memberId, at: Date.now() });
        table.history[a.dishId] = (table.history[a.dishId] || 0) + 1;
      }
      break;
    case 'removeOrder':
      table.order = table.order.filter(o => o.id !== a.dishId);
      break;
    case 'clearOrder':
      table.order = [];
      break;
    case 'toggleBought':
      if (table.bought[a.name]) delete table.bought[a.name]; else table.bought[a.name] = true;
      break;
    case 'clearBought':
      table.bought = {};
      break;
    case 'toggleFridge':
      if (table.fridge[a.index]) table.fridge[a.index].have = !table.fridge[a.index].have;
      break;
    case 'addFridge':
      if (a.name && !table.fridge.some(f => f.name === a.name)) table.fridge.push({ name: a.name, have: true });
      break;
    case 'delFridge':
      table.fridge.splice(a.index, 1);
      break;
    case 'addPlan':
      if (!table.plan[a.day]) table.plan[a.day] = [];
      if (!table.plan[a.day].includes(a.dishId)) table.plan[a.day].push(a.dishId);
      break;
    case 'removePlan':
      table.plan[a.day] = (table.plan[a.day] || []).filter(x => x !== a.dishId);
      break;
    case 'clearPlan':
      table.plan = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
      break;
    case 'toggleFav': {
      const f = m.favs || (m.favs = []);
      const i = f.indexOf(a.dishId);
      if (i >= 0) f.splice(i, 1); else f.push(a.dishId);
      break;
    }
    case 'setSpicy':
      m.spicy = a.value;
      break;
    case 'rename':
      if (a.name) m.name = String(a.name).slice(0, 12);
      if (a.emoji) m.emoji = a.emoji;
      break;
    case 'reset':
      // 重置共享桌；clearMembers=true 时一并清空成员
      table.order = []; table.bought = {}; table.plan = { 0:[],1:[],2:[],3:[],4:[],5:[],6:[] };
      table.history = {};
      if (a.clearMembers) table.members = {};
      break;
    default:
      changed = false;
  }
  if (changed) bump(); else persist();
  return publicState();
}

/* ---------- 路由 ---------- */
const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, '');
  const url = req.url;

  try {
    if (url.startsWith('/api/health')) {
      return sendJson(res, 200, { ok: true, rev: table.rev, members: Object.keys(table.members).length });
    }

    if (url.startsWith('/api/join') && req.method === 'POST') {
      const b = await readBody(req);
      const id = b.deviceId;
      if (!id) return sendJson(res, 400, { error: '缺少 deviceId' });
      const m = getMember(id);
      m.lastSeen = Date.now();
      if (b.name) m.name = String(b.name).slice(0, 12);
      if (b.emoji) m.emoji = b.emoji;
      if (b.color) m.color = b.color;
      bump();
      return sendJson(res, 200, publicState());
    }

    if (url.startsWith('/api/rename') && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.deviceId) return sendJson(res, 400, { error: '缺少 deviceId' });
      getMember(b.deviceId).lastSeen = Date.now();
      return sendJson(res, 200, handleAct({ type: 'rename', name: b.name, emoji: b.emoji }, b.deviceId));
    }

    if (url.startsWith('/api/state') && req.method === 'GET') {
      const u = new URL(url, 'http://x');
      const mid = u.searchParams.get('mid');
      if (mid && table.members[mid]) table.members[mid].lastSeen = Date.now();
      // 数据量极小，始终全量返回，避免版本号竞态导致漏同步
      return sendJson(res, 200, Object.assign({ changed: true }, publicState()));
    }

    if (url.startsWith('/api/act') && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.deviceId) return sendJson(res, 400, { error: '缺少 deviceId' });
      return sendJson(res, 200, handleAct(b, b.deviceId));
    }

    // 静态文件
    const file = safeFile(url);
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return send(res, 404, 'Not Found', 'text/plain; charset=utf-8');
    }
    const ext = path.extname(file).toLowerCase();
    send(res, 200, fs.readFileSync(file), MIME[ext] || 'application/octet-stream');
  } catch (e) {
    console.error('请求处理异常', e);
    sendJson(res, 500, { error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`掌勺同步中枢已启动: http://localhost:${PORT}`);
  console.log(`数据文件: ${DATA_FILE}`);
});
