# Workflow options

How a workflow is configured. The code lives in `src/workflow/options/`: `configurable.js` injects the `use*()`/`clear*()` methods (`makeConfigurable()`), `options.js` holds the stores and their resolution, and one file per feature normalizes and merges its options. Feature keys are `WORKFLOW_CONFIGURABLE` in `constants.js`.

## Resolution

Each feature resolves as `merge(defaults, context, local)`, later winning, cached per feature and invalidated when any of the three changes:

1. **Defaults**: the `std:workflow` plugin's defaults store (`plugin.defaults`, `src/defaults.js`), keyed by workflow name, read at construction (later `set()` calls don't reach existing workflows). The workflow plugin seeds every feature but layouts (`src/default-options.js`); the UI plugin seeds `layouts` and the Asks `templates` (`client-sdk-ui/src/defaults.js`). `set(name, options)` merges shallowly per feature key.
2. **Context**: options set on the workflow context (`client.workflows.asks`, `.explores`, `.recommendations`, ...) apply to all its workflows.
3. **Local**: options set on the workflow itself.

`useX(value)` normalizes `value` and merges it into the options set before at that level; `clearX()` drops that level's options. Passing `false` (where a feature takes it: `layouts`, `filters`, `pagination`, `trackers`) resolves the feature to `false`, ignoring the levels below, but only at the workflow level: the merge checks the last of the three, and skips a `false` elsewhere as absent. (`useApi(false)` and `useInteractions(false)` normalize into objects instead, so they work at any level.)

