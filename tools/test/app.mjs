import { readFile } from 'node:fs/promises';
import path from 'node:path';

process.env.SITE_DIR = process.env.SITE_DIR || 'src-tauri';
const { launch, serve, sleep, SITE_DIR } = await import('./cdp.mjs');

const CONFIG_ID = /CONFIG_SHEET_ID = '([^']+)'/.exec(await readFile(path.join(SITE_DIR, 'index.html'), 'utf-8'))[1];
const DATA_ID = 'TESTDATASHEET000000000000001';
const DATA2_ID = 'TESTDATASHEET000000000000002';
const only = process.argv.slice(2);

const toCsv = (rows) => `${rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n')}\r\n`;
const HEADER = ['key', 'v1', 'v2', 'v3', 'v4', '說明'];
function config(extra = [], { version = 'v1', id = DATA_ID } = {}) {
    return toCsv([HEADER, ['data', id, '', version], ['weekly', '2', '14', '神命定之路'], ...extra]);
}
const dataCsv = toCsv([
    ['series', 'chapter', 'order', 'kind', 'text'],
    ['1', '1', '0', 'h', '第一題'], ['1', '1', '1', 't', '人生的奧祕'], ['1', '1', '2', 'p', '第一題的內文，這是一段。'],
    ['2', '14', '0', 'h', '第十四題'], ['2', '14', '1', 't', '神命定之路'], ['2', '14', '2', 'p', '第十四題的內文，這是一段。'],
    ['2', '15', '0', 'h', '第十五題'], ['2', '15', '1', 't', '傳福音'], ['2', '15', '2', 'p', '第十五題的內文，這是一段。'],
]);

function makeNet() {
    const reply = (value) => (typeof value === 'string' ? { status: 200, body: value } : value || { status: 404, body: '' });
    const net = {
        config: config(),
        data: { [DATA_ID]: dataCsv },
        counts: { config: 0, data: 0 },
        handle(url) {
            const m = /\/spreadsheets\/d\/([^/]+)\/export$/.exec(new URL(url).pathname);
            if (!m) return { status: 404, body: '' };
            if (m[1] === CONFIG_ID) { net.counts.config += 1; return reply(net.config); }
            net.counts.data += 1;
            return reply(net.data[m[1]]);
        },
    };
    return net;
}

