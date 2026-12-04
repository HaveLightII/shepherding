/* 用 Chrome DevTools Protocol 驅動 headless Chrome 的小工具，供 run.mjs 使用。不需要安裝任何套件 */
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const WORK = path.join(os.tmpdir(), 'shepherdingTest');
export const OUT = path.join(WORK, 'out');
/* 預設測 site/index.html；SITE_DIR=. 改測根目錄的 index.html（GitHub Pages 緩衝期版本） */
export const SITE_DIR = path.resolve(REPO, process.env.SITE_DIR || 'site');
export const SITE_PORT = 8765;
export const SITE_URL = `http://127.0.0.1:${SITE_PORT}/index.html`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function serve() {
    const server = spawn('python3', ['-m', 'http.server', String(SITE_PORT), '--bind', '127.0.0.1', '--directory', SITE_DIR], { stdio: 'ignore' });
    for (let i = 0; i < 40; i += 1) {
        await sleep(150);
        try { if ((await fetch(SITE_URL)).ok) return server; } catch (e) { /* 尚未就緒 */ }
    }
    throw new Error('http.server 沒有啟動');
}

/* net.handle(url) 回傳 { status, body } 或 { fail: true }；回傳 null 表示放行到真實網路 */
export async function launch({ width = 412, height = 915, dpr = 2, mobile = true, port = 9341, net = null } = {}) {
    await mkdir(OUT, { recursive: true });
    const profile = await mkdtemp(path.join(WORK, 'profile-'));
    const chrome = spawn('/usr/bin/google-chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
        '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
    let info = null;
    for (let i = 0; i < 80 && !info; i += 1) {
        await sleep(200);
        try { info = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch (e) { info = null; }
    }
    if (!info) throw new Error('Chrome 沒有啟動');
    const page = info.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let nextId = 0;
    const waiting = new Map();
    const handlers = [];
    const logs = [];
    const requested = [];
    ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && waiting.has(msg.id)) {
            const { resolve, reject } = waiting.get(msg.id); waiting.delete(msg.id);
            if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
        } else if (msg.method) handlers.forEach((fn) => fn(msg));
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });

    await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
    if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    if (net) {
        await send('Fetch.enable', { patterns: [{ urlPattern: 'https://docs.google.com/*' }, { urlPattern: 'https://*.googleusercontent.com/*' }, { urlPattern: 'https://redirect-target.test/*' }] });
    }
    handlers.push(async (msg) => {
        if (msg.method === 'Fetch.requestPaused') {
            const url = msg.params.request.url;
            requested.push(url);
            try {
                const reply = await net.handle(url);
                if (reply === null) {
                    await send('Fetch.continueRequest', { requestId: msg.params.requestId });
                } else if (reply.fail) {
                    await send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'ConnectionRefused' });
                } else {
                    await send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: reply.status,
                        responseHeaders: [{ name: 'Content-Type', value: reply.type || 'text/csv; charset=utf-8' }, { name: 'Access-Control-Allow-Origin', value: '*' }],
                        body: Buffer.from(reply.body || '', 'utf-8').toString('base64') });
                }
            } catch (e) { logs.push('HARNESS ' + e.message); }
        } else if (msg.method === 'Runtime.exceptionThrown') {
            logs.push('EXCEPTION ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
        } else if (msg.method === 'Runtime.consoleAPICalled') {
            logs.push('console.' + msg.params.type + ' ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
        } else if (msg.method === 'Log.entryAdded') {
            logs.push('log ' + msg.params.entry.level + ' ' + msg.params.entry.text);
        }
    });

    const evaluate = async (expression) => {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
    };
    const waitFor = async (expression, timeout = 8000, label = expression) => {
        const until = Date.now() + timeout;
        while (Date.now() < until) {
            try { if (await evaluate(expression)) return; } catch (e) { /* 換頁中 */ }
            await sleep(80);
        }
        throw new Error('等不到：' + label);
    };
    const READY = "document.querySelectorAll('#app > .screen').length >= 2 && !document.getElementById('bootScreen')";
    const goto = async (url = SITE_URL, ready = READY, timeout = 8000) => { await send('Page.navigate', { url }); if (ready) await waitFor(ready, timeout, '頁面就緒'); await sleep(150); };
    const reload = async (ready = READY, timeout = 8000) => { await send('Page.reload'); await sleep(200); if (ready) await waitFor(ready, timeout, '重新整理後就緒'); await sleep(150); };
    const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(OUT, `${name}.png`), Buffer.from(r.data, 'base64')); };
    const tap = async (x, y) => {
        if (mobile) {
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        }
        await sleep(400);
    };
    const longPress = async (x, y, ms = 750) => {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await sleep(ms);
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(400);
    };
    const rightClick = async (x, y) => {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 });
        await sleep(400);
    };
    const drag = async (x1, y1, x2, y2, steps = 8) => {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] });
        for (let i = 1; i <= steps; i += 1) {
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + (x2 - x1) * i / steps, y: y1 + (y2 - y1) * i / steps }] });
            await sleep(20);
        }
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(600);
    };
    const VIS = "(e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'";
    const center = (selector, index = 0) => evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(${VIS})[${index}]; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }; })()`);
    const tapSel = async (selector, index = 0) => { const p = await center(selector, index); if (!p) throw new Error('找不到：' + selector); await tap(p.x, p.y); };
    const tapText = async (selector, text) => {
        const p = await evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(${VIS}).find((e) => e.textContent.trim() === ${JSON.stringify(text)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }; })()`);
        if (!p) throw new Error(`找不到：${selector} "${text}"`);
        await tap(p.x, p.y);
    };
    const texts = (selector) => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(${VIS}).map((e) => e.textContent)`);
    const back = async () => { await evaluate('setTimeout(() => history.back(), 0)'); await sleep(700); };
    const state = () => evaluate(`(() => { const vis = ${VIS}; const screens = [...document.querySelectorAll('#app > .screen')]; const top = screens.filter(vis).pop(); const boot = document.getElementById('bootStatus'); return { screens: screens.length, overlays: document.querySelectorAll('#app > .overlay').length, title: top ? (top.querySelector('.titleText, .windowTitle') || {}).textContent : null, rows: top ? top.querySelectorAll('.listView > *, .jumpGrid > *, .prefList > *').length : 0, boot: boot ? boot.textContent : null, bootError: boot ? boot.classList.contains('error') : false, toast: (document.querySelector('.toast.show') || {}).textContent || '', theme: document.getElementById('app').dataset.theme, fs: document.getElementById('app').style.getPropertyValue('--fs'), depth: history.state && history.state.depth, href: location.href, docTitle: document.title }; })()`);
    const close = async () => { try { await send('Browser.close'); } catch (e) { /* 已關閉 */ } chrome.kill(); await sleep(300); await rm(profile, { recursive: true, force: true }).catch(() => {}); };
    return { send, evaluate, waitFor, goto, reload, shot, tap, tapSel, tapText, texts, longPress, rightClick, drag, center, back, state, logs, requested, close, READY };
}
