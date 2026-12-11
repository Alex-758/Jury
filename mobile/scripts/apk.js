'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '../..');
const android = path.join(root, 'mobile/android');
const local = path.join(root, '.codex/data/android-signing');
const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME ||
  (fs.existsSync(path.join(root, '.codex/data/android-sdk')) ? path.join(root, '.codex/data/android-sdk') : path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk'));
const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
if (!env.GRADLE_USER_HOME) env.GRADLE_USER_HOME = path.join(root, '.codex/data/gradle');
function run(command, args, cwd = android) {
  const bat = /\.(bat|cmd)$/i.test(command);
  const result = spawnSync(bat ? process.env.ComSpec || 'cmd.exe' : command,
    bat ? ['/d', '/c', command, ...args] : args, { cwd, env, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' exited with ' + result.status);
}
try {
  if (!fs.existsSync(path.join(sdk, 'platform-tools'))) throw new Error('Android SDK not found. Set ANDROID_SDK_ROOT to an SDK containing platform 36 and build-tools 36.0.0.');
  fs.writeFileSync(path.join(android, 'local.properties'), 'sdk.dir=' + sdk.replace(/\\/g, '/').replace(/:/g, '\\:') + '\n');
  const debug = process.argv.includes('--debug');
  run(process.platform === 'win32' ? 'gradlew.bat' : './gradlew', [debug ? 'assembleDebug' : 'assembleRelease', '--console=plain', '--no-daemon']);
  const output = path.join(root, 'dist/android');
  fs.mkdirSync(output, { recursive: true });
  const filename = 'Jury-Android-1.5.8-android.1' + (debug ? '-debug' : '') + '.apk';
  const target = path.join(output, filename);
  if (debug) fs.copyFileSync(path.join(android, 'app/build/outputs/apk/debug/app-debug.apk'), target);
  else {
    fs.mkdirSync(local, { recursive: true });
    const store = path.join(local, 'jury-local.jks');
    const passwordFile = path.join(local, 'password.txt');
    if (fs.existsSync(store) && !fs.existsSync(passwordFile)) throw new Error('Local signing password missing; existing signing key was preserved.');
    if (!fs.existsSync(passwordFile)) fs.writeFileSync(passwordFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    env.JURY_SIGNING_PASSWORD = fs.readFileSync(passwordFile, 'utf8').trim();
    const javaBin = env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin') : '';
    if (!fs.existsSync(store)) run(javaBin ? path.join(javaBin, process.platform === 'win32' ? 'keytool.exe' : 'keytool') : 'keytool',
      ['-genkeypair', '-keystore', store, '-storepass:env', 'JURY_SIGNING_PASSWORD', '-keypass:env', 'JURY_SIGNING_PASSWORD', '-alias', 'jury-local',
        '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=Jury Local Android, O=Jury']);
    const tools = path.join(sdk, 'build-tools/36.0.0');
    run(path.join(tools, process.platform === 'win32' ? 'zipalign.exe' : 'zipalign'), ['-f', '-P', '16', '4', path.join(android, 'app/build/outputs/apk/release/app-release-unsigned.apk'), target]);
    const java = javaBin ? path.join(javaBin, process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
    const signer = path.join(tools, 'lib/apksigner.jar');
    run(java, ['-jar', signer, 'sign', '--ks', store, '--ks-key-alias', 'jury-local', '--ks-pass', 'env:JURY_SIGNING_PASSWORD', '--key-pass', 'env:JURY_SIGNING_PASSWORD', target]);
    run(java, ['-jar', signer, 'verify', '--verbose', target]);
  }
  console.log('APK: ' + target);
  console.log('SHA256: ' + crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex'));
} catch (error) { console.error(error.message); process.exitCode = 1; }
