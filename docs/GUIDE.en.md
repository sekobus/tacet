# Tacet user guide

**English** · [Русский](GUIDE.md) · [Quick start](QUICKSTART.en.md)

When you spend a long Pi session reading files, running tests and comparing results, the output from early commands can fill much of the model’s context. Tacet can replace an old tool result with a short marking in later requests. The original stays in the session, ready for the model to retrieve.

[Installation](#installation) · [Everyday use](#everyday-use) · [Advanced use](#advanced-use) · [Common questions](#common-questions) · [Disabling and removing Tacet](#disabling-and-removing-tacet)

## Installation

You need a working installation of [Pi](https://pi.dev). Run `pi --version` to see your Pi version. To install Tacet from GitHub for regular use, run

```sh
pi install https://github.com/sekobus/tacet
pi list
```

Start a new Pi session and type `/tacet`. To try it once, use `pi -e https://github.com/sekobus/tacet`. To remove the GitHub installation, use `pi remove https://github.com/sekobus/tacet`.

**Using a local copy.** If you prefer to load the [extension file](../tacet.ts) directly, open a terminal in the directory containing `tacet.ts` and follow the steps below.

**For regular use**, run these commands. If Tacet is already installed, just run `pi list`.

```sh
pi install "$PWD/tacet.ts"
pi list
```

Look for the path to `tacet.ts` in your list of user packages. Pi loads the file from that path, so leave it in place. Start `pi` in your work directory, or type `/reload` in an open session. Updating the file at the same path takes effect on reload or restart.

**For a single session**, run `pi -e "$PWD/tacet.ts"`. This loads the extension for that run only.

**For a single project**, run `pi install --local "/path/to/tacet.ts"` from that project’s root, supplying the full path to the file. Pi records it in `.pi/settings.json` and applies those settings in trusted projects. If installation or removal reports `Project is not trusted`, inspect the project’s `.pi` directory. You can record your trust decision for a familiar project with `/trust` inside Pi.

### Installation checks

We tested the 0.2.0 Git package with Pi 1.7.0 on Linux in a fresh profile. A one-session run loaded Tacet. After installation, `/tacet` worked in English and Russian with `unfold` available. In a trusted test project, a file read was eligible to fold until we added its path to `.tacetprotect` and reopened the session. After removal, the package disappeared from `pi list`. The earlier standalone-file check used Tacet 0.1.0 and Pi 1.6.1. [Installation commands](#installation)

## Everyday use

Work with the agent as usual. Suppose you ask it to run the tests. The model sees the full output returned by the tool. Later, after the model has answered and you have moved on, the old report may fold.

- **In your transcript**, you can still read the original report. A footer such as `tacet: 3 folded` means Tacet has recorded three folds on this branch. It appears after the first fold and counts the branch’s history, including markings that may have left the current context.
- **In subsequent model requests**, the tool call stays visible. Its result can become a marking with the original size and an ID. For `bash` and `powershell`, the marking keeps up to the last three lines (at most 300 characters). For example,

  ```text
  [tacet: 20165 chars folded; unfold("a1b2c3d4") returns them]
  …
  Tests: 1 failed, 72 passed
  Time: 7.3 s
  Command exited with code 1
  ```

You can now ask, **“Which `payments` test failed before the fix? Show me the error from that run.”** The model can use `unfold` to look up the original error. You can ask in ordinary language without copying the ID. To find out whether the tests pass *now*, ask for a fresh run.

By default, only old text results from `read`, `bash`, `powershell`, `grep`, `find`, `ls` and `unfold` itself qualify. User and assistant messages, reasoning, tool-call arguments and results from other tools such as `edit` stay intact. Reads of instruction files named `SKILL.md`, `AGENTS.md` and `CLAUDE.md` are protected by the default path pattern. Recent output and results the model has yet to answer also stay in full. A result with an image or another non-text block stays **whole**, caption included. Tacet estimates text size, not the token cost of an image.

A user `!` command is a message, not a tool result: Tacet counts the command and output but never folds them. `!!` is not sent to the model and does not count.

A fold changes the **context** Pi sends to the model. Pi appends a `context_edit` record to the session file and retains the original entries. To find the edit, open `/tree` in Pi and enable the `all` filter (default key `Ctrl+A`). A branch taken from before that entry still sees the earlier state.

### Protect project files

To keep a particular file’s `read` result in full, create `.tacetprotect` in the **active Pi session’s working directory**. For example, start Pi at the repository root and place this list there:

```text
# .tacetprotect
docs/IDEA.md
docs/NEXT.md
```

Tacet reads the list only in a trusted project. A session started in a subdirectory does not inherit its parent’s list. After adding, editing or removing the file, run `/reload`. The new snapshot applies to future decisions, including older results not yet folded. Existing markings stay unchanged; `unfold(id)` still returns the original.

Use UTF-8 and one relative path per line, with `/` as the separator. Outer whitespace, blank lines and lines starting with `#` are ignored; spaces and `#` inside a name are preserved. Duplicates and files that do not yet exist are fine. Matching uses the **whole, case-sensitive path**, not a basename or prefix. There are no globs, negations or recursive directory rules. Absolute paths, `~/`, a `..` component and a trailing `/` are invalid in the list. The list itself must be a regular file of at most 64 KiB, not a symlink. If it cannot be read safely or parsed, all new folds pause; `/tacet` explains why. Fix the file and run `/reload`. If the platform does not support opening the file safely, remove `.tacetprotect` and run `/reload` to continue without the list.

The list supplements the effective `instructions` pattern, even if you replaced it. Protection follows the **recorded `read` argument**: `./`, one leading `@`, absolute paths and `~/` can denote the same listed path. For example, listing `docs/Plan A.md` protects reads with either an ordinary space or a non-breaking space in the argument: Pi’s built-in `read` maps certain Unicode spaces to ordinary spaces. The spelling in the list itself stays literal. If Pi opens an alternate filename (for example, one with a separate accent mark), also list the spelling passed to `read`. Tacet does not resolve symlinks in listed paths, follow another extension’s redirection, or infer paths from `bash`, `grep` or `unfold` output. The list does not load files into context, refresh earlier reads or control `/compact`.

## Advanced use

### Retrieve a report or find a line

The **model** calls `unfold` using the `id` from a marking. In the example above, `{"id":"a1b2c3d4"}` retrieves the report. To look for lines containing either `payments` or `refund`, it can use

```json
{"id":"a1b2c3d4","match":"payments|refund"}
```

`match` searches inside one folded result. It matches plain substrings case-insensitively and accepts alternatives separated by `|`. A string such as `pay.*fail` matches those literal characters. Matches include up to two neighbouring lines on each side. Line numbers are relative to the original tool output. To edit a file, read its current contents.

If nothing matches, `unfold` reports that. When the selection or the no-match explanation would be as long as the original, the tool returns the original. Retrieval is limited to what Pi received, including any truncation by the original tool. It adds a copy to the current context. The marking and branch fold count remain in place.

### Choose the available tools

With Pi’s usual tool selection, loading Tacet makes `unfold` available. When you supply a tool list for the model or a subagent, include `unfold` if you want automatic folding.

```sh
pi --tools read,bash          # New folds are paused
pi --tools read,bash,unfold   # New folds are possible
```

Tacet checks tool availability on each completed turn. If you disable `unfold` midway through a session, older markings remain. Re-enable the tool on the same branch to give the model access to those results again.

### Fold earlier or later

Type `/tacet`. The first screen shows whether automatic folding is on, the active profile and the reason for its forecast. In the working session shown below (Russian interface), folding the eligible results would free 12.57% of the context. The active profile requires 50%, so Tacet waits. If rounding would hide a small difference, the message says “just below” or “just above” the threshold. Exact equality meets the threshold. The next line describes markings the model can already see. Focus starts on **Done**. Enter or Esc closes the screen. Viewing the forecast does not trigger a fold or record a branch choice.

![Tacet in a working session with automatic folding on and the forecast below the standard profile’s threshold.](images/forecast.ru.png)

[See the file read and the branch’s fold count alongside this forecast.](images/session.ru.png)

Choose **Details…** to see the model, context window, profile source, calculation and settings. By default, ↑↓ scroll the text and Enter or Esc returns to the first screen. If you remapped these keys, follow the on-screen hints. **Change profile…** marks the current choice with a tick. **Back** or Esc leaves it as it was. RPC, print and JSON modes return the summary and details as text.

**Expanding visible markings** estimates how much larger the *current* context would be if its visible markings were replaced by the originals. An original of about 8,000 tokens in place of a 15-token marking would add about 7,985 tokens, or 4.99 percentage points of a 160,000-token window. This text-size estimate is separate from provider billing and Pi’s usage figure. When the window size is unknown, only the token estimate is shown.

The estimate covers markings visible on this branch now. Compaction or a later context edit can reduce it while the historical fold count stays the same. Pausing leaves old markings in place. Retrieving a copy with `unfold` also leaves the marking in place, so that retrieval alone does not change the estimate.

**No reliable answer boundary** means the model has yet to answer, or its answer was interrupted, failed or reached its output limit. Tacet waits for a fully completed answer before it can give a forecast or fold another result.

To lower the threshold, choose **Change profile… → Earlier** or type `/tacet earlier`. The choice applies on the next eligible completed turn, with the same selection rules. Changing the profile does not call the model. `later` raises the threshold, `standard` uses the price-based rule, and `custom` uses a fixed percentage. `/tacet default` returns to your configured default profile, which can itself be `later` or another profile.

![The Change profile menu has a check mark next to Use settings profile (default).](images/profiles.en.png)

A choice belongs to the branch. It survives `/reload` and `/resume`, and applies to branches taken after the choice. `/new` starts with the configured default. RPC sends a `notify` without asking the client for a reply. Print (`-p`) and `--mode json` send command text to stderr and leave stdout to Pi. Use the direct commands in these modes. With `--no-session` the choice lives in memory. A new `--session-id` with no history may never create a file. To continue between runs, use `--session` with an existing saved session.

### Nearly full window with no folds

Open **Details…** under `/tacet`. Pi’s **usage** shows how much of the model’s window is occupied. High usage alone does not trigger a fold or lower the threshold. Pi may run its own compaction before Tacet makes its first fold.

With folding on and `unfold` available, compare **Share** with **threshold**. Suppose Pi reports 85% usage. Replacing dozens of old results would save `S = 28,000` estimated tokens and leave `L = 72,000`. The share is `S/(S+L) = 28%`. This accounts for the total space a fold would free. Tacet estimates from text length, so `S+L` can differ from Pi’s token count.

**Composition** shows how much space is taken by messages, reasoning and tool-call arguments. Those and results in the recent protected tail stay in context.

When the model declares no prices, `standard` needs to save at least as much as it leaves (`S ≥ L`, a share of 50%). With the built-in settings, `earlier` needs about 33%, `later` about 67%, and `custom` 30%. All four would wait at 28%. These figures describe the forecast for the current context.

**Set a threshold for this branch.** Type `/tacet custom 25` or choose **Change profile… → Custom threshold…**, enter `25` and confirm. Use a whole number from `1` to `99` without a sign, leading zero or `%`. The current value in the dialog is a hint. Empty input or Esc cancels. The 28% share above now meets the 25% threshold. The forecast updates immediately. Tacet keeps the current pause state and checks whether to fold on the next eligible completed turn. You can do this without editing a file or reloading Pi.

![Custom threshold dialog with 25 entered and 30% shown as the current threshold.](images/threshold.en.png)

**Use the shared percentage again.** Type `/tacet custom` without a number or choose **Custom threshold from settings**. The profile stays `custom` and uses `customPercent` (30% by default). To restore the configured *profile*, use `/tacet default`. Choosing another profile clears the previously pinned number.

**Set a shared percentage.** Set `"customPercent": 25` in [your settings](#settings-for-future-sessions) and type `/reload`. A number already pinned on a branch takes precedence. **Details…** shows the source of the profile and of its active percentage separately.

### Pause on this branch

Type `/tacet off` or select **Pause folding** to keep new results in full. The footer count stays the same and the model can still use `unfold` for old markings. While paused, the forecast shows what Tacet could save with automatic folding on.

Type `/tacet on` or choose **Resume folding** to resume. On the next eligible completed turn, the current profile also considers results received **during the pause**. The usual checks still apply, including tool availability, valid settings and a completed answer.

The profile and pause are independent. You can use `/tacet later` or `/tacet default` while paused. Repeating `off` or `on` adds no new branch entry. A pause takes effect immediately, survives reopening a saved branch and is inherited when you fork from a point after `off`. `/new` starts with automatic folding on. Pi’s own `/compact` remains available.

### Settings for future sessions

The optional `tacet.json` belongs in the Pi agent directory (normally `~/.pi/agent`, or the directory named by `PI_CODING_AGENT_DIR`). You manage this file. For example, to fold later by default, use

```json
{"defaultProfile": "later"}
```

Use `{"language":"en"}` for English or `{"language":"ru"}` for Russian. Otherwise Tacet checks `LC_ALL`, `LC_MESSAGES` and `LANG` in that order and uses the first nonempty value. A Russian locale such as `ru-RU` or `ru_RU.UTF-8` selects Russian. Other locales, including `C`, and an empty environment select English. This setting applies to the human interface. Commands, model-facing markings and `unfold` keep their original text. With invalid settings, the warning uses the environment’s language.

Save the file and type `/reload`. Removing it restores the built-in settings. On a branch with an explicit profile, `/tacet default` makes the branch follow the configured default again.

| Field | Built-in default | Accepted values |
|---|---|---|
| `language` | From the environment | `ru` or `en` |
| `defaultProfile` | `standard` | `standard`, `earlier`, `later`, `custom` |
| `earlierFactor` | 0.5 | Number greater than 0 and less than 1 |
| `laterFactor` | 2 | Finite number greater than 1 |
| `customPercent` | 30 | Integer from 1 to 99, independent of model prices |
| `keep` | 20000 | Nonnegative integer, in estimated tokens of recent context |
| `observations` | `read`, `bash`, `powershell`, `grep`, `find`, `ls`, `unfold` | Array of nonempty tool names. An empty array disables new folds |
| `instructions` | Protects three filenames (below) | An object with `source` and optional string `flags`. The flags `g` and `y` are invalid here |

The built-in instruction pattern expressed as JSON is `{"source":"(^|[/\\\\])(SKILL|AGENTS|CLAUDE)\\.md$"}`. It matches the exact filename after `/` or `\`, or at the start of the path. Tacet tests any pattern against the original path and, if it starts with `@`, also with that first character removed, as in Pi's `read`. Supplying a list or pattern replaces the whole default. Prefer a simple filename pattern. The model supplies the path, and a valid regex with excessive backtracking can still delay the turn.

Use strict JSON without comments. All fields are optional. An unreadable settings file, an unknown key or an invalid value pauses **all new folds**. Older markings can still be retrieved. `/tacet` reports the path and reason. Correct the file and type `/reload`.

### Adjust how much recent context to keep

Tacet protects a recent **tail** of context. By default that tail is 20,000 estimated tokens, capped at one eighth of the model’s window. `keep` sets the size of the protected portion. The profile determines how much space a fold must free.

If long logs get in the way, try `{"keep":10000}` in `tacet.json`. If the model often retrieves files it has just read, a larger tail may help. A TypeScript wrapper can also set `keep`, `observations` and `instructions`. For each field, the wrapper takes precedence over the file, which takes precedence over the built-in value. Save this example as `my-tacet.ts` next to `tacet.ts`.

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import tacet from "./tacet.ts";

export default (pi: ExtensionAPI) => tacet(pi, { keep: 10_000 });
```

The import is relative to the wrapper. Adjust it if you keep `tacet.ts` elsewhere. Install only one entry point. From the directory containing both files, remove the original registration if it is installed, then install the wrapper.

```sh
pi remove "$PWD/tacet.ts"
pi install "$PWD/my-tacet.ts"
```

Keep the original file on disk for the import. Restart Pi or type `/reload`. In a wrapper, `observations` lists tools whose **results** may fold and `instructions` is a regular expression matched against the path in the tool-call arguments. Each replaces its entire default, so retain the entries you want from [the defaults in tacet.ts](../tacet.ts). Pi’s `--tools` option controls which tools the model can call. With `g` or `y` on a wrapper’s `RegExp`, Tacet starts each path search at zero and preserves the original `lastIndex`. Those flags are invalid in the JSON setting `instructions.flags`.

## Common questions

**I installed Tacet. Where is it?** A short session may have little old output. Type `/tacet` to see the reason, even before the first marking appears. If the window is nearly full, [compare the share with the threshold](#nearly-full-window-with-no-folds). If `unfold` is unavailable, check your tool list. If Pi does not recognise `/tacet`, check the path in `pi list`, the extension in `pi config`, and whether you started with `--no-extensions`. Reload or restart after changing settings. For a one-time trial, include `-e` when you launch Pi. The `pi -p` mode has no footer.

**The model received `Nothing is folded under the id …`.** It needs the ID printed in a marking on the current branch. A tool-call ID identifies a different entry. To retrieve output from yesterday’s run, reopen the saved session with `/resume` and return to the branch that contains the marking.

**Will every request cost less?** Folding takes no extra model call. Shorter requests can still make the provider reread part of the context instead of serving it from cache. A local model can incur extra processing too. Pi’s automatic compaction and `/compact` continue to work. The effect on the cost and speed of a long session depends on the provider and workload.

**Can a fold hide a secret printed in a log?** The model has already received that output. The original stays in the session history and remains retrievable.

## Disabling and removing Tacet

Use `/tacet off` for a pause that keeps originals accessible. To disable the extension, run `pi config` in the terminal and turn off Tacet or its wrapper. Use `pi config --local` from the project directory for a project-local installation. To remove it, choose **one** alternative matching your installation:

- GitHub URL: `pi remove https://github.com/sekobus/tacet`.
- Local file: `pi remove "$PWD/tacet.ts"` from the file's directory.
- Wrapper: `pi remove "$PWD/my-tacet.ts"` from the wrapper's directory.
- Project-local: run `pi remove --local <source>` from the same project, using the URL or path you installed.

Restart Pi or type `/reload`. Existing folds are recorded in the saved session. To retrieve them again, load Tacet with `unfold` active and continue on the appropriate branch.
