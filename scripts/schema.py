#!/usr/bin/env python3
"""观止数据契约：分类、条数上限、对照评估词表。

生成器（edition_agent.py）、校验/发布器（publish.py）与前端（contract.json）共用同一份定义。
"""

ALL_CATEGORIES = ["世界", "中国", "财经", "科技", "社会", "观点", "体育", "娱乐", "八卦"]
CATEGORY_LIMIT = 20  # 每个分类每天最多条数
MAX_PER_CATEGORY = CATEGORY_LIMIT
MAX_STORIES = len(ALL_CATEGORIES) * CATEGORY_LIMIT  # 180
MAX_RECOMMENDED = 12
ALLOWED_ASSESSMENTS = {"一致", "仅一家提及", "有冲突", "待核实"}
