---
name: article-deck
description: Turn an article URL into a flashcard deck — fetch the article, write question/answer pairs, generate a source book with tools/article_to_deck.py, import it. Use when the user gives a link and asks for cards/a deck from it, or invokes /article-deck <url>.
---

# Article → deck

1. **Fetch** the URL (WebFetch / `web-fetch` agent). If it fails or is paywalled, say so and stop; never invent content.
2. **Write the cards** to `$CLAUDE_JOB_DIR/tmp/qa.json` (or any temp dir, not `/tmp`):
   `{"title": "...", "url": "...", "cards": [{"q": "...", "a": "..."}]}`
   or, for several sub-decks: `{"title": "...", "url": "...", "decks": {"<subdeck>": [{"q": "...", "a": "..."}]}}`
   - `"reverse": true` on a card adds a Back → Front card too — use it for key terms only. Code in answers can go in ``` fences; it renders as a monospace block.
   - One fact per card; answer short enough to self-grade. Cover the article's key claims, terms and numbers — typically 8–25 cards, fewer for short pieces.
   - Questions must stand alone (no "according to the author" without naming them).
   - Write in the article's language unless the user asks otherwise (e.g. "in Spanish" for study value). Plain text; the tool HTML-escapes it.
3. **Generate:** `python3 tools/article_to_deck.py --qa <qa.json>` → `data/spanish/_source/article-<slug>.json`. Deck lands under `Articles::<title>` (change the top-level name with `--prefix <Top>`, default `Articles`). Cards import as Basic notes (no Listening card).
4. **Import:** `npm run import`, then report the card count and the deck name.

`npm run import` is wholesale — see the Warnings in [[python-pipeline]]; never hand-add notes to an article deck.

Identity: `Card_ID` hashes the question text and the filename is the slug (see [[python-pipeline]]). To refresh a deck, pass the same `--slug`; unchanged questions keep their review history, edited questions become new cards.

`data/spanish/` is live state: show `git status` and don't commit without the user's say-so (CLAUDE.md working agreement). Show the user the questions before importing if they asked to review them.
