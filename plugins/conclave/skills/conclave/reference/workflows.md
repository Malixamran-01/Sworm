# Writing workflows

A workflow is data: `{ "version": 1, "steps": [...], "output"?: "<step key>" }`. The exact schema, with every
field, default and limit, is [workflow.schema.json](workflow.schema.json) (generated from the code). This page
is how to use it well.

## Steps

Every step has a `key` (lowercase letters, digits, underscores, starting with a letter; unique) and a `kind`.

| kind | Calls | Key fields | Output |
|---|---|---|---|
| `role` | a model role | `role`, `prompt`, `output` (`text`, `json`, `image`, `video`, `audio`), `maxTokens`, `media` | the model's answer, or a file |
| `tool` | one tool of a tool role | `role`, `args` (each value a template) | the tool's result |
| `lookup` | a knowledge role | `role`, `query`, `limit` | numbered passages with where each came from |
| `agent` | an outside agent (A2A, Claude Code, Codex…) | `role`, `prompt`, `data`, `onQuestion` (`ask`/`fail`), `maxCostUsd` | the agent's answer |
| `automation` | an outside workflow (n8n, a webhook) | `role`, `inputs`, `maxCostUsd` | its result |
| `workspace` | a task type, here (`"self"`) or in another workspace | `workspace`, `taskType`, `inputs`, `until`, `repeat` | the sub-task's output |
| `approval` | a person | `title`, `show` (template), `revises` (keys re-run on "changes"), `urgent` | — |
| `branch` | nothing (If / Switch) | `value`, `cases[{key,label,when}]`, `mode` (`first`/`all`) | outputs: each case key, `else` |
| `classify` | a model picks a category | `role`, `value`, `categories[{key,label,description}]`, `other` | outputs: each category, `other` |
| `merge` | nothing | `mode` (`first`, `concat`, `json`), `separator` | the merged inputs |
| `text` | nothing, no cost | `template` | the rendered text |
| `stop` | nothing | `outcome` (`succeed`/`fail`), `message` | ends the task |

Every step may also have `needs`, `optional`, `join`, `disabled` and `loop`. Steps that call something take
`retry: { maxAttempts, backoffMs, factor }` and `timeoutMs`. Agent and automation steps are not retried unless
you say so, because outside runs are not idempotent.

## Templates

Prompts, args, queries, values and messages are templates:

- `{{input.<field>}}`: a field of the brief.
- `{{steps.<key>.output}}`: what an earlier step produced. `{{steps.<key>.files}}`: links to its files.
- In a repeated workspace step: `{{loop.index}}`, `{{loop.item}}`, `{{loop.item.<field>}}`, `{{loop.previous}}`.

Unknown references render empty. Braces never run code. A step can only read steps that run before it.

## Order and connectors

Without `needs`, a step runs after the one before it in the list. `needs` makes a graph:

```json
{ "key": "review", "kind": "role", "role": "reviewer", "prompt": "...",
  "needs": ["research", { "step": "facts", "type": "if", "when": { "rules": [{ "field": "ok", "op": "true" }] } }] }
```

A connector is a step key (always taken) or an object:
- `type`: `always`, `if` (needs `when`), `else` (taken when none of the `if` connectors from the same step and
  output are), `error` (taken only when the step before failed; the failure is then handled).
- `port`: which output of a `branch` or `classify` step it leaves from. Required from those steps.
- `note`: an instruction to the next step about this input. `label`: shown on the canvas.

`join` decides a step with several connectors: `any` (default; run if at least one was taken), `all`, `first`.

## Conditions

`{ "match": "all" | "any", "rules": [{ "field": "", "op": "contains", "value": "urgent", "ignoreCase": true }] }`

`field` empty tests the whole text; otherwise a JSON path like `score` or `items[0].name` (use `output: "json"`
on the step before). Ops: `contains`, `not_contains`, `equals`, `not_equals`, `starts_with`, `ends_with`,
`empty`, `not_empty`, `gt`, `gte`, `lt`, `lte`, `true`, `false`.

## Loops

On the step where a round ends:

```json
"loop": { "to": "draft", "until": { "rules": [{ "field": "verdict", "op": "equals", "value": "pass" }] }, "max": 3, "onMax": "continue", "carry": true }
```

`to` is this step or one before it. `carry` shows the step at `to` what the last round ended with. Steps after
the loop wait for its last round. Loop guards stop a round that ends exactly where the last one did.

## Repeating a sub-task

On a `workspace` step:
- `{ "mode": "times", "count": 3, "parallel": 3 }`
- `{ "mode": "each", "items": "{{steps.ideas.output}}", "max": 20, "parallel": 3 }` (a JSON array or one item per line)
- `{ "mode": "until", "stopWhen": "DONE", "max": 5 }`

`until: "<step key>"` runs the called workflow only up to that step. A workflow can call itself (`"self"`) if
the inner run stops before reaching the call again. Sub-tasks nest at most 5 deep, 100 per task.

## Validation

Saving checks everything and answers with a message naming the step: unknown steps in `needs` or `revises`,
cycles, a connector from a `branch`/`classify` without `port`, an `if` without rules, an `error` connector from
a step that cannot fail, anything after a `stop`, a loop to a later step, roles of the wrong port, a workspace
step whose task type does not exist, a template that reads a step that does not run before it or an input the
brief does not have. Fix the named step and save again.

## Good shape

- Give each role one job and say it in the role's `instructions`; keep step prompts about this task.
- Put a cheap model (or Ollama) on routing and sorting, a strong one where quality matters.
- Put an `approval` before any step that writes to the outside world (sends, posts, files, deletes), with
  `revises` naming the steps that made what is approved.
- Mark steps whose role may be empty `optional`, and catch steps that may fail with an `error` connector to a
  `text` or `stop` step that says what went wrong.
- Name `output` when the last step is not the result people want.
- Leave `layout` and `notes` alone when editing: they are the canvas.
