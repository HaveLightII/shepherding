# 牧養材料 Dump

從 `https://www.churchintaichung.org/shepherding_materials/seriesxx/Axx_xx.pdf` dump PDF，轉成純文字，並提供一個可在手機與電腦閱讀的網頁(頁面設計與TWGBR-DRMs相似)。

感謝台中市召會提供原始檔案。

## 宣告

本套牧養材料，係為幫助聖徒傳揚福音並實行生機牧養而編成。僅供聖徒傳福音與聖徒追求使用，版權屬於台灣福音書房。

## 閱讀網址

- 新網址：<https://shepherding.shareuser-se7510.workers.dev/>
- 舊網址：`https://havelightii.github.io/shepherding/`。目前是緩衝期，頁面最上方有一列可關閉的提示與「前往新網址」按鈕；緩衝期結束後停用。

書籤與個人設定存在瀏覽器裡，並且跟著網域走，不會從舊網址帶到新網址。

## 架構

| 項目 | 位置 | 說明 |
| --- | --- | --- |
| 網頁 | Cloudflare，只有 `site/index.html` 一個檔 | 發布後不再修改，裡面只寫死設定試算表的檔案 ID |
| 設定 | Google 試算表 `config` | 本週進度、排程、標題、宣告、公告等，日後的調整都在這裡做 |
| 資料 | Google 試算表 `data` | 全部篇目的文字，一列一段 |

網頁以 `https://docs.google.com/spreadsheets/d/<檔案 ID>/export?format=csv` 讀取兩份試算表，所以兩份都要設成「知道連結的任何人可檢視」。網頁執行時不會連到 GitHub，本儲存庫只是腳本與原始文字檔的存放處。

訪客的瀏覽器會存下上次讀到的設定與資料；試算表一時讀不到時，顯示上次的內容。

## 專案結構

| 路徑 | 說明 |
| --- | --- |
| `data/` | 轉換完成的文字檔 `AXX_XXs.txt`（系列 01 至 06，每系列 16 篇），是資料試算表的來源 |
| `site/index.html` | 新版閱讀網頁，上傳到 Cloudflare 的唯一檔案 |
| `tools/buildCsv.py` | 把 `data/` 合併成 `export/data.csv` |
| `tools/csvToXlsx.py` | 把 CSV 轉成每格都是純文字的 xlsx，供 rclone 匯入成 Google 試算表 |
| `tools/test/` | 新版網頁的自動測試 |
| `dumpAll.py` | 批次下載、轉檔全部系列，並重新產生舊版用的 `config.json` |
| `dump.sh` | 下載單篇的 shell 腳本 |
| `index.html`、`config.json`、`title.py` | 舊版（GitHub Pages）閱讀網頁、它的設定檔與進度腳本，緩衝期結束後不再使用 |
| `heritage/` | 舊版程式與網頁（`shepher.py`、`autoDump-x.sh`、`index_v2.html`、`autodump.tar.gz`），僅供留存 |

## 環境需求

類UNIX/POSIX系統CLI。

下載與轉檔需先安裝：

- Python 3.10 以上
- `curl`
- `pdftohtml`（poppler 套件）
- `w3m`

更新資料試算表另需 `rclone`，並已設定好可寫入該雲端硬碟的遠端。執行自動測試另需 Node.js 22 以上與 Google Chrome。

## 設定試算表格式

欄位依序是 `key`、`v1`、`v2`、`v3`、`v4`、`說明`。`key` 空白或以 `#` 開頭的列會被略過，`說明` 欄網頁不讀。

