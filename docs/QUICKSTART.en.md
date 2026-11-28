# Tacet for Pi: Quick Start

**English** · [Русский](QUICKSTART.ru.md) · [User guide](GUIDE.en.md)

Tacet keeps long conversations readable by the model without summarizing what you said. An old tool result can give way to a short marking in future requests. The original stays in the session, and your transcript still shows it. There is no extra model call to make a marking.

**Try it once.** With [Pi](https://pi.dev) installed, run this from your work directory.

```sh
pi -e https://github.com/sekobus/tacet
```

Type `/tacet` in Pi. No folds yet? That is normal: Tacet leaves recent output and results the model has not answered alone. You do not have to choose a profile. To use the extension in later sessions, exit Pi, then run from any directory:

```sh
pi install https://github.com/sekobus/tacet
pi list
```

Look for the GitHub URL in `pi list`. Start Pi in your work directory, or type `/reload` in an open session. If you already have a local copy of Tacet, the [user guide](GUIDE.en.md#installation) also covers loading a single file.

**Read the display.** `tacet: 3 folded` in the footer means three folds were recorded on this branch. `/tacet` explains whether another fold would happen now and why. A separate estimate says how much larger the *current* context would be if its visible markings were replaced by the originals. It is not a billing estimate or a correction to Pi's usage figure. Choose **Details…** for the numbers; scroll with ↑↓. With the default keys, Enter on **Done**, or Esc, closes without changing the branch. If you remap these actions in Pi, follow the key hints on screen. `/tacet off` pauses new folds; `/tacet on` resumes normal checks on future turns.

**Nearly full window, no folds?** In **Details…**, compare **Share** with **threshold**, not with Pi's window usage. For example, if Tacet estimates it could save 28k tokens and leave 72k, the share is 28%. With no declared prices, `standard` needs 50% (save at least as much as remains). At their default settings, `earlier` (about 33%) and `custom` (30%) would also wait. Reasoning, tool-call arguments and recent output stay. High usage does not lower the threshold; Pi may compact before Tacet makes its first fold.

**Set a threshold just for this branch.** Type `/tacet custom 25` or choose **Change profile… → Custom threshold…**, enter `25` and confirm. Use whole numbers `1`–`99`, without a sign, leading zero or `%`. A 28% saving now meets the 25% threshold. The command updates the forecast without folding anything, releasing a pause or writing a file. Tacet checks the threshold on the next eligible completed turn.

To drop the pinned number but keep the custom profile, use `/tacet custom` or **Custom threshold from settings**. The shared percentage is 30% unless you set `customPercent` in `tacet.json` and `/reload`. A pinned number survives that reload. `/tacet default` instead follows the configured *profile* again.

**Recover an old result.** The model sees a marking such as `[tacet: 32000 chars folded; unfold("feed1234") returns them]`. Ask it for the original output, or for the error from that particular run. The model can call `unfold` with the ID and an optional plain-text `match`; this returns a copy, not the result of running the tool again. Leave `unfold` active if you choose tools explicitly.

**Language.** Without configuration, the first nonempty `LC_ALL`, `LC_MESSAGES` or `LANG` selects Russian for `ru` locales and English otherwise. To choose explicitly, set `{"language":"en"}` or `{"language":"ru"}` in `<agent-dir>/tacet.json` (normally `~/.pi/agent/tacet.json`) and run `/reload`. Commands and model-facing text keep the same language.
