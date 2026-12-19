#!/usr/bin/env python3
"""定盘 H5 个人版 —— 草稿校验与发布。

用法：
  python3 scripts/publish.py validate drafts/2026-12-19.json
  python3 scripts/publish.py publish drafts/2026-12-19.json
  python3 scripts/publish.py publish drafts/2026-12-19.json --correction "更新报告所列季度"
"""
from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import json
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "public" / "data"
EDITIONS_DIR = DATA_DIR / "editions"
INDEX_PATH = DATA_DIR / "index.json"
LOCK_PATH = ROOT / ".publish.lock"
BACKUP_DIR = ROOT / "work" / "editions-backup"

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))
import schema  # noqa: E402

TZ = dt.timezone(dt.timedelta(hours=8))
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ALLOWED_ASSESSMENTS = schema.ALLOWED_ASSESSMENTS
MAX_STORIES = schema.MAX_STORIES
MAX_PER_CATEGORY = schema.MAX_PER_CATEGORY
MAX_RECOMMENDED = schema.MAX_RECOMMENDED
ALLOWED_SECTIONS = list(schema.ALL_CATEGORIES)
URL_RE = re.compile(r"^https?://", re.I)

REQUIRED_STORY_STR = ("id", "section", "title", "summary", "why_it_matters")


class ValidationError(Exception):
    def __init__(self, errors: list[str]):
        super().__init__("；".join(errors))
        self.errors = errors


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def atomic_write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def validate_date(value: str) -> list[str]:
    errors: list[str] = []
    if not isinstance(value, str) or not DATE_RE.match(value):
        errors.append("date 必须是 YYYY-MM-DD")
        return errors
    try:
        dt.date.fromisoformat(value)
    except ValueError:
        errors.append("date 不是有效日期: " + str(value))
    return errors


def validate_story(story, index: int, seen_ids: set[str]) -> list[str]:
    errors: list[str] = []
    where = "stories[" + str(index) + "]"
    if not isinstance(story, dict):
        return [where + " 必须是对象"]
    for key in REQUIRED_STORY_STR:
        value = story.get(key)
        if not isinstance(value, str) or not value.strip():
            errors.append(where + "." + key + " 必填且为非空字符串")
    story_id = story.get("id")
    if isinstance(story_id, str) and story_id:
        if story_id in seen_ids:
            errors.append(where + ".id 重复: " + story_id)
        else:
            seen_ids.add(story_id)

    sources = story.get("sources")
    source_ids: set[str] = set()
    if not isinstance(sources, list) or len(sources) < 1:
        errors.append(where + ".sources 至少需要 1 个来源")
    else:
        for si, source in enumerate(sources):
            sp = where + ".sources[" + str(si) + "]"
            if not isinstance(source, dict):
                errors.append(sp + " 必须是对象")
                continue
            sid = source.get("id")
            if not isinstance(sid, str) or not sid.strip():
                errors.append(sp + ".id 必填")
            elif sid in source_ids:
                errors.append(sp + ".id 重复: " + sid)
            else:
                source_ids.add(sid)
            if not isinstance(source.get("name"), str) or not source.get("name", "").strip():
                errors.append(sp + ".name 必填")
            url = source.get("url")
            if not isinstance(url, str) or not URL_RE.match(url):
                errors.append(sp + ".url 必须是 http(s) 链接")

    comparison = story.get("comparison")
    if comparison is not None:
        if not isinstance(comparison, list):
            errors.append(where + ".comparison 必须是数组")
        else:
            for ci, item in enumerate(comparison):
                cp = where + ".comparison[" + str(ci) + "]"
                if not isinstance(item, dict):
                    errors.append(cp + " 必须是对象")
                    continue
                if not isinstance(item.get("point"), str) or not item.get("point", "").strip():
                    errors.append(cp + ".point 必填")
                assessment = item.get("assessment")
                if not isinstance(assessment, str) or assessment not in ALLOWED_ASSESSMENTS:
                    errors.append(cp + ".assessment 必须是 " + "/".join(sorted(ALLOWED_ASSESSMENTS)))
                evidence = item.get("evidence")
                if not isinstance(evidence, list) or len(evidence) < 1:
                    errors.append(cp + ".evidence 至少需要 1 条")
                else:
                    for ei, ev in enumerate(evidence):
                        ep = cp + ".evidence[" + str(ei) + "]"
                        if not isinstance(ev, dict):
                            errors.append(ep + " 必须是对象")
                            continue
                        ref = ev.get("source_id")
                        if not isinstance(ref, str) or ref not in source_ids:
                            errors.append(ep + ".source_id 未引用本稿来源: " + str(ref))
                        if not isinstance(ev.get("note"), str) or not ev.get("note", "").strip():
                            errors.append(ep + ".note 必填")
    body = story.get("body")
    if body is not None:
        if not isinstance(body, list) or any(not isinstance(p, str) or not p.strip() for p in body):
            errors.append(where + ".body 必须是非空字符串数组")
        elif len(body) < 1:
            errors.append(where + ".body 不能为空数组")
    image = story.get("image")
    if image is not None and (not isinstance(image, str) or not image.strip()):
        errors.append(where + ".image 必须是非空字符串")
    return errors


