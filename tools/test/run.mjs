/*
 * 閱讀網頁的自動測試。攔截對 Google 試算表的請求並回傳本機 CSV，只有最後一項會連到線上試算表。
 *
 * 用法：
 *     node tools/test/run.mjs            全部執行
 *     node tools/test/run.mjs 排程 04    只執行名稱含這些字的項目
 *     SITE_DIR=. node tools/test/run.mjs 改測根目錄的 index.html
 *
 * 需要 node 22 以上、/usr/bin/google-chrome、python3。截圖輸出到系統暫存目錄的 shepherdingTest/out。
 * 測試資料取自 data/；沒有這個資料夾時改為下載線上的資料試算表。
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { launch, serve, sleep, REPO, WORK, SITE_URL } from './cdp.mjs';

const CONFIG_ID = /CONFIG_SHEET_ID = '([^']+)'/.exec(await readFile(path.join(REPO, 'site/index.html'), 'utf-8'))[1];
const DATA_ID = 'TESTDATASHEET000000000000001';
const DATA2_ID = 'TESTDATASHEET000000000000002';
const NOTICE = '本套牧養材料，係為幫助聖徒傳揚福音並實行生機牧養而編成。僅供聖徒傳福音與聖徒追求使用，版權屬於台灣福音書房。';
/* 測試資料：有 data/ 就用它匯出；沒有就下載線上的資料試算表，兩者內容相同 */
let dataCsv;
if (existsSync(path.join(REPO, 'data'))) {
    execFileSync('python3', [path.join(REPO, 'tools/buildCsv.py'), path.join(REPO, 'data'), WORK], { stdio: 'ignore' });
    dataCsv = await readFile(path.join(WORK, 'data.csv'), 'utf-8');
} else {
    const sheetCsv = async (id) => {
        const response = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv`);
        if (!response.ok) throw new Error(`讀不到試算表 ${id}：HTTP ${response.status}`);
        return response.text();
    };
    const liveDataId = /^data,([^,\r\n]+)/m.exec(await sheetCsv(CONFIG_ID))?.[1];
    if (!liveDataId) throw new Error('線上設定試算表沒有 data 列，請先執行 dumpAll.py 取得 data/');
    dataCsv = await sheetCsv(liveDataId);
}
const only = process.argv.slice(2);

const toCsv = (rows) => `${rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n')}\r\n`;
const HEADER = ['key', 'v1', 'v2', 'v3', 'v4', '說明'];
const WEEKLY = ['weekly', '2', '14', '神命定之路'];
function config(extra = [], { version = 'v1', weekly = WEEKLY, gid = '' } = {}) {
    return toCsv([HEADER, ['data', DATA_ID, gid, version], ...(weekly ? [weekly] : []), ...extra]);
}
const day = (offset, sep = '-') => {
    const d = new Date(Date.now() + 8 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
    return sep === '-' ? d : d.split('-').map(Number).join(sep);
};

function makeNet() {
    const reply = (value) => {
        if (typeof value === 'function') return reply(value());
        if (typeof value === 'string') return { status: 200, body: value };
        return value || { status: 404, body: '' };
    };
    const net = {
        config: config(),
        data: { [DATA_ID]: dataCsv },
        counts: { config: 0, data: 0 },
        searches: [],
        handle(url) {
            const u = new URL(url);
            if (u.hostname === 'redirect-target.test') return { status: 200, type: 'text/html', body: '<title>moved</title>moved' };
            const m = /\/spreadsheets\/d\/([^/]+)\/export$/.exec(u.pathname);
            if (!m) return { status: 404, body: '' };
            net.searches.push(`${m[1] === CONFIG_ID ? 'config' : m[1]}${u.search}`);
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
async function test(name, options, fn) {
    if (only.length && !only.some((word) => name.includes(word))) return;
    const net = options.real ? null : makeNet();
    const b = await launch({ ...options, net });
    const started = Date.now();
    try {
        await fn(b, net);
        const bad = b.logs.filter((line) => /^(EXCEPTION|console\.error|HARNESS)/.test(line));
        if (bad.length) throw new Error(`頁面有錯誤輸出：${bad.slice(0, 3).join(' | ')}`);
        results.push([name, 'PASS', `${((Date.now() - started) / 1000).toFixed(1)}s`]);
    } catch (error) {
        await b.shot(`FAIL_${name.replace(/[^\w一-鿿]+/g, '_')}`).catch(() => {});
        results.push([name, 'FAIL', error.message]);
    } finally {
        await b.close();
    }
}
const BOOT_DONE = "(() => { const s = document.getElementById('bootStatus'); return s && s.textContent !== '載入中…'; })()";
const openMenu = async (b, label) => { await b.tapSel('.menuBtn'); await b.tapText('.iconMenuItem', label); };
const openMore = async (b, label) => { await openMenu(b, '更多'); await b.tapText('.expandedItem', label); };

const server = await serve();
try {
    await test('01 啟動顯示本週進度、返回列表、再返回離開', {}, async (b, net) => {
        await b.goto();
        let s = await b.state();
        eq(s.title, '系列二 第十四題 （本週進度）', '內文標題');
        eq((await b.texts('.outlineRow')).slice(0, 2), ['第十四題', '神命定之路'], '開頭兩個標題');
        ok((await b.texts('.verseRow .txt')).length > 5, '有內文段落');
        eq(await b.texts('.noticeRow'), [NOTICE], '內文末尾宣告');
        eq(net.counts, { config: 1, data: 1 }, '請求次數');
        eq(net.searches, ['config?format=csv', `${DATA_ID}?format=csv`], '不帶 gid 參數');
        await b.tap(200, 400);
        await b.back();
        s = await b.state();
        eq(s.title, '牧養材料', '列表標題');
        eq((await b.texts('.listHead')).slice(0, 3), ['本週進度（系列二）', '系列一', '系列二'], '列表分組');
        eq((await b.texts('.listHead')).length, 7, '分組數');
        const nos = await b.texts('.topicRow .no');
        const names = await b.texts('.topicRow .name');
        eq(nos.length, 97, '篇題列數');
        eq([nos[0], names[0], nos[1], names[1]], ['第十四題', '神命定之路', '第一題', '人生的奧祕'], '前兩列');
        ok(names.includes('『和彼得』') && names.includes('事實、信心與經歷'), '兩篇拆出的篇題');
        ok(names.every((name) => name.length > 0), '每篇都有篇題');
        await b.back();
        eq(await b.evaluate('location.href'), 'about:blank', '再返回離開頁面');
    });

    await test('02 排程', {}, async (b, net) => {
        net.config = config([
            ['schedule', day(-10), '1', '1', '十天前'],
            ['schedule', day(-1), '1', '2', '昨天的主題'],
            ['schedule', day(1), '1', '3', '明天的主題'],
            ['schedule', '不是日期', '1', '4', 'x'],
            ['schedule', day(-1), 'x', '4', 'x'],
        ]);
        await b.goto();
        eq((await b.state()).title, '系列一 第二題 （本週進度）', '取已到期且最晚的一列');
        await b.tap(200, 400); await b.back();
        eq([(await b.texts('.listHead'))[0], (await b.texts('.topicRow .name'))[0]], ['本週進度（系列一）', '昨天的主題'], '列表的本週進度');

        net.config = config([['schedule', day(-1), '1', '2', '昨天'], ['schedule', day(0, '/'), '3', '6', '']]);
        await b.reload();
        eq((await b.state()).title, '系列三 第六題 （本週進度）', '今天生效、斜線日期');
        await b.tap(200, 400); await b.back();
        eq((await b.texts('.topicRow .name'))[0], '『和彼得』', '主題留白時用資料的篇題');

        net.config = config([['schedule', day(-3), '1', '5', ''], ['schedule', day(-1), '9', '9', '不存在的篇']]);
        await b.reload();
        eq((await b.state()).title, '系列一 第五題 （本週進度）', '指向不存在篇目的列被略過');

        net.config = config([['schedule', day(1), '1', '3', ''], ['schedule', day(30), '1', '4', '']]);
        await b.reload();
        eq((await b.state()).title, '系列二 第十四題 （本週進度）', '排程都還沒到期時用 weekly');

        net.config = config([['schedule', day(-2), '1', '7', '前'], ['schedule', day(-2), '1', '8', '後']]);
        await b.reload();
        eq((await b.state()).title, '系列一 第八題 （本週進度）', '同一天取後面的列');
    });

    await test('03 設定缺項、不合法與自訂值', {}, async (b, net) => {
        net.config = toCsv([['data', DATA_ID, '', 'v1']]);
        await b.goto();
        let s = await b.state();
        eq([s.title, s.docTitle, s.theme, s.fs], ['系列一 第一題 （本週進度）', '牧養材料', '4', '1.0'], '只有 data 列時全用預設');

        net.config = config([
            ['defaultTheme', '9'], ['defaultFontSize', 'abc'], ['defaultShowOutline', 'maybe'],
            ['redirect', 'http://redirect-target.test/x'], ['redirect', 'javascript:alert(1)'], ['redirect', 'redirect-target.test'],
            ['schedule', '2026-13-40', '1', '1', ''], ['title', ''], ['seriesLabel', ''], ['notice', '   '],
            ['unknownKey', 'x'], ['#weekly', '3', '3', ''], ['', 'x'], ['data', '太短', '', ''], ['data', DATA2_ID, 'abc', ''],
        ], { weekly: ['weekly', 'x', 'y', 'z'] });
        await b.reload();
        s = await b.state();
        eq([s.title, s.docTitle, s.theme, s.fs, s.href], ['系列一 第一題 （本週進度）', '牧養材料', '4', '1.0', SITE_URL], '不合法的值全用預設');
        ok((await b.texts('.outlineRow')).length > 0, '綱目照預設顯示');
        eq(await b.texts('.noticeRow'), [NOTICE], '宣告留白時用預設');
        eq(net.counts.data, 1, '不合法的 data 列不會發請求');

        net.config = config([
            ['defaultTheme', '1'], ['defaultFontSize', '1.4'], ['defaultShowOutline', '0'],
            ['title', '測試標題'], ['notice', '測試宣告'], ['credit', '測試致謝'], ['briefly', '第一段'], ['briefly', '第二段'],
            ['seriesLabel', 'S{n}'], ['chapterLabel', '{n}.'], ['seriesName', '1', '福音系列'],
        ], { weekly: ['WEEKLY', '１', '２', ''] });
        await b.reload();
        s = await b.state();
        eq([s.title, s.docTitle, s.theme, s.fs], ['福音系列 2. （本週進度）', '測試標題', '1', '1.4'], '自訂值與全形數字');
        eq((await b.texts('.outlineRow')).length, 0, '預設不顯示綱目');
        eq(await b.texts('.noticeRow'), ['測試宣告'], '自訂宣告');
        await openMenu(b, '關於');
        eq(await b.texts('.aboutBody p'), ['測試標題\n閱讀網頁', '測試宣告', '測試致謝'], '關於頁');
        await b.tapText('.gbBtn', '簡說');
        eq([await b.texts('.dialogTitle'), await b.texts('.dialogMessage')], [['測試標題 簡說'], ['第一段\n\n第二段']], '簡說');
        await b.back(); await b.back(); await b.back();
        s = await b.state();
        eq(s.title, '測試標題', '列表標題');
        eq((await b.texts('.listHead')).slice(0, 3), ['本週進度（福音系列）', '福音系列', 'S2'], '系列名稱');
        eq((await b.texts('.topicRow .no')).slice(0, 2), ['2.', '1.'], '題號樣式');
        await openMenu(b, '跳選篇題');
        eq(await b.texts('.jumpGrid .gbBtn'), ['1', '2', '3', '4', '5', '6'], '跳選鈕用阿拉伯數字');
    });

    await test('04a 設定讀取失敗（無快取）', {}, async (b, net) => {
        net.config = { status: 500, body: 'oops' };
        await b.goto(SITE_URL, BOOT_DONE, 25000);
        let s = await b.state();
        ok(s.bootError && s.boot.startsWith('錯誤: 無法讀取設定（HTTP 500）'), `500 的錯誤訊息（${s.boot}）`);
        eq(net.counts.config, 4, '500 會重試三次');
        eq(await b.texts('#bootStatus .gbBtn'), ['重新載入'], '有重新載入鈕');

        net.counts.config = 0; net.config = { status: 401, body: '<html>login</html>', type: 'text/html' };
        await b.reload(BOOT_DONE);
        s = await b.state();
        ok(s.boot.startsWith('錯誤: 無法讀取設定（HTTP 401）'), `401 的錯誤訊息（${s.boot}）`);
        eq(net.counts.config, 1, '401 不重試');

        net.config = { status: 200, body: '<!DOCTYPE html><html><body>Sign in</body></html>', type: 'text/html' };
        await b.reload(BOOT_DONE);
        ok((await b.state()).boot.startsWith('錯誤: 無法讀取設定（回應不是 CSV）'), 'HTML 回應視為失敗');

        net.config = toCsv([HEADER, WEEKLY, ['title', '沒有資料列']]);
        await b.reload(BOOT_DONE);
        ok((await b.state()).boot.startsWith('錯誤: 無法讀取設定（設定缺少 data 列）'), '缺 data 列');

        net.config = 'hello,world\r\n1,2\r\n';
        await b.reload(BOOT_DONE);
        ok((await b.state()).boot.startsWith('錯誤: 無法讀取設定（設定內容無法辨識）'), '無法辨識的內容');

        net.config = config(); net.data[DATA_ID] = { status: 404, body: '' };
        await b.reload(BOOT_DONE);
        ok((await b.state()).boot.startsWith('錯誤: 無法讀取資料（HTTP 404）'), '資料讀不到且無快取');

        net.data[DATA_ID] = 'series,chapter,order,kind,text\r\nx,y,z,p,不是資料\r\n';
        await b.reload(BOOT_DONE);
        ok((await b.state()).boot.startsWith('錯誤: 無法讀取資料（資料內容無法辨識）'), '資料內容不對');

        net.data[DATA_ID] = dataCsv;
        await b.tapSel('#bootStatus .gbBtn');
        await b.waitFor(b.READY, 8000, '按重新載入後恢復');
        eq((await b.state()).title, '系列二 第十四題 （本週進度）', '恢復後顯示本週進度');
    });

    await test('04b 遇到 429 與斷線會重試', {}, async (b, net) => {
        let left = 2;
        net.config = () => (left-- > 0 ? { status: 429, body: 'slow down' } : config());
        let dataLeft = 1;
        net.data[DATA_ID] = () => (dataLeft-- > 0 ? { fail: true } : dataCsv);
        await b.goto(SITE_URL, b.READY, 25000);
        eq((await b.state()).title, '系列二 第十四題 （本週進度）', '重試後成功');
        eq(net.counts, { config: 3, data: 2 }, '請求次數');
        eq((await b.state()).toast, '', '成功時不提示');
    });

    await test('04c 讀取失敗（有快取）', {}, async (b, net) => {
        net.config = config([['title', '快取標題'], ['defaultTheme', '3']]);
        await b.goto();
        eq(net.counts, { config: 1, data: 1 }, '第一次載入');

        net.config = { fail: true };
        await b.reload(b.READY, 15000);
        let s = await b.state();
        eq([s.title, s.docTitle, s.theme, s.toast], ['系列二 第十四題 （本週進度）', '快取標題', '3', '無法更新，顯示上次的內容'], '設定讀不到時用上次的版本');
        eq(net.counts, { config: 3, data: 1 }, '有快取時只重試一次，資料不重抓');

        net.config = config([['title', '新標題']], { version: 'v2' });
        net.data[DATA_ID] = { status: 404, body: '' };
        await b.reload();
        s = await b.state();
        eq([s.title, s.docTitle, s.toast], ['系列二 第十四題 （本週進度）', '新標題', '無法更新，顯示上次的內容'], '資料下載失敗時沿用舊資料');
        eq(net.counts.data, 2, '版本改變有嘗試下載');

        net.data[DATA_ID] = dataCsv.replace('2,14,1,t,神命定之路', '2,14,1,t,更新後的篇題');
        await b.reload();
        s = await b.state();
        eq([(await b.texts('.outlineRow'))[1], s.toast, net.counts.data], ['更新後的篇題', '', 3], '下次開啟會再試並成功');
    });

    await test('05a maintenance 與 redirect', {}, async (b, net) => {
        net.config = config([['maintenance', '系統維護中\n請稍後再來']]);
        await b.goto(SITE_URL, BOOT_DONE);
        let s = await b.state();
        eq([s.boot, s.bootError, s.screens, net.counts.data], ['系統維護中\n請稍後再來', false, 1, 0], '維護訊息');
        await b.shot('05_maintenance');

        net.config = config([['redirect', 'https://redirect-target.test/new?a=1'], ['maintenance', '維護']]);
        await b.reload(null);
        await b.waitFor("location.href === 'https://redirect-target.test/new?a=1'", 8000, '轉址');
        eq(net.counts.data, 0, '轉址時不載入資料');
    });

    await test('05b announcement', {}, async (b, net) => {
        const message = '本週聚會改到週六\n「請留意」, 謝謝 "大家"';
        net.config = config([['announcement', message]]);
        await b.goto();
        let s = await b.state();
        eq([s.overlays, await b.texts('.dialogTitle'), await b.texts('.dialogMessage')], [1, ['公告'], [message]], '公告對話框');
        await b.shot('05_announcement');
        await b.tapText('.dialogButtons .gbBtn', '關閉');
        s = await b.state();
        eq([s.overlays, s.title], [0, '系列二 第十四題 （本週進度）'], '關閉後看到本週進度');
        await b.back();
        eq((await b.state()).title, '牧養材料', '關閉公告後返回到列表');
        await b.reload();
        eq((await b.state()).overlays, 0, '同一段公告不再出現');

        net.config = config([['announcement', '第二則公告']]);
        await b.reload();
        eq(await b.texts('.dialogMessage'), ['第二則公告'], '文字改變會再出現');
        await b.tapSel('.dialogMessage');
        await b.back();
        eq((await b.state()).overlays, 0, '按返回鍵關閉公告');
        await b.reload();
        eq((await b.state()).overlays, 0, '用返回鍵關閉也算看過');

        net.config = config([['announcement', '']]);
        await b.reload();
        eq((await b.state()).overlays, 0, '留白時不顯示');
    });

    await test('06 版本字串、gid 與多個資料來源', {}, async (b, net) => {
        await b.goto();
        await b.reload();
        await b.reload();
        eq(net.counts, { config: 3, data: 1 }, '版本不變時不重新下載資料');

        net.config = config([], { version: 'v2' });
        net.data[DATA_ID] = dataCsv.replace('2,14,1,t,神命定之路', '2,14,1,t,新的篇題');
        await b.reload();
        eq([net.counts.data, (await b.texts('.outlineRow'))[1]], [2, '新的篇題'], '版本改變時重新下載');
        await b.reload();
        eq(net.counts.data, 2, '新版本也會快取');

        net.config = config([], { version: '' });
        await b.reload(); await b.reload();
        eq(net.counts.data, 4, '版本留白時每次都下載');

        net.config = config([], { version: 'v3', gid: '12345' });
        await b.reload();
        eq(net.searches[net.searches.length - 1], `${DATA_ID}?format=csv&gid=12345`, '有填 gid 才帶參數');

        net.data[DATA2_ID] = toCsv([
            ['series', 'chapter', 'order', 'kind', 'text'],
            ['7', '1', '2', 'p', '新系列的內文，排在後面。'], ['7', '1', '0', 'h', '第一題'], ['7', '1', '1', 't', '新系列的篇題'],
            ['1', '1', '0', 'h', '第一題'], ['1', '1', '1', 't', '被取代的篇題'], ['1', '1', '2', 'p', '被取代的內文，含逗號, 與 "引號"。\n第二行'],
        ]);
        net.config = toCsv([HEADER, ['data', DATA_ID, '', 'v3'], ['data', DATA2_ID, '', 'a'], ['weekly', '7', '1', '']]);
        await b.reload();
        eq((await b.state()).title, '系列七 第一題 （本週進度）', '第二個來源的新系列');
        eq([await b.texts('.outlineRow'), await b.texts('.verseRow .txt')], [['第一題', '新系列的篇題'], ['新系列的內文，排在後面。']], '依 order 排序');
        await b.tap(200, 400); await b.back();
        const names = await b.texts('.topicRow .name');
        eq([names.length, names[0], names[1], (await b.texts('.listHead')).pop()], [98, '新系列的篇題', '被取代的篇題', '系列七'], '合併後的列表');
        await b.tapSel('.topicRow', 1);
        eq(await b.texts('.verseRow .txt'), ['被取代的內文，含逗號, 與 "引號"。\n第二行'], '後面的來源整篇取代、儲存格內換行');
    });

    await test('07a 書籤、複製、搜尋', {}, async (b) => {
        await b.goto();
        await b.evaluate("navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }");
        const verse = (await b.texts('.verseRow .txt'))[3];
        let p = await b.center('.verseRow', 3);
        await b.longPress(p.x, p.y);
        eq(await b.texts('.popupItem'), ['標記書籤', '複製文字'], '長按選單');
        await b.tapText('.popupItem', '標記書籤');
        eq((await b.state()).toast, '書籤已標記', '提示');
        eq(await b.evaluate("document.querySelectorAll('.verseRow.marked').length"), 1, '段落有書籤記號');
        await sleep(900);
        p = await b.center('.verseRow', 3);
        await b.longPress(p.x, p.y);
        await b.tapText('.popupItem', '複製文字');
        eq(await b.evaluate('window.__copied'), `${verse} 系列二 第十四題`, '複製的文字');
        await sleep(900);
        p = await b.center('.outlineRow', 2);
        await b.longPress(p.x, p.y);
        await b.tapText('.popupItem', '標記書籤');
        eq((await b.state()).toast, '大綱不能標記書籤', '小標題不能標記');

        const block = await b.evaluate("Number(document.querySelector('.verseRow.marked').dataset.block)");
        eq(JSON.parse(await b.evaluate("localStorage.getItem('bookmarks')")).map((m) => [m.key, m.block, m.ref]), [['2-14', block, '二 14']], '書籤以 系列-題號 為鍵');
        await b.reload();
        eq(await b.evaluate("document.querySelectorAll('.verseRow.marked').length"), 1, '重新整理後書籤還在');
        await openMenu(b, '書籤列表');
        eq([(await b.state()).title, await b.texts('.refRow .ref')], ['書籤列表', ['二 14']], '書籤列表');
        await b.tapSel('.refRow');
        await sleep(300);
        eq(await b.evaluate(`(() => { const lists = document.querySelectorAll('.screen:not(.covered) .listView'); const list = lists[lists.length - 1]; const row = list.querySelector('[data-block="${block}"]'); return list.scrollTop > 0 && Math.abs(list.scrollTop - row.offsetTop) < 2; })()`), true, '從書籤開啟會捲到該段');
        await b.back();
        p = await b.center('.refRow');
        await b.longPress(p.x, p.y);
        await b.tapText('.popupItem', '刪除書籤');
        eq([(await b.texts('.refRow')).length, (await b.state()).toast], [0, '書籤已刪除'], '刪除書籤');
        await b.back();

        await openMenu(b, '全文搜尋');
        await b.evaluate("document.querySelector('.gbEdit').value = '神命定之路'");
        await b.tapText('.searchBar .gbBtn', '全文搜尋');
        const hits = await b.texts('.refRow .ref');
        eq(hits, ['五 9', '六 11'], '搜尋結果只含內文、不含標題');
        await b.evaluate("document.querySelector('.gbEdit').value = '恩典 信心'");
        await b.tapText('.searchBar .gbBtn', '全文搜尋');
        const wild = await b.texts('.refRow .txt');
        ok(wild.length > 0 && wild.every((t) => t.length <= 72), `空白當萬用字元（${wild.length} 筆）`);
        await b.evaluate("document.querySelector('.gbEdit').value = '要你們結果子'");
        await b.tapText('.searchBar .gbBtn', '全文搜尋');
        eq((await b.texts('.refRow .ref'))[0], '二 14', '康熙部首字元也搜得到');
        await b.tapSel('.refRow');
        const s = await b.state();
        ok(s.title.startsWith('系列二 第十四題'), `點搜尋結果開啟該篇（${s.title}）`);
        await b.back(); await b.back();
        await openMenu(b, '全文搜尋');
        eq(await b.evaluate("document.querySelector('.gbEdit').value"), '要你們結果子', '記住上次的搜尋字詞');
        ok((await b.texts('.refRow')).length > 0, '重新開啟時直接顯示結果');
    });

    await test('07b 跳選、上下題、段落、本週進度', {}, async (b) => {
        await b.goto();
        await openMenu(b, '跳選篇題');
        eq(await b.texts('.jumpGrid .gbBtn'), ['一', '二', '三', '四', '五', '六'], '系列鈕');
        await b.tapText('.jumpGrid .gbBtn', '三');
        await sleep(400);
        eq((await b.texts('.jumpGrid .gbBtn')).length, 16, '題號鈕');
        await b.drag(40, 500, 380, 500);
        eq(await b.texts('.jumpGrid .gbBtn'), ['一', '二', '三', '四', '五', '六'], '向右滑動返回');
        await b.tapText('.jumpGrid .gbBtn', '二');
        await sleep(400);
        await b.tapText('.jumpGrid .gbBtn', '1');
        await sleep(400);
        eq((await b.state()).title, '系列二 第一題', '跳選開啟');

        await openMore(b, '段落');
        const sections = await b.texts('.dialogItem .text');
        ok(sections.length > 3 && sections[0] === '第一題' && !sections.includes('37'), `段落排除純數字（${sections.length} 項）`);
        ok((await b.texts('.outlineRow')).includes('37'), '純數字小標題仍顯示在內文');
        await b.tapText('.dialogItem .text', sections[4]);
        ok(await b.evaluate("(() => { const lists = document.querySelectorAll('.screen:not(.covered) .listView'); return lists[lists.length - 1].scrollTop > 0; })()"), '點段落會捲動');

        await b.tapSel('.footBtn.prev');
        eq((await b.state()).title, '系列二 第一題', '第一題沒有上一題');
        await b.tapSel('.footBtn.next'); await b.tapSel('.footBtn.next');
        eq((await b.state()).title, '系列二 第三題', '下一題');
        ok(await b.evaluate("(() => { const lists = document.querySelectorAll('.screen:not(.covered) .listView'); return lists[lists.length - 1].scrollTop === 0; })()"), '換題後回到頂端');
        await b.tapSel('.footBtn.prev');
        eq((await b.state()).title, '系列二 第二題', '上一題');
        for (let i = 0; i < 16; i += 1) await b.tapSel('.footBtn.next');
        eq((await b.state()).title, '系列二 第十六題', '最後一題沒有下一題');

        await openMore(b, '本週進度');
        eq((await b.state()).title, '系列二 第十四題 （本週進度）', '更多 > 本週進度');
    });

    await test('07c 個人設定與預設值', {}, async (b, net) => {
        net.config = config([['defaultTheme', '1'], ['defaultFontSize', '1.6']]);
        await b.goto();
        let s = await b.state();
        eq([s.theme, s.fs, await b.evaluate("localStorage.getItem('theme')")], ['1', '1.6', null], '沒存過設定時跟著設定檔，且不寫入');
        await openMenu(b, '個人設定');
        await b.tapText('.prefItem .label', '佈景主題');
        eq([(await b.texts('.dialogItem')).length, await b.evaluate("document.querySelector('.dialogItem[aria-checked=true]').textContent")], [5, '米黃色'], '主題選單');
        await b.tapText('.dialogItem .text', '純白色');
        s = await b.state();
        eq([s.theme, s.fs, await b.evaluate("localStorage.getItem('theme')"), await b.evaluate("localStorage.getItem('bookFontsize')")], ['2', '1.6', '2', null], '只存有改的那一項');
        await b.tapText('.prefItem .label', '顯示綱目');
        await b.back();
        eq([(await b.texts('.outlineRow')).length, await b.evaluate("localStorage.getItem('showOutline')")], [0, '0'], '關閉綱目');

        net.config = config([['defaultTheme', '5'], ['defaultFontSize', '1.2'], ['defaultShowOutline', '1']]);
        await b.reload();
        s = await b.state();
        eq([s.theme, s.fs, (await b.texts('.outlineRow')).length], ['2', '1.2', 0], '存過的不受設定檔影響，沒存過的跟著變');
        await openMenu(b, '個人設定');
        await b.tapText('.prefItem .label', '字體大小');
        await b.tapText('.dialogItem .text', '特大');
        eq([(await b.state()).fs, await b.evaluate("localStorage.getItem('bookFontsize')")], ['2.0', '2.0'], '字體大小');
    });

    await test('07d 重新整理後的返回層級', {}, async (b) => {
        await b.goto();
        await openMenu(b, '關於');
        await b.tapText('.gbBtn', '簡說');
        eq(await b.evaluate('history.state.depth'), 3, '重新整理前的深度');
        await b.reload();
        await sleep(500);
        let s = await b.state();
        eq([s.title, s.overlays, s.depth], ['系列二 第十四題 （本週進度）', 0, 1], '重新整理後回到本週進度、深度歸位');
        await b.tap(200, 400);
        await b.back();
        eq((await b.state()).title, '牧養材料', '返回到列表');
        await b.tapSel('.topicRow', 5);
        ok((await b.state()).title.startsWith('系列一 第五題'), '從列表開啟');
        await b.back(); await b.back();
        eq(await b.evaluate('location.href'), 'about:blank', '再返回離開頁面');
    });

    await test('08 不會把設定或資料當成 HTML 執行', {}, async (b, net) => {
        const evil = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
        net.config = config([['title', evil], ['notice', evil], ['credit', evil], ['briefly', evil], ['announcement', evil], ['seriesLabel', `${evil}{zh}`], ['seriesName', '2', evil]], { weekly: ['weekly', '2', '14', evil] });
        net.data[DATA_ID] = dataCsv.replace('2,14,1,t,神命定之路', `2,14,1,t,"${evil.replace(/"/g, '""')}"`);
        await b.goto();
        await b.tapText('.dialogButtons .gbBtn', '關閉');
        await openMenu(b, '關於');
        await b.back(); await b.back();
        await sleep(300);
        eq([await b.evaluate('window.__xss'), await b.evaluate("document.querySelectorAll('#app img, #app script').length")], [undefined, 0], '沒有產生元素或執行');
        eq([(await b.texts('.topicRow .name'))[0], (await b.state()).docTitle], [evil, evil], '原樣顯示為文字');
    });

    const sizes = [['手機直向', { width: 412, height: 915 }], ['手機橫向', { width: 915, height: 412 }], ['平板', { width: 800, height: 1333, dpr: 1.5 }]];
    for (const [label, size] of sizes) {
        await test(`09 視窗：${label}`, size, async (b) => {
            await b.goto();
            const cls = await b.evaluate("document.getElementById('app').className");
            eq([cls.includes('landscape'), cls.includes('wide')], [size.width > size.height, Math.min(size.width, size.height) >= 600], '版面類別');
            ok(await b.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), '沒有水平捲軸');
            await b.shot(`09_${label}_內文`);
            await b.tapSel('.menuBtn');
            eq((await b.texts('.iconMenuItem')).length, 6, '選單項目');
            eq((await b.evaluate("document.querySelectorAll('.iconMenuRow').length")), size.width > size.height ? 1 : 2, '選單列數');
            await b.shot(`09_${label}_選單`);
            await b.back(); await b.back();
            await b.shot(`09_${label}_列表`);
            eq((await b.state()).title, '牧養材料', '列表');
        });
    }
    await test('09 視窗：桌面（滑鼠）', { width: 1280, height: 800, dpr: 1, mobile: false }, async (b) => {
        await b.goto();
        ok(await b.evaluate("document.getElementById('app').getBoundingClientRect().width === 800"), '內容寬度上限 800');
        const p = await b.center('.verseRow', 1);
        await b.rightClick(p.x, p.y);
        eq(await b.texts('.popupItem'), ['標記書籤', '複製文字'], '按右鍵出現選單');
        await b.tapText('.popupItem', '標記書籤');
        eq(await b.evaluate("document.querySelectorAll('.verseRow.marked').length"), 1, '標記書籤');
        await b.tapSel('.menuBtn');
        await b.shot('09_桌面_選單');
        await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await sleep(400);
        eq((await b.state()).overlays, 0, 'Esc 關閉選單');
        await b.tapSel('.titleIconBtn');
        eq((await b.state()).title, '牧養材料', '標題列三角形返回列表');
        await b.shot('09_桌面_列表');
    });

    await test('10 真實網路（線上試算表）', { real: true }, async (b) => {
        await b.goto(SITE_URL, b.READY, 30000);
        const s = await b.state();
        ok(s.title.endsWith('（本週進度）') && s.toast === '', `線上設定與資料（${s.title}）`);
        await b.tap(200, 400); await b.back();
        const names = await b.texts('.topicRow .name');
        ok(names.length >= 97 && names.every((name) => name.length > 0), `線上資料的篇數（${names.length}）`);
        const cache = JSON.parse(await b.evaluate("localStorage.getItem('dataCache')"));
        ok(cache.sources.length >= 1, '線上資料已快取');
    });
} finally {
    server.kill();
}

const failed = results.filter((r) => r[1] !== 'PASS');
results.forEach((r) => console.log(`${r[1]}  ${r[0]}${r[2] ? `  — ${r[2]}` : ''}`));
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
