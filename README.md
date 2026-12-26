# 观止 VANTAGE · 每日新闻晨读

个人晨读版：每日从固定信源自动取材，由选题 Agent 按分类挑选、合并事件、翻译全文并生成整期草稿，
确认后出刊，打开 H5 即可阅读。

## 目录结构

```text
config/sources.json         信源（含 deep_sources 深读源）与抓取参数
scripts/schema.py           数据契约：分类、条数上限、对照评估词表（生成器/校验器/前端共用）
scripts/edition_agent.py    选题 Agent：抓取 → 去重 → 分类选题 → 推荐 → 翻译 → 深读 → 草稿
scripts/publish.py          草稿校验与发布（原子写入、失败回滚、更正记录、contract.json）
scripts/serve.py            本地静态服务（no-store 响应头）
scripts/daily_generate.sh   05:30 生成当日草稿（launchd 调用）
scripts/daily_publish.sh    06:00 校验生成标记后自动发布（launchd 调用）
public/                     静态站点（无构建步骤）
  index.html / style.css / app.js
  data/index.json           已发布期次索引
  data/contract.json        数据契约（由发布器写出，前端读取分类）
  data/editions/*.json      各期正文（YYYY-MM-DD.vN.json）
drafts/                     Agent 产出的待发布草稿（含 .offline.json 演示稿）
work/                       采集结果、成功标记（gen-ok-*.json）、暂存图片、日志（不进静态目录）
fixtures/                   离线验收用候选素材
tests/                      回归测试（标准库 unittest）
```

## 快速开始（干净仓库）

`public/data/` 不随仓库分发，首次需要先用离线素材生成一期演示数据：

```sh
# 1) 用 fixtures 离线生成草稿（无需密钥，输出 drafts/<date>.offline.json）
python3 scripts/edition_agent.py run --offline --date 2026-12-19
# 2) 校验并发布
python3 scripts/publish.py validate drafts/2026-12-19.offline.json
python3 scripts/publish.py publish drafts/2026-12-19.offline.json
# 3) 本地预览
python3 scripts/serve.py        # 默认 http://127.0.0.1:8000（DINGPAN_PORT 可改）
```

演示数据带「演示数据」角标；真实刊物发布后首页优先显示最新一期真实刊物。

## 环境准备

- Python 3.11+（仅用标准库，无需安装第三方包）
- 联网跑 Agent 时需要模型配置（OpenAI 兼容接口）：

```sh
export DINGPAN_LLM_BASE_URL="https://api.deepseek.com"   # 必须 https，也可用 DEEPSEEK_BASE_URL
export DINGPAN_LLM_API_KEY="sk-..."                      # 未设置时回退 DEEPSEEK_API_KEY
export DINGPAN_LLM_MODEL="deepseek-chat"                 # 未设置时回退 DEEPSEEK_MODEL
```

密钥只从本机环境读取，不写入静态目录与草稿；模型请求强制 HTTPS，且不跟随重定向。

## 日常使用

```sh
# 1) 生成今日待发布草稿（抓取信源 + 分类选题 + 推荐 + 全文翻译 + 深读）
python3 scripts/edition_agent.py run
python3 scripts/edition_agent.py run --date 2026-12-19     # 指定日期
python3 scripts/edition_agent.py run --from-collect        # 复用 work/collect-<date>.json 候选

# 2) 校验草稿
python3 scripts/publish.py validate drafts/2026-12-19.json

# 3) 确认后发布
python3 scripts/publish.py publish drafts/2026-12-19.json

# 4) 修改已出刊内容：必须附 --correction。默认沿用原版本号（仅内容修订）；
#    程序或页面布局有变更时才加 --bump-version 递增版本号
python3 scripts/publish.py publish drafts/2026-12-19.json --correction "更正头版数字"
python3 scripts/publish.py publish drafts/2026-12-19.json --bump-version --correction "版面改版"

# 5) 定时任务可用 --auto：内容有变化时在锁内自动记录更正（内容未变则复用现有版本）
python3 scripts/publish.py publish drafts/2026-12-19.json --auto
```

## 定时任务

仓库提供两个脚本，配合 launchd / cron 使用（macOS 示例，路径以本机为准）：

- **05:30** `scripts/daily_generate.sh` → 生成当天草稿并写成功标记 `work/gen-ok-<date>.json`（记录草稿 sha256）
- **06:00** `scripts/daily_publish.sh` → 等生成结束，核对标记与草稿哈希一致后才 `validate` + `publish --auto`

```text
# crontab 示例
30 5 * * * /bin/bash /path/to/guanzhi/scripts/daily_generate.sh
0  6 * * * /bin/bash /path/to/guanzhi/scripts/daily_publish.sh
```

日志：`work/agent-cron.log`（生成）、`work/publish-cron.log`（发布）。日期统一按 Asia/Shanghai 时区。
若生成失败（没有本轮成功标记），发布脚本会拒绝发布上一轮遗留的旧草稿。

## 信源配置

编辑 `config/sources.json`：

```json
{
  "sources": [
    {"name": "BBC 中文", "url": "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml", "publisher": "BBC", "section": "世界"}
  ],
  "deep_sources": [
    {"name": "Guardian Long Read", "url": "https://www.theguardian.com/news/series/the-long-read/rss", "publisher": "The Guardian", "section": "深读"}
  ],
  "settings": {"timeoutSeconds": 12, "maxCandidates": 900, "windowHours": 24}
}
```

