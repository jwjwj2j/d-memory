"""分析官方导出的分支结构与 fragment 形态（只看聚合 + 一个脱敏样例）。"""
import json
import sys
from datetime import datetime

path = sys.argv[1]
with open(path, encoding="utf-8") as handle:
    data = json.load(handle)


def parse(ts):
    try:
        return datetime.fromisoformat(ts)
    except (TypeError, ValueError):
        return None


branched = 0
leaf_counts = {}
fragment_shapes = {}
empty_content = 0
content_types = {}
example = None

for conversation in data:
    mapping = conversation.get("mapping") or {}
    children = {node_id: (node.get("children") or []) for node_id, node in mapping.items()}
    multi = [node_id for node_id, kids in children.items() if len(kids) > 1]
    if multi:
        branched += 1
    leaf_counts[len(multi)] = leaf_counts.get(len(multi), 0) + 1

    if example is None and multi:
        leaves = [node_id for node_id, kids in children.items() if not kids and mapping[node_id].get("message")]
        leaf_info = []
        for leaf in leaves:
            node = mapping[leaf]
            message = node.get("message") or {}
            path_len = 0
            cursor = node
            while cursor and cursor.get("parent") and cursor.get("parent") in mapping:
                cursor = mapping[cursor["parent"]]
                path_len += 1
            leaf_info.append(
                {
                    "leaf": leaf,
                    "inserted_at": message.get("inserted_at"),
                    "path_len": path_len,
                    "last_type": (message.get("fragments") or [{}])[-1].get("type"),
                }
            )
        example = {
            "id": conversation.get("id"),
            "updated_at": conversation.get("updated_at"),
            "multi_child_nodes": multi,
            "leaves": leaf_info,
        }

    for node in mapping.values():
        message = node.get("message")
        if not message:
            continue
        for fragment in message.get("fragments") or []:
            kind = fragment.get("type")
            value = fragment.get("content")
            if kind not in fragment_shapes:
                fragment_shapes[kind] = set()
            fragment_shapes[kind].update(fragment.keys())
            content_types.setdefault(kind, set()).add(type(value).__name__)
            if value is None or (isinstance(value, str) and not value.strip()):
                empty_content += 1

print("conversations with branches:", branched, "/", len(data))
print("multi-child-node histogram:", dict(sorted(leaf_counts.items())))
print("empty fragment content:", empty_content)
print("fragment shapes:", {key: sorted(value) for key, value in fragment_shapes.items()})
print("content types:", {key: sorted(value) for key, value in content_types.items()})
print("branch example:", json.dumps(example, ensure_ascii=False)[:1200])
