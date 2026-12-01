'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = path.resolve(__dirname, '../..');
const sdk = process.env.ANDROID_SDK_ROOT || path.join(root, '.codex/data/android-sdk');
const adbBinary = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
function adb(...args) { return execFileSync(adbBinary, ['-s', process.env.JURY_ANDROID_DEVICE || 'emulator-5554', ...args], { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024 }).trim(); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
class AndroidDriver {
  async connect() {
    let pid;
    for (let i = 0; i < 60; i++) {
      try { pid = adb('shell', 'pidof', 'com.local.jury').split(/\s+/)[0]; if (pid) break; } catch (error) { /* process starting */ }
      await sleep(250);
    }
    if (!pid) throw new Error('Jury process did not start');
    this.port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
    let targets;
    for (let i = 0; i < 40; i++) {
      try { targets = await (await fetch('http://127.0.0.1:' + this.port + '/json')).json(); if (targets.length) break; } catch (err) { /* web view starting */ }
      await sleep(250);
    }
    const page = targets && targets.find(t => t.type === 'page');
    if (!page) throw new Error('Jury debug WebView not found');
    this.socket = new WebSocket(page.webSocketDebuggerUrl);
    this.pending = new Map(); this.nextId = 0;
    this.socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data));
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id); this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result);
      }
    });
    await new Promise((resolve, reject) => { this.socket.addEventListener('open', resolve, { once: true }); this.socket.addEventListener('error', reject, { once: true }); });
    return this;
  }
  command(method, params = {}, timeout = 45000) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + ' timeout')); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception && result.exceptionDetails.exception.description || result.exceptionDetails.text);
    return result.result && result.result.value;
  }
  async screenshot(destination) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    adb('shell', 'screencap', '-p', '/sdcard/jury-test-screen.png');
    adb('pull', '/sdcard/jury-test-screen.png', destination);
  }
  close() {
    if (this.socket) this.socket.close();
    if (this.port) adb('forward', '--remove', 'tcp:' + this.port);
  }
}
module.exports = { AndroidDriver, adb, sleep, root };
if (require.main === module) (async () => {
  const driver = await new AndroidDriver().connect();
  try {
    const expression = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : '({title:document.title,ready:!!(window.MM&&MM.state),width:innerWidth,height:innerHeight,fatal:document.querySelector("#fatal-error")?.textContent})';
    console.log(JSON.stringify(await driver.evaluate(expression), null, 2));
    if (process.argv[3]) await driver.screenshot(process.argv[3]);
  } finally { driver.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