| key | 欄位 | 作用 |
| --- | --- | --- |
| `schema` | v1 固定 `1` | 格式版本，請勿更改 |
| `data` | v1 檔案 ID、v2 工作表 gid（留白）、v3 版本字串 | 資料試算表。可多列，依序合併；後面的列若含同一篇，整篇取代前面的 |
| `weekly` | v1 系列、v2 題號、v3 主題文字（可留白） | 本週進度 |
| `schedule` | v1 生效日 `YYYY-MM-DD`、v2 系列、v3 題號、v4 主題文字 | 排程。可多列；以台北時間判斷，取已到期且生效日最晚的一列，取代 `weekly` |
| `title` | v1 | 列表標題、分頁標題與「關於」頁顯示的名稱 |
| `notice` | v1 | 宣告文字，顯示在內文末尾與「關於」頁 |
| `credit` | v1 | 致謝文字，顯示在「關於」頁 |
| `briefly` | v1 | 「簡說」對話框的內容，一列一段 |
| `announcement` | v1 | 非空時，開啟後顯示一次對話框；同一段文字關閉後不再出現 |
| `maintenance` | v1 | 非空時只顯示這段訊息，不載入內容 |
| `redirect` | v1 | 非空時整頁轉到這個網址，只接受 `https://` 開頭。日後再搬家時使用 |
| `seriesLabel` | v1，預設 `系列{zh}` | 系列名稱樣式：`{zh}` 代入中文數字，`{n}` 代入阿拉伯數字 |
| `chapterLabel` | v1，預設 `第{zh}題` | 題號樣式，代入方式同上 |
| `seriesName` | v1 系列、v2 名稱 | 個別系列改名，可多列 |
| `defaultTheme` | v1：`1` 米黃色、`2` 純白色、`3` 報紙灰、`4` 夜間黑、`5` 水藍色 | 預設佈景主題 |
| `defaultFontSize` | v1：`0.8`、`1.0`、`1.2`、`1.4`、`1.6`、`1.8`、`2.0` | 預設字體大小 |
| `defaultShowOutline` | v1：`1` 顯示、`0` 不顯示 | 預設是否顯示綱目（小標題） |

注意事項：

- 整張工作表維持純文字格式，否則日期與 `1.0` 這類值會被試算表自動改寫。
- 設定試算表不可刪除或重建，它的檔案 ID 寫死在網頁裡。資料試算表可以更換，改 `data` 列的 v1 即可。
- `data` 列的版本字串沒變時，訪客沿用瀏覽器裡存的資料，不重新下載；留白則每次開啟都下載。
- `title`、`notice`、`credit`、`briefly` 與兩個樣式留白或不合法時，改用網頁內建的預設文字，所以清空不會讓它消失。
- 同一個單值的 key 出現多列時，取最後一個有填值且合法的列。
- 三個 `default…` 只對沒有自行改過該項設定的訪客生效。
- 有連結的人可以看到兩份試算表的全部內容，包含 `說明` 欄。

## 更新流程

### 設定本週進度

直接在 Google 試算表編輯 `config` 的 `weekly` 列，訪客重新整理後就會看到。要預先排好之後幾週，就加 `schedule` 列，到了生效日自動切換。

用 rclone 重傳整份設定時，實測不到 1 秒就反映；在試算表介面手動編輯後要多久才反映，尚未實測，沒有立刻看到變化時請稍候再重新整理。

### 更新資料

```sh
python3 dumpAll.py
python3 tools/buildCsv.py
python3 tools/csvToXlsx.py export/data.csv export/data.xlsx data 8,8,8,6,120
rclone copy export/data.xlsx "shareuser.se7510:公開資料夾/shepherding/" --drive-import-formats xlsx
```

- 第 1 行：有新篇目時才需要，重新下載並轉檔到 `data/`。
- 第 2 行：合併成 `export/data.csv`，並檢查每篇的題號與篇題；有例外時會列出並以錯誤結束。
- 第 3 行：轉成純文字格式的 xlsx。
- 第 4 行：同名重傳會就地更新，檔案 ID 與共用設定不變，但工作表的 gid 會換新，所以 `config` 裡 `data` 列的 gid 要留白。

傳完後把 `config` 裡 `data` 列的版本字串改成任何不同的字串，訪客才會重新下載。

### 重新部署網頁

平常不需要。真的要換網頁時，把 `site/index.html` 上傳到 Cloudflare 的專案。上傳前先跑測試：