def validate_edition(edition) -> list[str]:
    errors: list[str] = []
    if not isinstance(edition, dict):
        return ["顶层必须是 JSON 对象"]
    errors.extend(validate_date(edition.get("date", "")))
    stories = edition.get("stories")
    if not isinstance(stories, list):
        errors.append("stories 必须是数组")
    elif not (1 <= len(stories) <= MAX_STORIES):
        errors.append("stories 数量必须在 1-" + str(MAX_STORIES) + " 之间，当前 " + str(len(stories)))
    else:
        seen: set[str] = set()
        section_counts: dict[str, int] = {}
        for index, story in enumerate(stories):
            errors.extend(validate_story(story, index, seen))
            if isinstance(story, dict):
                sec = story.get("section")
                if isinstance(sec, str) and sec.strip():
                    if sec not in ALLOWED_SECTIONS:
                        errors.append("stories[" + str(index) + "].section 不在允许分类内: " + str(sec))
                    section_counts[sec] = section_counts.get(sec, 0) + 1
        for sec, count in section_counts.items():
            if count > MAX_PER_CATEGORY:
                errors.append("分类 " + sec + " 的稿件数超过 " + str(MAX_PER_CATEGORY) + " 条，当前 " + str(count))
        recommended = edition.get("recommended")
        if recommended is not None:
            if not isinstance(recommended, list):
                errors.append("recommended 必须是数组")
            else:
                if len(recommended) > MAX_RECOMMENDED:
                    errors.append("recommended 数量必须不超过 " + str(MAX_RECOMMENDED) + " 条")
                known = {s.get("id") for s in stories if isinstance(s, dict)}
                seen_rec: set[str] = set()
                for ri, rid in enumerate(recommended):
                    if not isinstance(rid, str) or rid not in known:
                        errors.append("recommended[" + str(ri) + "] 引用了不存在的稿件: " + str(rid))
                    elif rid in seen_rec:
                        errors.append("recommended[" + str(ri) + "] 重复: " + str(rid))
                    else:
                        seen_rec.add(rid)
    cover = edition.get("cover")
    if cover is not None:
        if not isinstance(cover, dict) or not isinstance(cover.get("image"), str) or not cover.get("image", "").strip():
            errors.append("cover.image 必须是非空字符串")
    deep_reads = edition.get("deep_reads")
    if deep_reads is not None:
        if not isinstance(deep_reads, list):
            errors.append("deep_reads 必须是数组")
        else:
            seen_deep: set[str] = set()
            for index, story in enumerate(deep_reads):
                errors.extend(validate_story(story, index, seen_deep))
    # 整期 id 唯一：主稿与深读共用同一 id 空间（阅读器按 id 查找）
    if isinstance(stories, list) and isinstance(deep_reads, list):
        main_ids = {s.get("id") for s in stories if isinstance(s, dict) and isinstance(s.get("id"), str)}
        for index, story in enumerate(deep_reads):
            if isinstance(story, dict) and isinstance(story.get("id"), str) and story["id"] in main_ids:
                errors.append("deep_reads[" + str(index) + "].id 与主稿重复: " + story["id"])
    intro = edition.get("intro")
    if intro is not None and not isinstance(intro, str):
        errors.append("intro 必须是字符串")
    corrections = edition.get("corrections")
    if corrections is not None:
        if not isinstance(corrections, list):
            errors.append("corrections 必须是数组")
        else:
            for index, item in enumerate(corrections):
                cp = "corrections[" + str(index) + "]"
                if not isinstance(item, dict):
                    errors.append(cp + " 必须是对象")
                    continue
                if not isinstance(item.get("at"), str) or not item.get("at", "").strip():
                    errors.append(cp + ".at 必填")
                if not isinstance(item.get("note"), str) or not item.get("note", "").strip():
                    errors.append(cp + ".note 必填")
    return errors


def strip_meta(edition: dict) -> dict:
    """用于比较「内容是否相同」：忽略发布元数据。"""
    keys = ("date", "demo", "intro", "stories", "recommended", "corrections", "cover", "deep_reads")
    return {key: edition.get(key) for key in keys if key in edition}


