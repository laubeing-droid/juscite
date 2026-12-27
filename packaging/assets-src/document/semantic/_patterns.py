"""Shared legal Chinese numeral and clause hierarchy regexes (SSOT for semantic layer)."""

import re

CN_NUM_CHARS = "一二三四五六七八九十百千零"
CN_OR_DIGIT = rf"[{CN_NUM_CHARS}\d]+"

CHAPTER_PATTERN = re.compile(rf"(第{CN_OR_DIGIT}章)\s*[,，、.．]?\s*(.*)")
SECTION_PATTERN = re.compile(rf"(第{CN_OR_DIGIT}节)\s*[,，、.．]?\s*(.*)")
ARTICLE_INLINE_PATTERN = re.compile(rf"(第{CN_OR_DIGIT}条)")
ARTICLE_LINE_PATTERN = re.compile(rf"(?:^|\n)\s*(第{CN_OR_DIGIT}条)\s*[,，、.．]?")

CLAUSE_PATTERN = re.compile(r"(?:^|\n)\s*（([一二三四五六七八九十\d]+)）")
CLAUSE_PATTERN2 = re.compile(r"(?:^|\n)\s*\(([\d]+)\)")
ITEM_PATTERN = re.compile(r"(?:^|\n)\s*([\d]+)[\.、]\s*(?!\d)")
SUBITEM_PATTERN = re.compile(r"(?:^|\n)\s*\(([\d]+)\)\s*(?![\d])")

_DATE_LIKE_RE = re.compile(r"\d{4}[\.年]")


def is_date_like(text: str) -> bool:
    """检查是否像日期格式，避免把年份编号误识别为条款项。"""
    return bool(_DATE_LIKE_RE.search(text))
