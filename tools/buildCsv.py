#!/usr/bin/env python3
"""
把 data/ 的各篇文字檔合併成一份 data.csv，供匯入「資料」試算表。

用法：
    python3 tools/buildCsv.py [文字檔資料夾] [輸出資料夾]

預設讀取倉庫的 data/，輸出到倉庫的 export/data.csv。

欄位：series、chapter、order、kind、text
    order  該篇內的段落順序，從 0 起算
    kind   t 篇題（每篇一列）、h 小標題、p 內文

判斷規則：不含 、，。；：（）『』 任一標點的段落是標題；每篇第二個標題段是篇題。
篇題本身含標點的篇目，在原始文字檔裡會和下一段經節黏在一起，列在 titleSplits，
匯出時拆成獨立一列。
"""

import csv
import re
import sys
from pathlib import Path

repoDir = Path(__file__).resolve().parent.parent
dataDir = Path(sys.argv[1]) if len(sys.argv) > 1 else repoDir / "data"
outDir = Path(sys.argv[2]) if len(sys.argv) > 2 else repoDir / "export"

headingMarks = set("、，。；：（）『』")
titleSplits = {(3, 6): "『和彼得』", (3, 11): "事實、信心與經歷"}


def isHeading(text: str) -> bool:
    return not any(ch in headingMarks for ch in text)


rows = []
problems = []
fixed = []

for txtFile in sorted(dataDir.glob("A*_*s.txt")):
    match = re.fullmatch(r"A(\d+)_(\d+)s\.txt", txtFile.name)
    if not match:
        continue
    series, chapter = int(match[1]), int(match[2])
    blocks = [block.strip() for block in re.split(r"\n{2,}", txtFile.read_text(encoding="utf-8")) if block.strip()]
    if len(blocks) < 2:
        problems.append(f"{txtFile.name} 不到兩段")
        continue

    forcedTitle = titleSplits.get((series, chapter))
    if forcedTitle:
        if blocks[1].startswith(forcedTitle) and len(blocks[1]) > len(forcedTitle):
            blocks[1:2] = [forcedTitle, blocks[1][len(forcedTitle):].strip()]
            fixed.append(f"{txtFile.name} 篇題拆為 {forcedTitle}")
        elif blocks[1] != forcedTitle:
            problems.append(f"{txtFile.name} 第二段開頭不是預期的篇題 {forcedTitle}")
            forcedTitle = None

    if not re.fullmatch(r"第.+題", blocks[0]):
        problems.append(f"{txtFile.name} 第一段不是題號：{blocks[0][:20]}")
    if not forcedTitle and not isHeading(blocks[1]):
        problems.append(f"{txtFile.name} 第二段不是篇題：{blocks[1][:20]}")

    headingCount = 0
    titleCount = 0
    for order, text in enumerate(blocks):
        if "\n" in text:
            problems.append(f"{txtFile.name} 第 {order} 段含段內換行")
        kind = "p"
        if forcedTitle and order == 1:
            kind = "t"
        elif isHeading(text):
            headingCount += 1
            kind = "t" if headingCount == 2 and not forcedTitle else "h"
        titleCount += kind == "t"
        rows.append([series, chapter, order, kind, text])
    if titleCount != 1:
        problems.append(f"{txtFile.name} 篇題列數為 {titleCount}")

if not rows:
    sys.exit(f"{dataDir} 裡沒有 A*_*s.txt")

outDir.mkdir(parents=True, exist_ok=True)
outPath = outDir / "data.csv"
with outPath.open("w", encoding="utf-8", newline="") as outFile:
    writer = csv.writer(outFile, lineterminator="\r\n")
    writer.writerow(["series", "chapter", "order", "kind", "text"])
    writer.writerows(rows)

kinds = [row[3] for row in rows]
print(f"{outPath}：{len({(row[0], row[1]) for row in rows})} 篇、{len(rows)} 列（t {kinds.count('t')}、h {kinds.count('h')}、p {kinds.count('p')}）")
for line in fixed:
    print(f"已修正：{line}")
for line in problems:
    print(f"例外：{line}")
if problems:
    sys.exit(1)
