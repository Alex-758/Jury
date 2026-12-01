'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { AndroidDriver, adb, sleep, root } = require('./android-driver');
let driver;
const calls = [], results = [];
const counts = new Map();
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', async () => {
    let body = {}; try { body = JSON.parse(raw || '{}'); } catch (err) {}
    calls.push({ url: req.url, headers: req.headers, body });
    if (req.url.includes('/models')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'alpha' }, { id: 'beta' }] })); return; }
    const model = body.model || 'alpha';
    const n = (counts.get(model) || 0) + 1; counts.set(model, n);
    if (model === 'retry' && n === 1) { res.writeHead(429, { 'Retry-After': '0.3' }); res.end('{"error":{"message":"busy"}}'); return; }
    if (model === 'invalid') { res.writeHead(401); res.end('{"error":{"message":"invalid key"}}'); return; }
    if (body.stream === false || model === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'Jury 安卓连接成功' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 7 } })); return;
    }
    const anthropic = req.url.includes('/anthropic/');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (anthropic) res.write('event: message_start\ndata: ' + JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 0 } } }) + '\n\n');
    else res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: '分析问题。' } }] }) + '\n\n');
    const text = model === 'slow' ? '这是锁屏与后台生成测试。'.repeat(raw.includes('通知停止测试') ? 60 : 18) : '模型 ' + model + ' 的回答：Jury 安卓流式输出正常。';
    for (const char of text) {
      if (res.destroyed) return;
      const frame = anthropic ? { type: 'content_block_delta', delta: { type: 'text_delta', text: char } } : { choices: [{ delta: { content: char } }] };
      res.write((anthropic ? 'event: content_block_delta\n' : '') + 'data: ' + JSON.stringify(frame) + '\n\n');
      await sleep(35);
    }
    if (anthropic) res.write('event: message_delta\ndata: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } }) + '\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n');
    else res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 3 } } }) + '\n\ndata: [DONE]\n\n');
    res.end();
  });
});
async function test(name, fn) {
  try { const detail = await fn(); results.push({ name, pass: true, detail }); console.log('PASS | ' + name + (detail ? ' | ' + detail : '')); }
  catch (error) { results.push({ name, pass: false, error: error.stack }); console.log('FAIL | ' + name + ' | ' + error.message); }
}
async function waitFor(expression, timeout = 20000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) { const value = await driver.evaluate(expression); if (value) return value; await sleep(150); }
  throw new Error('Timed out: ' + expression);
}
async function configure(models, options = {}) {
  await driver.evaluate(`(async () => {
    if (MM.chat.stopAll) MM.chat.stopAll();
    const p = { id:'android-test', name:'本地测试', provider:'custom', apiFormat:${JSON.stringify(options.anthropic ? 'anthropic' : 'openai')},
      baseUrl:${JSON.stringify('http://10.0.2.2:' + server.address().port + (options.anthropic ? '/anthropic/v1' : '/v1'))}, fullUrl:false, preset:false,
      models:${JSON.stringify(models.map(id => ({ modelId: id, name: '测试 ' + id, enabled: true, maxTokens: 512, contextTokens: 8192, multimodal: true })))} };
    MM.state.config = MM.normalizeConfig({presetVersion:6,providers:[p],search:{provider:'none'},systemPrompt:'请清晰回答，避免 emoji。',
      synthesis:{synthSource:${JSON.stringify(options.synthSource || 'frontend')},autoMerge:${!!options.autoMerge},crossReview:false}});
    for (const preset of MM.state.config.providers) if (preset.id !== p.id) for (const m of preset.models) m.enabled=false;
    MM.state.sessions=[{id:'android-test-session',title:'安卓测试',createdAt:Date.now(),updatedAt:Date.now(),messages:[]}];
    MM.state.currentId='android-test-session';
    await MM.save({immediate:true}); await api.setSecret(p.id,'jury-android-test-secret');
    MM.state.config.providers.find(p=>p.id==='android-test').hasKey=true;
    document.querySelector('#tgl-auto').checked=${!!options.autoMerge}; document.querySelector('#tgl-review').checked=false;
    MM.chat.renderChips(); for(const chip of document.querySelectorAll('#model-chips .chip')) chip.classList.add('on');
    MM.chat.renderAll(); MM.chat.renderTitle(); MM.sessions.render(); return true;
  })()`);
}
async function send(text = '测试安卓版') {
  await driver.evaluate(`(async()=>{document.querySelector('#input').value=${JSON.stringify(text)}; await MM.chat.send(); return true;})()`);
}
const last = 'MM.sessions.current().messages.filter(m=>m.role==="assistant").slice(-1)[0]';
async function done() { return waitFor(`(()=>{const m=${last};return m&&m.results.every(r=>r.status!=='streaming')?m:null})()`); }

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  driver = await new AndroidDriver().connect();
  await waitFor('!!(window.MM && MM.state && MM.chat && MM.state.currentId && MM.sessions.current())');
  if (Number(adb('shell', 'getprop', 'ro.build.version.sdk')) >= 33) adb('shell', 'pm', 'grant', 'com.local.jury', 'android.permission.POST_NOTIFICATIONS');
  await test('手机布局无横向溢出，抽屉可开关', async () => {
    const data = await driver.evaluate(`(()=>{document.querySelector('#mobile-menu').click();const opened=document.documentElement.classList.contains('sidebar-open');document.querySelector('#mobile-shade').click();return {opened,closed:!document.documentElement.classList.contains('sidebar-open'),width:innerWidth,scroll:document.documentElement.scrollWidth}})()`);
    assert(data.opened && data.closed); assert(data.scroll <= data.width + 1); return data.width + ' CSS px';
  });
  await test('原生密钥保存、界面脱敏与 Android Keystore 加密', async () => {
    await configure(['alpha', 'beta']);
    const data = await driver.evaluate('api.getAll()');
    const p = data.config.providers.find(p => p.id === 'android-test');
    assert(p.hasKey); assert(!Object.hasOwn(p, 'apiKey'));
    const disk = adb('shell', 'run-as', 'com.local.jury', 'cat', 'files/jury.json');
    assert(!disk.includes('jury-android-test-secret')); assert(disk.includes('androidEnc'));
  });
  await test('拉取模型列表与测试连接，鉴权由原生层注入', async () => {
    const list = await driver.evaluate(`api.listModels({providerId:'android-test'})`); assert.equal(list.length, 2);
    const reply = await driver.evaluate(`api.testModel({providerId:'android-test',modelId:'alpha'})`); assert(reply.includes('成功'));
    assert(calls.some(c => c.headers.authorization === 'Bearer jury-android-test-secret'));
  });
  await test('两模型并发流式、思考、用量与保存', async () => {
    await driver.evaluate(`window.streamEvents=[];window.removeStreamObserver=api.onEvent(e=>streamEvents.push(e.type));true`);
    await send();
    const result = await done();
    const events = await driver.evaluate(`removeStreamObserver();streamEvents`);
    assert(events.includes('delta') && events.indexOf('delta') < events.indexOf('done'));
    assert.equal(result.results.length, 2);
    for (const r of result.results) { assert.equal(r.status, 'done'); assert(r.content.includes('安卓流式')); assert(r.reasoning.includes('分析')); assert.equal(r.usage.input, 9); assert.equal(r.usage.output, 7); }
    await driver.evaluate('MM.save({immediate:true})');
    assert(adb('shell', 'run-as', 'com.local.jury', 'cat', 'files/jury.json').includes('安卓流式'));
    await driver.screenshot(path.join(root, '.codex/reports/android-chat.png'));
  });
  await test('未知服务商与目的地址改写被阻止', async () => {
    const count = calls.length;
    const message = await driver.evaluate(`Capacitor.Plugins.Jury.http({id:'tampered',url:'http://10.0.2.2:${server.address().port}/evil',secretId:'android-test',method:'GET',headers:{}}).then(()=>'',e=>e.message)`);
    assert(message.includes('阻止')); assert.equal(calls.length, count);
    const unknown = await driver.evaluate(`(async()=>{try{await api.testModel({providerId:'missing',modelId:'alpha'});return ''}catch(e){return e.message}})()`);
    assert(unknown.includes('未保存'));
  });
  await test('429 重试保留流式输出', async () => {
    await configure(['retry']); await send(); const m = await done(); assert.equal(m.results[0].status, 'done'); assert.equal(counts.get('retry'), 2);
  });
  await test('非 SSE JSON 回退', async () => {
    await configure(['json']); await send(); const m = await done(); assert.equal(m.results[0].status, 'done'); assert(m.results[0].content.includes('成功'));
  });
  await test('Anthropic 流式协议', async () => {
    await configure(['alpha'], { anthropic: true }); await send(); const m = await done(); assert.equal(m.results[0].status, 'done'); assert.equal(m.results[0].usage.input, 9);
    assert(calls.some(c => c.headers['x-api-key'] === 'jury-android-test-secret'));
  });
  await test('停止请求保留部分回答', async () => {
    await configure(['slow']); await send();
    await waitFor(`(()=>{const m=${last};return m&&m.results[0].content.length>8})()`);
    await driver.evaluate('MM.chat.stopAll();true');
    const m = await done(); assert.equal(m.results[0].status, 'stopped'); assert(m.results[0].content.length > 0);
  });
  await test('401 错误可见且不会永远生成', async () => {
    await configure(['invalid']); await send(); const m = await done(); assert.equal(m.results[0].status, 'error'); assert(m.results[0].error.includes('401'));
  });
  await test('存储失败时停止发送，避免无法保存的计费请求', async () => {
    await configure(['alpha']); const before = calls.length;
    const error = await driver.evaluate(`(async()=>{const original=MM.save;MM.save=async()=>false;try{await api.send({requestId:'save-fail-test',targets:[]});return ''}catch(e){return e.message}finally{MM.save=original}})()`);
    assert(error.includes('保存失败')); assert.equal(calls.length, before);
  });
  await test('通知中的停止按钮终止生成并保留部分文本', async () => {
    await configure(['slow', 'beta'], { autoMerge: true, synthSource: 'android-test::beta' }); await send('通知停止测试');
    await waitFor(`(()=>{const m=${last};return m&&m.results[0].content.length>5})()`);
    adb('shell', 'cmd', 'statusbar', 'expand-notifications'); await sleep(700);
    adb('shell', 'uiautomator', 'dump', '/sdcard/jury-notification.xml');
    let xml = adb('shell', 'cat', '/sdcard/jury-notification.xml');
    let node = [...xml.matchAll(/<node\s+([^>]+)>/g)].find(m => /text="停止生成"/.test(m[1]));
    if (!node) {
      const expand = [...xml.matchAll(/<node\s+([^>]+)>/g)].find(m => /content-desc="(?:Expand|展开)"/.test(m[1]));
      if (expand) { const b=expand[1].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number); adb('shell','input','tap',String((b[0]+b[2])>>1),String((b[1]+b[3])>>1)); await sleep(300); adb('shell','uiautomator','dump','/sdcard/jury-notification.xml'); xml=adb('shell','cat','/sdcard/jury-notification.xml'); node=[...xml.matchAll(/<node\s+([^>]+)>/g)].find(m=>/text="停止生成"/.test(m[1])); }
    }
    assert(node, '停止生成 notification action missing');
    const b = node[1].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
    adb('shell','input','tap',String((b[0]+b[2])>>1),String((b[1]+b[3])>>1));
    adb('shell','cmd','statusbar','collapse');
    const m = await done(); assert.equal(m.results[0].status, 'stopped'); assert(m.results[0].content); assert(!m.merge);
  });
  await test('切后台及锁屏后完成回答与自动模型综合（断开调试器）', async () => {
    await configure(['slow', 'beta'], { autoMerge: true, synthSource: 'android-test::beta' });
    await send('锁屏期间继续生成并综合');
    await waitFor(`(()=>{const m=${last};return m&&m.results[0].content.length>5})()`);
    const services = adb('shell', 'dumpsys', 'activity', 'services', 'com.local.jury'); assert(services.includes('GenerationService'));
    driver.close(); driver = null;
    adb('shell', 'input', 'keyevent', '3'); adb('shell', 'input', 'keyevent', '223');
    await sleep(12000);
    const disk = JSON.parse(adb('shell', 'run-as', 'com.local.jury', 'cat', 'files/jury.json'));
    const m = disk.sessions.find(s => s.id === 'android-test-session').messages.filter(m => m.role === 'assistant').at(-1);
    adb('shell', 'input', 'keyevent', '224'); adb('shell', 'wm', 'dismiss-keyguard'); adb('shell', 'am', 'start', '-n', 'com.local.jury/.MainActivity');
    driver = await new AndroidDriver().connect();
    assert(m.results.every(r => r.status === 'done'), JSON.stringify(m.results.map(r => [r.status, r.content.length])));
    assert(m.merge && m.merge.content && m.merge.usage && !m.merge.stopped && !m.merge.content.includes('失败'), JSON.stringify(m.merge));
    assert(calls.filter(c => c.body.model === 'beta' && (c.body.messages||[]).some(m => typeof m.content==='string' && m.content.includes('锁屏期间继续生成并综合'))).length >= 2);
    return '屏幕关闭时已在磁盘中确认回答和综合完成';
  });
  await test('生成完成后前台服务退出', async () => {
    await sleep(2000);
    assert(!/ServiceRecord\{[^\n]*com\.local\.jury\/\.GenerationService/.test(adb('shell', 'dumpsys', 'activity', 'services', 'com.local.jury')));
  });
  await test('中文离线 OCR 与持久图片显示', async () => {
    const image = await driver.evaluate(`(async()=>{const c=document.createElement('canvas');c.width=900;c.height=180;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,900,180);x.fillStyle='black';x.font='52px sans-serif';x.fillText('Jury 安卓测试 123',30,110);return api.saveImage({mime:'image/png',base64:c.toDataURL('image/png').split(',')[1]})})()`);
    assert(image.text.includes('123'), JSON.stringify(image));
    const loaded = await driver.evaluate(`new Promise(resolve=>{const im=new Image();im.onload=()=>resolve(im.naturalWidth);im.onerror=()=>resolve(0);im.src=api.imageUrl(${JSON.stringify(image.id)},'png')})`);
    assert.equal(loaded, 900); return image.text;
  });
  await test('DOCX 与 XLSX 附件解析', async () => {
    for (const name of ['sample.docx', 'sample.xlsx']) {
      const base64 = fs.readFileSync(path.join(root, 'scripts/fixtures', name)).toString('base64');
      const result = await driver.evaluate(`api.extractDoc(${JSON.stringify({ name, base64 })})`);
      assert(result.text.trim().length > 5, name);
    }
  });
  await test('系统文件选择取消可正常返回', async () => {
    const pending = driver.evaluate('api.pickFiles()'); await sleep(900);
    assert(adb('shell', 'dumpsys', 'activity', 'activities').includes('documentsui'));
    adb('shell', 'input', 'keyevent', '4'); const result = await pending; assert(!result.files || result.files.length === 0);
  });
  await test('重启后会话和密钥标记保留', async () => {
    await driver.evaluate('MM.save({immediate:true})'); driver.close(); driver = null;
    adb('shell', 'am', 'force-stop', 'com.local.jury'); adb('shell', 'am', 'start', '-n', 'com.local.jury/.MainActivity');
    driver = await new AndroidDriver().connect(); await waitFor('!!(window.MM&&MM.state&&MM.chat&&MM.state.currentId&&MM.sessions.current())');
    const data = await driver.evaluate('api.getAll()'); assert(data.sessions.some(s => s.messages.length)); assert(data.config.providers.find(p => p.id === 'android-test').hasKey);
  });
})().catch(error => { results.push({ name: 'test harness', pass: false, error: error.stack }); console.error(error); }).finally(() => {
  if (driver) driver.close(); server.closeAllConnections(); server.close();
  const report = path.join(root, '.codex/reports/android-e2e.json'); fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, JSON.stringify({ results, requests: calls.map(c => ({ model: c.body.model, url: c.url })) }, null, 2));
  const failed = results.filter(r => !r.pass).length;
  console.log('RESULT ' + (results.length - failed) + '/' + results.length + ' passed');
  process.exitCode = failed ? 1 : 0;
});