def content_view(edition: dict) -> dict:
    """把草稿/已出刊内容归一化到同一形状后用于比较（忽略 corrections 与缺失字段的默认值差异）。"""
    return {
        "date": edition.get("date"),
        "demo": bool(edition.get("demo", False)),
        "intro": edition.get("intro") or "",
        "stories": edition.get("stories") or [],
        "recommended": edition.get("recommended") or [],
        "cover": edition.get("cover"),
        "deep_reads": edition.get("deep_reads") or [],
    }


def load_index() -> dict:
    """读取索引。只有文件不存在时才初始化空索引；内容损坏则抛错，绝不静默清空往期。"""
    if not INDEX_PATH.exists():
        return {"editions": []}
    data = load_json(INDEX_PATH)
    if not isinstance(data, dict):
        raise ValidationError(["index.json 顶层必须是 JSON 对象"])
    editions = data.get("editions")
    if not isinstance(editions, list):
        raise ValidationError(["index.json 缺少 editions 数组"])
    for i, item in enumerate(editions):
        where = "index.json editions[" + str(i) + "]"
        if not isinstance(item, dict):
            raise ValidationError([where + " 必须是对象"])
        if not isinstance(item.get("date"), str) or not item.get("date").strip():
            raise ValidationError([where + " 缺少 date"])
        if not isinstance(item.get("path"), str) or not item.get("path").strip():
            raise ValidationError([where + " 缺少 path"])
        if not isinstance(item.get("version"), int) or item.get("version") < 1:
            raise ValidationError([where + " version 必须为正整数"])
    return {"editions": editions}


def now_iso() -> str:
    return dt.datetime.now(TZ).replace(microsecond=0).isoformat()


def do_validate(path: Path) -> int:
    try:
        edition = load_json(path)
    except Exception as exc:  # noqa: BLE001
        print("校验失败：无法读取 JSON：" + str(exc))
        return 1
    errors = validate_edition(edition)
    if errors:
        print("校验失败：")
        for item in errors:
            print("  - " + item)
        return 1
    print("校验通过：" + str(path) + "（" + str(len(edition.get("stories", []))) + " 条）")
    return 0


def materialize_assets(edition: dict) -> None:
    """把草稿引用的暂存图片（work/assets-staging）复制进 public/assets（仅当目标不存在）。

    图片按内容哈希命名：已存在即相同内容，无需覆盖；因此不会改动已出刊刊物的图片。
    """
    staging = ROOT / "work" / "assets-staging"
    dest = ROOT / "public" / "assets"
    names: set[str] = set()
    items = list(edition.get("stories") or []) + list(edition.get("deep_reads") or [])
    cover = edition.get("cover")
    if isinstance(cover, dict):
        items.append(cover)
    for story in items:
        if not isinstance(story, dict):
            continue
        img = story.get("image") or ""
        if isinstance(img, str) and img.startswith("assets/"):
            name = img[len("assets/"):].strip()
            if name and "/" not in name and name not in ("..", "."):
                names.add(name)
    for name in names:
        target = dest / name
        if target.exists():
            continue
        src = staging / name
        if not src.exists():
            print("警告：缺少图片文件（暂存与线上目录均无）: assets/" + name)
            continue
        dest.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".tmp")
        tmp.write_bytes(src.read_bytes())
        os.replace(tmp, target)


