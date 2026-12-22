#!/usr/bin/env python3
"""观止回归测试（标准库 unittest，不需要网络或模型密钥）。

覆盖 Codex 审查修复过的关键行为：
- 出站 URL 白名单（防 SSRF）
- Atom 命名空间解析、24h 时间窗、信源轮转配额
- 模型输出形状容错、栏目约束、占位来源过滤、对照证据要求
- 发布幂等、重复草稿不误判、索引损坏中止、失败回滚、内容修订不涨版本号
- --date 校验早于路径拼接
"""

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import edition_agent as agent  # noqa: E402
import publish as pub  # noqa: E402


def _story(sid="s1", section="世界", url="https://example.org/a"):
    return {
        "id": sid,
        "section": section,
        "title": "标题" + sid,
        "summary": "摘要",
        "why_it_matters": "缘由",
        "sources": [{"id": "a", "name": "测试源", "url": url}],
    }


def _edition(**kw):
    data = {
        "date": "2026-12-20",
        "edition_no": 1,
        "intro": "导语",
        "stories": [_story()],
        "recommended": ["s1"],
        "corrections": [],
    }
    data.update(kw)
    return data


class PublishSandbox(unittest.TestCase):
    """把 publish 的全局路径指到临时目录，测试发布行为。"""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="guanzhi_test_"))
        self._saved = {k: getattr(pub, k) for k in ("DATA_DIR", "EDITIONS_DIR", "INDEX_PATH", "LOCK_PATH", "BACKUP_DIR")}
        pub.DATA_DIR = self.root / "data"
        pub.EDITIONS_DIR = pub.DATA_DIR / "editions"
        pub.INDEX_PATH = pub.DATA_DIR / "index.json"
        pub.LOCK_PATH = self.root / ".publish.lock"
        pub.BACKUP_DIR = self.root / "backup"
        pub.EDITIONS_DIR.mkdir(parents=True)

    def tearDown(self):
        for k, v in self._saved.items():
            setattr(pub, k, v)
        shutil.rmtree(self.root, ignore_errors=True)

    def write_draft(self, edition):
        p = self.root / "draft.json"
        p.write_text(json.dumps(edition, ensure_ascii=False), encoding="utf-8")
        return p


class TestSecurityUrls(unittest.TestCase):
    def test_blocks_private_and_bad_schemes(self):
        for url in ("http://127.0.0.1:8000/x", "http://localhost:3000/", "http://192.168.1.1/x",
                    "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd"):
            with self.assertRaises(ValueError):
                agent._ensure_public_url(url)

    def test_allows_public_https(self):
        self.assertEqual(agent._ensure_public_url("https://example.org/a"), "https://example.org/a")

    def test_api_base_requires_https_and_public_host(self):
        with self.assertRaises(ValueError):
            agent._api_base_url({"base_url": "http://api.deepseek.com"})
        with self.assertRaises(ValueError):
            agent._api_base_url({"base_url": "https://192.168.1.5/v1"})
        self.assertEqual(agent._api_base_url({"base_url": "https://api.deepseek.com/"}), "https://api.deepseek.com")


class TestParsingAndCollection(unittest.TestCase):
    def test_atom_with_namespace(self):
        xml = (b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Sample</title>'
               b'<link href="https://example.org/article"/><updated>2026-12-19T00:00:00Z</updated>'
               b'<summary>hi</summary></entry></feed>')
        items = agent.parse_rss_or_atom(xml)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["url"], "https://example.org/article")

    def test_normalize_url_strips_tracking(self):
        self.assertEqual(
            agent.normalize_url("https://example.org/a?utm_medium=rss&edition=morning"),
            agent.normalize_url("https://example.org/a?edition=morning"),
        )

    def test_window_hours_filter_and_round_robin(self):
        now = agent.now()
        import datetime as dt

        fresh = (now - dt.timedelta(hours=1)).strftime("%a, %d %b %Y %H:%M:%S +0800")
        old = (now - dt.timedelta(hours=30)).strftime("%a, %d %b %Y %H:%M:%S +0800")
        conf = {
            "settings": {"timeoutSeconds": 1, "maxCandidates": 4, "windowHours": 24},
            "sources": [{"name": "A", "url": "https://a"}, {"name": "B", "url": "https://b"}],
        }

        def fake_fetch(source, timeout):
            if source["name"] == "A":
                return [{"title": f"A{i}", "url": f"https://a/{i}", "time": fresh, "description": "",
                         "source": "A", "candidate_id": f"a{i}", "publisher": "A", "section": "世界"} for i in range(3)], None
            items = [{"title": f"B{i}", "url": f"https://b/{i}", "time": fresh, "description": "",
                      "source": "B", "candidate_id": f"b{i}", "publisher": "B", "section": "世界"} for i in range(3)]
            items.append({"title": "old", "url": "https://b/old", "time": old, "description": "",
                          "source": "B", "candidate_id": "bo", "publisher": "B", "section": "世界"})
            return items, None

        with mock.patch.object(pub, "load_json", return_value=conf), mock.patch.object(agent, "fetch_source", side_effect=fake_fetch):
            cands, _statuses = agent.collect_online()
        self.assertEqual(len(cands), 4)
        self.assertEqual({c["source"] for c in cands}, {"A", "B"})
        self.assertFalse(any(c["title"] == "old" for c in cands))


