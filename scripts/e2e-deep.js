'use strict';
// 深度模拟使用测试：真实 main.js + 真实渲染层 + 本地 mock 服务。
// 覆盖：连点/快速操作、异常输入、流异常（断流/垃圾行/CRLF/超大 delta/无用量）、
//       综合中停止/切会话、交叉审查（互审+仲裁全流程/单回答回退）、
//       设置边界（删除当前服务商/空名/HTML 名/特殊模型 ID/全不选/空 ID）、
//       导入容错（畸形 JSON 系列）、流式中导入/清空、猴子随机点击、控制台零错误。
const { app, BrowserWindow, dialog, shell } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'mmc-deep-'));
app.setPath('userData', DATA);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rows = [];
async function run(name, fn) {
  try {
    const detail = await fn();
    rows.push({ name, pass: true, detail: detail === undefined ? '' : String(detail) });
    console.log('PASS | ' + name + ' | ' + (detail === undefined ? '' : detail));
  } catch (e) {
    rows.push({ name, pass: false, detail: e && e.message });
    console.log('FAIL | ' + name + ' | ' + (e && e.message));
  }
}
function assert(c, m) { if (!c) throw new Error(m); }

const requests = [];
const counters = {};
let behavior = null; // { type: 'close' | 'garbage' | 'crlf' | 'huge' | 'nousage' }
const server = http.createServer(async (req, res) => {
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', async () => {
    if (req.url.indexOf('/vslow/models') >= 0) {
      await sleep(500); // 「获取模型列表」按钮反馈回归：需要一个可观察的窗口期
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'sm1' }, { id: 'sm2' }] }));
      return;
    }
    if (req.url.indexOf('/models') >= 0) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }));
      return;
    }
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch (e) { /* ignore */ }
    requests.push({ url: req.url, body, headers: req.headers });
    const model = String(body.model || '');
    const n = counters[model] = (counters[model] || 0) + 1;
    if (model === 'err') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid key' } }));
      return;
    }
    if (model === 'json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '非流式完整回答' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }));
      return;
    }
    const slow = model === 'slow';
    const med = model === 'med';
    const text = slow ? '慢速输出'.repeat(80) : (med ? 'med流'.repeat(30) : ('回答-' + model + '-' + n));
    const delay = slow ? 60 : (med ? 30 : 5);
    const eol = behavior && behavior.type === 'crlf' ? '\r\n' : '\n';
    const send_ = obj => res.write('data: ' + JSON.stringify(obj) + eol + eol);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (behavior && behavior.type === 'garbage') {
      res.write('data: {oops' + eol + eol + 'data: [not json' + eol + eol);
    }
    if (behavior && behavior.type === 'huge') {
      send_({ choices: [{ delta: { content: '巨'.repeat(250000) } }] });
      res.end('data: [DONE]' + eol + eol);
      return;
    }
    let i = 0, sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed) { clearInterval(timer); return; }
      if (behavior && behavior.type === 'close' && sent >= 3) { clearInterval(timer); res.destroy(); return; }
      if (i < text.length) { send_({ choices: [{ delta: { content: text[i++] } }] }); sent++; return; }
      clearInterval(timer);
      if (!(behavior && behavior.type === 'nousage')) send_({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } });
      res.end('data: [DONE]' + eol + eol);
    }, delay);
    res.on('close', () => clearInterval(timer));
  });
});

let nextOpen = '';
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [nextOpen] });
dialog.showSaveDialog = async () => ({ canceled: true, filePath: '' });
shell.openExternal = async () => {};

