# JavaScript Interview Study Plan

Source map: <https://roadmap.sh/javascript> (topic names taken from the roadmap's GitHub content tree, then triaged).
Scope: JavaScript only. TypeScript, Angular and general-engineering lists get their own files later.

## Framework

### The three layers (for every "Know cold" concept)

1. **What and why**: the problem it solves. One or two sentences.
2. **How**: the mechanism. Trace it through real code.
3. **Tradeoffs and gotchas**: when you would not use it, and the usual traps. Interviewers weight this layer most.

### The loop (per concept)

1. **Learn**: read, then run and modify real code. Do not make cards yet.
2. **Explain aloud**: close everything, give a 60-90 second explanation as if to an interviewer. Where you stumble is the gap.
3. **Anchor**: find where it lives in a project of yours, or write a ~20 line demo.
4. **Cards**: Claude drafts 4-6 cards; you rewrite the answers in your own words, then import.
5. **Review**: daily in the app, ~15 minutes.

### Card types (per concept, where they apply)

- **What/why**: "What problem do promises solve?"
- **Mechanism**: "Which queue does `.then` use?"
- **Gotcha**: "When is `Promise.all` the wrong choice?"
- **Predict the output**: a 5-8 line snippet; ask for the output order. Every snippet is run before import.

Card rules: answer in your own words, one idea per card, split any answer over ~4 lines.
Deck naming uses the app's `::` hierarchy, e.g. `JavaScript::Async`, `JavaScript::Scope`.

### Weekly rhythm

- **Daily (15-20 min)**: card reviews.
- **3x/week (45 min)**: one concept through the loop above.
- **1x/week**: `/interview` or `/study`, then `/gap-report` to choose next week's topics.
- Cards from your own mistakes are written by you, not drafted.

## Tiers

- **Know cold**: explain aloud with tradeoffs. Full three-layer treatment and cards.
- **High level**: know what it is and when you would reach for it. One or two cards.
- **Skip for now**: you already use it, or it is not interview material.

## Know cold (about 55 topics)

Suggested order is top to bottom. Tick when you can explain it aloud without notes.

### 1. Async (start here)

- [ ] `event-loop`
- [ ] `callbacks`
- [ ] `callback-hell`
- [ ] `promises`
- [ ] `asyncawait`
- [ ] `asynchronous-javascript`
- [ ] `settimeout`
- [ ] `setinterval`

Be able to say: call stack vs microtask queue vs task queue; why a `.then` runs before `setTimeout(fn, 0)`; how async/await is built on promises; `Promise.all` vs `allSettled` vs `race` vs `any`.

### 2. Scope and functions

- [ ] `closures`
- [ ] `lexical-scoping`
- [ ] `hoisting`
- [ ] `scope--function-stack`
- [ ] `variable-scopes`
- [ ] `var` / `let` / `const`
- [ ] `iifes`
- [ ] `arrow-functions`
- [ ] `default-params`
- [ ] `rest`

### 3. `this` and binding

- [ ] `using-this-keyword`
- [ ] `this` in a function / method / arrow function / event handler
- [ ] `call`
- [ ] `apply`
- [ ] `bind`
- [ ] `explicit-binding`
- [ ] `function-borrowing`

### 4. Objects and prototypes

- [ ] `object`
- [ ] `object-prototype`
- [ ] `prototypal-inheritance`
- [ ] `classes`

### 5. Types and equality

- [ ] `type-conversion-vs-coercion`
- [ ] `implicit-type-casting`
- [ ] `equality-comparisons`
- [ ] `isstrictlyequal` / `islooselyequal`
- [ ] `objectis`
- [ ] `typeof-operator`
- [ ] `null` vs `undefined`

### 6. Language mechanics

- [ ] `modules-in-javascript`
- [ ] `esm`
- [ ] `commonjs`
- [ ] `iterators-and-generators`
- [ ] `error-objects`
- [ ] `trycatchfinally`
- [ ] `exceptional-handling`
- [ ] `arrays` (including the array methods)
- [ ] `map` / `set` (and when to use them over objects and arrays)

## High level (know what and when; 1-2 cards each)

- [ ] `garbage-collection`: mark-and-sweep
- [ ] `memory-management`
- [ ] `memory-lifecycle`
- [ ] `debugging-memory-leaks`: stray listeners, closures holding references, detached DOM nodes
- [ ] `weak-map` / `weak-set`: references that do not block garbage collection
- [ ] `symbol`
- [ ] `bigint`
- [ ] `typed-arrays`
- [ ] `strict-mode`
- [ ] `dom-apis`
- [ ] `fetch`
- [ ] `xmlhttprequest`
- [ ] `json`
- [ ] `working-with-apis`
- [ ] `debugging-performance`
- [ ] `using-browser-devtools`
- [ ] `recursion` (also practise in code; overlaps with algorithm questions)

## Skip for now

Syntax basics and background pages: `for`, `while`, `dowhile`, `forin-loop`, `forof-loop`, `switch`, `ifelse`, `conditional-statements`, `control-flow`, `break--continue`, the operator pages (arithmetic, assignment, bitwise, comma, comparison, conditional, logical, string, unary), `variable-naming-rules`, `history-of-javascript`, `javascript-versions`, `how-to-run-javascript`, `what-is-javascript`, `introduction-to-javascript`, `using-it-alone`.

Also deferred (reachable from other topics, not worth their own session): `data-types`, `data-structures`, `number`, `string`, `boolean`, `built-in-objects`, `built-in-functions`, `arguments-object`, `function`, `functions`, `function-parameters`, `expressions--operators`, `explicit-type-casting`, `type-casting`, `samevalue`, `samevaluezero`, `indexed-collections`, `keyed-collections`, `structured-data`, `loops-and-iterations`, `all-about-variables`, `variable-declarations`, `block`, `global`, `throw-statement`, `debugging-issues`.

## Not covered here

- **TypeScript**: generics, narrowing, `unknown` vs `any`, utility types, structural typing.
- **Angular**: DI, resolvers and guards, change detection, signals vs RxJS, lifecycle hooks, lazy loading.
- **General engineering**: HTTP, auth, caching, SQL vs NoSQL, Big-O.

## Progress log

| Date | Concept | Explained aloud? | Cards imported | Notes |
| ---- | ------- | ---------------- | -------------- | ----- |
|      |         |                  |                |       |