class TestToEdition(unittest.TestCase):
    def _cands(self):
        return [
            {"candidate_id": "c1", "source": "S1", "publisher": "P1", "section": "世界", "title": "T1", "url": "https://e.org/1", "time": "", "description": ""},
            {"candidate_id": "c2", "source": "S2", "publisher": "P2", "section": "世界", "title": "T2", "url": "", "time": "", "description": ""},
        ]

    def test_section_backfills_to_limit_with_same_source(self):
        cands = [
            {"candidate_id": "c" + str(i), "source": "S1", "publisher": "P1", "section": "世界",
             "title": "T" + str(i), "url": "https://e.org/" + str(i), "time": "", "description": ""}
            for i in range(12)
        ]
        stories = [
            {"candidate_ids": ["c" + str(i)], "section": "世界", "title": "t" + str(i),
             "summary": "s", "why_it_matters": "w"}
            for i in range(12)
        ]
        out = agent.to_edition({"stories": stories}, cands, "2026-12-19", False, expected_category="世界")
        self.assertEqual(len(out["stories"]), 12)

    def test_bad_shapes_do_not_crash(self):
        cands = self._cands()
        self.assertEqual(agent.to_edition([], cands, "2026-12-19", False)["stories"], [])
        self.assertEqual(agent.to_edition({"stories": [{"candidate_ids": [[]]}]}, cands, "2026-12-19", False)["stories"], [])

    def test_expected_category_and_valid_url_only(self):
        cands = self._cands()
        out = agent.to_edition({"stories": [
            {"candidate_ids": ["c2"], "section": "世界", "title": "t", "summary": "s", "why_it_matters": "w"},
            {"candidate_ids": ["c1"], "section": "中国", "title": "t1", "summary": "s", "why_it_matters": "w"},
        ]}, cands, "2026-12-19", False, expected_category="世界")
        self.assertEqual([s["section"] for s in out["stories"]], ["世界"])
        self.assertEqual(out["stories"][0]["sources"][0]["url"], "https://e.org/1")

    def test_candidate_used_once_and_comparison_needs_two_sources(self):
        cands = self._cands()
        used = set()
        out = agent.to_edition({"stories": [{"candidate_ids": ["c1"], "section": "世界", "title": "t1", "summary": "s",
                                              "why_it_matters": "w", "comparison": [
                                                  {"point": "p", "assessment": "一致", "evidence": [{"candidate_id": "c1", "note": "n"}]}]}]},
                               cands, "2026-12-19", False, expected_category="世界", used_cids=used)
        self.assertEqual(len(out["stories"]), 1)
        self.assertNotIn("comparison", out["stories"][0])
        again = agent.to_edition({"stories": [{"candidate_ids": ["c1"], "section": "世界", "title": "t1", "summary": "s", "why_it_matters": "w"}]},
                                 cands, "2026-12-19", False, expected_category="世界", used_cids=used)
        self.assertEqual(len(again["stories"]), 0)