def do_publish(path: Path, correction: str | None, bump_version: bool = False, auto: bool = False) -> int:
    try:
        draft = load_json(path)
    except Exception as exc:  # noqa: BLE001
        print("发布失败：无法读取 JSON：" + str(exc))
        return 1
    errors = validate_edition(draft)
    if errors:
        print("发布失败，校验未通过：")
        for item in errors:
            print("  - " + item)
        return 1

    date = draft["date"]
    demo = bool(draft.get("demo", False))
    EDITIONS_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    with LOCK_PATH.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            index = load_index()
        except Exception as exc:  # noqa: BLE001
            print("发布失败：索引文件损坏，已中止（未修改任何内容）：" + str(exc)[:200])
            return 1
        entries = index["editions"]
        existing = next((item for item in entries if item.get("date") == date), None)

        edition_no = draft.get("edition_no")
        if existing is None:
            max_no = max((int(item.get("edition_no") or 0) for item in entries), default=0)
            version = 1
            if not isinstance(edition_no, int) or edition_no < 1:
                edition_no = max_no + 1
        else:
            edition_no = int(existing.get("edition_no", 0)) or edition_no or 1
            prev_version = int(existing.get("version", 0)) or 1
            # 只有程序/页面布局有变更时才递增版本号；纯内容修订沿用原版本号（覆盖同一版本文件）
            version = prev_version + 1 if bump_version else prev_version

        corrections = list(draft.get("corrections") or [])
        correction_note = (correction or "").strip()
        if existing is not None:
            prev_path = DATA_DIR / existing["path"]
            prev = load_json(prev_path) if prev_path.exists() else None
            prev_corrections = list((prev or {}).get("corrections") or [])
            prev_demo = bool((prev or {}).get("demo", existing.get("demo", False)))
            unchanged = prev is not None and content_view(prev) == content_view(draft)
            if unchanged:
                # 内容未变化（含重复提交同一草稿）：复用现有版本，不追加更正
                print("内容未变化，复用现有版本：" + existing["path"])
                return 0
            if not correction_note:
                if auto:
                    # 定时任务：由发布器在锁内决定是否记更正（只对内容变化生效）
                    correction_note = "定时任务自动更新（" + date + "）"
                elif not (prev_demo and not demo):
                    # 演示期 → 同期真实刊物：允许直接更新，无需更正说明
                    print("发布失败：该日期已发布，修改已出刊内容必须提供 --correction 说明")
                    return 1
            if prev is not None:
                if prev_demo and not demo:
                    # 演示数据被真实刊物替换：不记更正
                    corrections = prev_corrections
                elif correction_note:
                    corrections = prev_corrections + [{"at": now_iso(), "note": correction_note}]
                else:
                    corrections = prev_corrections
            else:
                corrections = prev_corrections

        # 确保版本号不与旧文件冲突：新日期或递增版本时，若目标已存在则顺延到下一个可用版本号
        while (EDITIONS_DIR / (date + ".v" + str(version) + ".json")).exists() and (
            existing is None or bump_version
        ):
            version += 1

        payload = {
            "date": date,
            "edition_no": edition_no,
            "version": version,
            "published_at": now_iso(),
            "demo": demo,
            "intro": draft.get("intro", ""),
            "stories": draft["stories"],
            "recommended": draft.get("recommended"),
            "cover": draft.get("cover"),
            "deep_reads": draft.get("deep_reads"),
            "corrections": corrections,
        }
        materialize_assets(payload)
        rel_path = "editions/" + date + ".v" + str(version) + ".json"
        target_path = DATA_DIR / rel_path

        # 覆盖同版本文件前先备份，索引写入失败时可以回滚，避免「正文已换、索引未更」的不一致
        backup_path = None
        if target_path.exists():
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            stamp = dt.datetime.now(TZ).strftime("%Y%m%d-%H%M%S-%f")
            backup_path = BACKUP_DIR / (date + ".v" + str(version) + "." + stamp + ".json")
            backup_path.write_bytes(target_path.read_bytes())

        new_entries = [item for item in entries if item.get("date") != date]
        new_entries.append({
            "date": date,
            "path": rel_path,
            "version": version,
            "edition_no": edition_no,
            "demo": demo,
        })
        new_entries.sort(key=lambda item: item.get("date", ""), reverse=True)

        try:
            atomic_write_json(target_path, payload)
            atomic_write_json(INDEX_PATH, {"editions": new_entries})
            atomic_write_json(DATA_DIR / "contract.json", {
                "categories": list(schema.ALL_CATEGORIES),
                "max_per_category": schema.MAX_PER_CATEGORY,
                "max_stories": schema.MAX_STORIES,
                "max_recommended": schema.MAX_RECOMMENDED,
                "assessments": sorted(schema.ALLOWED_ASSESSMENTS),
            })
        except Exception:
            if backup_path is not None and backup_path.exists():
                os.replace(backup_path, target_path)
            raise
        print("已发布：" + date + "（第 " + str(edition_no) + " 期，v" + str(version) + "）→ " + rel_path)
        return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="定盘 H5 草稿校验与发布")
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="校验草稿 JSON")
    p_val.add_argument("path")
    p_pub = sub.add_parser("publish", help="发布草稿 JSON")
    p_pub.add_argument("path")
    p_pub.add_argument("--correction", default=None, help="修改已出刊内容时必填的更正说明")
    p_pub.add_argument("--bump-version", action="store_true", help="程序或页面布局有变更时才递增版本号（默认内容修订沿用原版本号）")
    p_pub.add_argument("--auto", action="store_true", help="自动发布：内容变化时在锁内自动记录更正说明")

    args = parser.parse_args(argv)
    path = Path(args.path)
    if not path.is_absolute():
        candidate = ROOT / path
        if candidate.exists():
            path = candidate
    if args.command == "validate":
        return do_validate(path)
    return do_publish(path, args.correction, bump_version=bool(getattr(args, "bump_version", False)), auto=bool(getattr(args, "auto", False)))


if __name__ == "__main__":
    sys.exit(main())