- `name`：信源显示名；`publisher`：来源机构（对照里用于去重与署名）；`section`：默认栏目
- `type`：可选 `thepaper`（澎湃移动端频道页）/`xinhua`（新华网页面解析）
- `retries`：可选，单信源重试次数（默认 3，仅瞬时错误重试）
- `settings.windowHours`：只保留最近 N 小时的候选（按条目时间过滤）
- 单信源失败只记录到 `work/collect-<date>.json`（含 `error_kind`：network / parse / empty），不影响其它信源

## 选题规则（Agent）

1. 收集候选：按信源顺序抓取、按时间窗过滤，按规范化链接去重；各信源轮流取（round-robin）配额，
   避免靠前的信源占满候选池。
2. 分类选题（模型）：分类九个 —— 世界 / 中国 / 财经 / 科技 / 社会 / 观点 / 体育 / 娱乐 / 八卦；
   每类每天选满 20 条（素材不足时除外）；来源尽量多样（同源优先平衡），不足 20 条时允许同源补足；至少覆盖每个有候选的分类。
3. 推荐页：再调一次模型，从全部入选稿件里选出最多 12 条。
4. 对照（comparison）：模型按事实点给出一致/仅一家提及/有冲突/待核实 + evidence；
   程序校验 evidence 必须引用本条来源，且实际留存的不同来源数 ≥2 才保留该对照。
5. 深读：从 `deep_sources` 长文来源选 2 篇（与当日新闻标题不重复）。
6. 正文：抓取原文 → 提取段落 → 翻译（只翻前 12 段时标记 `body_truncated: true`）→ 下载 og:image 到暂存目录。
7. 输出草稿到 `drafts/<date>.json`，等待确认发布。

## 数据约定

- `public/data/index.json`：`{"editions":[{"date":"YYYY-MM-DD","path":"editions/YYYY-MM-DD.vN.json","version":1,"edition_no":1,"demo":true}]}`，按日期倒序，每个日期指向最新版本。
- `public/data/contract.json`：分类列表与数量上限（`schema.py` 写出，前端读取）。
- 期次文件字段：`date`、`edition_no`、`version`、`published_at`（Asia/Shanghai）、`demo`、`intro`、
  `stories[]`、`recommended[]`（推荐稿 id）、`deep_reads[]`、`cover`、`corrections[]`。
- 每条 story：`id`、`section`、`title`、`summary`、`why_it_matters`、`sources[{id,name,url}]`、
  可选 `comparison[]`、`body[]`、`image`、`body_truncated`。
- `comparison[].assessment` 取值：`一致` / `仅一家提及` / `有冲突` / `待核实`；`evidence[].source_id` 必须引用本稿来源。
- 校验会检查：日期、1–180 条、每栏目 ≤20、必填字段、稿件 ID（含深读）唯一、来源 ID 唯一、对照引用存在、`recommended` 引用有效。
- 发布串行化（文件锁）：覆盖同版本文件前先备份（`work/editions-backup/`），索引写入失败会自动回滚正文；
  索引损坏时直接中止，绝不清空往期。图片按内容哈希命名并先放 `work/assets-staging/`，发布时才复制进 `public/assets/`。
- 重复发布相同内容复用现有版本（不追加更正）；修改已出刊内容必须 `--correction`。
- 出站请求：只允许公网 http(s) 地址（防 SSRF），跟随重定向时同样校验；模型 API 请求只允许公网 HTTPS 且不跟随重定向。

## 测试

```sh
python3 -m unittest discover -s tests -v
```

## 页面说明

- 顶部：品牌 + 日期 · 期数（取自当前期次）。底部导航：今日 / 专题 / 深读 / 我的。
- 「今日」顶部是分类子页按钮：推荐 + 世界 中国 财经 科技 社会 观点 体育 娱乐 八卦；
  「推荐」是编辑从全部入选稿件中选出的 12 条，各分类子页展示该分类当天最多 20 条。
- 地址带 `?date=YYYY-MM-DD` 可定位任意一期；`?cat=科技` 可直达分类子页；切换往期、刷新、浏览器返回保持 URL 对应期次。
- 状态：加载中 / 暂无刊物 / 加载失败 / 指定期次不存在；仅当今天没有已发布刊期且在看最新一期时才显示「今日尚未出刊」。
- 读者可看到更正记录（期次底部）、原文来源链接（阅读器）；有对照的稿件（不限推荐）都在「专题」页。
- 「专题」页：每个专题列出各来源，左边点来源名看原文（外链），右边「中文译文」点进去看该来源的中文译文（逐来源翻译，存 `sources[].body`）。
- 阅读进度用 localStorage 保存已读日期与已读稿件（已读标题置灰并标「已读」；不可用时静默降级）。
- 返回：阅读器进入后压入浏览器历史，手机系统返回键/浏览器返回键可直接回到列表，并停留在刚才阅读的标题位置。
- 评论：每条新闻有「评论」按钮；阅读器底部可看评论并发表（同源接口 `/api/comments`，数据写 `work/comments/comments.json`，由 `scripts/serve.py` 提供）。
- 风格：纸色 `#f5f2ea`、墨色 `#15120e`、暗红 `#9b2c20`；标题宋体，正文无衬线；桌面最大宽度 680px，手机单栏；点击区 ≥44px，支持键盘。