Subworkflows don't own options: MessageItem shares Conversation's options object and defaults, ThreadItem History's, HybridSearchAnswer HybridSearch's. Autocomplete has its own (see [Autocomplete](#autocomplete-options)).

## Shared configurations

Every workflow and every workflow context has these (`makeConfigurable()` on `Workflow` and `WorkflowContext`):

| Method | Feature | Value | Merge | Read by |
|---|---|---|---|---|
| `useApi(name?, payload?)` / `clearApi()` | `api` | `{ group, name, payload }`: `name` as `'group/name'` or `'name'`, or the payload object alone; `false` → `{ actor: false }` (no data actor: the integrator serves data through `updateData()`) | Keys override; `payload` merged by `mergeApiPayloads()` | `_request()`: merged with the request options into the frozen request; interactions' `api_group`/`api_name`; search-based page size (`payload.rows`) |
| `useLayouts(options)` / `clearLayouts()` | `layouts` | Per role (camelCase and kebab-case keys snake-cased; `results` → `products`, deprecated): a layout name, layout options, or `[name, options]`; `false` for no rendering | Per role: name overrides, options shallow-merged, `link` and `templates` one level deeper | ViewsActor, which re-syncs its views on change |
| `useDataProcessor(fns)` / `clearDataProcessor()` | `dataProcessor` | A function `(data, oldData) => data`, or an array | Concatenated, in order | The data pipeline, step 2 (after `_defaultProcessData()`) |
| `useTrackers(options)` / `clearTrackers()` | `trackers` | `true`/`false` (→ `{ active }`), or `{ active, [role]: { active, impression, viewable: { area, duration }, click: { lenient, validate }, ... } }` | `active` overrides; per role, the event types shallow-merged, other keys overriding | TrackersActor |
| `useInteractions(options)` / `clearInteractions()` | `interactions` | `{ preprocess, handle }`: `preprocess` a function or array run on each payload, `handle` sending the payload instead of the InteractionsActor; `false` → a no-op `handle` | Keys override; `preprocess` concatenated | `_buildInteraction()`, `_sendInteraction()` |

## Per workflow

Further configuration methods, and the defaults seeded for each workflow name. Besides `api` and the ones listed, each workflow is seeded with tracker options for its item roles (`src/default-options.js`) and layouts for its roles (UI package).

| Workflow (defaults key) | Default `api` | Extra configuration |
|---|---|---|
| Ask (`ask`) | `ask/questions`, answer formatting payload (`source_fl`, `related_resource_fl`, `cite_*`) | `useLink(fn, options)`, `autoQuery(options)`, autocomplete (`ask/autocomplete`) |
| Asks context | — | `useTemplates(options)` (`templates.followUp`, read by `<miso-follow-ups>`), `autocomplete.enable()`/`disable()` |
| Search (`search`) | `search/search`, `fl: ['*']` | `usePagination()` (default `{ active: false, mode: 'infiniteScroll', pageLimit: 10 }`), `useFilters()`, `useLink()`, `autoQuery()`, autocomplete (`search/autocomplete`) |
| HybridSearch (`hybrid-search`) | `ask/search`, search and answer formatting payload, `rows: 10` | As Search; pagination `active: true`; filters default to the relevance/date sort options; autocomplete `ask/search_autocomplete`. Its answer section shares its options |
| Explore (`explore`) | `ask/related_questions` | `useLink(fn, options)` (required before `start()`; `options` also go to the `related_questions` layout's `link`, plus `showUrl`), autocomplete (`ask/query_suggestion`). `useApi({ product_id })` also remembers the product id as the question source of the generated links |
| Explores context | — | `autocomplete.enable()`/`disable()` |
| Recommendation (`recommendation`) | `recommendation/user_to_products`, `fl: ['*']` | — |
| History (`history`) | `threads/list` (`payload.rows`: the page size, server default when absent) | `usePagination()` (default `{ active: true, mode: 'infiniteScroll' }`). Its thread items share its options |
| Conversation (`conversation`) | `ask/questions`, answer formatting payload with `title`/`authors` in `source_fl`: used only by the message items' question posting (the panel's own requests are fixed at their call sites) | `usePagination()` (default `{ active: true, mode: 'infiniteScroll', rows: 30, answersRows: 10 }`: `rows` the thread page size, `answersRows` the answers poll batch). Its message items share its options |

The feature-specific methods:

- **`usePagination(options)`** / `clearPagination()` (`pagination`): `true`/`false` (→ `{ active }`) or an object, keys overriding. Read by the layouts (`active`, `mode`), the search-based page cap (`pageLimit`, see [Paging](#paging)) and Conversation (`rows`, `answersRows`).
- **`useFilters(options)`** / `clearFilters()` (`filters`, Search and HybridSearch): `true`/`false` or an object (e.g. `sort.options`), keys overriding. Read by the sort role's mapping and the request payload, which derive the default sort option off it (see [Filters](#filters)).
- **`useTemplates(options)`** / `clearTemplates()` (`templates`, Asks context): per name, a function or a value (wrapped into a function), each name overriding.
- **`useLink(fn, options)`** (answer-based, search-based, Explore; not an options feature): `fn(q, args)` gives the URL of the page to send a query to; `options` `{ open, target, windowFeatures }`. Once set, `query()` navigates there instead of running (no data commit), through the browser page the UI plugin provides to the workflow plugin (`setPage()`); `false` unsets it. Workflow-local only.
- **`autoQuery(options)`** (answer-based, search-based; not an options feature): reads the query from the URL (`param`, default `q`; `sourceParam`, default `qs`) and runs it; `setValue`, `focus`, `updateUrl` (keep the URL in sync with later queries). The URL is read and replaced through the browser page the UI plugin provides (`setPage()`). A non-default `param` also sets the answer's `wiki_link_template`. Workflow-local only.

## Autocomplete options

Ask, Search, HybridSearch and Explore own an Autocomplete subworkflow (`workflow.autocomplete`), constructed with the superworkflow's `autocomplete` defaults (its layouts and trackers emptied: it renders through the superworkflow's query view). It is a workflow, so it takes the shared configurations itself (e.g. `workflow.autocomplete.useApi(...)`). It runs only when enabled: its own `enable()`/`disable()` (or an `active` default), falling back to the context's `autocomplete.enabled` (Asks, Explores). `updateCompletions(data)` on the superworkflow serves completions from the integrator's code instead.

# Actions by user operation

What the user (or the page, or the integrator's code on their behalf) does, the workflow method it lands on, and the actions it commits to the data layer, in order. Action names are those of `ACTION` in `constants.js` (see [Input](#input)); `request` → `response` stands for a request's loading commit followed by its response(s), streamed or polled responses committing `response` repeatedly.

Every workflow commits `reset` once at construction (`_initSession()` → `restart()`), before anything the user does. Operations that land on no data commit (an impression, a citation click, navigating away through `useLink()`) are left out.

## Ask

| User operation | Method | Actions |
|---|---|---|
| Page load with the query in the URL (`?q=`; the ask combo calls it on the root workflow) | `autoQuery()` → `query({ q, qs })` | `reset`, `request` → `response` |
| Submit a question in the search box (`submit` on the query role) | `_onQuerySubmit()` → `query({ q })` | `reset`, `request` → `response` |
| Show the answer of an existing question | `query({ questionId })` | `reset`, `request` → `response` |
| Click an inline follow-up link in the answer (`follow-up-click`) | `_onFollowUpClick()` → `_submitFollowUpQuestion()` → `getOrCreateNext().query({ q, qs })` | On the follow-up workflow: `reset`, `request` → `response` (its own follow-up, if any, destroyed); none while held (see below) |
| Select a suggested follow-up question (`select` on `follow_up_questions`) | `_onFollowUpQuestionSelect()` → `_submitFollowUpQuestion()` → `getOrCreateNext().query({ q, qs })` | Same as above |
| Select a query suggestion (`select` on `query_suggestions`) | `_onQuerySuggestionSelect()` → `query({ q, qs })` | `reset`, `request` → `response` |
| Give or take back feedback (`change` on the feedback role) | `_writeRoleData(ROLE.FEEDBACK, event)` | `write` |
| Programmatic restart | `restart()` | `reset` |

With `useLink()` set, `query()` navigates to the answer page instead: no data commit.

A follow-up submit is **held** while any question of the chain is still being answered (`isAnswerPending()`: loading, or ready with the answer still generating): it is dropped, with no commit and no API call, so the chain never has two questions answered at once. This covers a double click on a suggested question, clicks spammed while waiting, and an inline follow-up link clicked while its answer is still streaming in. Once every answer is finished, a follow-up goes through again. The UI shows the suggested follow-up questions only once the answer is done (their container is visible when nonempty, and emptiness is decided at ready and not ongoing), and the follow-up section is created on `done` (`autoNext()`). The questions stay shown while the follow-up they led to is answered, and the inline links show as the answer streams in, so the hold is still reachable from the UI.

## Search

| User operation | Method | Actions |
|---|---|---|
| Page load with the query in the URL (`?q=`) | `autoQuery()` → `query({ q })` | `reset`, `request` → `response` |
| Submit a query in the search box (`submit` on the query role) | `_onQuerySubmit()` → `query({ q })` | `reset`, `request` → `response` (filters reset) |
| Select or unselect a facet value (`change` on the facets role) | `_writeRoleData(ROLE.FACETS, event)` → `_refine()` | `write`, `reset` (`type: 'refine'`), `request` → `response` (see [Filters](#filters)) |
| Select a sort option (`change` on the sort role) | `_writeRoleData(ROLE.SORT, event)` → `_refine()` | `write`, `reset` (`type: 'refine'`), `request` → `response`; none if it is the one picked already |
| (Integrator) refine the results | `refine({ facets, sort })` → `_refine()` | `refine`, `reset` (`type: 'refine'`), `request` → `response`; none if nothing changes. Throws before the first query, and while a query is loading |
| Scroll to the infinite scroll trigger, or click the more button | hub `more` → `_more()` | `request` → `response` (same session; see [Paging](#paging)) |

## HybridSearch

As Search, with the answer section (HybridSearchAnswer) in tow:

| User operation | Method | Actions |
|---|---|---|
| Page load with the query in the URL, or submit a query | `autoQuery()` / `_onQuerySubmit()` → `query({ q })` | Search: `reset`, `request` → `response`. Answer section: `reset`, then `propagate` (the search's loading commit, `_doLoading()`), then on the search response `propagate` (`{ miso_id }`, `_queryWithQuestionId()`) and the polled answers as `response` (the forged polling request has no loading commit) |
| Select a facet value, or a sort option | `_writeRoleData()` → `_refine()` | Search: `write`, `reset` (`type: 'refine'`), `request` → `response`. The answer section is left as it is (a refine request asks for no answer) |
| Scroll to the infinite scroll trigger, or click the more button | `_more()` | Search: `request` → `response`. The answer section is left as it is |

## Explore

| User operation | Method | Actions |
|---|---|---|
| Page load (the integrator starts the workflow, after `useLink()`) | `start()` | `request` → `response` (in the construction session) |
| Page load, without related questions | `start({ relatedQuestions: false })` | `response` (forged, with empty `related_questions`) |
| Submit a question in the search box, or click a related question | `_onQuerySubmit()` → `query()`, `_onRelatedQuestionsClick()` | None: navigates to the answer page through the link function |

## Recommendation

| User operation | Method | Actions |
|---|---|---|
| Page load (the integrator starts the workflow) | `start()` | `request` → `response` (in the construction session) |
| Programmatic reload | `restart()` then `start()` | `reset`, `request` → `response` |

## Autocomplete

| User operation | Method | Actions |
|---|---|---|
| Type in the search box of an Ask, Explore, Search or HybridSearch (hub `input` of the superworkflow, debounced) | `_query(args)` | `reset`, `request` → `response`, committed into the superworkflow's `completions` field (step 6). A blank input commits nothing through the pipeline: it writes an `initial` state straight into `completions` |

## History

| User operation | Method | Actions |
|---|---|---|
| Page load (the integrator starts the workflow) | `start()` | `request` → `response` (every group in one request; only from status `initial`) |
| Scroll to a group's infinite scroll trigger | hub `more` → `_more(group)` | `request` → `response` (same session) |
| Click a thread in the list (`select` on the threads role) | `_onViewThreadsSelect()` → `select(threadId)` | `select`; Conversation loads the thread (see [Conversation](#conversation)) |
| Click the new-chat button (`submit` on the new-thread role) | `_onViewNewThreadSubmit()` | `deselect` (only with a selection); Conversation starts a new thread |
| Rename, favorite / unfavorite, subscribe / unsubscribe a thread (the thread item's menu and star) | `rename()`, `favorite()`, `subscribe()`, `unsubscribe()` | No commit for the operation request itself; its `thread` event commits `patch-thread` on both panels (where the thread is listed / on display). On failure, `patch-thread` again on both, rolling it back |
| Delete a thread (the thread item's menu) | `delete(threadIds)` | Off the `thread` event: `delete-threads` here; Conversation resets if it has the thread on display |
| Delete all threads | `deleteAll()` | Off the `thread` event: `delete-all-threads` here; Conversation resets if a thread is on display |
| Ask a question in the conversation panel with no thread loaded | Conversation `send()` → `_onConversationNew()` | `new-thread` (the placeholder listed and selected) |
| The new thread's first question gets its id | Conversation `_resolveLiveMessage()` → `_onConversationResolve()` | `resolve-thread` |
| Ask a question in a loaded thread | Conversation `send()` → `_onConversationActivity()` | `touch-thread` |
| Hard reload | `restart()` then `start()` | `reset`, `request` → `response` |

## Conversation

Construction and every restart commit `reset` followed by `load-placeholder` (new-thread mode).

| User operation | Method | Actions |
|---|---|---|
| Click a thread in the history list | History `select()` → `_onThreadSelect()` → `load(threadId)` | `reset`, `load-placeholder`, then the mark-as-read operation's `patch-thread` (both panels), `request` → `response` (the head page), then, with messages to answer, the answers poll `request` → `response` (repeated until settled) |
| Scroll up to the infinite scroll trigger | hub `more` → `_more()` | `request` → `response` (an older page, same session), then the answers poll if needed |
| Submit a question (`submit` on the query role) | `_onQuerySubmit()` → `send(question)` | `send` (the optimistic live message; History: `new-thread` or `touch-thread`), then `patch-live-message` per streamed value of the message workflow; for a new thread, `resolve-live-message` once the question id arrives (History: `resolve-thread`) |
| Click an inline follow-up link, or select a suggested follow-up question, in a message | MessageItem `_onFollowUpClick()` / `_onFollowUpQuestionSelect()` → `_submitFollowUpQuestion()` → `send()` | As submitting a question (held while a message is still answering) |
| Click the new-chat button | History `_onViewNewThreadSubmit()` → `new()` | `reset`, `load-placeholder` (none if already on an untouched new thread) |
| Rename, favorite / unfavorite, subscribe / unsubscribe the thread on display (the header's widgets) | `rename()`, `favorite()`, `subscribe()`, `unsubscribe()` | Off the `thread` event: `patch-thread` on both panels; on failure, `patch-thread` rolling it back |
| Delete the thread on display (the header's delete button, confirmed) | `_onViewDeleteSubmit()` → `delete()` | Off the `thread` event: `reset`, `load-placeholder` here; History: `delete-threads` |

## MessageItem

| User operation | Method | Actions |
|---|---|---|
| Submit a question in the conversation (live message) | Conversation `send()` → `post(message)` → `query()` | `reset`, `request` → `response` (the streamed answer) |
| Any Conversation commit touching a non-live message on display | Conversation `_dispatchDataToMessageWorkflows()` | `propagate` (the message record) |
| Give or take back feedback on a message | `_writeRoleData(ROLE.FEEDBACK, event)` | `write` |

## ThreadItem

| User operation | Method | Actions |
|---|---|---|
| Any History commit touching a listed thread | History `_dispatchDataToThreadWorkflows()` | `propagate` (the thread record) |
| Rename, delete, favorite, subscribe / unsubscribe from the item | `_onView*()` → History's id-based operation | None on the item: History's own commits propagate in |

# Question source

Where a question comes from: `metadata.question_source` in the payload of every request that asks a question. The SDK's own values are `QUESTION_SOURCE` in `constants.js`; any other string is the integrator's (or another page's) own.

| Value | Constant | Meaning |
|---|---|---|
| `_organic` | `ORGANIC` | Typed by the user, or asked by code giving no source |
| `_suggested_questions` | `SUGGESTED_QUESTIONS` | A suggested question picked: a suggested follow-up question, or a query suggestion |
| `_inline_question_link` | `INLINE_QUESTION_LINK` | An inline follow-up link clicked in an answer |
| `_update` | `UPDATE` | A message written by the answer-updates monitor. Never sent in a request: reported in interactions only |

## In the request

The source travels as the `qs` argument of `query()` (Conversation: `send(question, { qs })`), and `writeQuestionSourceToPayload()` writes it into the payload, a blank one (`undefined`, `null`, `''`) becoming `_organic`. So a question request always carries a non-blank source.

| Workflow | User operation | `metadata.question_source` |
|---|---|---|
| Ask | Page load with the query in the URL (`autoQuery()`) | The URL's source parameter (`sourceParam`, default `qs`) as it is, `_organic` when absent or empty |
| Ask | Submit a question in the search box | `_organic` |
| Ask | Click an inline follow-up link in the answer | `_inline_question_link` |
| Ask | Select a suggested follow-up question | `_suggested_questions` |
| Ask | Select a query suggestion | `_suggested_questions` |
| Ask | `query({ q, qs })` from the integrator's code | `qs` as it is, `_organic` when blank |
| Ask | Show the answer of an existing question (`query({ questionId })`) | None: no question is asked, the payload carries the `question_id` alone |
| HybridSearch | Page load with the query in the URL | As Ask: the URL's source parameter, else `_organic` |
| HybridSearch | Submit a query in the search box | `_organic` |
| HybridSearch | Apply facets, select a sort option, load more | The source of the query they refine: the query is sent again, with `answer: false` |
| Conversation (MessageItem) | Submit a question | `_organic` |
| Conversation (MessageItem) | Click an inline follow-up link in a message | `_inline_question_link` |
| Conversation (MessageItem) | Select a suggested follow-up question of a message | `_suggested_questions` |
| Conversation (MessageItem) | `send(question, { qs })` from the integrator's code | `qs` as it is, `_organic` when blank |

A held follow-up (see [Ask](#ask)) sends no request, so no source. Search, Recommendation, Explore, Autocomplete and History ask no question: their requests carry no source, and neither does their data. Search drops a `qs` it is given (`query({ q, qs })`, or the URL's source parameter on `autoQuery()`) when building the payload: nothing of it reaches the request.

## Across pages

- **Explore** asks nothing itself, but gives the source to the page it links to: the link of a generated related question gets `&qs=<product id>` appended to the URL of the link function, when the product id is set (`useApi({ product_id })`). The link of a question typed in the search box gets none. The Ask on the answer page reads it by `autoQuery()`.
- **With `useLink()`** on an answer-based or search-based workflow, `query()` hands `qs` to the link function among its arguments (`fn(q, { qs })`): carrying it in the URL is up to the function.
- **`autoQuery({ updateUrl })`** keeps the URL's source parameter in sync with the question on display, off `metadata.question_source` of the data: set to the source, and removed when it is `_organic` or the data has none. So a Search page's URL never keeps a source parameter (one it came with is removed on the first response), and a reload of an Ask or HybridSearch page asks the question again with the same source.

## In the data and the interactions

The request's source lands in the data's metadata (`metadata.question_source`, `buildMetadataFromRequest()`), and from there in the custom context of every interaction on the data (`context.custom_context.question_source`, `writeMetadataToInteraction()`). On top of that:

| Workflow | Interaction | `custom_context.question_source` |
|---|---|---|
| Ask | Any, but on the query suggestions | The source of the question on display |
| Ask | On the query suggestions (`query_suggestions` role) of a follow-up section | The source of the parent question, whose answer suggested them |
| Conversation | Any on a message item | As Ask, the source the question was asked with, off the message item's data: so a message posted in this session (live) reports `_organic`, `_suggested_questions` or `_inline_question_link` as its request did. `_update` for a message written by the answer-updates monitor (`isUpdateMessage()`). A message loaded with its thread reports `_organic`: its record doesn't keep the source it was asked with |
| HybridSearch | Any | The source of the query |
| Search | Any | None |

# Workflow data pipeline spec

How data enters a workflow's data layer (the `data` hub field) through `updateData()`, and how it merges into the current data. The code lives in `src/workflow/base.js` (`updateData()`, `_updateData()`, `_mergeData()`), with the passes in `src/workflow/processors.js` and the identity utils in `@miso.ai/commons` (`src/objects.js`).

## Pipeline

Every piece of data, whether an API response, a request's loading commit, a local patch or custom data from the integrator, goes through the same stages:

1. **Guards** (`updateData()`). The data must carry the current session; data of another session is dropped. Data whose `value.revision` is lower than or equal to the current data's is dropped as outdated.
2. **Processing** (`_defaultProcessData()`, then the custom `dataProcessor` passes). Fields derived from the incoming data alone: status, metadata, keywords, exhaustion, and so on. Processors see the full incoming data, including `action` and `request`, and the current data as `oldData`. Each piece of data runs through the processors exactly once.
3. **Input extraction** (`_extractInput(data)`). `action` and `request` are taken off the data as the **input** of this run. Subclasses may take more off it (see [Input](#input)).
4. **Merge** (`_mergeData(input, data, oldData)`). The processed data merges into the current data (see [Merge policy](#merge-policy)). Returning `oldData` itself means nothing changed: nothing is committed, and the pipeline stops here.
5. **Pending-request bookkeeping** (`_trackPendingRequest(input, data, merged)`). Runs whether or not the merge commits anything. See [Pending requests](#pending-requests).
6. **Commit** (`_updateDataInHub(input, data)`). `hub.update(fields.data(), data, input)`.
7. **Post-commit** (`_postUpdateData(input, data, oldData)`). Side effects off the committed data, such as URL updates or propagation into item subworkflows.

## Input

The input is `{ action, request }`, with absent keys left out, plus whatever a subclass takes off the data in `_extractInput()`: things the run hands over but the data layer does not keep.

- `request`: the request the data responds to, or, for a loading commit, the request being made.
- `action`: what produced the data, always present, named by `action.name` (the standard names are `ACTION` in `constants.js`):
  - `reset` (`ACTION.RESET`): a new session's first commit (`restart()`). When a search-based workflow restarts for a request, the action carries its `type`: `query` or `refine`.
  - `request` (`ACTION.REQUEST`): a request's loading commit (`_request()`).
  - `response` (`ACTION.RESPONSE`): a response to a request (`_onResponse()`), or data standing in for one.
  - `write` (`ACTION.WRITE`): a role write (an edit of a writable role, e.g. the feedback or the facets), `{ name: 'write', role, value }`.
  - `refine` (`ACTION.REFINE`): the filters of a search-based workflow given by the integrator, `{ name: 'refine', value }` (`refine()`).
  - `propagate` (`ACTION.PROPAGATE`): state dispatched into a subworkflow by its superworkflow: a record into an item subworkflow (MessageItem, ThreadItem), or the search's loading status and `miso_id` into the hybrid search answer section.
  - `load-placeholder` (`ACTION.LOAD_PLACEHOLDER`): Conversation's placeholder thread commit, starting a new session in new-thread mode.
  - A local patch names itself, e.g. `{ name: 'patch-thread', threadId }` (`ACTION.PATCH_THREAD`). Every action name a workflow uses is declared in `ACTION`.

  Data coming without an action (custom data from the integrator, through `updateData()`) has one forged at the start of `updateData()`, off the data as it comes in: `request` for a request alone (a `request`, no `value` and no `error`), `response` otherwise. So an action is never absent past the guards: tell the request flow by `request`/`response`, never by an action's absence.
- `question_id` (HybridSearch): the question id of a search response, taken off `value`. The question id is the answer section's (`hybridSearch.questionId`): the hybrid search's data layer never keeps it, it only hands it over to the answer section. It still rides the `data` event. The interaction metadata keeps it, as `_buildMetadata()` runs in processing, ahead of the extraction.

The input means something to the current run only, so it is **never kept in the data layer**. It is passed to `_mergeData`, `_updateDataInHub` and `_postUpdateData`, and rides the data event as the hub update's options: hub listeners receive it in the meta (the hub's own field is `type`: `'update'` or `'trigger'`), and the workflow's `data` event carries `action` and `request` alongside the data. Nothing may read a previous request back from the data layer.

Methods that take the input don't need to fold it back into the data shape: `(input, data)` or `(input, questionId)` signatures are fine.

## Pending requests

The workflow tracks its pending requests itself, off the data pipeline, never by asking the data actor: with custom data (`useApi(false)`, the integrator serving requests through `updateData()`), the actor knows nothing of them. The tracking lives in the session context, so a new session drops it.

The **session context** (`getSessionContext(session)`, `actor/sessions.js`, internal to the package) holds a session's mutable state, keyed by the session object in a module-level WeakMap, so a new session starts with an empty one; the session object itself (`uuid`, `index`, `startAt`) is frozen and never changes. It holds the pending requests, the emitted lifecycle events, the answer stage, and `requestAt` — the time of the session's main request (a more request or a thread operation leaves it be), which the interactions report as `session_request_elapsed`. Being module-level rather than per workflow, it is reachable wherever the session is, e.g. the interaction processors; there is no clash, as each workflow mints its own sessions.

- A request's **loading commit** (action `request`, carrying the input `request`) registers it as pending.
- A **response** to it (input `request`) settles it when `_isRequestSettled(input, data, merged)` holds: by default, the incoming data is neither `loading` nor `ongoing`. Conversation's answers request settles only when it fails or the merged data has no unsettled message left, since the polling streams on until then.
- A response's `request` is matched to the pending one by identity. The request object is frozen at creation and never copied on its way through the hub and the data actor (the hub's `request` field carries `{ session, request }`), so the data actor's responses carry the very object. The workflow's `request` event carries it as is, as `{ request, session }` (the shape `updateData()` takes), so a custom data source passes it back the same way. A response without its request, or with a copy, never settles the pending one.
- `_isPending(predicate)` asks whether a request of the current session matching the predicate is pending (e.g. one more page at a time).

Requests without a loading commit (thread operations, the hybrid search answer section's forged polling request) are not tracked.

## Merge policy

### Default

Within a session, the incoming data is a **partial update** of the current data:

- What it carries overrides; what it leaves out carries over.
- A property passed as `undefined` is cleared.
- `value` merges the same way, one level down, when both the old and new values are plain objects. An array or primitive value replaces the old one as is.
- A **response** (action `response`) keeps the identity of the value fields it re-sends unchanged: an API response comes in afresh every time (e.g. each answer poll re-sends the sources, images and follow-up questions), so each incoming field deeply equal to the current one is replaced by it, and a changed one shares its unchanged parts (`keepDeepIdentity`), before the shallow merge. Other data (a propagated record, a patch, a role write) merges as it comes, so a complete record is still committed as the very record (see [Identity](#identity)).
- `metadata` accumulates within the session.

A new session starts afresh: when there is no current data, or it belongs to another session, the incoming data is committed as is. In practice that is the session-reset commit `{ session }` from `restart()`, plus the first commit after construction. The one exception is the reset of a refine, which takes the filters over (see [Filters](#filters)).

### Identity

Merges must keep equal objects identical, so the outcome is reactive-friendly:

- An unchanged object, list or record stays the very same object.
- A merge that changes nothing returns `oldData` itself, and nothing is committed.
- A merge whose result equals the incoming object returns that object. For example, a complete record pushed into an item subworkflow is committed as the very record, which the parents' `workflow.thread === thread` / `workflow.message === message` checks rely on.

Use the commons utils for this, not hand-written spreads:

- `mergeShallow(base, patch)`: returns `base` if the merge changes nothing, `patch` if the merge equals it, a new object otherwise. A property patched as `undefined` is cleared.
- `keepIdentity(old, next)`: returns `old` if `next` is shallowly equal to it. Use it for derived objects and lists, such as sorted or stamped lists.
- `keepDeepIdentity(old, next)`: returns `old` if `next` is deeply equal to it (plain objects by key, arrays by index, anything else by identity); otherwise `next`, with its parts deeply equal to `old`'s replaced by them. Use it for values that come in afresh, such as response fields.
- `shallowEquals(a, b)`: arrays by items, objects by properties, compared by identity. An absent property equals one set to `undefined`.

### Rules for passes and merges

- **Clear by stating `undefined`.** A record that drops a field states it as `undefined` instead of leaving it out, so merging clears it (e.g. `settlePlaceholder` states `placeholder` and `placeholder_id` as `undefined`).
- **Never `trimObj` the whole data.** It drops explicit `undefined`s, and the old values then carry over through the merge. Derived flags are stated even when undefined: `writeDataStatus` always sets `ongoing`.
- **Tell the incoming data by its derived `status`.** In a merge override, check `data.status`, not the presence of `data.value` or `data.error`: after the default merge, the merged data carries the current value and error over. `status` is derived from the incoming data alone in step 2.
- **Key exceptions on the input.** Decide an exception by `input.action` or `input.request`, except where only the value's shape can tell (see [Status](#status)).
- Write overrides as sequential reassignment: `data = super._mergeData(input, data, oldData); data = ...; return data;`.

## Status

`writeDataStatus` derives the generic status from the incoming data: `erroneous` with an `error`, `ready` with a `value`, `loading` with a `request` only, and `initial` otherwise. Workflows refine it where "has a value" doesn't mean "ready":

- **Answer-based workflows** (`writeStatusFromAnswerStage`): an answer is ready once its content arrives, told by `answer_stage`. A value without one is `loading`. This covers the ask head response, which carries the question id and the like but no answer content: it commits as a loading update. Callers of `updateData()` with answer data must pass `answer_stage` along with `answer`; message records always carry both.
- **MessageItem** (`writeStatusFromError`): a record with an `error` mark is `erroneous`, whether or not part of its answer arrived.

A **role write** (`action.name === 'write'`) states no status and no `ongoing`: it edits state beside the response (e.g. the root-level `feedback`), so both carry over through the merge, and the answer-based status passes leave it alone. The same goes for the filters given by the integrator (`refine`).

`ongoing` is driven by `finished === false` (`writeOngoingFromFinished`), not by `answer_stage`.

## Paging

A paged list (Search/HybridSearch, History per group, Conversation) splits its paging into a response fact and a derived state:

- **`value.has_more`**: the latest page's word, a part of the response, so it lives in the value and merges like the rest of it. A single list carries a boolean; History's grouped value carries one per group (`has_more: { all, favorite, unfavorite }`), as it keys its lists per group. The chat-history responses state it themselves; a search-based response gets it in processing (`writeHasMoreToValue`), unless it states it already: more unless the page comes back short of its `rows`, or as long as the `total` (which the exclusion-based paging reduces to what is left).
- **`paging`** (root, outside the value): the derived state, stamped after the merge (`writePagingToData`; History's `writeThreadGroupsToData` per group, under `paging[group]`):
  - `failed`: a page failed for good (retries spent). Sticky within the session, set by the merge exceptions, cleared only by a new session. The current data stays on display at ready status, and the failure breaks the loop of a trigger re-arming into it.
  - `exhausted`: no more pages will be loaded: `failed`, or `has_more === false`, or a workflow cap (the search-based `pagination.pageLimit`).
  - `page` (search-based): the index of the last loaded page, from the request's `page` (absent means 0).
- The cursor of the next page is derived from the data on display (History's `start`, Conversation's `after`, the search-based `exclude` and `page`), never kept on the workflow.
- One page at a time: `_more()` asks `_isPending()` for a more request in flight, as the more request's loading commit keeps the current data — and its ready status — on display.
- A view reads the paging state through its role mapping, as it lives outside the value (e.g. the search-based `more` role maps `data => data.paging`).

## Filters

The user's filters on search-based results are state beside the response, at the data's root: `data.filters`, `{ facets, sort }`, read via `workflow.filters` (an empty object when there are none).

- **`facets`**: the selected values by facet field (`{ [field]: values }`). A field with none left is left out.
- **`sort`**: the sort option picked, as given in the options. It is the user's pick only: the default option is derived from the workflow options where it is needed (`getSortOption()`, for the sort role's mapping and the payload's `order_by`), so it follows `useFilters()` and is never stated in the data.

To the data layer the filters are one value: whatever states `filters` states them as a whole, and the default merge replaces them. They are stated in a normal form (`replaceFilters`): a frozen copy, without empty fields or facets, `undefined` when nothing is left; or the very same object as the current filters if equal, so nothing is committed, nor refined.

Both roles are writable (see [Role writes](#role-writes)). The facets role reads the response's `facet_counts` along with the selection (`selected`), and an edit is the fields it changes only (`{ [field]: values }`); the sort role reads the options, each stamped `selected`, and an edit is the option picked. A layout knows the filters as of its latest render only, so its edit carries what it changes, and is resolved into the whole filters off the current data, ahead of the data layer (`editFilters`): the facets merge field by field, a field's values replaced as a whole (`undefined` clears the field), and the sort option is replaced as a whole.

The integrator gives them by `workflow.refine({ facets, sort })`, a `refine` update. Facets and sort are often controlled from different places, so whichever is given replaces the current one as a whole, and the other is kept; one given as `undefined` is cleared. `refine()` resolves this into the whole filters ahead of the data layer. As opposed to an edit in the facets layout, the facets do not merge field by field: to change one field, the integrator starts from `workflow.filters.facets`.

A refine drops the response of a query still loading, and as it asks for no answer, the answer section of the hybrid search would be left loading for good. So there is no refining while a query is loading, nor before the first one: `refine()` throws, an edit in a view is ignored (`_writeRoleData`), the facets are absent, and the select layout is disabled until the data is loaded. Refining while a refine is loading is fine.

An edit goes `write` (or `refine`) → `reset` → `request` → `response`: once the edit is committed, `_postUpdateData` calls `_refine()`, which queries again in a new session. The filters leave the default merge at one point only:

- **`reset` with `type: 'refine'`** (`retainFilters`): the new session takes over the `filters`, and the value's `facet_counts`, so the facets stay on display while the refined results load. Nothing else of the old session carries over.

Everything else takes the default merge: responses and more pages leave the filters out, so they carry over within the session, and any other reset (a new query, a plain `restart()`) starts without them. The payload of every request (query, refine, more) reads the filters off the data layer.

The workflow's legacy `filters` event (`{ facets, sort }`, the default sort option included) is triggered per committed edit, after the refine is under way.

## Role writes

A role whose mapping is a `{ read, write }` descriptor is writable: an edit (the layout's `change` view event, `{ session, value }`) goes through `updateData()` as `{ ...write(value, data), session, action: { name: 'write', role, value } }`, an edit of a stale session dropped by the session guard. It takes the default merge: what `write` returns overrides, and a property stated as `undefined` is cleared. A role whose edits change a part of a property resolves them in `write`, given the current data (the search-based facets and sort, see [Filters](#filters)). Root-level state written this way (the answer-based `feedback`, `{ value }` or undefined when unselected, the search-based `filters`) survives responses within the session, since they leave it out, and is gone with the next session's reset commit (the filters excepted, when the session is a refine's). Side effects of an edit (the feedback tracking and the workflow's legacy `feedback` event, the refine of the filters) key on the write action riding the data event, not on the value, so data stated otherwise is never mistaken for the user's doing.

## Where data leaves the default merge

Every `_mergeData` override calls `super._mergeData()` first, so "leaving the default merge" means the data is dropped before the pipeline, committed without a merge, or has the default result discarded or rebuilt by an exception.

### Dropped before the pipeline

- Data of a stale session.
- Data with an outdated `value.revision`.

### Committed without a merge

- A new session's first commit (see [Default](#default)).

### Exceptions

| Workflow | Trigger | Outcome |
|---|---|---|
| Conversation | patch (any action other than `reset`, `load-placeholder`, `request` and `response`) | `_mergePatch` rebuilds from the current data: the thread record replaced, messages merged by key. Only the merged `metadata` comes from the default result. |
| Conversation | answers request (`type: answers`) | loading → current data kept, nothing committed. Erroneous → current data with unsettled messages given the error mark. Ready → answers merged into the current messages. |
| Conversation | more request (`type: more`) | loading → current data kept. Erroneous → current data, paging parked as `failed`. A stale `after` cursor → current data kept. Ready → page prepended to the current messages, with its `has_more`. |
| History | patch (any action other than `reset`, `request` and `response`) | `_mergePatch` rebuilds from the current data: upsert/remove/rekey per group, then group stamping. |
| History | more page (`type: more`, action `request` or `response`) | loading → current data kept. Erroneous → that group's paging parked as `failed`. A stale `start` offset → current data kept. Ready → page appended to that group, with its `has_more[group]`. |
| Search / HybridSearch | reset of a refine (action `reset`, `type: refine`) | The new session takes over `filters` and `value.facet_counts` from the current data. |
| Search / HybridSearch | more request (`type: more`) | loading → current data kept. Erroneous → current data back at `ready`, paging parked as `failed`. Ready → products appended, with `facet_counts`, `total` and `root_miso_id` kept from the current data, the request's `page` written to `paging.page`. |

### Default merge with extras

These stay on the default path, with a pass on top:

- **Search-based, non-more responses:** `writeMisoIdAsRootMisoId`.
- **HybridSearch:** no merge exception. After the commit (`_postUpdateData`), it forwards the committed data of a query request to the answer section: the loading commit through `_doLoading(input, data)`. A ready response is not forwarded as data: `_queryWithQuestionId(input, questionId, misoId)` takes the question id (`input.question_id`) and the search response's `miso_id` only. It commits `{ value: { miso_id } }` to the answer section through `updateData()` (a loading update, with no `answer_stage`), then sends the polling request. The polled answers carry no `miso_id`, so the default merge carries it over.

### Default merge only

Ask, Explore, Recommendation, Autocomplete, HybridSearchAnswer, ThreadItem and MessageItem have no merge exception: within a session, all their data takes the default merge. (Autocomplete does override the commit, step 6: `_updateDataInHub` writes the completions into its superworkflow's `completions` field instead of its own data field. The answer-based workflows hook the commit too: `_updateDataInHub` captures the question id off the committed data, before the data listeners see it.)
