'use strict';
const { Capacitor } = require('@capacitor/core');
const { native } = require('./native');
const providers = require('../../src/main/providers');
const searchClient = require('../../src/main/search');
const images = require('./images');
const pdfjs = require('pdfjs-dist/legacy/build/pdf.mjs');
const mammoth = require('mammoth/mammoth.browser');
pdfjs.GlobalWorkerOptions.workerSrc = 'js/pdf.worker.min.mjs';

let db = { config: {}, sessions: [] }, imagesDir = '';
const listeners = new Set();
const active = new Map();
let checkpointAt = 0;
function checkpoint() {
  if (!window.MM || !MM.state || !MM.save) return;
  return MM.save({ immediate: true });
}
function generating() {
  return active.size || (window.MM && MM.state && MM.chat && MM.state.sessions.some(s => MM.chat.isStreamingSession(s.id)));
}
function emit(event) {
  for (const fn of listeners) fn(event);
  if (event.type === 'all-done' || Date.now() - checkpointAt > 1000) {
    checkpointAt = Date.now();
    Promise.resolve(checkpoint()).then(() => {
      if (event.type === 'all-done' && !generating()) return native.endGeneration();
    }).catch(() => {});
  }
}
function resolveModel(m) {
  const pid = m.providerId || String(m.id || '').split('::')[0];
  const p = (db.config.providers || []).find(p => p && p.id === pid);
  if (!p) throw new Error('服务商未保存，请先在设置中保存连接信息');
  return { ...m, baseUrl: p.baseUrl || '', apiFormat: p.apiFormat || 'openai',
    fullUrl: !!p.fullUrl, provider: p.provider || p.id,
    apiKey: '__jury_secret:' + p.id + '__' };
}
function searchConfig(override) {
  const cfg = { ...(db.config.search || {}), ...(override || {}) };
  if (cfg.provider === 'tavily' || cfg.provider === 'bocha') cfg.apiKey = '__jury_secret:search__';
  return cfg;
}
async function run(payload, synthesize) {
  const id = payload.requestId;
  if (!id || active.has(id)) throw new Error('无效或重复的请求编号');
  const controller = new AbortController();
  active.set(id, controller);
  try {
    if (await checkpoint() === false) throw new Error('保存失败，请恢复存储空间后重试，尚未向模型发起请求');
    await native.beginGeneration();
    if (controller.signal.aborted) throw new Error('已停止');
    const targets = synthesize ? [{ model: payload.model, messages: payload.messages }] : payload.targets || [];
    await images.prepare(native, targets.flatMap(t => t.messages || []));
    if (controller.signal.aborted) throw new Error('已停止');
    // Start asynchronously so the renderer has returned from api.send before any events.
    Promise.resolve().then(async () => {
      try {
        await Promise.allSettled(targets.map(async target => {
          const modelId = synthesize ? '__merge__' : target.model.id;
          const event = ev => emit({ requestId: id, modelId, ...ev });
          event({ type: 'start' });
          const began = Date.now();
          try {
            const result = await providers.streamChat(resolveModel(target.model), target.messages, {
              searchOn: target.searchOn == null ? !!payload.searchOn : !!target.searchOn,
              signal: controller.signal, onEvent: event
            });
            event({ type: 'done', ms: Date.now() - began, chars: result.content.length,
              usage: result.usage, finish: result.finish || undefined });
          } catch (err) {
            event({ type: 'error', message: err.message || String(err), usage: err.usage || null, ms: Date.now() - began });
          }
        }));
      } finally {
        active.delete(id);
        emit({ requestId: id, modelId: null, type: 'all-done' });
      }
    });
    return true;
  } catch (err) { active.delete(id); throw err; }
}
function decode64(base64) { return Uint8Array.from(atob(base64), c => c.charCodeAt(0)); }
async function extractDoc(payload) {
  const ext = String(payload.name || '').split('.').pop().toLowerCase();
  const bytes = decode64(payload.base64 || '');
  if (bytes.length > 20 * 1024 * 1024) throw new Error('文件超过 20MB，无法作为附件');
  if (ext === 'pdf') {
    const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true }).promise;
    const pages = [];
    try {
      for (let i = 1; i <= Math.min(doc.numPages, 200); i++) {
        const page = await doc.getPage(i);
        const text = await page.getTextContent();
        pages.push(text.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join(''));
        page.cleanup();
        if (pages.join('').length > 100000) break;
      }
      const text = pages.join('\n\n');
      if (!text.trim()) throw new Error('PDF 中没有可提取的文字；扫描件请使用图片识别');
      return { text };
    } finally { await doc.destroy(); }
  }
  if (ext === 'docx') return { text: (await mammoth.extractRawText({ arrayBuffer: bytes.buffer })).value };
  return native.extractOffice(payload);
}
async function readPicked(p, document) {
  const file = await native.readPicked(p);
  if (document) return extractDoc({ name: p.name || file.name, base64: file.base64 });
  const bytes = decode64(file.base64);
  let text;
  if (bytes[0] === 255 && bytes[1] === 254) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 254 && bytes[1] === 255) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (err) { text = new TextDecoder('gbk').decode(bytes); }
  }
  return { text };
}
async function getCatalog(force) {
  let cached = null;
  try { cached = (await native.readCatalog()).catalog; } catch (err) { /* first run */ }
  if (!force && cached && cached.byProvider && Date.now() - cached.fetchedAt < 7 * 86400000) return cached;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch('https://models.dev/api.json', { signal: controller.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const byId = {}, byProvider = {};
    for (const [pid, provider] of Object.entries(json)) {
      const bucket = byProvider[pid.toLowerCase()] = {};
      for (const [mid, model] of Object.entries(provider.models || {})) {
        const info = { ctx: model.limit && model.limit.context || null, out: model.limit && model.limit.output || null,
          mm: !!(model.modalities && model.modalities.input && model.modalities.input.includes('image')),
          cost: model.cost ? { in: model.cost.input || 0, out: model.cost.output || 0, cache: model.cost.cache_read ?? null } : null };
        const key = mid.toLowerCase();
        byId[key] = info; bucket[key] = info;
        if (key.includes('/')) { byId[key.split('/').pop()] = info; bucket[key.split('/').pop()] = info; }
      }
    }
    const catalog = { byId, byProvider, fetchedAt: Date.now() };
    await native.writeCatalog({ catalog });
    return catalog;
  } catch (err) { return cached; }
  finally { clearTimeout(timeout); }
}

async function migrateLegacy(data) {
  if (data.config && Array.isArray(data.config.models) && !(data.config.providers || []).length) {
    const saved = await native.saveAll({ config: MM.normalizeConfig(data.config), sessions: data.sessions });
    data.config = saved.config;
  }
  return data;
}
window.api = {
  isMobile: true,
  async getAll() {
    const data = await migrateLegacy(await native.getAll());
    db = data;
    imagesDir = data.imagesDir;
    return data;
  },
  async saveAll(data) {
    const saved = await native.saveAll(data);
    db = { ...db, config: saved.config, sessions: data.sessions || db.sessions };
    return true;
  },
  send: payload => run(payload, false),
  synthesize: payload => run(payload, true),
  async stop(id) { const c = active.get(id); if (c) c.abort(); return true; },
  listModels: model => providers.listModels(resolveModel(model)),
  testModel: model => providers.chatOnce(resolveModel(model)),
  getCatalog,
  appVersion: async () => '1.5.8-android.1',
  checkUpdate: async () => { throw new Error('安卓版为本地测试版，暂未发布在线更新'); },
  async search(query, count, id) {
    const controller = new AbortController();
    if (id) active.set(id, controller);
    try { await native.beginGeneration(); return await searchClient.webSearch(searchConfig(), query, count, { signal: controller.signal }); }
    finally { if (id) active.delete(id); }
  },
  testSearch: cfg => searchClient.webSearch(searchConfig(cfg), '今日科技新闻', 3, { bypassCache: true }),
  async setSecret(id, key) {
    const result = await native.setSecret({ id, key });
    db.config = result.config;
    return true;
  },
  async clearSecret(id) { return this.setSecret(id, ''); },
  exportData: () => native.exportData().then(r => r.path || null),
  exportText: p => native.exportText(p).then(r => r.path || null),
  async importData() {
    const data = await migrateLegacy(await native.importData());
    if (data.canceled) return null;
    db = { ...db, ...data };
    return data;
  },
  saveImage: p => native.saveImage(p),
  extractDoc,
  pickFiles: () => native.pickFiles(),
  readTextPath: p => readPicked(p, false),
  extractDocPath: p => readPicked(p, true),
  imageUrl: (id, ext) => /^[a-f0-9]{6,32}$/.test(String(id)) && /^(png|jpg|jpeg|webp|bmp)$/.test(String(ext))
    ? Capacitor.convertFileSrc(imagesDir + '/' + id + '.' + ext) : '',
  copyText: text => native.copyText({ text }),
  onEvent: cb => { listeners.add(cb); return () => listeners.delete(cb); }
};

// A foreground service and native HTTP survive screen-off; the shared renderer
// continues the synthesis/review pipeline while visible rendering is throttled.
setInterval(() => {
  if (!generating()) native.endGeneration().catch(() => {});
  else checkpoint();
}, 1500);
native.addListener('lifecycle', event => {
  checkpoint();
  if (event.active && window.MM && MM.chat) MM.chat.renderAll();
});
native.addListener('stopGeneration', () => {
  for (const controller of active.values()) controller.abort();
  if (window.MM && MM.chat) MM.chat.stopAll();
});

window.open = url => { native.openExternal({ url: String(url) }).catch(() => {}); return null; };
document.addEventListener('click', event => {
  const link = event.target.closest && event.target.closest('a[href]');
  if (link && /^https?:/i.test(link.getAttribute('href'))) {
    event.preventDefault();
    native.openExternal({ url: link.href }).catch(() => {});
  }
});
document.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('mobile');
  const side = document.getElementById('sidebar');
  const toggle = document.createElement('button');
  toggle.id = 'mobile-menu'; toggle.className = 'btn-ghost';
  toggle.textContent = '会话'; toggle.setAttribute('aria-label', '打开会话列表');
  toggle.setAttribute('aria-expanded', 'false');
  document.getElementById('topbar').prepend(toggle);
  const topbar = document.getElementById('topbar');
  const actions = topbar.querySelector('.topbar-actions');
  for (const id of ['btn-export-session', 'btn-session-prompt']) actions.insertBefore(document.getElementById(id), actions.firstChild);
  document.getElementById('input').placeholder = '输入消息…';
  const shade = document.createElement('button');
  shade.id = 'mobile-shade'; shade.setAttribute('aria-label', '关闭会话列表');
  document.body.appendChild(shade);
  function setOpen(open) {
    document.documentElement.classList.toggle('sidebar-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    side.setAttribute('aria-hidden', String(!open && window.innerWidth < 800));
    side.inert = !open && window.innerWidth < 800;
  }
  setOpen(false);
  toggle.addEventListener('click', () => setOpen(!document.documentElement.classList.contains('sidebar-open')));
  shade.addEventListener('click', () => setOpen(false));
  side.addEventListener('click', event => {
    if (event.target.closest('.session-item, #btn-new-chat, #btn-settings')) setOpen(false);
  });
  window.addEventListener('resize', () => setOpen(document.documentElement.classList.contains('sidebar-open')));
  function viewport() {
    document.documentElement.style.setProperty('--mobile-height', (window.visualViewport ? visualViewport.height : innerHeight) + 'px');
  }
  if (window.visualViewport) visualViewport.addEventListener('resize', viewport);
  window.addEventListener('resize', viewport); viewport();
  native.addListener('back', () => {
    if (document.documentElement.classList.contains('sidebar-open')) { setOpen(false); return; }
    for (const [overlay, close] of [['attach-view', 'av-close'], ['confirm-overlay', null], ['settings-overlay', 'btn-settings-x']]) {
      const el = document.getElementById(overlay);
      if (el && !el.classList.contains('hidden')) {
        const button = close ? document.getElementById(close) : el.querySelector('.cf-cancel');
        if (button) button.click();
        return;
      }
    }
    checkpoint();
    native.moveToBackground();
  });
});
