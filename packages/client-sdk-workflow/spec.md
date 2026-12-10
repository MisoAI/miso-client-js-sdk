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
  - `reset` (`ACTION.RESET`): a new session's first commit (`restart()`).
  - `request` (`ACTION.REQUEST`): a request's loading commit (`_request()`).
  - `response` (`ACTION.RESPONSE`): a response to a request (`_onResponse()`), or data standing in for one.
  - `write` (`ACTION.WRITE`): a role write (an edit of a writable role, e.g. the feedback), `{ name: 'write', role, value }`.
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
- `metadata` accumulates within the session.

A new session starts afresh: when there is no current data, or it belongs to another session, the incoming data is committed as is. In practice that is the session-reset commit `{ session }` from `restart()`, plus the first commit after construction.

### Identity

Merges must keep equal objects identical, so the outcome is reactive-friendly:

- An unchanged object, list or record stays the very same object.
- A merge that changes nothing returns `oldData` itself, and nothing is committed.
- A merge whose result equals the incoming object returns that object. For example, a complete record pushed into an item subworkflow is committed as the very record, which the parents' `workflow.thread === thread` / `workflow.message === message` checks rely on.

Use the commons utils for this, not hand-written spreads:

- `mergeShallow(base, patch)`: returns `base` if the merge changes nothing, `patch` if the merge equals it, a new object otherwise. A property patched as `undefined` is cleared.
- `keepIdentity(old, next)`: returns `old` if `next` is shallowly equal to it. Use it for derived objects and lists, such as sorted or stamped lists.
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

A **role write** (`action.name === 'write'`) states no status and no `ongoing`: it edits state beside the response (e.g. the root-level `feedback`), so both carry over through the merge, and the answer-based status passes leave it alone.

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

## Role writes

A role whose mapping is a `{ read, write }` descriptor is writable: an edit (the layout's `change` view event, `{ session, value }`) goes through `updateData()` as `{ ...write(value), session, action: { name: 'write', role, value } }`, an edit of a stale session dropped by the session guard. It takes the default merge: what `write` returns overrides, and a property stated as `undefined` is cleared. Root-level state written this way (the answer-based `feedback`) survives responses within the session, since they leave it out, and is gone with the next session's reset commit. Side effects of an edit (the feedback tracking and the workflow's legacy `feedback` event) key on the write action riding the data event, not on the value, so data stated otherwise is never mistaken for the user's doing.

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
| Search / HybridSearch | more request (`type: more`) | loading → current data kept. Erroneous → current data back at `ready`, paging parked as `failed`. Ready → products appended, with `facet_counts`, `total` and `root_miso_id` kept from the current data, the request's `page` written to `paging.page`. |

### Default merge with extras

These stay on the default path, with a pass on top:

- **Search-based, non-more responses:** `writeMisoIdAsRootMisoId`.
- **HybridSearch:** no merge exception. After the commit (`_postUpdateData`), it forwards the committed data of a query request to the answer section: the loading commit through `_doLoading(input, data)`. A ready response is not forwarded as data: `_queryWithQuestionId(input, questionId, misoId)` takes the question id (`input.question_id`) and the search response's `miso_id` only. It commits `{ value: { miso_id } }` to the answer section through `updateData()` (a loading update, with no `answer_stage`), then sends the polling request. The polled answers carry no `miso_id`, so the default merge carries it over.

### Default merge only

Ask, Explore, Recommendation, Autocomplete, HybridSearchAnswer, ThreadItem and MessageItem have no merge exception: within a session, all their data takes the default merge. (Autocomplete does override the commit, step 6: `_updateDataInHub` writes the completions into its superworkflow's `completions` field instead of its own data field. The answer-based workflows hook the commit too: `_updateDataInHub` captures the question id off the committed data, before the data listeners see it.)
