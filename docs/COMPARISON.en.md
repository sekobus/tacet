# How Tacet compares

**English** · [Русский](COMPARISON.ru.md) · [Tacet for Pi](../README.md)

Suppose a test failed this morning and now passes. You remember the model’s explanation,
but need the exact assertion from the first run. Two questions matter here. What will
the model see in its next request? Where can it get the original line?

## The same test report in Pi

| Approach | What the model sees later | Where the earlier output lives |
| --- | --- | --- |
| **Tacet** | A short marking with an ID can replace an old tool result after the model has answered. Tacet leaves the conversation and tool-call arguments verbatim. | `unfold` copies the original from the current Pi branch into a new tool result. Give it `match` to look for a literal string in that report. The old marking stays in place. [Retrieval examples](GUIDE.en.md#retrieve-a-report-or-find-a-line) · [Source](../tacet.ts) |
| **Pi’s built-in compaction** | At the compaction threshold or on `/compact`, a model summarizes the older conversation. The next request includes the summary and recent messages. | Earlier entries remain in the saved session. If the assertion fell before the cut, the summary determines how much of it the model sees. [Pi’s compaction walkthrough](https://github.com/earendil-works/pi/blob/356d346e48a8c88f59e92981b20ffe30245cc39f/packages/coding-agent/docs/compaction.md#how-it-works) |
| **pi-context-prune** | A model summarizes completed batches of tool results. A summary can stand in for the raw output in subsequent requests. | The extension keeps its index in the Pi session. The agent can use `context_tree_query` to retrieve an original result. [Project documentation](https://github.com/championswimmer/pi-context-prune/blob/3a9b6c81ec2d41afb1f95448450ede3315cae451/README.md#why-use-it) |
| **pi-fold** | A short brief can stand in for a whole span of messages. | Originals are stored on disk. `peek` gives the agent a plain-text view for one turn. `expand` restores the original messages in place until they are folded again. [Project documentation](https://github.com/shaneconner/fold/blob/98b0c7f083d873804a958e2dfbdda161b998a73d/README.md#how-it-works) |
| **Accordion** | Folded blocks appear as short digests. A visual map lets you inspect and fold individual blocks. | `recall` returns a block as a tool result while leaving it folded. `unfold` restores the block to the model’s view. [Project documentation](https://github.com/a-Fig/Accordion/blob/7e2c8cd10999f9d9079b6c1f2fcddfa790e51680/README.md) |
| **pi-dcp (PSU3D0)** | Rules filter the outgoing request. For example, one rule removes older payloads from repeated calls with identical arguments. | The session file keeps the history. For a large output replaced because of its age, the placeholder suggests rerunning the tool. In this example, that would produce the passing report. [Project documentation](https://github.com/PSU3D0/pi-dcp/blob/8d15a3331c51f3551ccd20583ac0f5ba499a13c3/README.md#features--strategies) |

## When would Tacet fold that report?

The model first sees the output that Pi received from the tool. Tacet protects recent
results. At the end of a completed turn, it considers older results from a configured
list of tools. The standard profile uses the model’s declared cache and input prices
to set a threshold for how much space a batch must free. Folding takes no extra
model call. Pi can still run its own compaction. [Threshold worked example](GUIDE.en.md#nearly-full-window-with-no-folds) · [Selection and pricing rules](../tacet.ts)