const results = [];
function eq(actual, expected, label) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label}：得到 ${JSON.stringify(actual)}，預期 ${JSON.stringify(expected)}`);
}
function ok(cond, label) { if (!cond) throw new Error(`${label} 不成立`); }
async function test(name, fn) {
    if (only.length && !only.some((word) => name.includes(word))) return;
    const net = makeNet();
    const b = await launch({ net });
    const started = Date.now();
    try {
        await fn(b, net);
        const bad = b.logs.filter((line) => /^(EXCEPTION|console\.error|HARNESS)/.test(line));
        if (bad.length) throw new Error(`頁面有錯誤輸出：${bad.slice(0, 3).join(' | ')}`);
        results.push([name, 'PASS', `${((Date.now() - started) / 1000).toFixed(1)}s`]);
    } catch (error) {
        await b.shot(`FAIL_app_${name.replace(/[^\w一-鿿]+/g, '_')}`).catch(() => {});
        results.push([name, 'FAIL', error.message]);
    } finally {
        await b.close();
    }
}

const LIST_ONLY = "document.querySelectorAll('#app > .screen').length === 1 && !document.getElementById('bootScreen')";
const BOOT_DONE = "(() => { const s = document.getElementById('bootStatus'); return s && s.textContent !== '載入中…'; })()";
const WEEKLY_TITLE = '系列二 第十四題 （本週進度）';
const stored = (b, key) => b.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
const openMenu = async (b, label) => { await b.tapSel('.menuBtn'); await b.tapText('.iconMenuItem', label); };
const moreItems = async (b) => { await openMenu(b, '更多'); return (await b.texts('.expandedItem')).filter((label) => !label.includes('全螢幕')); };
const setOffline = async (b, enabled) => {
    await openMenu(b, '個人設定');
    await b.tapText('.prefItem .label', '不主動連網');
    if (enabled) {
        eq((await b.state()).overlays, 1, '開啟時出現說明');
        await b.tapText('.gbBtn', '關閉');
    }
    eq(await stored(b, 'offlineMode'), enabled ? '1' : '0', '已記住是否主動連網');
    await b.back();
};

const server = await serve();
try {
    await test('01 首次開啟：連線、存進私有目錄、顯示本週進度', async (b, net) => {
        await b.goto();
        eq((await b.state()).title, WEEKLY_TITLE, '內文標題');
        eq(net.counts, { config: 1, data: 1 }, '請求次數');
        eq(await stored(b, 'file:config.csv'), net.config, '設定已存檔');
        const saved = JSON.parse(await stored(b, 'file:data.json'));
        eq(saved.sources.map((s) => [s.id, s.version, s.csv === dataCsv]), [[DATA_ID, 'v1', true]], '資料已存檔');
        eq([await stored(b, 'dataCache'), await stored(b, 'configCsv')], [null, null], '不再使用舊的存放位置');
        await b.tap(200, 400);
        await b.back();
        eq((await b.texts('.listHead')).slice(0, 2), ['本週進度（系列二）', '系列一'], '列表有本週進度');
    });

    await test('02 之後開啟只讀設定，版本字串有變才重新下載資料', async (b, net) => {
        await b.goto();
        await b.reload();
        eq([(await b.state()).title, net.counts], [WEEKLY_TITLE, { config: 2, data: 1 }], '第二次開啟不下載資料');

        net.config = config([], { version: 'v2' });
        net.data[DATA_ID] = dataCsv.replace('神命定之路', '更新後的篇題');
        await b.reload();
        eq([(await b.texts('.outlineRow'))[1], net.counts.data, (await b.state()).toast], ['更新後的篇題', 2, ''], '版本改變就重新下載');
        eq(JSON.parse(await stored(b, 'file:data.json')).sources[0].version, 'v2', '存檔跟著更新');

        net.config = config([], { version: 'v3' });
        net.data[DATA_ID] = { status: 404, body: '' };
        await b.reload();
        const s = await b.state();
        eq([s.title, s.toast, (await b.texts('.outlineRow'))[1]], [WEEKLY_TITLE, '無法更新，顯示上次的內容', '更新後的篇題'], '資料下載失敗時沿用存檔');
    });

    await test('03 版本字串留白時也只下載一次', async (b, net) => {
        net.config = config([], { version: '' });
        await b.goto();
        await b.reload();
        eq([(await b.state()).title, net.counts], [WEEKLY_TITLE, { config: 2, data: 1 }], '留白不會每次下載');
    });

    await test('04 連不上設定：直接顯示篇題列表', async (b, net) => {
        net.config = config([['title', '存檔標題'], ['defaultTheme', '3']]);
        await b.goto();
        net.config = { fail: true };
        await b.reload(LIST_ONLY, 20000);
        let s = await b.state();
        eq([s.screens, s.title, s.docTitle, s.theme, s.toast], [1, '存檔標題', '存檔標題', '3', '無法連線，顯示已儲存的內容'], '用存檔的設定開在列表');
        eq(net.counts, { config: 3, data: 1 }, '只重試一次，不下載資料');
        eq(await b.texts('.listHead'), ['系列一', '系列二'], '列表沒有本週進度');
        eq(await b.texts('.topicRow .name'), ['人生的奧祕', '神命定之路', '傳福音'], '篇題取自存檔');
        eq(await moreItems(b), ['連線更新'], '更多選單沒有本週進度');
        await b.back();

        await b.tapText('.topicRow .name', '神命定之路');
        s = await b.state();
        eq([s.screens, s.title], [2, '系列二 第十四題'], '內文標題不標本週進度');
        eq((await b.texts('.verseRow .txt'))[0], '第十四題的內文，這是一段。', '內文取自存檔');
        await b.back();
        eq((await b.state()).title, '存檔標題', '返回列表');
        await b.back();
        eq(await b.evaluate('location.href'), 'about:blank', '再返回離開');
    });

    await test('04b 連線沒有回應（逾時）：不重試，6 秒後顯示篇題列表', async (b, net) => {
        await b.goto();
        net.config = new Promise(() => {});
        const started = Date.now();
        await b.reload(LIST_ONLY, 20000);
        const waited = (Date.now() - started) / 1000;
        const s = await b.state();
        eq([s.screens, s.toast], [1, '無法連線，顯示已儲存的內容'], '開在列表');
        eq(net.counts, { config: 2, data: 1 }, '逾時後不再重試');
        ok(waited > 5 && waited < 9, `等待時間約 6 秒（實際 ${waited.toFixed(1)} 秒）`);
    });

    await test('05 不主動連網與連線更新', async (b, net) => {
        await b.goto();
        await setOffline(b, true);
        await b.reload(LIST_ONLY);
        let s = await b.state();
        eq([s.screens, s.title, s.toast, net.counts], [1, '牧養材料', '', { config: 1, data: 1 }], '開啟時完全不連線');
        eq(await b.texts('.listHead'), ['系列一', '系列二'], '列表沒有本週進度');

        net.config = config([['weekly', '2', '15', '']]);
        net.data[DATA_ID] = dataCsv.replace('傳福音', '更新後的篇題');
        await openMenu(b, '更多');
        await b.tapText('.expandedItem', '連線更新');
        await b.waitFor(`${b.READY} && document.querySelector('.titleText') && [...document.querySelectorAll('.titleText')].pop().textContent.includes('本週進度')`, 8000, '更新後就緒');
        await sleep(200);
        s = await b.state();
        eq([s.title, s.toast, net.counts], ['系列二 第十五題 （本週進度）', '已更新', { config: 2, data: 2 }], '連線更新會重新下載設定與資料');
        eq((await b.texts('.outlineRow'))[1], '更新後的篇題', '顯示新資料');
        eq(await stored(b, 'manualUpdate'), null, '更新的記號只用一次');

        await b.reload(LIST_ONLY);
        eq([(await b.state()).screens, net.counts], [1, { config: 2, data: 2 }], '之後仍然不連線');
        eq(await b.texts('.topicRow .name'), ['人生的奧祕', '神命定之路', '更新後的篇題'], '列表用更新後的存檔');

        await setOffline(b, false);
        await b.reload();
        eq([(await b.state()).title, net.counts], ['系列二 第十五題 （本週進度）', { config: 3, data: 2 }], '取消後恢復每次讀設定');
    });

    await test('06 首次開啟就連不上：顯示錯誤與重新載入', async (b, net) => {
        net.config = { fail: true };
        await b.goto(undefined, BOOT_DONE, 60000);
        let s = await b.state();
        ok(s.bootError && s.boot.includes('無法讀取設定'), `錯誤訊息（${s.boot}）`);
        eq(net.counts.data, 0, '沒有下載資料');

        net.config = config();
        await b.tapText('.gbBtn', '重新載入');
        await b.waitFor(b.READY, 8000, '重新載入後就緒');
        s = await b.state();
        eq(s.title, WEEKLY_TITLE, '連上後照常進入');
    });

    await test('07 從 0.1.0 升級：舊的存放位置搬進私有目錄', async (b, net) => {
        const legacy = JSON.stringify({ sources: [{ id: DATA_ID, gid: '', version: 'v1', csv: dataCsv }] });
        net.config = { fail: true };
        await b.goto(undefined, BOOT_DONE, 60000);
        await b.evaluate(`localStorage.setItem('dataCache', ${JSON.stringify(legacy)}); localStorage.setItem('configCsv', ${JSON.stringify(config([['title', '舊版標題']]))})`);
        await b.reload(LIST_ONLY, 20000);
        const s = await b.state();
        eq([s.screens, s.title, s.toast], [1, '舊版標題', '無法連線，顯示已儲存的內容'], '沿用舊版存下的內容');
        eq(net.counts.data, 0, '不必重新下載');
        eq(await stored(b, 'file:data.json'), legacy, '資料已搬移');
        eq([await stored(b, 'dataCache'), await stored(b, 'configCsv')], [null, null], '舊位置已清除');
    });

    await test('08 新設定指到的資料讀不到：退回私有目錄的內容', async (b, net) => {
        await b.goto();
        net.config = config([], { id: DATA2_ID });
        await b.reload(LIST_ONLY, 60000);
        const s = await b.state();
        eq([s.screens, s.toast], [1, '無法連線，顯示已儲存的內容'], '開在列表');
        eq(await b.texts('.topicRow .name'), ['人生的奧祕', '神命定之路', '傳福音'], '篇題取自存檔');
    });
    await test('09 返回鍵（appBack）：列表以外一律退回上一層', async (b, net) => {
        const appBack = async () => { const handled = await b.evaluate('window.appBack()'); await sleep(500); return handled; };
        const top = async () => { const s = await b.state(); return [s.screens, s.overlays, s.title]; };

        await b.goto();
        eq([await appBack(), await top()], [true, [1, 0, '牧養材料']], '剛開啟、沒碰過畫面就按返回：本週進度退回列表');
        eq(await appBack(), false, '在列表才離開 App');
        eq((await b.state()).screens, 1, '列表還在');

        await b.tapText('.topicRow .name', '傳福音');
        await b.tapSel('.menuBtn');
        eq(await top(), [2, 1, '系列二 第十五題'], '內文上開著選單');
        eq([await appBack(), await top()], [true, [2, 0, '系列二 第十五題']], '選單退回內文');
        await openMenu(b, '個人設定');
        await b.tapText('.prefItem .label', '不主動連網');
        eq((await b.state()).overlays, 1, '說明對話框');
        eq([await appBack(), (await b.state()).overlays], [true, 0], '對話框退回個人設定');
        eq([await appBack(), await top()], [true, [2, 0, '系列二 第十五題']], '個人設定退回內文');
        eq([await appBack(), await top()], [true, [1, 0, '牧養材料']], '內文退回列表');
        eq(await appBack(), false, '在列表才離開 App');

        await b.reload(LIST_ONLY);
        eq(await appBack(), false, '不主動連網開在列表：返回就離開 App');
        await b.tapText('.topicRow .name', '人生的奧祕');
        eq([await appBack(), await top()], [true, [1, 0, '牧養材料']], '內文退回列表');
        eq([await appBack(), net.counts], [false, { config: 1, data: 1 }], '在列表才離開 App');
    });

    await test('10 返回鍵（appBack）：開啟時有公告', async (b, net) => {
        const appBack = async () => { const handled = await b.evaluate('window.appBack()'); await sleep(500); return handled; };
        net.config = config([['announcement', '測試公告']]);
        await b.goto();
        let s = await b.state();
        eq([s.screens, s.overlays], [2, 1], '內文上有公告');
        eq(await appBack(), true, '公告退回內文');
        s = await b.state();
        eq([s.screens, s.overlays, s.title], [2, 0, WEEKLY_TITLE], '回到本週進度');
        eq([await appBack(), (await b.state()).title], [true, '牧養材料'], '內文退回列表');
        eq(await appBack(), false, '在列表才離開 App');

        eq(await b.evaluate("(() => { const before = window.appBack; return typeof before; })()"), 'function', 'appBack 存在');
    });
} finally {
    server.kill();
}

const failed = results.filter((r) => r[1] !== 'PASS');
results.forEach((r) => console.log(`${r[1]}  ${r[0]}${r[2] ? `  — ${r[2]}` : ''}`));
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
