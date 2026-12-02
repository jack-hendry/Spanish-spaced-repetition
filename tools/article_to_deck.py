#!/usr/bin/env python3
"""Turn a question/answer JSON file into an importable source book.

Input (--qa), a JSON object, in one of two shapes:
    {"title": "Article title", "url": "https://...",
     "cards": [{"q": "...", "a": "...", "reverse": true?}]}
    {"title": "...", "url": "https://...",
     "decks": {"<subdeck>": [{"q": "...", "a": "..."}]}}
    -> the deck becomes "<prefix>::<title>::<subdeck>" (one deck per key)

Cards import as Basic notes (Front/Back, no Listening card); "reverse": true
adds a Back -> Front card.

Output: data/spanish/_source/article-<slug>.json in the McGraw-Hill-shaped
book format that `npm run import` consumes (see .claude/skills/python-pipeline).

Identity: Card_ID is a hash of the question text, so re-running with the same
slug keeps the scheduling state of every unchanged question. The slug (= output
filename) is identity too -- pass --slug explicitly when regenerating a deck.
Stdlib only.
"""

import argparse
import hashlib
import html
import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SOURCE_DIR = REPO / "data" / "spanish" / "_source"


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:60] or "article"


def card_id(question: str) -> int:
    # 12 hex digits -> fits comfortably in a JS safe integer.
    return int(hashlib.sha1(question.strip().lower().encode()).hexdigest()[:12], 16)


CODE_STYLE = (
    "text-align:left;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;"
    "font-size:0.8em;background:#f4f4f5;padding:0.6em 0.8em;border-radius:6px;"
    "overflow-x:auto;margin:0.6em 0"
)
FENCE = re.compile(r"```[^\n]*\n(.*?)```", re.DOTALL)


def _prose(text: str) -> str:
    return html.escape(text.strip()).replace("\n", "<br>")


def h(text: str) -> str:
    """Escape to HTML. ```fenced``` blocks become left-aligned monospace <pre>."""
    out, pos = [], 0
    for m in FENCE.finditer(text):
        out.append(_prose(text[pos : m.start()]))
        code = html.escape(m.group(1).rstrip("\n"))
        out.append(f'<pre style="{CODE_STYLE}"><code>{code}</code></pre>')
        pos = m.end()
    out.append(_prose(text[pos:]))
    return "".join(x for x in out if x)


def menu_id(text: str) -> int:
    return int(hashlib.sha1(text.encode()).hexdigest()[:8], 16)


def build_cards(raw: list, url: str, seen: dict[int, str]) -> list[dict]:
    """Turn raw {q, a, reverse?} entries into book cards. `seen` is shared across
    decks so a question is never imported twice in one book."""
    cards = []
    for c in raw:
        q, a = c["q"].strip(), c["a"].strip()
        if not q or not a:
            print(f"skipping empty card: {c!r}", file=sys.stderr)
            continue
        cid = card_id(q)
        if cid in seen:
            print(f"skipping duplicate question: {q!r}", file=sys.stderr)
            continue
        seen[cid] = q
        back = h(a)
        if url:
            back += f'<br><small><a href="{html.escape(url)}">source</a></small>'
        card = {
            "Card_ID": cid,
            "SideA": h(q),
            "SideB": back,
            "SideAAudio": None,
            "SideBAudio": None,
            "SideAImage": None,
            "SideBImage": None,
        }
        if c.get("reverse") is True:
            card["noteType"] = "basicReversed"
        cards.append(card)
    return cards


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--qa", required=True, help="path to the Q&A JSON file")
    ap.add_argument("--slug", help="override the slug (output filename = identity)")
    ap.add_argument("--language", default="Spanish")
    ap.add_argument(
        "--prefix",
        default="Articles",
        help='top-level deck name; the deck becomes "<prefix>::<title>" (default: Articles)',
    )
    args = ap.parse_args()

    data = json.loads(Path(args.qa).read_text(encoding="utf-8"))
    title = data["title"].strip()
    url = data.get("url", "").strip()

    has_cards, has_decks = "cards" in data, "decks" in data
    if has_cards and has_decks:
        print('input has both "cards" and "decks"; use one', file=sys.stderr)
        return 1
    if not has_cards and not has_decks:
        print('input needs "cards" or "decks"', file=sys.stderr)
        return 1

    seen: dict[int, str] = {}
    slug = args.slug or f"article-{slugify(title)}"
    root_id = menu_id(slug)
    if has_cards:
        children = [
            {
                "Menu_ID": root_id + 1,
                "MenuTitle": "Flashcards: Study Mode",
                "DeckType": "Flashcards: Study Mode",
                "cards": build_cards(data["cards"], url, seen),
            }
        ]
    else:
        children = []
        for key, raw in data["decks"].items():
            built = build_cards(raw, url, seen)
            if not built:
                print(f"skipping empty deck: {key}", file=sys.stderr)
                continue
            nid = menu_id(f"{title}::{key}")
            children.append(
                {
                    "Menu_ID": nid,
                    "MenuTitle": key,
                    "children": [
                        {
                            "Menu_ID": nid + 1,
                            "MenuTitle": "Flashcards: Study Mode",
                            "DeckType": "Flashcards: Study Mode",
                            "cards": built,
                        }
                    ],
                }
            )

    # seen holds exactly the kept cards (duplicates and empties never enter it).
    total = len(seen)
    if total == 0:
        print("no cards to write", file=sys.stderr)
        return 1

    book = {
        "Menu_ID": root_id,
        "MenuTitle": f"{args.prefix}::{title}",
        "language": args.language,
        "noteType": "basic",
        "children": children,
    }
    SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    out = SOURCE_DIR / f"{slug}.json"
    out.write_text(json.dumps(book, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    suffix = f" in {len(children)} decks" if has_decks else ""
    print(f"wrote {out.relative_to(REPO)} ({total} cards{suffix})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