class TestPublishBehaviour(PublishSandbox):
    def test_publish_and_idempotent_resubmit(self):
        d = self.write_draft(_edition())
        self.assertEqual(pub.do_publish(d, None), 0)
        self.assertEqual(pub.do_publish(d, None), 0)
        self.assertEqual(pub.do_publish(d, "   "), 0)

    def test_content_change_same_version_and_correction_once(self):
        ed = _edition()
        d = self.write_draft(ed)
        pub.do_publish(d, None)
        ed["intro"] = "改了导语"
        d = self.write_draft(ed)
        self.assertEqual(pub.do_publish(d, None), 1)  # 需要 --correction
        self.assertEqual(pub.do_publish(d, "改导语"), 0)
        published = json.loads((pub.EDITIONS_DIR / "2026-12-20.v1.json").read_text(encoding="utf-8"))
        self.assertEqual(len(published["corrections"]), 1)
        # 再次提交相同内容不再追加更正
        self.assertEqual(pub.do_publish(d, "改导语"), 0)
        published = json.loads((pub.EDITIONS_DIR / "2026-12-20.v1.json").read_text(encoding="utf-8"))
        self.assertEqual(len(published["corrections"]), 1)

    def test_index_corruption_aborts(self):
        d = self.write_draft(_edition())
        pub.INDEX_PATH.write_text('{"foo": 1}', encoding="utf-8")
        self.assertEqual(pub.do_publish(d, None), 1)
        self.assertEqual(pub.INDEX_PATH.read_text(encoding="utf-8"), '{"foo": 1}')

    def test_rollback_when_index_write_fails(self):
        d = self.write_draft(_edition())
        pub.do_publish(d, None)
        before = (pub.EDITIONS_DIR / "2026-12-20.v1.json").read_text(encoding="utf-8")
        ed = _edition(intro="changed")
        d = self.write_draft(ed)
        orig = pub.atomic_write_json

        def fake(path, payload):
            if Path(path) == pub.INDEX_PATH:
                raise OSError("simulated")
            return orig(path, payload)

        with mock.patch.object(pub, "atomic_write_json", side_effect=fake):
            with self.assertRaises(OSError):
                pub.do_publish(d, "x")
        self.assertEqual((pub.EDITIONS_DIR / "2026-12-20.v1.json").read_text(encoding="utf-8"), before)

    def test_bump_version_skips_taken_number(self):
        d = self.write_draft(_edition())
        pub.do_publish(d, None)
        (pub.EDITIONS_DIR / "2026-12-20.v2.json").write_text("{}", encoding="utf-8")
        ed = _edition(intro="changed2")
        d = self.write_draft(ed)
        self.assertEqual(pub.do_publish(d, "改版", bump_version=True), 0)
        entry = json.loads(pub.INDEX_PATH.read_text(encoding="utf-8"))["editions"][0]
        self.assertEqual(entry["version"], 3)


class TestComparePolicy(unittest.TestCase):
    def _story(self, sid, section, title, url):
        return {
            "id": sid,
            "section": section,
            "title": title,
            "sources": [{"id": "a", "name": "src", "url": url}],
            "comparison": [{"point": "p", "assessment": "一致", "evidence": []}],
        }

    def test_excludes_sports_culture_caps_eight_and_dedupes(self):
        stories = [
            self._story("s1", "体育", "体育稿", "https://e.org/sport"),
            self._story("s2", "娱乐", "娱乐稿", "https://e.org/ent"),
            self._story("s3", "世界", "世界稿一", "https://e.org/w1"),
            self._story("s4", "世界", "世界稿一（重复事件）", "https://e.org/w1-dup"),
        ]
        distinct_titles = ["天气预报", "火星探测", "新能源汽车", "港口建设", "高校招生", "粮食丰收", "铁路开工", "体育场馆"]
        for i, title in enumerate(distinct_titles, start=5):
            stories.append(self._story("s" + str(i), "中国", title, "https://e.org/c" + str(i)))
        out = {"stories": stories}
        with mock.patch.object(agent, "recent_compare_history", return_value=(set(), [])):
            kept = agent.apply_compare_policy(out, "2026-12-20")
        self.assertEqual(kept, 8)
        with_cmp = [s for s in out["stories"] if s.get("comparison")]
        self.assertEqual(len(with_cmp), 8)
        self.assertTrue(all(s["section"] in ("世界", "中国") for s in with_cmp))
        self.assertFalse(any(s["id"] == "s4" for s in with_cmp))

    def test_history_dedupes_by_url(self):
        stories = [self._story("s1", "世界", "新标题", "https://e.org/w1")]
        out = {"stories": stories}
        with mock.patch.object(agent, "recent_compare_history", return_value=({agent._deep_url_key("https://e.org/w1")}, [])):
            self.assertEqual(agent.apply_compare_policy(out, "2026-12-20"), 0)
        self.assertNotIn("comparison", out["stories"][0])


class TestRunValidation(unittest.TestCase):
    def test_invalid_date_rejected(self):
        class Args:
            date = "../evil"
            offline = False
            limit = 12
            from_collect = False

        self.assertEqual(agent.run(Args()), 2)


if __name__ == "__main__":
    unittest.main()
