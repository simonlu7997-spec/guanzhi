# 定盘 DINGPAN · H5 个人版

个人晨读版：每日从固定信源自动取材、由选题 Agent 合并事件并生成整期草稿，确认后出刊。打开 H5 即可阅读。

## 目录结构

```text
config/sources.json         RSS/Atom 信源与抓取参数
scripts/edition_agent.py    选题 Agent：抓取 → 去重 → 模型合并选题 → 草稿
scripts/publish.py          草稿校验与发布（含更正版本、索引原子替换）
public/                     静态站点（无构建步骤）
  index.html / style.css / app.js
  data/index.json           已发布期次索引
  data/editions/*.json      各期正文（YYYY-MM-DD.vN.json）
drafts/                     Agent 产出的待发布草稿
work/                       采集结果与运行记录（不进静态目录）
fixtures/                   离线验收用候选素材
```

## 快速开始（只读演示）

```sh
# 在项目根目录启动静态服务
python3 -m http.server 8000 --bind 127.0.0.1 --directory public
# 打开 http://127.0.0.1:8000
```

演示数据始终带「演示数据」角标；真实刊物发布后首页优先显示最新一期真实刊物。

## 环境准备

- Python 3.11+（仅用标准库，无需安装第三方包）
- 联网跑 Agent 时需要模型配置（OpenAI 兼容接口）：

```sh
export DINGPAN_LLM_BASE_URL="https://api.deepseek.com"   # 也可用 DEEPSEEK_BASE_URL
export DINGPAN_LLM_API_KEY="sk-..."                      # 未设置时回退 DEEPSEEK_API_KEY
export DINGPAN_LLM_MODEL="deepseek-chat"                 # 未设置时回退 DEEPSEEK_MODEL
```

密钥只从本机环境读取，不写入静态目录与草稿。

## 日常使用

```sh
# 1) 生成今日待发布草稿（自动抓取信源 + 模型选题）
python3 scripts/edition_agent.py run

# 不带密钥也能跑完整流程（使用 fixtures/candidates_sample.json）
python3 scripts/edition_agent.py run --offline

# 2) 校验草稿
python3 scripts/publish.py validate drafts/2026-12-19.json

# 3) 确认后发布
python3 scripts/publish.py publish drafts/2026-12-19.json

# 4) 修改已出刊内容时，附更正说明发布新版本（旧版文件保留）
python3 scripts/publish.py publish drafts/2026-12-19.json --correction "更正头版数字"

# 5) 本地预览
python3 -m http.server 8000 --bind 127.0.0.1 --directory public

# 6) 手机预览（同一可信 Wi-Fi）：把地址换成 Mac 的局域网 IP
python3 -m http.server 8000 --bind 192.168.1.2 --directory public
```

可选：每天 05:30 自动生成草稿（macOS launchd/cron 示例）：

```text
30 5 * * * cd /path/to/dingpan && /usr/bin/python3 scripts/edition_agent.py run >> work/agent-cron.log 2>&1
```

## 信源配置

编辑 `config/sources.json`：

```json
{
  "sources": [
    {"name": "BBC 中文", "url": "https://feeds.bbci.co.uk/zhongwen/simp/rss.xml", "publisher": "BBC", "section": "国际"}
  ],
  "settings": {"timeoutSeconds": 12, "maxCandidates": 80, "windowHours": 24}
}
```

- `name`：信源显示名；`publisher`：来源机构（对照里用于去重与署名）；`section`：默认栏目
- 单个信源超时/解析失败只记录到 `work/collect-<date>.json`，不影响其它信源

## 选题规则（Agent）

1. 收集近期候选：记录候选 ID、来源、标题、时间、链接、描述；按规范化链接/标题去重。
2. 模型合并同一事件并挑选，默认 6 条、上限 12 条；同一栏目通常不超过 2 条。
3. 程序按候选 ID 回填真实来源与原文链接；模型输出无法核验时校验失败、不写草稿。
4. 素材不足 6 条时按实际条数出短版；无合格素材/模型失败时报错并保留已有草稿与版面。
5. 输出草稿到 `drafts/YYYY-MM-DD.json`，打印入选标题与出处，等待确认发布。

## 数据约定

- `public/data/index.json`：`{"editions":[{"date":"YYYY-MM-DD","path":"editions/YYYY-MM-DD.vN.json","version":1,"edition_no":1,"demo":true}]}`，按日期倒序，每个日期指向最新版本。
- 期次文件字段：`date`、`edition_no`、`version`、`published_at`（Asia/Shanghai）、`demo`、`intro`、`stories[]`、`corrections[]`。
- 每条 story：`id`、`section`、`title`、`summary`、`why_it_matters`、`sources[{id,name,url}]`、可选 `comparison[]`。
- `comparison[].assessment` 取值：`一致` / `仅一家提及` / `有冲突` / `待核实`；`evidence[].source_id` 必须引用本稿来源。
- 校验会检查：日期、1–12 条、必填字段、稿件 ID 唯一、来源 ID 唯一、对照引用存在。
- 发布串行化（文件锁），先写完整期次文件再原子替换索引；校验失败不影响当前版面。
- 重复发布相同内容复用现有版本；修改已出刊内容必须 `--correction`，生成新版本并保留旧版。

## 页面说明

- 地址带 `?date=YYYY-MM-DD` 可定位任意一期；切换往期、刷新、浏览器返回都保持 URL 对应期次。
- 状态：加载中 / 暂无刊物 / 加载失败 / 指定期次不存在；当天未出刊时页头显示实际日期与「今日尚未出刊」。
- 阅读进度用 localStorage 保存已读日期（不可用时静默降级，页面照常可读）。
- 风格参考原型：纸色 `#f5f2ea`、墨色 `#15120e`、暗红 `#9b2c20`、墨绿 `#1f3b33`、金 `#c39a55`；标题宋体，正文无衬线；桌面最大宽度 680px，手机单栏；点击区 ≥44px，支持键盘。