function baseConfig(port) {
  return {
    providers: [{
      id: 'p1', name: '本地', provider: 'custom', apiFormat: 'openai',
      baseUrl: 'http://127.0.0.1:' + port + '/v1', apiKey: 'k1', fullUrl: false, preset: false,
      models: [
        { modelId: 'm1', name: '模型一', enabled: true, contextTokens: 100000, maxTokens: 4096 },
        { modelId: 'm2', name: '模型二', enabled: true, contextTokens: 100000, maxTokens: 4096 },
        { modelId: 'slow', name: '慢速', enabled: true, contextTokens: 100000, maxTokens: 4096 },
        { modelId: 'med', name: '中速', enabled: true, contextTokens: 100000, maxTokens: 4096 },
        { modelId: 'fast', name: '快速', enabled: true, contextTokens: 100000, maxTokens: 4096 },
        { modelId: 'err', name: '错误', enabled: true, contextTokens: 100000, maxTokens: 4096 },
        { modelId: 'json', name: '非流式', enabled: true, contextTokens: 100000, maxTokens: 4096 }
      ]
    }],
    search: { provider: 'none' },
    synthesis: { synthSource: 'frontend', autoMerge: false },
    systemPrompt: ''
  };
}

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  fs.writeFileSync(path.join(DATA, 'store.json'), JSON.stringify({
    config: baseConfig(port),
    sessions: [{ id: 's0', title: '新会话', createdAt: 1, updatedAt: 1, pinned: false, messages: [] }]
  }, null, 1), 'utf8');
  require(path.join(ROOT, 'src', 'main', 'main.js'));
  // 分文件布局读盘：组装旧形态 { config, sessions }（顺序按 sessions/index.json）
  function readDisk(DATA) {
    const out = { config: null, sessions: [] };
    try { out.config = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8')).config; } catch (e) { /* ignore */ }
    const sdir = path.join(DATA, 'sessions');
    const byId = {};
    try {
      for (const f of fs.readdirSync(sdir)) {
        if (!f.endsWith('.json') || f === 'index.json' || f.indexOf('.corrupt-') >= 0) continue;
        try { const s = JSON.parse(fs.readFileSync(path.join(sdir, f), 'utf8')); if (s && s.id) byId[s.id] = s; } catch (e) { /* 隔离文件 */ }
      }
    } catch (e) { /* 无 sessions 目录 */ }
    let order = null;
    try { order = JSON.parse(fs.readFileSync(path.join(sdir, 'index.json'), 'utf8')).order; } catch (e) { /* 无 index */ }
    for (const id of (Array.isArray(order) ? order : Object.keys(byId))) {
      if (byId[id]) out.sessions.push(byId[id]);
    }
    return out;
  }
  function corruptFiles(DATA) {
    const out = [];
    for (const d of [DATA, path.join(DATA, 'sessions')]) {
      try { for (const f of fs.readdirSync(d)) if (f.indexOf('.corrupt-') >= 0) out.push(path.join(d, f)); } catch (e) { /* 目录缺失 */ }
    }
    return out;
  }


  app.whenReady().then(async () => {
    await sleep(1600);
    const w = BrowserWindow.getAllWindows()[0];
    if (!w) { console.log('FAIL | 窗口未创建'); app.exit(1); return; }
    // 窗口被遮挡/隐藏时 Electron 会节流 RAF，流式绘制（RAF 批处理）随之停摆：
    // 「流式中导入/清空」断言的是流中已渲染文本，是全套件唯一依赖它的两块——
    // 曾随机挂掉（请求在发、卡片在、正文 6 秒零字符）。测试环境关掉节流拿到真实帧
    try { w.setBackgroundThrottling(false); } catch (e) { /* 老版本无此 API 时按原样跑 */ }
    const js = code => w.webContents.executeJavaScript(code, true);

    const consoleErrors = [];
    let procGone = null;
    w.webContents.on('console-message', d => {
      const msg = (d && d.message) || '';
      if ((d && (d.level === 'error' || d.level === 3)) || /Uncaught/i.test(msg)) consoleErrors.push(msg);
    });
    w.webContents.on('render-process-gone', (e, d) => { procGone = d; });

    async function waitFor(expr, timeout) {
      const t0 = Date.now();
      while (Date.now() - t0 < (timeout || 8000)) {
        if (await js(expr)) return true;
        await sleep(100);
      }
      return false;
    }
    async function newSession() { await js("document.querySelector('#btn-new-chat').click()"); await sleep(150); }
    async function setChips(ids) {
      await js(`(function(){ var want=${JSON.stringify(ids)};
        document.querySelectorAll('#model-chips .chip').forEach(function(c){ c.classList.toggle('on', want.indexOf(c.getAttribute('data-model-id'))>=0); }); })()`);
    }
    async function sendText(text) {
      await js(`(function(){ var i=document.querySelector('#input'); i.value=${JSON.stringify(text)};
        i.dispatchEvent(new Event('input',{bubbles:true}));
        document.querySelector('#btn-send').click(); })()`);
    }
    const doneExpr = "document.querySelectorAll('.answer-card').length > 0 && !document.querySelector('#btn-send').classList.contains('stop')";
    async function waitDone(t) { return waitFor(doneExpr, t || 10000); }
    async function clickTool(label) {
      return js(`(function(){ var b=[].slice.call(document.querySelectorAll('.round-tools button')).filter(function(x){return x.textContent.indexOf(${JSON.stringify(label)})>=0;})[0]; if(b) b.click(); return !!b; })()`);
    }
    async function setSynth(id) {
      await js(`(function(){
        MM.settings.open();
        document.querySelector('.settings-nav[data-pane="synth"]').click();
        var s=document.querySelector('#y-source');
        s.value=${JSON.stringify(id)};
        [].slice.call(document.querySelectorAll('#pane-synth button')).filter(function(b){return b.textContent==='保存';})[0].click();
        MM.settings.close();
      })()`);
      await sleep(300);
    }
    function lastReq(pred) {
      for (let i = requests.length - 1; i >= 0; i--) if (!pred || pred(requests[i])) return requests[i];
      return null;
    }
    async function noFatal() {
      return js("(!document.getElementById('fatal-error') && typeof MM === 'object' && !!MM.state)");
    }
    async function renameActiveDeep(title) {
      await js(`(function(){
        var it=document.querySelector('#session-list .session-item.active');
        if(!it) return;
        var b=[].slice.call(it.querySelectorAll('.s-actions button')).filter(function(x){return x.textContent==='改名';})[0];
        if(!b) return;
        b.click();
        var inp=document.querySelector('#session-list input');
        if(!inp) return;
        inp.value=${JSON.stringify(title)};
        inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      })()`);
      await sleep(250);
    }
    async function switchToDeep(title) {
      await js(`(function(){ var it=[].slice.call(document.querySelectorAll('#session-list .session-item')).filter(function(x){ var t=x.querySelector('.s-title'); return t && t.textContent===${JSON.stringify(title)}; })[0]; if(it) it.click(); })()`);
      await sleep(200);
    }

    // ================= A. 连点 / 快速操作 =================
    await run('双击发送 = 发送后立即停止（发送/停止切换语义）', async () => {
      await newSession();
      await setChips(['p1::m1']);
      requests.length = 0;
      await sendText('双击测试');
      await js("document.querySelector('#btn-send').click()"); // 第二击 = 停止
      assert(await waitFor("!document.querySelector('#btn-send').classList.contains('stop')", 6000), '停止未复位');
      assert(requests.length <= 1, '请求数=' + requests.length);
      const st = await js("document.querySelector('.ac-status').textContent");
      assert(/已停止/.test(st), 'status=' + st);
      return JSON.stringify({ reqs: requests.length, status: st });
    });

    await run('双击重新生成只重试一次', async () => {
      await newSession();
      await setChips(['p1::m1']);
      await sendText('双击重试');
      assert(await waitDone(), '首轮未完成');
      requests.length = 0;
      await js(`(function(){ var b=[].slice.call(document.querySelectorAll('.round-tools button')).filter(function(x){return /重新生成/.test(x.textContent);})[0]; b.click(); b.click(); })()`);
      assert(await waitDone(), '重试未完成');
      assert(requests.length === 1, '请求数=' + requests.length);
      return 'reqs=1';
    });

    await run('双击综合回答只生成一份', async () => {
      await newSession();
      await setChips(['p1::m1']);
      await sendText('双击综合');
      assert(await waitDone(), '未完成');
      await js(`(function(){ var b=[].slice.call(document.querySelectorAll('.round-tools button')).filter(function(x){return x.textContent.indexOf('综合回答')>=0;})[0]; b.click(); b.click(); })()`);
      assert(await waitFor("document.querySelector('.merge-card') && /已合并/.test(document.querySelector('.merge-card .ac-status').textContent)", 6000), '综合未完成');
      const n = await js("document.querySelectorAll('.merge-card').length");
      assert(n === 1, '综合卡片=' + n);
      return 'cards=1';
    });

    await run('快速开关设置页 10 次', async () => {
      for (let i = 0; i < 10; i++) {
        await js("document.querySelector('#btn-settings').click()");
        await js("document.querySelector('#btn-settings-close').click()");
      }
      await sleep(300);
      assert(await js("!document.querySelector('#settings-overlay').classList.contains('hidden') === false"), '设置页未关闭');
      assert(await noFatal(), '出现错误遮罩');
      return 'ok';
    });

    await run('快速切换会话 20 次', async () => {
      await newSession(); await newSession();
      for (let i = 0; i < 20; i++) {
        await js(`(function(){ var it=[].slice.call(document.querySelectorAll('#session-list .session-item')); it[${i % 3}].click(); })()`);
      }
      await sleep(200);
      const t = await js(`({ cur: !!MM.sessions.current(), n: MM.state.sessions.length, fatal: !!document.getElementById('fatal-error') })`);
      assert(t.cur && t.n >= 3 && !t.fatal, JSON.stringify(t));
      return JSON.stringify(t);
    });

    await run('快速切换主题 10 次', async () => {
      for (let i = 0; i < 10; i++) await js("document.querySelector('#btn-theme').click()");
      const t = await js(`({ theme: document.documentElement.getAttribute('data-theme'), ls: localStorage.getItem('mmc-theme') })`);
      assert((t.theme === 'dark' || t.theme === 'light') && t.ls === t.theme, JSON.stringify(t));
      return JSON.stringify(t);
    });

    // ================= B. 异常输入 =================
    await run('空白输入不发送', async () => {
      await newSession();
      await setChips(['p1::m1']);
      requests.length = 0;
      await sendText('   ');
      await sleep(300);
      const t = await js("document.querySelectorAll('.user-msg').length");
      assert(t === 0 && requests.length === 0, 'users=' + t + ' reqs=' + requests.length);
      return 'ok';
    });

    await run('超长/表情/换行输入', async () => {
      await newSession();
      await setChips(['p1::m1']);
      const long = ('第一行😊\n第二行🏷️\n').repeat(1200);
      requests.length = 0;
      await sendText(long);
      assert(await waitDone(15000), '未完成');
      const t = await js(`({ users: document.querySelectorAll('.user-msg').length,
                            bubble: document.querySelector('.user-bubble > div').textContent.length })`);
      const req = lastReq();
      const expect = long.trim().length; // 发送时会 trim 首尾空白
      assert(t.users === 1 && req.body.messages.slice(-1)[0].content.length === expect, JSON.stringify(t));
      return JSON.stringify({ len: expect });
    });

    await run('数字输入框：科学计数法 1e6', async () => {
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click(); })()`);
      await sleep(200);
      await js(`(function(){ var row=[].slice.call(document.querySelectorAll('#pane-models .model-row')).filter(function(r){return /本地/.test(r.textContent);})[0]; row.click(); })()`);
      await sleep(200);
      await js(`(function(){ var i=document.querySelectorAll('#model-entries .m-entry')[0].querySelectorAll('.m-row2 input'); i[0].value='1e6'; i[0].dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await sleep(150);
      const v = await js("MM.state.config.providers.find(function(p){return p.id==='p1';}).models[0].contextTokens");
      assert(v === 1000000, 'contextTokens=' + v + '（parseInt 会把 1e6 解析成 1）');
      await js(`(function(){ var i=document.querySelectorAll('#model-entries .m-entry')[0].querySelectorAll('.m-row2 input'); i[0].value='100000'; i[0].dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await js('MM.settings.close()');
      await sleep(250);
      return 'ctx=1000000';
    });

    await run('数字输入框：非法/负数/带逗号', async () => {
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click(); })()`);
      await sleep(200);
      const set = async (val, idx) => js(`(function(){ var i=document.querySelectorAll('#model-entries .m-entry')[0].querySelectorAll('.m-row2 input'); i[${idx}].value=${JSON.stringify(val)}; i[${idx}].dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await set('1,000', 0);
      let v = await js("MM.state.config.providers.find(function(p){return p.id==='p1';}).models[0].contextTokens");
      assert(v === undefined, '1,000 => ' + v);
      await set('-5', 0);
      v = await js("MM.state.config.providers.find(function(p){return p.id==='p1';}).models[0].contextTokens");
      assert(v === -5, '-5 => ' + v);
      await set('abc', 1);
      v = await js("MM.state.config.providers.find(function(p){return p.id==='p1';}).models[0].maxTokens");
      assert(v === undefined, 'abc => ' + v);
      await set('4096', 1);
      await set('100000', 0);
      await js('MM.settings.close()');
      await sleep(250);
      return 'ok';
    });

    // ================= C. 流异常 =================
    await run('流被服务端中途断开：显示失败而不是卡住', async () => {
      behavior = { type: 'close' };
      await newSession();
      await setChips(['p1::m1']);
      await sendText('断流测试');
      const ok = await waitFor("!!document.querySelector('.ac-error') && !document.querySelector('#btn-send').classList.contains('stop')", 8000);
      if (!ok) {
        const d = await js(`(function(){ var c=document.querySelector('.answer-card'); return { status:c.querySelector('.ac-status').textContent, body:c.querySelector('.ac-body').textContent.slice(0,60), err:!!document.querySelector('.ac-error') }; })()`);
        throw new Error('未显示错误，实际状态=' + JSON.stringify(d));
      }
      const t = await js(`({ err: document.querySelector('.ac-error').textContent, status: document.querySelector('.ac-status').textContent })`);
      assert(/失败/.test(t.status) && (/,/.test(t.err) || /中断/.test(t.err)), JSON.stringify(t));
      behavior = null;
      return JSON.stringify({ status: t.status });
    });

    await run('SSE data 帧损坏：明确报错，不把缺失内容标成完成', async () => {
      behavior = { type: 'garbage' };
      await newSession();
      await setChips(['p1::m1']);
      await sendText('垃圾行测试');
      assert(await waitDone(), '未完成');
      const t = await js("document.querySelector('.ac-body').textContent");
      assert(/流式响应数据格式无效/.test(t), 'content=' + t);
      behavior = null;
      return 'ok';
    });

    await run('SSE 使用 CRLF 行尾', async () => {
      behavior = { type: 'crlf' };
      await newSession();
      await setChips(['p1::m1']);
      await sendText('CRLF测试');
      assert(await waitDone(), '未完成');
      const t = await js("document.querySelector('.ac-body').textContent");
      assert(/^回答-m1-/.test(t), 'content=' + t);
      behavior = null;
      return 'ok';
    });

    await run('超大单条 delta（约 750KB）', async () => {
      behavior = { type: 'huge' };
      await newSession();
      await setChips(['p1::m1']);
      await sendText('超大测试');
      assert(await waitDone(20000), '未完成');
      const t = await js("document.querySelector('.ac-body').textContent.length");
      assert(t === 250000, 'len=' + t);
      behavior = null;
      return 'len=250000';
    });

    await run('服务端不回 usage：不显示 token 徽标', async () => {
      behavior = { type: 'nousage' };
      await newSession();
      await setChips(['p1::m1']);
      await sendText('无用量测试');
      assert(await waitDone(), '未完成');
      const t = await js("!!document.querySelector('.badge.tok')");
      assert(t === false, '出现了 token 徽标');
      behavior = null;
      return 'ok';
    });

    await run('综合回答中停止：保留半成品并可重新综合', async () => {
      await setSynth('p1::med');
      await newSession();
      await setChips(['p1::m1']);
      await sendText('综合停止测试');
      assert(await waitDone(), '未完成');
      assert(await clickTool('综合回答'), '没有综合按钮');
      assert(await waitFor("document.querySelector('.merge-card') && /生成中/.test(document.querySelector('.merge-card .ac-status').textContent)", 4000), '综合未开始');
      await js("document.querySelector('#btn-send').click()");
      assert(await waitFor("!document.querySelector('#btn-send').classList.contains('stop')", 6000), '停止未复位');
      const t = await js(`({ st: document.querySelector('.merge-card .ac-status').textContent,
                            body: document.querySelector('.merge-card .ac-body').textContent,
                            redo: [].slice.call(document.querySelectorAll('.round-tools button')).some(function(x){return x.textContent.indexOf('重新综合')>=0;}) })`);
      // 停止不再整份回滚：保留半份报告并标「已停止」，工具栏给出「重新综合」入口
      assert(/已停止/.test(t.st) && /已停止，内容不完整/.test(t.body) && t.redo === true, JSON.stringify({ st: t.st, redo: t.redo }));
      await setSynth('frontend');
      return JSON.stringify({ st: t.st, redo: t.redo });
    });

    await run('综合回答中切换会话：切回继续并完成', async () => {
      await setSynth('p1::med');
      await newSession(); await renameActiveDeep('合并A');
      await setChips(['p1::m1']);
      await sendText('综合切换测试');
      assert(await waitDone(), '未完成');
      await newSession(); await renameActiveDeep('合并B');
      await switchToDeep('合并A');
      assert(await clickTool('综合回答'), '没有综合按钮');
      await sleep(300);
      await switchToDeep('合并B');
      await switchToDeep('合并A');
      const s1 = await js(`(function(){ var c=document.querySelector('.merge-card'); return { len: c.querySelector('.ac-body').textContent.length, st: c.querySelector('.ac-status').textContent, stop: document.querySelector('#btn-send').classList.contains('stop') }; })()`);
      assert(s1.len > 0 && s1.stop === true, JSON.stringify(s1));
      await sleep(600);
      const s2 = await js("document.querySelector('.merge-card .ac-body').textContent.length");
      assert(s2 > s1.len, '切回后综合不再增长');
      assert(await waitFor(doneExpr, 10000), '综合未完成');
      const st = await js("document.querySelector('.merge-card .ac-status').textContent");
      assert(/完成/.test(st), 'st=' + st);
      await setSynth('frontend');
      return JSON.stringify({ before: s1.len, after: s2 });
    });

    await run('综合同帧竞态：完成瞬间不被排队的流式绘制覆盖回裸文本', async () => {
      await setSynth('p1::fast');
      await newSession();
      await setChips(['p1::m1']);
      await sendText('综合竞态测试');
      assert(await waitDone(), '未完成');
      assert(await clickTool('综合回答'), '没有综合按钮');
      assert(await waitFor("(function(){var c=document.querySelector('.merge-card');return c && /完成/.test(c.querySelector('.ac-status').textContent);})()", 8000), '综合未完成');
      await sleep(400); // 等下一帧 rAF 里可能迟到的排队绘制（有修复则不会覆盖）
      const t = await js("(function(){var b=document.querySelector('.merge-card .ac-body');return {cls:b.className, html:b.innerHTML.slice(0,60)};})()");
      assert(t.cls.indexOf('md') >= 0 && /<(p|li|h\d)[ >]/.test(t.html),
        '综合正文被覆盖回裸文本: ' + JSON.stringify(t));
      await setSynth('frontend');
      return JSON.stringify(t);
    });

    await run('后台完成的轮次也自动综合（生成中切走会话）', async () => {
      await setSynth('frontend');
      await js(`(function(){ var t=document.querySelector('#tgl-auto'); t.checked=true; t.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await sleep(150);
      // 两个会话：旁观会话（切到这里）+ 提问会话（在后台完成）
      await newSession();
      await renameActiveDeep('旁观会话');
      await newSession();
      await renameActiveDeep('后台综合');
      await setChips(['p1::m1']);
      await sendText('这一轮在后台完成');
      assert(await waitFor("(document.querySelector('.ac-body') && document.querySelector('.ac-body').textContent.length > 2)", 6000), '没有开始输出');
      await switchToDeep('旁观会话'); // 生成期间切走：不能点「新建会话」，那会先 stopAll
      const bgDone = "(function(){ var s=MM.state.sessions.find(function(x){return x.title==='后台综合';}); if(!s) return false; var ams=s.messages.filter(function(m){return m.role==='assistant';}); if(!ams.length) return false; return ams[ams.length-1].results.every(function(r){return r.status==='done';}); })()";
      assert(await waitFor(bgDone, 10000), '后台轮未完成');
      await sleep(500); // all-done → doMerge（前端合并同步完成）
      const t = await js(`(function(){
        var s = MM.state.sessions.find(function(x){return x.title==='后台综合';});
        var am = s && s.messages.filter(function(m){return m.role==='assistant';}).pop();
        return { viewingOther: MM.state.currentId !== s.id,
                 merged: !!(am && am.merge && am.merge.content && am.merge.content.length > 0),
                 hereCards: document.querySelectorAll('#messages .merge-card').length };
      })()`);
      assert(t.viewingOther, '仍在原会话，未形成后台场景');
      assert(t.merged === true, '后台轮没有自动综合: ' + JSON.stringify(t));
      assert(t.hereCards === 0, '综合卡片串进了当前查看的会话: ' + JSON.stringify(t));
      const back = await js(`(function(){ MM.sessions.switchTo(MM.state.sessions.find(function(x){return x.title==='后台综合';}).id); return document.querySelectorAll('#messages .merge-card').length; })()`);
      assert(back === 1, '切回后综合卡片缺失: ' + back);
      // 还原套件默认：关掉自动综合
      await js(`(function(){ var t=document.querySelector('#tgl-auto'); t.checked=false; t.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      return JSON.stringify(t);
    });

    // ================= C2. 交叉审查 =================
    await run('交叉审查：互审+仲裁全流程（手动入口）', async () => {
      await newSession();
      await setChips(['p1::m1', 'p1::m2']);
      await sendText('交叉审查测试');
      assert(await waitDone(), '首轮未完成');
      requests.length = 0;
      // 开启交叉审查开关（持久化进 config）
      await js(`(function(){ var t=document.querySelector('#tgl-review'); t.checked=true; t.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      assert(await clickTool('交叉审查'), '没有交叉审查按钮');
      assert(await waitFor("!!document.querySelector('.review-card')", 4000), '审查卡片未出现');
      assert(await waitFor("(function(){ var c=document.querySelector('.review-card'); return c && /完成/.test(c.querySelector('.ac-head .ac-status').textContent); })()", 20000), '审查未完成');
      const t = await js(`(function(){
        var am = MM.sessions.current().messages.filter(function(m){return m.role==='assistant';}).pop();
        if (!am.reviews || !am.reviews.length) return JSON.stringify({ none: true });
        var rv = am.reviews[am.reviews.length - 1];
        return JSON.stringify({ items: rv.items.length,
          done: rv.items.filter(function(i){return i.status==='done';}).length,
          verdict: !!(rv.verdict && rv.verdict.content),
          usage: rv.items.every(function(i){return i.usage;}) && !!(rv.verdict && rv.verdict.usage) });
      })()`);
      const o = JSON.parse(t);
      assert(!o.none && o.items === 2 && o.done === 2, '审查条目=' + t);
      assert(o.verdict, '仲裁结论缺失');
      assert(o.usage, '审查/仲裁用量未记账');
      // 请求计数：2 路互审 + 1 路仲裁；仲裁提示词必须带审查发现与原回答编号
      assert(requests.length === 3, '请求数=' + requests.length);
      const last = lastReq();
      const vPrompt = String(last.body.messages[last.body.messages.length - 1].content);
      assert(vPrompt.indexOf('【审查 1】') >= 0 && vPrompt.indexOf('【回答 1】') >= 0, '仲裁提示词缺审查发现/回答编号');
      // UI：两条发现 + 仲裁块 + 工具栏翻转为「重新审查」
      const ui = await js("(function(){ var c=document.querySelector('.review-card'); return JSON.stringify({ items: c.querySelectorAll('.rv-item').length, verdict: !!c.querySelector('.rv-verdict'), retool: [].slice.call(document.querySelectorAll('.round-tools button')).some(function(x){return /重新审查/.test(x.textContent);}) }); })()");
      const uio = JSON.parse(ui);
      assert(uio.items === 2 && uio.verdict && uio.retool, 'UI=' + ui);
      // 重开会话恢复：审查卡片还在（切走再切回）
      await renameActiveDeep('审查会话');
      await switchToDeep('旁观会话');
      await switchToDeep('审查会话');
      const back = await js("document.querySelectorAll('#messages .review-card').length");
      assert(back === 1, '切回后审查卡片缺失: ' + back);
      // 还原：关掉开关
      await js(`(function(){ var t=document.querySelector('#tgl-review'); t.checked=false; t.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      return 'items=2 verdict=1 reqs=3';
    });

    await run('交叉审查：回答不足两份不给审（开关自动路径回退综合）', async () => {
      await newSession();
      await setChips(['p1::m1']);
      await js(`(function(){ ['tgl-review','tgl-auto'].forEach(function(id){ var t=document.querySelector('#'+id); t.checked=true; t.dispatchEvent(new Event('change',{bubbles:true})); }); })()`);
      await sleep(150);
      requests.length = 0;
      await sendText('单模型也要走审查开关');
      assert(await waitDone(), '未完成');
      await sleep(600); // all-done 钩子触发窗口
      const t = await js(`(function(){
        var am = MM.sessions.current().messages.filter(function(m){return m.role==='assistant';}).pop();
        return JSON.stringify({ review: !!(am.reviews && am.reviews.length), merged: !!(am.merge && am.merge.content) });
      })()`);
      const o = JSON.parse(t);
      assert(!o.review, '单份回答不应触发审查');
      assert(o.merged, '不足两份时应回退自动综合');
      await js(`(function(){ ['tgl-review','tgl-auto'].forEach(function(id){ var t=document.querySelector('#'+id); t.checked=false; t.dispatchEvent(new Event('change',{bubbles:true})); }); })()`);
      return 'review=false merged=true';
    });

    // ================= D. 设置边界 =================
    await run('自定义服务商：空名/HTML 名/删除当前服务商', async () => {
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click();
        [].slice.call(document.querySelectorAll('#pane-models button')).filter(function(b){return b.textContent.indexOf('添加自定义服务商')>=0;})[0].click(); })()`);
      await sleep(250);
      // 空名回退
      await js(`(function(){ var i=document.querySelector('#pane-models input[placeholder="服务商名称"]'); i.value=''; i.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      let name = await js("MM.state.config.providers.find(function(p){return p.preset===false && p.id!=='p1';}).name");
      assert(name === '自定义服务商', 'name=' + name);
      // HTML 名
      await js(`(function(){ var i=document.querySelector('#pane-models input[placeholder="服务商名称"]'); i.value='<img src=x onerror=alert(1)>'; i.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await sleep(200);
      const imgs = await js("document.querySelectorAll('#pane-models img, #model-chips img').length");
      assert(imgs === 0, '服务商名 HTML 被执行');
      // 删除当前编辑的服务商：确认走应用内确认框（.cf-ok 钩子），且必须真的删掉
      const before = await js(`(function(){ return { n: MM.state.config.providers.length,
        custom: MM.state.config.providers.filter(function(p){return p.preset===false && p.id!=='p1';}).length }; })()`);
      assert(before.custom === 1, '删除前自定义服务商数异常: ' + JSON.stringify(before));
      await js(`(function(){ document.querySelector('.pm-head-ops .btn-danger').click();
        var ov=document.getElementById('confirm-overlay'); var ok=ov && ov.querySelector('.cf-ok');
        if (ok && !ov.classList.contains('hidden')) ok.click(); })()`);
      await sleep(250);
      const t = await js(`(function(){ return { fatal: !!document.getElementById('fatal-error'),
                           selected: (document.querySelector('#pane-models .pm-head-name')||{}).textContent || '',
                           n: MM.state.config.providers.length,
                           custom: MM.state.config.providers.filter(function(p){return p.preset===false && p.id!=='p1';}).length,
                           cfHidden: document.getElementById('confirm-overlay').classList.contains('hidden') }; })()`);
      assert(!t.fatal && t.selected.length > 0 && t.n === before.n - 1 && t.custom === 0 && t.cfHidden,
        JSON.stringify(t) + ' before=' + JSON.stringify(before));
      await js('MM.settings.close()');
      await sleep(250);
      return 'providers ' + before.n + '->' + t.n;
    });

    await run('确认框打开时 Esc：只关确认框，不关设置页', async () => {
      await js(`MM.settings.open()`);
      await sleep(200);
      // 点「删除服务商」唤出确认框（点取消，不真正删除）
      await js(`document.querySelector('.pm-head-ops .btn-danger').click()`);
      const open = await js(`(function(){ return { cf: !document.getElementById('confirm-overlay').classList.contains('hidden'),
        so: !document.getElementById('settings-overlay').classList.contains('hidden') }; })()`);
      assert(open.cf && open.so, '确认框未弹出: ' + JSON.stringify(open));
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))`);
      await sleep(50);
      const t = await js(`(function(){ return { cfHidden: document.getElementById('confirm-overlay').classList.contains('hidden'),
        soClosing: document.getElementById('settings-overlay').classList.contains('closing'),
        soHidden: document.getElementById('settings-overlay').classList.contains('hidden') }; })()`);
      assert(t.cfHidden && !t.soClosing && !t.soHidden, 'Esc 把设置页一起关了: ' + JSON.stringify(t));
      await js('MM.settings.close()');
      await sleep(250);
      return 'ok';
    });

    await run('导入的恶意 roundId：单模型重试不因选择器抛错', async () => {
      await newSession();
      await setChips(['p1::m1']);
      // 直接构造带引号/尖括号的 roundId（模拟导入数据），重试必须走属性比对而不是字符串拼选择器
      await js(`(function(){
        var s = MM.sessions.current();
        s.messages.push({id:'hu1', role:'user', content:'坏roundId提问', createdAt:Date.now()});
        s.messages.push({id:'ha1', role:'assistant', roundId:'bad"round<x>', createdAt:Date.now(),
          results:[{modelId:'p1::m1', name:'M1', status:'error', error:'模拟失败', content:''}], versions:[]});
        MM.chat.renderAll();
      })()`);
      const clicked = await js(`(function(){
        var c=[].slice.call(document.querySelectorAll('.answer-card')).find(function(x){return x.getAttribute('data-model-id')==='p1::m1';});
        if(!c) return { card:false };
        var btn=[].slice.call(c.querySelectorAll('button')).find(function(b){return b.textContent==='重试';});
        if(!btn) return { card:true, btn:false };
        btn.click();
        // 必须在同一同步块里取：mock 请求几十毫秒就完成，事后轮询会错过 pending
        return { card:true, btn:true, p: MM.chat._pendingForTest() };
      })()`);
      assert(clicked.card && clicked.btn, JSON.stringify(clicked));
      assert(clicked.p && clicked.p.cardIds.indexOf('p1::m1') >= 0 && clicked.p.bodyConnected === true,
        '重试后节点缓存未指向活跃 DOM: ' + JSON.stringify(clicked));
      assert(await waitDone(), '重试请求未完成');
      const st = await js(`(function(){ var s=MM.sessions.current(); var am=s.messages[s.messages.length-1];
        return { status: am.results[0].status, len: (am.results[0].content||'').length }; })()`);
      assert(st.status === 'done' && st.len > 0, JSON.stringify(st));
      return JSON.stringify(st);
    });

    await run('模型 ID 含引号/空格：芯片与请求正常', async () => {
      await newSession();
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click(); })()`);
      await sleep(200);
      await js(`(function(){ var row=[].slice.call(document.querySelectorAll('#pane-models .model-row')).filter(function(r){return /本地/.test(r.textContent);})[0]; row.click(); })()`);
      await sleep(200);
      await js(`(function(){ var i=document.querySelectorAll('#model-entries .m-entry')[0].querySelector('input'); i.value='a"b c'; i.dispatchEvent(new Event('blur')); })()`);
      await sleep(150);
      await js(`[].slice.call(document.querySelectorAll('.pm-head-ops button')).filter(function(b){return b.textContent==='保存';})[0].click()`);
      await js('MM.settings.close()');
      await sleep(300);
      const chip = await js(`[].slice.call(document.querySelectorAll('#model-chips .chip')).some(function(c){return c.getAttribute('data-model-id')==='p1::a"b c';})`);
      assert(chip === true, '未找到特殊 ID 芯片');
      await setChips(['p1::a"b c']);
      requests.length = 0;
      await sendText('特殊ID测试');
      assert(await waitDone(), '未完成');
      const req = lastReq();
      assert(req.body.model === 'a"b c', 'model=' + req.body.model);
      const st = await js("document.querySelector('.ac-status').textContent");
      assert(/完成/.test(st), 'st=' + st);
      // 还原模型 ID
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click(); })()`);
      await sleep(200);
      await js(`(function(){ var i=document.querySelectorAll('#model-entries .m-entry')[0].querySelector('input'); i.value='m1'; i.dispatchEvent(new Event('blur')); })()`);
      await js(`[].slice.call(document.querySelectorAll('.pm-head-ops button')).filter(function(b){return b.textContent==='保存';})[0].click()`);
      await js('MM.settings.close()');
      await sleep(250);
      return JSON.stringify({ model: req.body.model });
    });

    await run('全部模型取消勾选：提示而不发请求', async () => {
      await newSession();
      await js(`document.querySelectorAll('#model-chips .chip').forEach(function(c){ c.classList.remove('on'); })`);
      requests.length = 0;
      await sendText('全不选测试');
      await sleep(300);
      const toast = await js("document.querySelector('#toast').textContent");
      assert(/请先.*选择/.test(toast), 'toast=' + toast);
      assert(requests.length === 0, '发出了请求');
      await setChips(['p1::m1']);
      return 'ok';
    });

    await run('空模型 ID 不出现在芯片', async () => {
      const before = await js("document.querySelectorAll('#model-chips .chip').length");
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click();
        [].slice.call(document.querySelectorAll('#pane-models button')).filter(function(b){return b.textContent.indexOf('添加模型')>=0;})[0].click(); })()`);
      await sleep(250);
      await js('MM.settings.close()');
      await sleep(300);
      const after = await js("document.querySelectorAll('#model-chips .chip').length");
      assert(after === before, 'before=' + before + ' after=' + after);
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click(); })()`);
      await sleep(200);
      await js(`(function(){ var es=document.querySelectorAll('#model-entries .m-entry'); es[es.length-1].querySelector('.m-del').click(); })()`);
      await sleep(200);
      await js('MM.settings.close()');
      await sleep(250);
      return 'ok';
    });

    await run('获取模型列表：按钮进入「获取中…」并禁用（await 后读 currentTarget 曾使反馈整段失效）', async () => {
      try {
        await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="models"]').click();
          [].slice.call(document.querySelectorAll('#pane-models button')).filter(function(b){return b.textContent.indexOf('添加自定义服务商')>=0;})[0].click(); })()`);
        await sleep(250);
        await js("(function(){ document.querySelector('#p-url').value='http://127.0.0.1:" + port + "/v1/vslow'; })()");
        await js("(function(){ var b=[].slice.call(document.querySelectorAll('#pane-models button')).filter(function(x){return x.textContent==='获取模型列表';})[0]; b.click(); })()");
        // commitKeyIfTyped 先 await，fetchList 的禁用在微任务续体里：留一拍再取态
        // （mock 500ms 才回，120ms 时必然仍在「获取中…」窗口内）
        await sleep(120);
        const during = await js("(function(){ var b=[].slice.call(document.querySelectorAll('#pane-models button')).filter(function(x){return x.textContent==='获取中…';})[0]; return b ? { seen: true, disabled: b.disabled } : { seen: false }; })()");
        assert(during.seen && during.disabled === true, '按钮未进入获取中…/禁用态: ' + JSON.stringify(during));
        const restored = await waitFor("(function(){ var b=[].slice.call(document.querySelectorAll('#pane-models button')).filter(function(x){return x.textContent==='获取模型列表';})[0]; return b && !b.disabled; })()", 6000);
        assert(restored, '完成后按钮未恢复');
        const toast = await js("document.querySelector('#toast').textContent");
        assert(/获取到 2 个模型/.test(toast), 'toast=' + toast);
        await js("document.querySelector('#toast').classList.add('hidden')"); // 残留 toast 会污染下一块的断言
      } finally {
        await js('MM.settings.close()');
        await sleep(250);
      }
      return 'ok';
    });

    // ================= E. 导入容错 =================
    async function importJson(obj, file) {
      nextOpen = path.join(DATA, file);
      fs.writeFileSync(nextOpen, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
      await js(`(function(){ MM.settings.open(); document.querySelector('.settings-nav[data-pane="data"]').click();
        [].slice.call(document.querySelectorAll('#pane-data button')).filter(function(b){return b.textContent.indexOf('导入数据')>=0;})[0].click(); })()`);
      await sleep(200);
      // 导入是覆盖性操作，现在会先弹确认框：自动点「确定」
      await js("(function(){ var ov=document.getElementById('confirm-overlay'); var ok=ov&&ov.querySelector('.cf-ok'); if(ok&&!ov.classList.contains('hidden')) ok.click(); })()");
      await sleep(700);
    }
    await run('导入容错：空对象/字段缺失', async () => {
      const before = await js("({ n: MM.state.sessions.length, id: MM.state.currentId })");
      await importJson({}, 'bad1.json');
      const t = await js(`({ fatal: !!document.getElementById('fatal-error'), n: MM.state.sessions.length, id: MM.state.currentId,
                           toast: document.querySelector('#toast').textContent })`);
      assert(!t.fatal && t.n === before.n && t.id === before.id && /导入失败/.test(t.toast), JSON.stringify(t));
      await importJson({ config: 1, sessions: [] }, 'bad2.json');
      const t2 = await js("({ fatal: !!document.getElementById('fatal-error'), n: MM.state.sessions.length })");
      assert(!t2.fatal && t2.n === before.n, JSON.stringify(t2));
      await importJson({ config: {}, sessions: { a: 1 } }, 'bad3.json');
      const t3 = await js("({ fatal: !!document.getElementById('fatal-error'), n: MM.state.sessions.length })");
      assert(!t3.fatal && t3.n === before.n, JSON.stringify(t3));
      await js('MM.settings.close()');
      await sleep(250);
      return 'ok';
    });

    // 保存当前磁盘配置：后面几组畸形导入会把配置换掉，结束后用它恢复 p1
    const savedConfig = readDisk(DATA).config;
    async function restoreConfig() {
      await importJson({ config: savedConfig, sessions: [{ id: 'back', title: '新会话', createdAt: 1, updatedAt: 1, pinned: false, messages: [] }] }, 'restore.json');
      await js('MM.settings.close()');
      await sleep(250);
    }
    await run('导入容错：sessions 混入非法条目', async () => {
      await importJson({ config: { providers: [] }, sessions: [1, 'x', { id: 1 }, { id: 'p', messages: 'oops' }] }, 'bad4.json');
      const t = await js(`({ fatal: !!document.getElementById('fatal-error'), n: MM.state.sessions.length,
                           msgs: MM.state.sessions.map(function(s){ return Array.isArray(s.messages); }) })`);
      assert(!t.fatal && t.n === 2 && t.msgs.every(Boolean), JSON.stringify(t));
      await js('MM.settings.close()');
      await sleep(250);
      return JSON.stringify(t);
    });

    await run('导入容错：providers 非数组/字段异常', async () => {
      await importJson({ config: { providers: { a: 1 } }, sessions: [] }, 'bad5.json');
      const t = await js(`({ fatal: !!document.getElementById('fatal-error'), arr: Array.isArray(MM.state.config.providers), n: MM.state.config.providers.length })`);
      assert(!t.fatal && t.arr && t.n > 0, JSON.stringify(t));
      await importJson({ config: { providers: [{ id: 'x', models: 'oops' }] }, sessions: [] }, 'bad6.json');
      const t2 = await js(`({ fatal: !!document.getElementById('fatal-error'), arr: Array.isArray(MM.state.config.providers.find(function(p){return p.id==='x';}).models) })`);
      assert(!t2.fatal && t2.arr, JSON.stringify(t2));
      await restoreConfig();
      const back = await js("!!MM.state.config.providers.find(function(p){return p.id==='p1';})");
      assert(back === true, '恢复配置后 p1 丢失');
      return 'ok';
    });

    // 顶栏开关的行为读 DOM、权威在 config：导入后必须全部同步（曾漏 tgl-review，
    // 导入含 crossReview 的备份后界面关着却按配置走，重启又翻转）
    await run('导入同步顶栏开关：交叉审查/自动综合及胶囊高亮', async () => {
      const cfgA = JSON.parse(JSON.stringify(savedConfig));
      cfgA.synthesis = { synthSource: 'frontend', autoMerge: false, crossReview: true };
      await importJson({ config: cfgA, sessions: [{ id: 'bk1', title: '开', createdAt: 1, updatedAt: 1, pinned: false, messages: [] }] }, 'tgl-on.json');
      const a = await js("(function(){ return { auto: document.querySelector('#tgl-auto').checked, autoOn: document.querySelector('#tgl-auto').closest('.toggle').classList.contains('on'), rv: document.querySelector('#tgl-review').checked, rvOn: document.querySelector('#tgl-review').closest('.toggle').classList.contains('on') }; })()");
      assert(a.rv === true && a.rvOn === true && a.auto === false && a.autoOn === false, JSON.stringify(a));
      const cfgB = JSON.parse(JSON.stringify(savedConfig));
      cfgB.synthesis = { synthSource: 'frontend', autoMerge: true, crossReview: false };
      await importJson({ config: cfgB, sessions: [{ id: 'bk2', title: '关', createdAt: 1, updatedAt: 1, pinned: false, messages: [] }] }, 'tgl-off.json');
      const b = await js("(function(){ return { auto: document.querySelector('#tgl-auto').checked, rv: document.querySelector('#tgl-review').checked, rvOn: document.querySelector('#tgl-review').closest('.toggle').classList.contains('on') }; })()");
      assert(b.rv === false && b.rvOn === false && b.auto === true, JSON.stringify(b));
      await restoreConfig();
      return 'on=' + JSON.stringify(a) + ' off=' + JSON.stringify(b);
    });

    await run('流式中导入：旧请求立即中止，可马上发送', async () => {
      await newSession();
      await setChips(['p1::slow']);
      await sendText('流式中导入');
      // 失败时必须能区分「请求没发出」还是「卡片没渲染」：两者修法完全不同
      const started = await waitFor("(document.querySelector('.ac-body') && document.querySelector('.ac-body').textContent.length > 2)", 6000);
      if (!started) {
        const d = await js("(function(){ return { chipsOn: [].map.call(document.querySelectorAll('#model-chips .chip.on'), function(c){return c.getAttribute('data-model-id');}), cards: document.querySelectorAll('.answer-card').length, stop: document.querySelector('#btn-send').classList.contains('stop'), toast: document.querySelector('#toast').textContent }; })()");
        throw new Error('没有开始输出 reqs=' + requests.length + ' dom=' + JSON.stringify(d));
      }
      const disk = readDisk(DATA);
      await importJson({ config: disk.config, sessions: [{ id: 'imp', title: '导入流式中', createdAt: 9, updatedAt: 9, pinned: false, messages: [] }] }, 'imp-stream.json');
      const t = await js(`({ title: document.querySelector('#session-title').textContent,
                           stop: document.querySelector('#btn-send').classList.contains('stop'),
                           fatal: !!document.getElementById('fatal-error') })`);
      assert(t.title === '导入流式中' && t.stop === false && !t.fatal, JSON.stringify(t));
      await js('MM.settings.close()');
      await sleep(250);
      requests.length = 0;
      await setChips(['p1::m1']);
      await sendText('导入后发送');
      assert(await waitDone(), '导入后发送失败');
      return 'ok';
    });

    await run('流式中清空会话：旧请求立即中止', async () => {
      await newSession();
      await setChips(['p1::slow']);
      await sendText('流式中清空');
      const started2 = await waitFor("(document.querySelector('.ac-body') && document.querySelector('.ac-body').textContent.length > 2)", 6000);
      if (!started2) {
        const d = await js("(function(){ return { chipsOn: [].map.call(document.querySelectorAll('#model-chips .chip.on'), function(c){return c.getAttribute('data-model-id');}), cards: document.querySelectorAll('.answer-card').length, stop: document.querySelector('#btn-send').classList.contains('stop'), toast: document.querySelector('#toast').textContent }; })()");
        throw new Error('没有开始输出 reqs=' + requests.length + ' dom=' + JSON.stringify(d));
      }
      await js(`(function(){
        MM.settings.open();
        document.querySelector('.settings-nav[data-pane="data"]').click();
        [].slice.call(document.querySelectorAll('#pane-data button')).filter(function(b){return b.textContent.indexOf('清空所有会话')>=0;})[0].click();
        var ov=document.getElementById('confirm-overlay'); var ok=ov && ov.querySelector('.cf-ok');
        if (ok && !ov.classList.contains('hidden')) ok.click();
      })()`);
      await sleep(600);
      const t = await js(`({ title: document.querySelector('#session-title').textContent,
                           stop: document.querySelector('#btn-send').classList.contains('stop'),
                           n: MM.state.sessions.length, fatal: !!document.getElementById('fatal-error') })`);
      assert(t.n === 1 && t.stop === false && !t.fatal && t.title === '新会话', JSON.stringify(t));
      await js('MM.settings.close()');
      await sleep(250);
      return 'ok';
    });

    // ================= F. 猴子测试 =================
    await run('猴子测试：150 次随机点击无崩溃', async () => {
      let seed = 42;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const actions = [
        "document.querySelector('#btn-theme').click()",
        "document.querySelector('#btn-new-chat').click()",
        "document.querySelector('#btn-settings').click()",
        "document.querySelector('#btn-settings-close').click()",
        "(function(){var n=[].slice.call(document.querySelectorAll('.settings-nav')); n[Math.floor(Math.random()*n.length)].click();})()",
        "(function(){var c=[].slice.call(document.querySelectorAll('#model-chips .chip')); if(c.length) c[Math.floor(Math.random()*c.length)].click();})()",
        "(function(){var it=[].slice.call(document.querySelectorAll('#session-list .session-item')); if(it.length) it[Math.floor(Math.random()*it.length)].click();})()",
        "(function(){var b=[].slice.call(document.querySelectorAll('.round-tools button')); if(b.length) b[Math.floor(Math.random()*b.length)].click();})()",
        "(function(){var h=[].slice.call(document.querySelectorAll('.copy-hint')); if(h.length) h[Math.floor(Math.random()*h.length)].click();})()",
        "document.querySelector('#btn-session-prompt').click()",
        "(function(){var b=document.querySelector('#btn-sp-close'); if(b) b.click();})()",
        "(function(){var b=document.querySelector('#btn-sp-clear'); if(b) b.click();})()",
        "document.querySelector('#tgl-search-wrap').click()",
        "document.querySelector('#tgl-auto-wrap').click()",
        "document.querySelector('#btn-scroll-bottom').click()"
      ];
      for (let i = 0; i < 150; i++) {
        const a = actions[Math.floor(rnd() * actions.length)];
        try { await js(a); } catch (e) { /* 点击目标可能已消失，忽略 */ }
        if (i % 25 === 24) assert(await noFatal(), '第 ' + (i + 1) + ' 步后出现错误遮罩');
        await sleep(25);
      }
      await js('if (MM.chat.stopAll) MM.chat.stopAll();');
      await waitFor("!document.querySelector('#btn-send').classList.contains('stop')", 4000);
      await sleep(400);
      const t = await js(`({ fatal: !!document.getElementById('fatal-error'), alive: typeof MM === 'object', n: MM.state.sessions.length })`);
      assert(t.fatal === false && t.alive === true && t.n >= 1, JSON.stringify(t));
      assert(consoleErrors.length === 0 && !procGone, 'console=' + JSON.stringify(consoleErrors) + ' gone=' + JSON.stringify(procGone));
      return JSON.stringify({ steps: 150, sessions: t.n, consoleErrors: consoleErrors.length });
    });

    // ================= G/H. 汇总检查 =================
    await run('全程无渲染层控制台错误、进程未崩溃', async () => {
      assert(consoleErrors.length === 0 && !procGone, JSON.stringify({ consoleErrors, procGone }));
      return 'errors=0';
    });

    await run('最终落盘：会话合法、密钥加密、无损坏备份', async () => {
      const disk = readDisk(DATA);
      assert(Array.isArray(disk.sessions) && disk.sessions.every(s => s && typeof s === 'object' && Array.isArray(s.messages)), 'sessions 非法');
      const p1 = disk.config.providers.find(p => p.id === 'p1');
      assert(p1 && p1.apiKey && p1.apiKey.enc, '密钥未加密');
      const corrupts = corruptFiles(DATA);
      assert(corrupts.length === 0, JSON.stringify(corrupts));
      return JSON.stringify({ sessions: disk.sessions.length, enc: true });
    });

    const pass = rows.filter(r => r.pass).length;
    const fail = rows.filter(r => !r.pass).length;
    console.log('---SUMMARY---');
    console.log(JSON.stringify({ pass, fail, consoleErrors, procGone, rows }, null, 1));
    w.destroy();
    server.close();
    app.exit(fail ? 1 : 0);
  });
});
