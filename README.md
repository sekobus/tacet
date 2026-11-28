# Tacet for Pi

**English** · [Русский](README.ru.md)

Tacet gives a long Pi conversation room to continue. Once the model has answered,
an old test report or file listing can give way to a short marking in later requests.
Tacet keeps your words, the model’s replies and the arguments of every tool call
verbatim. [How folding works](docs/GUIDE.en.md#everyday-use)

In an orchestral part, *tacet* tells a musician to sit out a passage. Think of the
saved session as the full score and the model’s next request as the part on the
stand. The old report is still in the score. In the part, one line can stand for
it until someone needs it again. [The musical term](https://www.merriam-webster.com/dictionary/tacet)

```text
[tacet: 20165 chars folded; unfold("a1b2c3d4") returns them]
```

For a `bash` or `powershell` result, Tacet also shows an excerpt from the end of the output.
Suppose the tests now pass and you ask what failed **before** the fix. The model can
call `unfold` with the ID above to read the original report, or add
`"match": "payments"` to look for that word with the surrounding lines. Running the
tests again would only tell you what happens now. Folding and retrieval run locally
without an extra model call. [Retrieval examples](docs/GUIDE.en.md#retrieve-a-report-or-find-a-line)

For a side-by-side look at Pi’s `/compact` and other extensions, see
[How Tacet compares](docs/COMPARISON.en.md).

## Try it

With Pi installed, try Tacet for one session from your work directory.

```sh
pi -e https://github.com/sekobus/tacet
```

Type `/tacet` in Pi to see when the next fold would happen. In a fresh session,
recent results stay in full. As a session grows, the amount of old output and the
active profile determine when Tacet folds it.

![Pi suggests /tacet to view the folding forecast, change the profile or pause folding on this branch.](docs/images/command.en.png)

In this working session, the shell output and file read are still visible above
Tacet’s forecast. [How to read the forecast](docs/GUIDE.en.md#fold-earlier-or-later)

![Full Pi terminal during a repository review, with tool calls above the open Tacet menu in Russian and the branch’s fold count in the footer.](docs/images/session.ru.png)

The Git package for Tacet 0.1.0 was tested with Pi 1.7.0. The standalone file was
also tested with Pi 1.6.1. The effect on cost and latency depends on the workload
and the provider’s cache. [Installation checks](docs/GUIDE.en.md#installation-checks) · [Cost and caching](docs/GUIDE.en.md#common-questions)

To install Tacet and recover your first folded result, see the [Quick start](docs/QUICKSTART.en.md).
For profiles, configuration and troubleshooting, see the [User guide](docs/GUIDE.en.md).

## Feedback and license

To report a problem, include your Pi version, operating system and a short example in [GitHub Issues](https://github.com/sekobus/tacet/issues).
Tacet is available under the [MIT License](LICENSE).
