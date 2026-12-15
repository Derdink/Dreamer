import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';

export function verificationPackage(root) {
  return path.join(root, 'dist', 'win-unpacked');
}

// The production shell samples pointer targets synchronously for its legacy
// summary. Pointer conversion now runs in the shared animation frame. Probe the
// actual packaged renderer after startup releases the library, over an inherited
// debugging pipe belonging only to this child. No network listener is opened.
export async function runHiddenShellProbe(executable, args, { cwd, env = process.env } = {}) {
  const child = spawn(executable, [...args, '--remote-debugging-pipe'], {
    cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '', buffer = '', nextId = 0, closed = false;
  const pending = new Map();
  child.stdout.on('data', part => { stdout += part; });
  child.stderr.on('data', part => { stderr += part; });
  const rejectPending = reason => {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error(reason)); }
    pending.clear();
  };
  child.stdio[4].on('data', part => {
    buffer += part.toString();
    for (let end; (end = buffer.indexOf('\0')) >= 0;) {
      const raw = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (!raw) continue;
      const message = JSON.parse(raw), p = pending.get(message.id);
      if (!p) continue;
      pending.delete(message.id); clearTimeout(p.timer);
      if (message.error) p.reject(Error(message.error.message)); else p.resolve(message.result);
    }
  });
  child.stdio[3].on('error', () => {});
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (closed) return reject(Error('Probe process closed'));
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  const ended = new Promise(resolve => {
    child.once('error', error => { closed = true; rejectPending(error.message); resolve({ code: null, error: error.message }); });
    child.once('exit', code => { closed = true; rejectPending('Probe process exited'); resolve({ code }); });
  });
  const timeout = setTimeout(() => { if (!closed) child.kill(); }, 35000);
  const probe = (async () => {
    try {
      await send('Browser.getVersion');
      let target;
      for (let i = 0; i < 100 && !target; i++) {
        const { targetInfos } = await send('Target.getTargets');
        target = targetInfos.find(t => t.type === 'page' && t.url.includes('index.html'));
        if (!target) await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (!target) throw Error('Dreamer page not found');
      const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
      const expression = `(async()=>{
        const sleep=ms=>new Promise(r=>setTimeout(r,ms));
        const until=async(fn,n=180)=>{for(let i=0;i<n;i++){const v=fn();if(v)return v;await sleep(50)}return null};
        const readyScene=()=>[...document.querySelectorAll('.scene')].find(s=>{const c=s.__livingLightCard,t=c?.engine.resonanceV6?.state;return c?.visible&&!document.hidden&&(!t||t.exiting||!t.active&&!t.holding)});
        const hover=async()=>{const s=await until(readyScene);if(!s)return {error:'No visible, ready card'};const c=s.__livingLightCard,r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*.8,clientY:r.top+r.height*.5,pointerType:'mouse',bubbles:true}));const immediate=c.pointer.tx;const changed=await until(()=>Math.abs(c.pointer.tx)>.1&&Math.abs(c.pointer.x)>.01,60);const result={immediate,target:c.pointer.tx,position:c.pointer.x,changed:!!changed};s.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));return result};
        const dark=await hover();
        const panel=()=>document.querySelector('#global-settings-panel');
        if(!document.body.classList.contains('global-settings-open'))document.querySelector('[data-destination="settings"]')?.click();
        const appearance=await until(()=>panel()?.querySelector('[data-tab="Appearance"]'),60);if(!appearance)return {dark,error:'Settings unavailable'};
        appearance.click();const lightChoice=await until(()=>panel()?.querySelector('[data-theme-choice="light"]'),60);if(!lightChoice)return {dark,error:'Light theme control unavailable'};
        lightChoice.click();const lightTheme=await until(()=>document.documentElement.dataset.theme==='light',100);
        const light=await hover();
        panel()?.querySelector('[data-cancel]')?.click();
        return {dark,light,lightTheme:!!lightTheme,cards:document.querySelectorAll('.scene').length};
      })()`;
      const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (answer.exceptionDetails) throw Error(answer.exceptionDetails.text);
      return answer.result.value;
    } catch (error) { return { error: error.message }; }
  })();
  const [outcome, result] = await Promise.all([ended, probe]);
  clearTimeout(timeout);
  return { ...outcome, stdout, stderr, probe: result };
}

// These paths are fixed by the hidden shell mode. Refuse to replace any
// unexpected registry instead of overwriting a developer's fixture data.
export async function prepareShellFixture(base) {
  const profile = path.join(base, 'desktop-shell-profile');
  await fs.mkdir(profile, { recursive: true });
  const registry = path.join(profile, 'applications.json');
  const existing = await fs.readFile(registry, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (existing && !JSON.parse(existing).every(row => /^(shell-probe-fixture-|packaged-acceptance-|shell-perf-)/.test(row.id))) {
    throw Error('Refusing to overwrite a non-fixture shell registry');
  }
  const forms = ['01', '02', '15', '16', '17', '18'];
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: `shell-probe-fixture-${i + 1}`, name: `Shell Fixture ${i + 1}`,
    path: path.join(base, 'safe-projects', `project-${i + 1}`),
    version: '1.0.0', git: { commit: 'fixture' }, background: forms[i % forms.length], targets: [],
  }));
  await Promise.all(rows.map(row => fs.mkdir(row.path, { recursive: true })));
  await fs.writeFile(registry, JSON.stringify(rows, null, 2));
  await fs.writeFile(path.join(profile, 'global-settings.json'), JSON.stringify({ theme: 'dark', reducedMotion: 'never', soundMuted: true, soundVolume: 0, startupSoundEnabled: false, dreamReadySoundEnabled: false }));
}
