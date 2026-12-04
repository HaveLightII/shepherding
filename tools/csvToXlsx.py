#!/usr/bin/env python3
"""
把 CSV 轉成「每一格都是純文字」的 xlsx，再用 rclone 匯入成 Google 試算表。
這樣日期、數字與 1.0 這類值不會被試算表自動改寫。

用法：
    python3 tools/csvToXlsx.py <來源.csv> <輸出.xlsx> <工作表名稱> <各欄寬度，以逗號分隔> [補到幾列]

範例（資料）：
    python3 tools/buildCsv.py
    python3 tools/csvToXlsx.py export/data.csv export/data.xlsx data 8,8,8,6,120
    rclone copy export/data.xlsx "shareuser.se7510:公開資料夾/shepherding/" --drive-import-formats xlsx

同名重傳會就地更新，檔案 ID 與共用設定不變，但工作表的 gid 會換新。
所以設定試算表裡 data 列的 gid 要留白，頁面才會讀第一個工作表。
重傳後記得改設定試算表 data 列的版本字串，訪客才會重新下載。

「補到幾列」會把空白列也設成純文字格式，供日後手動新增列用（設定試算表用 200）。
"""

import csv
import sys
import zipfile
from xml.sax.saxutils import escape

if len(sys.argv) < 5:
    sys.exit(__doc__)

csvPath, xlsxPath, sheetName, widthSpec = sys.argv[1:5]
padRows = int(sys.argv[5]) if len(sys.argv) > 5 else 0
widths = [float(width) for width in widthSpec.split(",")]

with open(csvPath, encoding="utf-8", newline="") as csvFile:
    rows = list(csv.reader(csvFile))

strings = []
stringIndex = {}


def sharedIndex(text: str) -> int:
    if text not in stringIndex:
        stringIndex[text] = len(strings)
        strings.append(text)
    return stringIndex[text]


sheetRows = []
for rowIdx in range(max(len(rows), padRows)):
    values = rows[rowIdx] if rowIdx < len(rows) else []
    cells = []
    for colIdx in range(len(widths)):
        ref = f"{chr(ord('A') + colIdx)}{rowIdx + 1}"
        value = values[colIdx] if colIdx < len(values) else ""
        if value == "":
            cells.append(f'<c r="{ref}" s="1"/>')
        else:
            cells.append(f'<c r="{ref}" s="1" t="s"><v>{sharedIndex(value)}</v></c>')
    sheetRows.append(f'<row r="{rowIdx + 1}">{"".join(cells)}</row>')

head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
mainNs = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
relNs = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"'
docRel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml"
cols = "".join(
    f'<col min="{idx + 1}" max="{idx + 1}" width="{width}" style="1" customWidth="1"/>' for idx, width in enumerate(widths)
)

# 樣式 1 的 numFmtId 49 就是「@」，也就是純文字
parts = {
    "[Content_Types].xml": head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    f'<Override PartName="/xl/workbook.xml" ContentType="{contentType}.sheet.main+xml"/>'
    f'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{contentType}.worksheet+xml"/>'
    f'<Override PartName="/xl/styles.xml" ContentType="{contentType}.styles+xml"/>'
    f'<Override PartName="/xl/sharedStrings.xml" ContentType="{contentType}.sharedStrings+xml"/>'
    "</Types>",
    "_rels/.rels": head + f"<Relationships {relNs}>"
    f'<Relationship Id="rId1" Type="{docRel}/officeDocument" Target="xl/workbook.xml"/>'
    "</Relationships>",
    "xl/workbook.xml": head + f'<workbook {mainNs} xmlns:r="{docRel}">'
    "<bookViews><workbookView/></bookViews>"
    f'<sheets><sheet name="{escape(sheetName)}" sheetId="1" r:id="rId1"/></sheets>'
    "</workbook>",
    "xl/_rels/workbook.xml.rels": head + f"<Relationships {relNs}>"
    f'<Relationship Id="rId1" Type="{docRel}/worksheet" Target="worksheets/sheet1.xml"/>'
    f'<Relationship Id="rId2" Type="{docRel}/styles" Target="styles.xml"/>'
    f'<Relationship Id="rId3" Type="{docRel}/sharedStrings" Target="sharedStrings.xml"/>'
    "</Relationships>",
    "xl/styles.xml": head + f"<styleSheet {mainNs}>"
    '<fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts>'
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    '<cellXfs count="2">'
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    "</cellXfs>"
    "</styleSheet>",
    "xl/sharedStrings.xml": head + f'<sst {mainNs} count="{len(strings)}" uniqueCount="{len(strings)}">'
    + "".join(f'<si><t xml:space="preserve">{escape(text)}</t></si>' for text in strings)
    + "</sst>",
    "xl/worksheets/sheet1.xml": head + f"<worksheet {mainNs}>"
    '<sheetViews><sheetView workbookViewId="0">'
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    "</sheetView></sheetViews>"
    f"<cols>{cols}</cols>"
    f'<sheetData>{"".join(sheetRows)}</sheetData>'
    "</worksheet>",
}

with zipfile.ZipFile(xlsxPath, "w", zipfile.ZIP_DEFLATED) as xlsxFile:
    for name, body in parts.items():
        xlsxFile.writestr(name, body)
print(f"{xlsxPath}：{len(rows)} 列")