```sh
node tools/test/run.mjs
```

## 閱讀網頁

畫面與操作方式比照「電子聖經」Android App，分為篇題列表與內文兩層。

- 每次開啟一律直接顯示本週進度，不沿用上次選擇的篇目。
- 按返回鍵（或標題列左側的三角形、鍵盤 Esc）回到篇題列表；列表依系列分組，本週進度置頂。
- 內文底部的左、右箭頭切換同一系列的上一題與下一題。
- 長按段落（電腦為按右鍵）可「標記書籤」或「複製文字」；小標題不能標記書籤。
- 右上角「⋮」選單：
  - 跳選篇題：先選系列，再選題號；可向右滑動返回。
  - 全文搜尋：搜尋全部篇目的內文，空白視為萬用字元（前後關鍵字須依序出現在同一段）；會記住上次的搜尋字詞。
  - 書籤列表：點擊跳到該段，長按可「刪除書籤」。
  - 關於、個人設定（佈景主題五種、字體大小七級、顯示綱目）。
  - 更多：本週進度、段落（列出本篇小標題，點擊跳轉）、全螢幕（瀏覽器不支援時不顯示）。
- 佈景主題預設為「夜間黑」。設定與書籤存在瀏覽器的 localStorage，換裝置或清除網站資料後不會保留。
- 選單圖示、核取方塊與單選鈕圖形取自 Android Open Source Project，依 Apache License 2.0 使用。

## 舊版（GitHub Pages，緩衝期間）

根目錄的 `index.html` 從本儲存庫的 `config.json` 與 `data/` 讀取內容，只在緩衝期間保留。這段期間若要讓舊網址的進度跟著更新，仍須照下面的方式設定並推送；新網址的進度則只看設定試算表，兩邊互不影響。

本儲存庫改為私人或舊版頁面下架後，舊網址就不能使用，新網址不受影響。

### 下載單篇

```sh
curl -O "https://raw.githubusercontent.com/havelightii/shepher/refs/heads/main/autoDump.sh"
chmod +x autoDump.sh
./autoDump.sh
```

成品為 `AXX_XXs.txt`。

### 批次下載全部系列

```sh
python3 dumpAll.py
python3 dumpAll.py --series-count 6 --chapters-per-series 16
python3 dumpAll.py --delay 1.0
python3 dumpAll.py --push
```

- 文字檔輸出至 `./data`，並產生全新的 `config.json`。
- 來源網站若缺少某一篇，該篇會被跳過並印出警告，不會中斷整個批次。
- `--delay` 為每篇下載間隔秒數，預設 0.5。
- `--push` 於完成後自動執行 `git add`、`commit`、`push`。
- 重新產生 `config.json` 會清除本週主題文字，執行後請再跑一次 `title.py`。

### 設定舊版的本週進度

```sh
python3 title.py
python3 title.py --series 02 --chapter 07 --topic 生命的話
python3 title.py --order desc
```

- 不帶參數時會以互動方式詢問系列、章節與主題文字。
- 該篇必須已存在於 `config.json`，本程式只切換預設，不會下載新內容。
- 該篇會置頂並成為預設，其餘篇目依系列、章節編號排序：預設由小到大，`--order desc` 改為由大到小。
- 主題文字寫入 `config.json` 的 `weeklyTopic`，留白則移除。
- 程式不會自動推送，修改後請自行 `git commit` 並 `git push`，舊網址才會更新。

### `config.json` 格式

```json
{
    "textFileUrl": "本週進度文字檔的網址",
    "weeklyTopic": "本週主題文字（可省略）",
    "chapters": {
        "系列六 第十二題": "文字檔網址"
    }
}
```

`textFileUrl` 對應的篇目即為本週進度，且位於 `chapters` 的第一項。

## 致謝

- 感謝台中市召會提供原始檔案。
- `shepher.py`（現存於 `heritage/`）由 H.L.2026 撰寫。
