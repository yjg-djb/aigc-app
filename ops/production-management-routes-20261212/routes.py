"""Explicit production SPA entry points. No API paths, wildcards or asset fallbacks."""
from pathlib import Path
import re

PAGES = {
    "store": "overview profile after-sales inbox products product-links crowdfunding orders settlements register".split(),
    "platform": ("overview store-accounts platform-accounts users publications content after-sales stores products "
                 "categories orders crowdfunding community-settings rights ai ai-operations ai-experience ai-tasks "
                 "finance governance register").split(),
}
ROOTS = ["/manage/" + scope for scope in PAGES]
CHILDREN = [f"/manage/{scope}/{page}" for scope, pages in PAGES.items() for page in pages]
QUERIES = ["/manage/store/inbox?conversation=check", "/manage/platform/stores?status=pending",
           "/manage/store?signed-out=1", "/manage/platform?signed-out=1",
           "/manage/platform/governance?tab=refunds"]


def check_source(root):
    source = (Path(root) / "src/app/features/management/ManagementEntry.tsx").read_text(encoding="utf-8")
    menu = source.split('const entries = scope === "store" ? ', 1)[1].split("];", 1)[0]
    store, platform = menu.split(" : [", 1)
    for scope, body in [("store", store), ("platform", platform)]:
        sections = re.findall(r'\[\s*"([a-z-]+)"\s*,\s*"', body)
        if f'location.pathname === "/manage/{scope}/register"' in source:
            sections.append("register")
        if not sections or sorted(sections) != sorted(PAGES[scope]):
            raise ValueError(f"{scope} route list needs review: {set(sections) ^ set(PAGES[scope])}")
    if not all(re.fullmatch(r"/manage/(store|platform)/[a-z-]+", page) for page in CHILDREN):
        raise ValueError("Non-literal entry")
    return len(CHILDREN)


if __name__ == "__main__":
    import sys
    print("ManagementEntry matched", check_source(sys.argv[1] if len(sys.argv) > 1 else "."), "child pages")
