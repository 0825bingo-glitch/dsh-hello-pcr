import os, re, glob

tmp = r"D:\AI Agent\Deepseek Harness\DSH Edit\.dsh-tmp"
for p in sorted(glob.glob(os.path.join(tmp, "thick10-*.md"))):
    with open(p, encoding="utf-8") as f:
        lines = f.read().split("\n")
    name = os.path.basename(p)
    print(f"\n===== {name}  ({len(lines)} lines) =====")
    for i, ln in enumerate(lines, 1):
        if ln.startswith("## ") or ln.startswith("### "):
            print(f"{i}: {ln[:70]}")
