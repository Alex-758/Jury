'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { AndroidDriver, adb, sleep, root } = require('./android-driver');
let driver;
const results = [];
function exportedFile(uri, stem) {
  const decoded = decodeURIComponent(uri);
  const marker = '/document/primary:Download/';
  const name = decoded.includes(marker) ? decoded.split(marker)[1] : adb('shell','ls','-t','/sdcard/Download').split(/\r?\n/).find(name=>name.startsWith(stem));
  assert(name, decoded);
  assert(/^[\w.() -]+$/.test(name), name);
  return { path: "'/sdcard/Download/" + name + "'", name };
}
async function test(name, fn) {
  try { const detail = await fn(); results.push({ name, pass: true, detail }); console.log('PASS | ' + name + (detail ? ' | ' + detail : '')); }
  catch (error) { results.push({ name, pass: false, error: error.stack }); console.log('FAIL | ' + name + ' | ' + error.message); }
}
async function ready() {
  for (let i = 0; i < 60; i++) { if (await driver.evaluate('!!(window.MM&&MM.state&&MM.chat&&MM.state.currentId&&MM.sessions.current())')) return; await sleep(200); }
  throw new Error('Jury did not initialize');
}
function systemNodes() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/jury-test-window.xml');
  const xml = adb('shell', 'cat', '/sdcard/jury-test-window.xml');
  fs.writeFileSync(path.join(root, '.codex/reports/android-system-picker.xml'), xml);
  return [...xml.matchAll(/<node\s+([^>]+)>/g)].map(match => Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]])));
}
function tap(node) {
  assert(node, 'System picker control not found');
  const b = node.bounds.match(/\d+/g).map(Number);
  adb('shell', 'input', 'tap', String(Math.round((b[0] + b[2]) / 2)), String(Math.round((b[1] + b[3]) / 2)));
}
async function saveDocument() {
  await sleep(800);
  const nodes = systemNodes();
  tap(nodes.find(n => n.enabled === 'true' && (/id\/(button1|action_menu_save)$/.test(n['resource-id']) || /^(save|保存)$/i.test(n.text))));
}
function pdf() {
  const stream = 'BT /F1 18 Tf 30 100 Td (Jury Android PDF fixture 123) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'];
  let data = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((body, i) => { offsets.push(data.length); data += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'; });
  const xref = data.length;
  data += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
  return Buffer.from(data).toString('base64');
}
(async () => {
  driver = await new AndroidDriver().connect(); await ready();
  await test('PDF 与 HTML 附件实际解析', async () => {
    const result = await driver.evaluate(`api.extractDoc(${JSON.stringify({ name: 'fixture.pdf', base64: pdf() })})`);
    assert(result.text.includes('PDF fixture 123'), result.text);
    const html = await driver.evaluate(`api.extractDoc(${JSON.stringify({ name: 'test.html', base64: Buffer.from('<html><body><h1>Jury 安卓 HTML</h1><p>附件解析123</p></body></html>').toString('base64') })})`);
    assert(html.text.includes('附件解析123'));
  });
  await test('360px、横屏和平板宽度无页面溢出，深色主题正常', async () => {
    for (const [width, height] of [[360, 740], [760, 360], [900, 1200]]) {
      await driver.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      const data = await driver.evaluate(`(()=>{document.documentElement.setAttribute('data-theme','dark');MM.settings.open();return{w:innerWidth,scroll:document.documentElement.scrollWidth,dialog:document.querySelector('.settings-dialog').getBoundingClientRect().width}})()`);
      assert(data.scroll <= data.w + 1, JSON.stringify(data)); assert(data.dialog <= data.w + 1);
      await driver.evaluate('MM.settings.close();true');
    }
    await driver.command('Emulation.clearDeviceMetricsOverride');
    await driver.evaluate(`document.documentElement.setAttribute('data-theme','light');true`);
  });
  await test('系统导出 Markdown 可保存至下载目录', async () => {
    const pending = driver.evaluate(`api.exportText(${JSON.stringify({filename:'jury-android-test.md',content:'# Jury 安卓导出\n\n测试内容123'})})`);
    await saveDocument(); const uri = await pending; assert(uri && uri.startsWith('content://'), uri);
    const text = adb('shell', 'cat', exportedFile(uri,'jury-android-test').path); assert(text.includes('测试内容123'));
  });
  await test('含图片和密钥的备份经过系统选择器导出并导入', async () => {
    await driver.evaluate(`(async()=>{const p=MM.state.config.providers[0];await api.setSecret(p.id,'jury-android-test-secret');p.hasKey=true;await MM.save({immediate:true});return true})()`);
    await driver.evaluate(`(async()=>{const c=document.createElement('canvas');c.width=80;c.height=40;c.getContext('2d').fillRect(0,0,80,40);const im=await api.saveImage({mime:'image/png',base64:c.toDataURL().split(',')[1]});MM.sessions.current().messages.push({id:'image-backup',role:'user',content:'图片备份测试',images:[{id:im.id,ext:im.ext,name:'test.png'}]});await MM.save({immediate:true});return true})()`);
    const exporting = driver.evaluate('api.exportData()'); await saveDocument(); const file = exportedFile(await exporting,'jury-backup');
    const backup = JSON.parse(adb('shell', 'cat', file.path));
    assert(backup.config.providers.some(p => p.apiKey === 'jury-android-test-secret'));
    assert(backup.sessions.some(s => s.messages.some(m => (m.images || []).some(i => i.dataB64))));
    const importing = driver.evaluate('api.importData()'); await sleep(800);
    let nodes = systemNodes(); let item = nodes.find(n => n.text === file.name);
    if (!item) {
      const menu = nodes.find(n => /show roots|open navigation|显示根目录/i.test(n['content-desc'] || '')); tap(menu);
      nodes = systemNodes(); tap(nodes.find(n => /^(Downloads|下载内容|下载)$/i.test(n.text)));
      nodes = systemNodes(); item = nodes.find(n => n.text === file.name);
    }
    tap(item); const imported = await importing;
    assert(imported.backup); assert(imported.config.providers.some(p => p.hasKey));
    assert(!JSON.stringify(imported.config).includes('jury-android-test-secret'));
    const im = imported.sessions.flatMap(s => s.messages).flatMap(m => m.images || [])[0];
    assert(im && !im.dataB64);
    const width = await driver.evaluate(`new Promise(resolve=>{const im=new Image();im.onload=()=>resolve(im.naturalWidth);im.onerror=()=>resolve(0);im.src=api.imageUrl('${im.id}','${im.ext}')})`);
    assert.equal(width, 80);
    await driver.evaluate(`(async()=>{const data=await api.getAll();MM.state.config=MM.normalizeConfig(data.config);MM.state.sessions=MM.normalizeSessions(data.sessions);MM.state.currentId=MM.state.sessions[0].id;MM.chat.renderAll();MM.chat.renderChips();return true})()`);
  });
  await test('旧平铺模型配置迁移后密钥仍在原生层保留', async () => {
    await driver.evaluate(`Capacitor.Plugins.Jury.saveAll({config:{presetVersion:6,models:[{id:'legacy-test',provider:'custom',modelId:'old-model',baseUrl:'https://example.com/v1',apiKey:'jury-legacy-test-key'}]},sessions:MM.state.sessions})`);
    const migrated = await driver.evaluate('api.getAll()');
    const p = migrated.config.providers.find(p => p.id === 'legacy-test'); assert(p && p.hasKey);
    assert(!JSON.stringify(migrated).includes('jury-legacy-test-key'));
    assert(!adb('shell', 'run-as', 'com.local.jury', 'cat', 'files/jury.json').includes('jury-legacy-test-key'));
  });
  await test('进程被强停后保留部分回答，互审恢复为已停止', async () => {
    await driver.evaluate(`(async()=>{const s=MM.sessions.current();s.messages.push({role:'assistant',roundId:'interrupted-test',results:[{status:'streaming',content:'已保存部分回答',modelId:'legacy-test::old-model'}],reviews:[{items:[{status:'streaming',content:'互审部分内容'},{status:'pending',content:''}],verdict:{status:'streaming',content:'仲裁部分内容'}}]});await MM.save({immediate:true});return true})()`);
    driver.close(); driver = null; adb('shell', 'am', 'force-stop', 'com.local.jury'); adb('shell', 'am', 'start', '-n', 'com.local.jury/.MainActivity');
    driver = await new AndroidDriver().connect(); await ready();
    const data = await driver.evaluate('api.getAll()'); const m = data.sessions.flatMap(s => s.messages).find(m => m.roundId === 'interrupted-test');
    assert.equal(m.results[0].status, 'stopped'); assert.equal(m.results[0].content, '已保存部分回答');
    assert(m.reviews[0].items.every(i => i.status === 'stopped')); assert.equal(m.reviews[0].verdict.status, 'stopped');
  });
})().catch(error => { results.push({ name: 'test harness', pass: false, error: error.stack }); console.error(error); }).finally(() => {
  if (driver) driver.close();
  fs.writeFileSync(path.join(root, '.codex/reports/android-io.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.pass).length;
  console.log('RESULT ' + (results.length - failed) + '/' + results.length + ' passed'); process.exitCode = failed ? 1 : 0;
});
