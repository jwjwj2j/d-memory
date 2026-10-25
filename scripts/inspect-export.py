"""
快速查看 DeepSeek 官方导出 conversations.json 的结构。
只输出聚合信息和一条脱敏示例，避免把 45MB 正文打进终端。

用法：python inspect-export.py <conversations.json>
"""
import collections
import json
import sys
from datetime import datetime

path = sys.argv[1]
with open(path, encoding="utf-8") as handle:
    data = json.load(handle)

if not isinstance(data, list):
    print("top-level type:", type(data).__name__)
    if isinstance(data, dict):
        print("top-level keys:", list(data.keys())[:20])
    sys.exit(0)

conversation_keys = collections.Counter()
message_keys = collections.Counter()
fragment_types = collections.Counter()
fragment_keys = collections.Counter()
node_child_counts = collections.Counter()
message_count = 0
node_count = 0
date_min = date_max = None
sample = None

for conversation in data:
    conversation_keys.update(conversation.keys())
    nodes = conversation.get("mapping") or {}
    node_count += len(nodes)
    for node in nodes.values():
        children = node.get("children") or []
        node_child_counts[len(children)] += 1
        message = node.get("message")
        if not message:
            continue
        message_count += 1
        message_keys.update(message.keys())
        timestamp = message.get("inserted_at")
        if timestamp:
            try:
                parsed = datetime.fromisoformat(timestamp)
                date_min = parsed if date_min is None or parsed < date_min else date_min
                date_max = parsed if date_max is None or parsed > date_max else date_max
            except ValueError:
                pass
        for fragment in message.get("fragments") or []:
            fragment_types[fragment.get("type")] += 1
            fragment_keys.update(fragment.keys())
    if sample is None and 2 <= len(nodes) <= 8:
        sample = conversation

print("conversations:", len(data))
print("total nodes:", node_count, "/ messages:", message_count)
print("conversation keys:", dict(conversation_keys))
print("message keys:", dict(message_keys))
print("fragment types:", dict(fragment_types))
print("fragment keys:", dict(fragment_keys))
print("children-per-node:", dict(sorted(node_child_counts.items())))
if date_min and date_max:
    print("date range:", date_min.isoformat(), "->", date_max.isoformat())

if sample:
    print("\n=== sample conversation ===")
    print("keys:", list(sample.keys()))
    print("id:", sample.get("id"))
    print("title:", (sample.get("title") or "")[:30])
    print("inserted_at:", sample.get("inserted_at"))
    print("mapping nodes:", len(sample.get("mapping") or {}))
    for node_id, node in list((sample.get("mapping") or {}).items())[:8]:
        message = node.get("message")
        summary = None
        if message:
            fragments = message.get("fragments") or []
            summary = [
                {
                    "type": fragment.get("type"),
                    "content": (fragment.get("content") or "")[:30]
                    if isinstance(fragment.get("content"), str)
                    else type(fragment.get("content")).__name__,
                }
                for fragment in fragments
            ]
        print(
            " ",
            node_id,
            "parent=", node.get("parent"),
            "children=", node.get("children"),
            "message=", summary,
        )
