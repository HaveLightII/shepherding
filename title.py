#!/usr/bin/env python3
import argparse
import json
import re
import sys
from pathlib import Path

CHINESE_DIGITS = "零一二三四五六七八九"


def toChineseNumeral(num: int) -> str:
    if num < 10:
        return CHINESE_DIGITS[num]
    if num < 20:
        ones = num - 10
        return "十" + (CHINESE_DIGITS[ones] if ones else "")
    tens, ones = divmod(num, 10)
    result = CHINESE_DIGITS[tens] + "十"
    if ones:
        result += CHINESE_DIGITS[ones]
    return result


def loadConfig(configPath: Path) -> dict:
    return json.loads(configPath.read_text(encoding="utf-8"))


def saveConfig(configPath: Path, config: dict) -> None:
    configPath.write_text(
        json.dumps(config, ensure_ascii=False, indent=4) + "\n",
        encoding="utf-8",
    )


def chapterSortKey(item: tuple[str, str]) -> tuple[int, int]:
    match = re.search(r"A(\d+)_(\d+)s\.txt$", item[1])
    if match is None:
        return (10**6, 0)
    return (int(match.group(1)), int(match.group(2)))


def setDefaultChapter(config: dict, chapterTitle: str, descending: bool) -> str:
    chapters = config.get("chapters", {})

    if chapterTitle not in chapters:
        sys.exit(f"config.json 裡找不到「{chapterTitle}」，請先確認已下載並加入該篇。")

    chapterUrl = chapters[chapterTitle]
    otherChapters = sorted(
        ((title, url) for title, url in chapters.items() if title != chapterTitle),
        key=chapterSortKey,
        reverse=descending,
    )

    config["chapters"] = {chapterTitle: chapterUrl, **dict(otherChapters)}
    config["textFileUrl"] = chapterUrl
    return chapterUrl


def updateIndexHtml(indexPath: Path, chapterUrl: str, labelText: str) -> None:
    html = indexPath.read_text(encoding="utf-8")

    html, refreshCount = re.subn(
        r'(<meta http-equiv="refresh" content="0; url=)[^"]+(")',
        lambda m: f"{m.group(1)}{chapterUrl}{m.group(2)}",
        html,
        count=1,
    )
    if refreshCount == 0:
        sys.exit("找不到 <noscript> 內的 meta refresh 標籤，請確認 index.html 內容。")

    html, titleCount = re.subn(
        r'(<span id="toolbarTitle">)[^<]*(</span>)',
        lambda m: f"{m.group(1)}{labelText}{m.group(2)}",
        html,
        count=1,
    )
    if titleCount == 0:
        sys.exit("找不到 #toolbarTitle 標籤，請確認 index.html 內容。")

    indexPath.write_text(html, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="更新本週進度預設篇目")
    parser.add_argument("--series", help="系列編號，例如 02")
    parser.add_argument("--chapter", help="章節編號，例如 07")
    parser.add_argument("--topic", default=None, help="本週主題文字，例如「生命的話」（可留白）")
    parser.add_argument(
        "--order",
        choices=["asc", "desc"],
        default="asc",
        help="其餘篇目的排序：asc 由小到大（預設），desc 由大到小",
    )
    parser.add_argument("--config", default="config.json", help="config.json 路徑")
    parser.add_argument("--index", default="index.html", help="index.html 路徑")
    args = parser.parse_args()

    seriesNum = args.series or input("請輸入本週進度的系列編號（例如 02）：").strip()
    chapterNum = args.chapter or input("請輸入本週進度的章節編號（例如 07）：").strip()
    topic = args.topic
    if topic is None:
        topic = input("請輸入本週主題文字（可留白直接按 Enter）：").strip()

    configPath = Path(args.config)
    indexPath = Path(args.index)

    if not configPath.exists():
        sys.exit(f"找不到 config.json：{configPath}")
    if not indexPath.exists():
        sys.exit(f"找不到 index.html：{indexPath}")

    chapterTitle = f"系列{toChineseNumeral(int(seriesNum))} 第{toChineseNumeral(int(chapterNum))}題"

    config = loadConfig(configPath)
    chapterUrl = setDefaultChapter(config, chapterTitle, args.order == "desc")
    if topic:
        config["weeklyTopic"] = topic
    else:
        config.pop("weeklyTopic", None)
    saveConfig(configPath, config)

    labelText = f"牧養材料 本週進度 {chapterTitle}" + (f" {topic}" if topic else "")
    updateIndexHtml(indexPath, chapterUrl, labelText)

    print(f"已將預設篇目切換為「{chapterTitle}」")
    print(f"config.json 的 textFileUrl -> {chapterUrl}")
    print(f"index.html 的顯示文字 -> {labelText}")


if __name__ == "__main__":
    main()

