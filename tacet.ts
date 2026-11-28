// Tacet keeps a long Pi session light without summarizing it.
//
// Everything said stays in the model's context, word for word. Old tool output gives way to a
// short marking, and the model can get any of it back with the `unfold` tool. The session file
// keeps the originals: the score keeps everything, the part holds only what sounds now.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext, type SessionEntry, type TurnEndEvent } from "@earendil-works/pi-coding-agent";
import { SelectList, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { Type } from "typebox";

/** Candidate selection, independent of the profile. A wrapper extension can pass other values: `tacet(pi, { keep: 40_000 })`. */
export const defaults = {
  /** Tokens of the latest context that are never folded. Pi's own compaction keeps as many by default. */
  keep: 20_000,
  /** Tools whose results are observations of the world and may be folded; what `unfold` returns is one too.
   *  Results of other tools stay. */
  observations: ["read", "bash", "powershell", "grep", "find", "ls", "unfold"],
  /** Files that are read as instructions, not observed. Their content stays. */
  instructions: /(^|[/\\])(SKILL|AGENTS|CLAUDE)\.md$/,
};

const profiles = ["standard", "earlier", "later", "custom"] as const;
type Profile = typeof profiles[number];
const timing = { defaultProfile: "standard" as Profile, earlierFactor: 0.5, laterFactor: 2, customPercent: 30 };
type Language = "ru" | "en";
type Settings = typeof defaults & typeof timing & { language: Language };
const translate = (lang: Language) => (ru: string, en: string) => lang === "ru" ? ru : en;
const isProfile = (p: unknown): p is Profile => profiles.some(name => name === p);
const isPercent = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 99;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Validate the whole file before merging anything (especially the instruction guard). */
function parseSettings(text: string, t: ReturnType<typeof translate>): Partial<Settings> {
  const json = JSON.parse(text);
  if (!record(json)) throw new Error(t("Ожидается объект JSON", "Expected a JSON object"));
  for (const [key, v] of Object.entries(json)) {
    switch (key) {
      case "language": if (v === "ru" || v === "en") continue; break;
      case "defaultProfile": if (isProfile(v)) continue; break;
      case "earlierFactor": if (typeof v === "number" && v > 0 && v < 1) continue; break;
      case "laterFactor": if (typeof v === "number" && Number.isFinite(v) && v > 1) continue; break;
      case "customPercent": if (isPercent(v)) continue; break;
      case "keep": if (typeof v === "number" && Number.isInteger(v) && v >= 0) continue; break;
      case "observations": if (Array.isArray(v) && v.every(n => typeof n === "string" && n.trim())) continue; break;
      case "instructions":
        if (record(v) && Object.keys(v).every(k => k === "source" || k === "flags") && typeof v.source === "string" &&
            (v.flags === undefined || (typeof v.flags === "string" && !/[gy]/.test(v.flags)))) {
          json[key] = new RegExp(v.source, v.flags as string | undefined);
          continue;
        }
        break;
      default: throw new Error(`${t("Неизвестная настройка", "Unknown setting")}: ${key}`);
    }
    throw new Error(`${t("Неверное значение", "Invalid value")}: ${key}`);
  }
  return json;
}

function configuration(options: Partial<typeof defaults>) {
  const locale = [process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG].find(v => v?.trim());
  const language: Language = /^ru(?:$|[-_.@])/i.test(locale?.trim() ?? "") ? "ru" : "en";
  const t = translate(language); // A rejected file cannot choose the language of its warning.
  const path = join(getAgentDir(), "tacet.json");
  let file: Partial<Settings> = {}, problem: string | undefined;
  try {
    if (lstatSync(path, { throwIfNoEntry: false })) {
      if (!statSync(path).isFile()) throw new Error(t("Ожидается обычный файл", "Expected a regular file"));
      file = parseSettings(readFileSync(path, "utf8"), t);
    }
  } catch (error) {
    problem = `${path}: ${(error as Error).message}. ${t("Исправьте файл и вызовите", "Fix the file and run")} /reload.`;
  }
  const values = { ...defaults, ...timing, language, ...file };
  const sources = Object.fromEntries(Object.keys(values).map(k => [k, Object.hasOwn(file, k) ? "file" : "built-in"]));
  if (!file.language) sources.language = "environment";
  for (const key of ["keep", "instructions", "observations"] as const) {
    if (options[key] === undefined) continue;
    Object.assign(values, { [key]: options[key] });
    sources[key] = "wrapper";
  }
  return { path, values, sources, problem };
}

type ProjectList = { root: string; paths: Set<string> };
const listLimit = 64 * 1024;

/** Read one bounded snapshot. Don't follow a link or block on a FIFO swapped in after lstat. */
function projectSnapshot(ctx: ExtensionContext, t: ReturnType<typeof translate>): { list?: ProjectList; problem?: string } {
  let root: string;
  try {
    if (ctx.isProjectTrusted?.() !== true || typeof ctx.cwd !== "string" || !isAbsolute(ctx.cwd)) return {};
    root = ctx.cwd;
  } catch { return {}; } // no trustworthy project context
  const file = join(root, ".tacetprotect");
  const invalid = (reason: string) => ({ problem: `.tacetprotect: ${reason}. ${t("Исправьте файл и вызовите", "Fix the file and run")} /reload.` });
  const regular = t("нужен обычный файл без симлинка", "expected a regular file, not a symlink");
  const tooLarge = t("больше 64 КиБ", "larger than 64 KiB");
  const unsupportedOpen = () => ({ problem: t(
    ".tacetprotect: нет безопасного открытия файла. Чтобы возобновить свёртки без списка, уберите .tacetprotect и вызовите /reload.",
    ".tacetprotect: safe open unavailable. To resume folding without the list, remove .tacetprotect and run /reload.",
  ) });
  let bytes: Buffer;
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return {};
    if (!stat.isFile()) return invalid(regular);
    if (stat.size > listLimit) return invalid(tooLarge);
    if (!constants.O_NOFOLLOW || !constants.O_NONBLOCK) return unsupportedOpen();
    let fd: number;
    try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EOPNOTSUPP" || code === "ENOTSUP") return unsupportedOpen();
      throw error;
    }
    try {
      if (!fstatSync(fd).isFile()) return invalid(regular);
      bytes = Buffer.alloc(listLimit + 1);
      let size = 0;
      while (size < bytes.length) {
        const n = readSync(fd, bytes, size, bytes.length - size, null);
        if (!n) break;
        size += n;
      }
      if (size > listLimit) return invalid(tooLarge);
      bytes = bytes.subarray(0, size);
    } finally { closeSync(fd); }
  } catch { return invalid(t("не удалось безопасно прочитать файл", "could not safely read the file")); }

  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return invalid(t("ожидается текст UTF-8", "expected UTF-8 text")); }
  const paths = new Set<string>();
  for (const [i, line] of text.split("\n").entries()) {
    const path = line.trim();
    if (!path || path.startsWith("#")) continue;
    if (path.startsWith("~/") || path.endsWith("/") || /^[A-Za-z]:\//.test(path) || isAbsolute(path) ||
        /[\\\0\r]/.test(path) || path.split("/").includes(".."))
      return invalid(t(`недопустимый путь в строке ${i + 1}`, `invalid path on line ${i + 1}`));
    paths.add(join(root, path));
  }
  return { list: { root, paths } };
}

function projectProtects(list: ProjectList, argument: string) {
  const path = argument.startsWith("@") ? argument.slice(1) : argument;
  const listed = (p: string) => list.paths.has(p.startsWith("~/") ? join(homedir(), p.slice(2)) : resolve(list.root, p));
  if (listed(path)) return true;
  // Pi's built-in read maps these spaces in its argument to ASCII. Keep list entries and the session cwd literal.
  const readPath = path.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ");
  return readPath !== path && listed(readPath);
}

const profileEntry = "tacet-profile";
function branchProfile(branch: readonly SessionEntry[]): { profile: Profile; customPercent?: number } | undefined {
  for (let i = branch.length - 1; i >= 0; i--) {
    const e = branch[i];
    if (e.type !== "custom" || e.customType !== profileEntry || !record(e.data)) continue;
    const { profile, customPercent } = e.data;
    if (Object.hasOwn(e.data, "customPercent")) {
      if (profile === "custom" && isPercent(customPercent)) return { profile, customPercent };
      continue; // malformed choice: ignore the whole record
    }
    if (profile === "default") return undefined;
    if (isProfile(profile)) return { profile }; // old records still take their percent from settings
  }
}

const foldingEntry = "tacet-folding";
function foldingEnabled(branch: readonly any[]): boolean {
  const entry = branch.findLast(e => e.type === "custom" && e.customType === foldingEntry && typeof e.data?.enabled === "boolean");
  return entry?.data.enabled ?? true;
}

/** A fold costs once and saves on every request after it: the provider reads anew what the fold leaves, and every
 *  later request is smaller by what it removed. A fold is due when it pays back within this many requests. */
const PAYBACK_REQUESTS = 10;
/** The least a fold may remove, as a share of what it leaves, however weak the cache discount the model declares.
 *  It guards against a price list that does not know the model caches. */
const MIN_RATIO = 1 / 4;

/**
 * How much a fold must remove, as a share of what it leaves, to pay back within PAYBACK_REQUESTS. With c the price
 * of a cached input token against an uncached one, that is (1 − c) / (N · c), kept between MIN_RATIO and 1.
 * Only declared prices count, and a zero price is an undeclared one. A model without prices gets 1.
 */
export function foldRatio(model: any): number {
  const { input = 0, cacheRead = 0, cacheWrite = 0 } = model?.cost ?? {};
  const uncached = cacheWrite > 0 ? cacheWrite : input;
  if (!(uncached > 0)) return 1;
  const c = cacheRead > 0 ? cacheRead / uncached : 1; // no price for cached tokens: no cache
  return Math.min(1, Math.max(MIN_RATIO, (1 - c) / (PAYBACK_REQUESTS * c)));
}

const textOf = (content: any): string =>
  typeof content === "string" ? content : (content ?? []).map((part: any) => part.text ?? "").join("");

function onlyText(content: any): boolean {
  return typeof content === "string" || (Array.isArray(content) &&
    content.every(part => part?.type === "text" && typeof part.text === "string"));
}

// Pi projects both ! and !! commands, but omits !! when converting to model messages.
function shellChars(message: any): number {
  return message.excludeFromContext === true ? 0 : (message.command?.length ?? 0) + (message.output?.length ?? 0);
}

/** Rough tokens a message adds to the context: a quarter of the characters of its text, thinking and tool-call arguments.
 *  Thinking counts because providers send it back to the model, and Pi counts it too. */
export function sizeOf(message: any): number {
  if (message.role === "bashExecution") return Math.ceil(shellChars(message) / 4);
  let chars = message.summary?.length ?? 0; // compaction and branch summaries
  if (typeof message.content === "string") chars += message.content.length;
  else for (const part of message.content ?? [])
    chars += part.text?.length ?? part.thinking?.length ?? (part.arguments ? JSON.stringify(part.arguments).length : 0);
  return Math.ceil(chars / 4);
}

/** What the model sees in place of a folded result. The tool call right before it already says what was run. */
function marking(entry: any): string {
  const text = textOf(entry.message.content);
  const name = entry.message.toolName;
  const ending = name === "bash" || name === "powershell" ? `\n…\n${text.trimEnd().split("\n").slice(-3).join("\n").slice(-300)}` : "";
  return `[tacet: ${text.length} chars folded; unfold("${entry.id}") returns them]${ending}`;
}

const isMarking = (edit: any): boolean => textOf(edit?.replacement?.content).startsWith("[tacet: ");

/**
 * What `unfold` returns with `match`: the lines of a folded output that contain any of the texts separated by `|`,
 * ignoring case, numbered as `grep -n -C 2` numbers them, with two lines around each. Plain text, not a regular
 * expression: a pattern the model writes could hang Pi, a plain text cannot. Undefined when there is nothing to look for.
 */
function linesMatching(text: string, match: string): string | undefined {
  const texts = match.toLowerCase().split("|").filter((t) => t !== "");
  if (texts.length === 0) return undefined;
  const lines = text.split(/\r?\n/);
  if (text.endsWith("\n")) lines.pop();
  const hits = new Set(lines.flatMap((line, i) => (texts.some((t) => line.toLowerCase().includes(t)) ? [i] : [])));
  if (hits.size === 0)
    return `No line of the folded output (${lines.length} lines) contains "${match}". ` +
      "match is plain text, not a regular expression, and ignores case; separate alternatives with |. " +
      "Without match, unfold returns the whole output.";
  const shown = lines.map(() => false);
  for (const hit of hits) for (let i = Math.max(0, hit - 2); i <= Math.min(lines.length - 1, hit + 2); i++) shown[i] = true;
  const answer = [`${hits.size} of ${lines.length} lines of the folded output contain "${match}", each shown with two lines around it. ` +
    "The numbers count lines of the folded output, not lines of any file as it is now."];
  lines.forEach((line, i) => {
    if (!shown[i]) return;
    if (i > 0 && !shown[i - 1] && answer.length > 1) answer.push("--");
    answer.push(`${i + 1}${hits.has(i) ? ":" : "-"}${line}`);
  });
  return answer.join("\n");
}

function isInstructionPath(pattern: RegExp, path: string): boolean {
  // A wrapper may pass g or y: match from zero for each path without moving its lastIndex.
  const re = pattern.global || pattern.sticky ? new RegExp(pattern) : pattern;
  // Preserve raw-path matches; Pi also resolves a path with one leading @ removed.
  return re.test(path) || (path.startsWith("@") && re.test(path.slice(1)));
}

// IDs belong to a single assistant's group of calls. A duplicate cannot identify a path.
function callsById(content?: unknown) {
  const calls = new Map<string, { name: string; path?: string } | undefined>();
  if (Array.isArray(content)) for (const part of content) {
    if (part?.type !== "toolCall" || typeof part.id !== "string" || !part.id) continue;
    const path = part.arguments?.path;
    calls.set(part.id, calls.has(part.id) ? undefined : { name: part.name, path: typeof path === "string" ? path : undefined });
  }
  return calls;
}

/**
 * The context edits that would fold every answered observation older than the latest `keep` tokens,
 * with the tokens they save and the tokens they leave.
 *
 * `projected` is Pi's session projection: what the model sees, entry by entry.
 * `answeredBy` is the assistant message that ended the turn; results after it are still unanswered.
 * `edited` holds the ids of entries that already carry a context edit.
 */
export function foldable(projected: any[], answeredBy: string, edited: Set<string>, policy = defaults, project?: ProjectList) {
  const sizes = projected.map((p) => p.messages.reduce((sum: number, message: any) => sum + sizeOf(message), 0));

  let end = projected.length; // fold only what lies before `end`:
  for (let recent = 0; end > 0 && recent < policy.keep; ) recent += sizes[--end]; // not the latest `keep` tokens,
  end = Math.min(end, projected.findIndex((p) => p.sourceEntry.id === answeredBy)); // not results still unanswered

  const edits = [];
  let saved = 0;
  let raw = callsById(), visible = raw;
  for (let i = 0; i < end; i++) {
    const { sourceEntry: entry, messages } = projected[i];
    const message = entry.message;
    if (message?.role === "assistant") {
      raw = callsById(message.content);
      const shown = messages.length === 1 && messages[0].role === "assistant" ? messages[0].content : undefined;
      visible = shown === message.content ? raw : callsById(shown);
      continue;
    }
    if (message?.role !== "toolResult") {
      // Metadata alone doesn't separate parallel replies; another message ends the group.
      if (message || messages.length) { raw.clear(); visible.clear(); }
      continue;
    }
    const id = message.toolCallId, original = raw.get(id), call = visible.get(id);
    raw.delete(id); visible.delete(id); // consume even a result already edited or too small to fold
    if (edited.has(entry.id)) continue;
    if (!policy.observations.includes(message.toolName) || !onlyText(message.content)) continue;
    if (message.toolName === "read") {
      if (original?.name !== "read" || call?.name !== "read" || !call.path || call.path !== original.path) continue;
      if (project && projectProtects(project, call.path)) continue;
    }
    if (isInstructionPath(policy.instructions, call?.path ?? "")) continue;
    const content = marking(entry);
    const gain = sizes[i] - Math.ceil(content.length / 4);
    if (gain <= 0) continue;
    edits.push({ type: "context_edit" as const, targetId: entry.id, replacement: { content } });
    saved += gain;
  }
  return { edits, saved, left: sizes.reduce((a, b) => a + b, 0) - saved };
}

function threshold(profile: Profile, settings: Settings, model: any, customPercent: number) {
  if (profile === "custom") return {
    percent: customPercent, source: "manual",
    margin: (saved: number, left: number) => 100 * saved - customPercent * (saved + left),
  };
  const factor = profile === "earlier" ? settings.earlierFactor : profile === "later" ? settings.laterFactor : 1;
  const k = foldRatio(model) * factor;
  return {
    percent: (k / (1 + k)) * 100, source: model?.cost?.input > 0 || model?.cost?.cacheWrite > 0 ? "prices" : "unpriced",
    margin: (saved: number, left: number) => saved - k * left,
  };
}

/** Count replacements still visible now, not historical edits or quotes of their text. */
function markingBalance(projected: any[], branch: readonly SessionEntry[], window?: number) {
  const edited = new Set<string>();
  for (const e of branch) if (e.type === "context_edit") edited.add(e.targetId);
  let originals = 0, markings = 0;
  for (const { sourceEntry, messages } of projected) {
    if (!edited.delete(sourceEntry.id)) continue;
    const [m] = messages;
    if (m?.role !== "toolResult" || m.content.length !== 1 || m.content[0].type !== "text") continue;
    const text = m.content[0].text;
    // Compare with the original, not just a marking-like prefix.
    if (!text.startsWith("[tacet: ")) continue;
    const exact = marking(sourceEntry);
    // Old PowerShell markings stopped at the header, with no tail.
    if (text !== exact && !(m.toolName === "powershell" && text === exact.split("\n", 1)[0])) continue;
    const original = sizeOf(sourceEntry.message), visible = sizeOf(m);
    if (original <= visible) continue; // Tacet never folds a result without a gain.
    originals += original;
    markings += visible;
  }
  const gain = originals - markings;
  const points = window != null && Number.isFinite(window) && window > 0 ? 100 * gain / window : undefined;
  return { originals, markings, gain, points };
}

/** Only for the human report: group the same characters counted by sizeOf (rounding per group). */
function composition(projected: any[], observations: string[]) {
  const chars = { messages: 0, thinking: 0, arguments: 0, observations: 0, other: 0 };
  for (const p of projected) for (const m of p.messages) {
    if (m.role === "bashExecution") { chars.messages += shellChars(m); continue; }
    const group = m.role !== "toolResult" ? "messages" : observations.includes(m.toolName) ? "observations" : "other";
    chars[group] += m.summary?.length ?? 0;
    if (typeof m.content === "string") chars[group] += m.content.length;
    else for (const part of m.content ?? []) {
      if (part.text != null) chars[group] += part.text.length;
      else if (part.thinking != null) chars.thinking += part.thinking.length;
      else if (part.arguments) chars.arguments += JSON.stringify(part.arguments).length;
    }
  }
  return Object.entries(chars).map(([k, v]) => [k, Math.ceil(v / 4)] as const);
}

function answerBoundary(projected: any[], event?: TurnEndEvent) {
  const entry = event ? projected.find(p => p.sourceEntry.id === event.messageEntryId)
    : projected.findLast(p => p.messages.some((m: any) => m.role === "assistant"));
  const answer = entry?.messages.findLast((m: any) => m.role === "assistant");
  // Even a completed turn can end at the length limit. Never fall back to an earlier answer.
  return ["stop", "toolUse"].includes(answer?.stopReason) ? entry.sourceEntry.id : undefined;
}

const syntax = "/tacet standard|earlier|later|custom [1–99]|default|off|on";
// Small read-only screens share Pi's selection and keybindings; details use the same
// wrapped text outside TUI, but page through it in a bounded viewport here.
async function screen(ctx: ExtensionContext, title: string, body: string, choices: string[], t: ReturnType<typeof translate>) {
  return ctx.ui.custom<string | undefined>((tui, theme, kb, done) => {
    const list = new SelectList(choices.map(label => ({ label, value: label })), choices.length, {
      selectedPrefix: s => theme.fg("accent", s), selectedText: s => theme.fg("accent", s),
      description: s => theme.fg("muted", s), scrollInfo: s => theme.fg("dim", s), noMatch: s => s,
    });
    list.onSelect = item => done(item.value);
    list.onCancel = () => done(undefined);
    // One active shortcut per action keeps the legend short. Omit unbound actions.
    const key = (action: "up" | "down" | "confirm" | "cancel") => {
      const first = kb.getKeys(`tui.select.${action}`)[0];
      if (!first) return "";
      const names: Record<string, string> = { up: "↑", down: "↓", enter: "Enter", escape: "Esc" };
      return names[first] ?? first.toUpperCase();
    };
    const details = choices.length === 1;
    const nav = [key("up"), key("down")].filter(Boolean).join("/");
    const confirm = key("confirm"), cancel = key("cancel");
    const actions = details
      ? [[nav, t("прокрутка", "scroll")], [[confirm, cancel].filter(Boolean).join("/"), t("назад", "back")]]
      : [[nav, t("выбор", "move")], [confirm, t("выбрать", "select")], [cancel, t("назад", "back")]];
    const hint = actions.filter(([keys]) => keys).map(pair => pair.join(" ")).join(" · ");
    let offset = 0, last = 0;
    return {
      invalidate: () => list.invalidate(),
      render(width) {
        const lines = body ? wrapTextWithAnsi(body, width) : [];
        const hints = hint ? wrapTextWithAnsi(hint, width).map(line => theme.fg("dim", line)) : [];
        const heading = wrapTextWithAnsi(title, width).map(line => theme.bold(line));
        const height = Math.max(2, Math.min(10, tui.terminal.rows - choices.length - hints.length - 8 - (heading.length - 1)));
        last = Math.max(0, lines.length - height);
        offset = Math.min(offset, last);
        return [...heading, ...lines.slice(offset, offset + height), "", ...list.render(width), ...hints];
      },
      handleInput(data) {
        if (choices.length === 1 && last && kb.matches(data, "tui.select.down")) offset = Math.min(last, offset + 1);
        else if (choices.length === 1 && last && kb.matches(data, "tui.select.up")) offset = Math.max(0, offset - 1);
        else list.handleInput(data);
        tui.requestRender();
      },
    };
  });
}
function tell(ctx: ExtensionContext, text: string, level: "info" | "warning" = "info") {
  if (ctx.mode === "print" || ctx.mode === "json") process.stderr.write(`tacet: ${text}\n`);
  else ctx.ui.notify(text, level);
}

export default function tacet(pi: ExtensionAPI, options: Partial<typeof defaults> = {}) {
  const config = configuration(options);
  const policy = config.values;
  const t = translate(policy.language);
  const labels: Record<string, string> = {
    standard: t("Стандартный профиль", "Standard profile"), earlier: t("Раньше", "Earlier"), later: t("Позже", "Later"),
    custom: t("Свой порог", "Custom threshold"), default: t("Использовать профиль из настроек", "Use settings profile"),
    branch: t("ветка", "branch"), file: t("файл", "file"), "built-in": t("встроено", "built-in"),
    wrapper: t("обёртка", "wrapper"), environment: t("окружение", "environment"),
    manual: t("ручной порог", "manual"), prices: t("цены модели", "model prices"), unpriced: t("без цен", "no prices"),
    messages: t("сообщения", "messages"), thinking: t("рассуждения", "thinking"), arguments: t("аргументы", "arguments"),
    observations: t("наблюдения", "observations"), other: t("прочие результаты", "other results"),
  };
  const noData = t("нет данных", "unknown");
  const fmt = new Intl.NumberFormat(policy.language, { maximumFractionDigits: 2, useGrouping: false });
  const num = (v?: number | null) => v == null || !Number.isFinite(v) ? noData : fmt.format(v);
  const pct = (v?: number | null) => v == null || !Number.isFinite(v) ? noData : `${num(v)}%`;
  const paused = t("Новые свёртки на этой ветке выключены. Возобновить: /tacet on.", "New folds are paused on this branch. Resume: /tacet on.");
  let warned = false;
  let project: ReturnType<typeof projectSnapshot> = {};

  // setStatus stores a string. Pi has no theme-change event: recheck only the colour
  // of a visible TUI counter, without rescanning history or repainting if unchanged.
  let statusTimer: ReturnType<typeof setInterval> | undefined;
  function stopStatusTimer() {
    clearInterval(statusTimer);
    statusTimer = undefined;
  }
  pi.on("session_shutdown", stopStatusTimer);
  const showStatus = (ctx: ExtensionContext, adding = 0) => {
    stopStatusTimer();
    if (!ctx.hasUI) return;
    const folded = ctx.sessionManager.getBranch().filter(isMarking).length + adding;
    const text = `tacet: ${t(`свёрнуто ${num(folded)}`, `${num(folded)} folded`)}`;
    const ui = ctx.ui;
    if (!folded || ctx.mode !== "tui") { ui.setStatus("tacet", folded ? text : undefined); return; }
    let painted = ui.theme.fg("dim", text);
    ui.setStatus("tacet", painted);
    statusTimer = setInterval(() => {
      const next = ui.theme.fg("dim", text);
      if (next === painted) return;
      painted = next;
      ui.setStatus("tacet", next);
    }, 500);
    statusTimer.unref();
  };
  pi.on("session_start", (_event, ctx) => {
    project = projectSnapshot(ctx, t);
    showStatus(ctx);
    if (ctx.hasUI && config.problem && !warned) {
      warned = true;
      ctx.ui.notify(`tacet: ${t("Свёртки на паузе.", "Folding paused.")} ${config.problem}`, "warning");
    }
  });
  pi.on("session_tree", (_event, ctx) => showStatus(ctx)); // another branch has other folds

  function decide(ctx: ExtensionContext, branch: readonly SessionEntry[], event?: TurnEndEvent) {
    const choice = branchProfile(branch), profile = choice?.profile ?? policy.defaultProfile;
    const limit = threshold(profile, policy, ctx.model, choice?.customPercent ?? policy.customPercent);
    const keep = Math.min(policy.keep, (ctx.model?.contextWindow || Infinity) / 8);
    let unfold: boolean | undefined;
    try { unfold = pi.getActiveTools().includes("unfold"); } catch { /* fail open */ }
    // A disabled tool needs no scan at turn end. A human may still ask about the current projection.
    const projected = event && !unfold ? [] : event?.context?.contextEntries ?? ctx.sessionManager.buildSessionProjection().entries;
    const boundary = answerBoundary(projected, event);
    const edited = new Set([...branch, ...(event?.entries ?? [])].flatMap(e => e.type === "context_edit" ? [e.targetId] : []));
    let batch: ReturnType<typeof foldable> | undefined;
    if (!config.problem && !project.problem && (unfold || !event) && boundary)
      batch = foldable(projected, boundary, edited, { ...policy, keep }, project.list);
    // The sign explains the same comparison that gates a fold. Percentages are display only.
    const margin = batch?.edits.length ? limit.margin(batch.saved, batch.left) : undefined;
    const due = margin !== undefined && margin >= 0 && unfold === true;
    return { profile, pinnedPercent: choice?.customPercent, source: choice ? "branch" : config.sources.defaultProfile, limit, keep, unfold, projected, batch, margin, due };
  }

  pi.on("turn_end", (event, ctx) => {
    if (event.outcome !== "completed" || config.problem || project.problem) return;
    const branch = ctx.sessionManager.getBranch();
    if (!foldingEnabled(branch)) return; // no candidate scan and no change to earlier proposals
    const d = decide(ctx, branch, event);
    if (!d.due || !d.batch) return;
    showStatus(ctx, d.batch.edits.length);
    return { entries: [...event.entries, ...d.batch.edits] };
  });

  function summary(ctx: ExtensionContext) {
    const branch = ctx.sessionManager.getBranch();
    const enabled = foldingEnabled(branch);
    const { profile, pinnedPercent, source, limit, keep, unfold, projected, batch, margin, due } = decide(ctx, branch);
    const access = unfold === undefined ? noData : unfold ? t("доступен", "available") : t("недоступен", "unavailable");
    const usage = ctx.getContextUsage();
    const window = usage?.contextWindow ?? ctx.model?.contextWindow;
    const share = batch && batch.saved + batch.left > 0 ? 100 * batch.saved / (batch.saved + batch.left) : undefined;
    const balance = markingBalance(projected, branch, window);
    const growth = t(`ещё ≈${num(balance.gain)} токенов`, `≈${num(balance.gain)} more tokens`);
    const zero = t("Видимых пометок нет; прибавка — 0.", "No visible markings; increase: 0.");
    const points = balance.points == null ? "" : ` (≈${num(balance.points)} ${t("п. п. окна", "window pp")})`;
    const state = enabled ? t("Автоматика включена", "Automatic folding on") : t("Автоматика выключена", "Automatic folding off");
    const blockers = [
      !enabled && paused,
      config.problem && t("Свёртки на паузе: ошибка tacet.json.", "Folding paused: invalid tacet.json."),
      project.problem && `${t("Свёртки на паузе.", "Folding paused.")} ${project.problem}`,
      !unfold && `${t("Нет доступа к unfold", "Cannot use unfold")} (${access}).`,
    ].filter(Boolean);
    const target = pct(limit.percent);
    const indistinguishable = margin !== undefined && margin !== 0 && pct(share) === target;
    const relative = margin !== undefined && margin < 0
      ? t(`чуть ниже порога ${target}`, `just below the ${target} threshold`)
      : t(`чуть выше порога ${target}`, `just above the ${target} threshold`);
    const comparison = indistinguishable ? `${relative}.` : t(`можно убрать ${pct(share)}, требуется ${target}.`, `can remove ${pct(share)}, need ${target}.`);
    const reason = blockers.length ? blockers.join("\n") : !batch ? t("Нет надёжной границы ответа.", "No reliable answer boundary.")
      : !batch.edits.length ? t("Нет кандидатов для свёртки.", "No candidates to fold.")
      : `${due ? t("Порог достигнут — была бы свёртка", "Would fold") : t("Выигрыш ниже порога — свёртки не было бы", "Would not fold")}: ${comparison}`;
    const profileName = profile === "custom" ? `${labels.custom} · ${target}` : labels[profile];
    const percentSource = pinnedPercent === undefined ? config.sources.customPercent : "branch";
    const brief = [`${state} · ${profileName}`, reason, balance.markings ? `${t("Если развернуть пометки", "Restoring visible markings")}: ${growth}.` : zero].join("\n");
    const compositionText = composition(projected, policy.observations).map(([k,v]) => `${labels[k]}: ${num(v)}`).join(", ");
    const details = [
      `${t("Профиль", "Profile")}: ${labels[profile]} (${labels[source]}) · ${state}`,
      profile === "custom" ? `${t("Свой порог", "Custom threshold")}: ${target} (${labels[percentSource]})` : undefined,
      `unfold: ${access} · ${t("пометок на ветке", "branch markings")}: ${num(branch.filter(isMarking).length)}`,
      `Pi: ${ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : noData}; ${t("окно", "window")}: ${num(window)}; ${t("использование", "usage")}: ${num(usage?.tokens)} (${pct(usage?.percent)})`,
      balance.markings ? `${t("Разворот видимых пометок", "Expanding visible markings")}: ${growth}${points}; ${t("пометки", "markings")} ≈${num(balance.markings)}, ${t("оригиналы", "originals")} ≈${num(balance.originals)}.` : zero,
      "", t("Следующая свёртка (при включённой автоматике)", "Next fold (with automatic folding on)"),
      `${t("кандидатов", "candidates")}: ${num(batch?.edits.length)}; ${t("убрать S", "remove S")}: ${num(batch?.saved)}; ${t("останется L", "leave L")}: ${num(batch?.left)}`,
      `${t("Доля", "Share")}: ${indistinguishable ? relative : pct(share)}; ${t("порог", "threshold")}: ${pct(limit.percent)} (${labels[limit.source]}); ${t("хвост", "tail")}: ${num(policy.keep)} → ${num(keep)}`,
      `${t("Состав", "Composition")} ≈ ${t("токены", "tokens")}: ${projected.some(p => p.messages.length) ? compositionText : noData}`,
      "", t("Настройки", "Settings"),
      ...Object.entries(policy).map(([k,v]) => `${k}=${typeof v === "number" ? v.toLocaleString(policy.language, { useGrouping: false, maximumSignificantDigits: 21 }) : String(v)} (${labels[config.sources[k]]})`),
      `${config.path} · ${t("изменения", "apply changes")}: /reload`, config.problem, project.problem, syntax,
    ].filter(line => line !== undefined).join("\n");
    return { brief, details, enabled, pinnedPercent, current: source === "branch" ? profile : "default" };
  }

  async function chooseProfile(ctx: ExtensionContext, current: string, pinnedPercent?: number) {
    const names = ["standard", "earlier", "later", "pin", "custom", "default"] as const;
    const active = pinnedPercent === undefined ? current : "pin";
    const items = names.map(p => {
      const mark = p === active ? "✓ " : "";
      if (p === "pin") return `${mark}${labels.custom}…${pinnedPercent === undefined ? "" : ` ${pct(pinnedPercent)}`}`;
      const label = p === "custom" ? t("Свой порог из настроек", "Custom threshold from settings") : labels[p];
      return `${mark}${label} (${p})`;
    });
    const selected = await screen(ctx, t("Сменить профиль…", "Change profile…"), "", [t("Назад", "Back"), ...items], t);
    if (!selected || !items.includes(selected)) return ""; // back to the main screen
    const name = names[items.indexOf(selected)];
    if (name !== "pin") return name;
    const now = pinnedPercent ?? policy.customPercent;
    const prompt = t(`Какую долю контекста освободить? 1–99%, сейчас ${pct(now)}`, `What share of context should a fold free? 1–99%, currently ${pct(now)}`);
    const input = (await ctx.ui.input(prompt, String(now)))?.trim();
    return input ? `custom ${input}` : undefined; // cancel without issuing even a bare custom
  }

  pi.registerCommand("tacet", {
    description: t("Прогноз, профиль и пауза свёртки на ветке", "Folding forecast, profile and pause on this branch"),
    handler: async (args, ctx) => {
      let name = args.trim();
      if (!name) {
        const { brief, details, enabled, pinnedPercent, current } = summary(ctx);
        if (ctx.mode !== "tui") { tell(ctx, `${brief}\n\n${details}`); return; }
        const done = t("Готово", "Done"), back = t("Назад", "Back");
        const change = t("Сменить профиль…", "Change profile…"), more = t("Подробнее…", "Details…");
        const action = enabled ? t("Приостановить свёртку", "Pause folding") : t("Возобновить свёртку", "Resume folding");
        while (!name) {
          const pick = await screen(ctx, "Tacet", brief, [done, change, action, more], t);
          if (!pick || pick === done) return;
          if (pick === action) name = enabled ? "off" : "on";
          if (pick === more) await screen(ctx, more, details, [back], t);
          if (pick === change) {
            const selected = await chooseProfile(ctx, current, pinnedPercent);
            if (selected === undefined) return;
            name = selected;
          }
        }
      }
      const problem = config.problem ?? project.problem;
      const pause = problem ? ` ${t("Свёртки на паузе.", "Folding paused.")} ${problem}` : "";
      const failed = `${t("Не удалось записать выбор на ветке.", "Could not record the branch choice.")} ${syntax}.${pause}`;
      if (name === "off" || name === "on") {
        const enable = name === "on";
        const changed = enable !== foldingEnabled(ctx.sessionManager.getBranch());
        if (changed) {
          try { pi.appendEntry(foldingEntry, { enabled: enable }); }
          catch { tell(ctx, failed, "warning"); return; }
        }
        const message = enable ? (changed ? t("Ручная пауза снята.", "Manual pause lifted.") : t("Ручной паузы нет.", "Not manually paused.")) : paused;
        tell(ctx, `${changed ? "" : t("Без изменений. ", "No change. ")}${message}${pause}`);
        return;
      }
      let pinnedPercent: number | undefined;
      if (/^custom\s/.test(name)) {
        const value = name.slice("custom".length).trim();
        if (!/^[1-9][0-9]?$/.test(value)) {
          tell(ctx, `${t("Введите целое число от 1 до 99 без знака, ведущего нуля и %.", "Enter a whole number from 1 to 99 without a sign, leading zero or %.")} /tacet custom N.${pause}`, "warning");
          return;
        }
        name = "custom";
        pinnedPercent = Number(value);
      }
      if (!isProfile(name) && name !== "default") {
        tell(ctx, `${t("Неизвестный аргумент.", "Unknown argument.")} ${syntax}.${pause}`, "warning");
        return;
      }
      const effective = name === "default" ? policy.defaultProfile : name;
      const value = labels[effective] + (effective === "custom" ? ` · ${pct(pinnedPercent ?? policy.customPercent)}` : "");
      if (pinnedPercent !== undefined && branchProfile(ctx.sessionManager.getBranch())?.customPercent === pinnedPercent) {
        tell(ctx, `${t("Без изменений", "No change")}: ${value}.${pause}`);
        return;
      }
      try { pi.appendEntry(profileEntry, pinnedPercent === undefined ? { profile: name } : { profile: name, customPercent: pinnedPercent }); }
      catch { tell(ctx, failed, "warning"); return; }
      const hint = ctx.mode === "print" || ctx.mode === "json" ? t(" Для продолжения: --session с уже сохранённой сессией; постоянное умолчание: tacet.json.", " To continue, use --session with a saved session; set the permanent default in tacet.json.") : "";
      tell(ctx, `${t("Выбрано на ветке", "Branch choice")}: ${name === "default" ? `${labels.default} → ` : ""}${value}.${hint}${pause}`);
    },
  });

  pi.registerTool({
    name: "unfold",
    label: "Unfold",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Old tool results are folded into [tacet: ...] markings to keep the context small. " +
      "unfold returns the original output of one of them, by the id in its marking. " +
      "With match, it returns only the lines that contain the given text, numbered, with two lines around each; " +
      "match is plain text, not a regular expression, and ignores case; separate alternatives with |.",
    parameters: Type.Object({
      id: Type.String({ description: "The id in the marking" }),
      match: Type.Optional(Type.String({ description: "Only the lines that contain this plain text, ignoring case; alternatives separated by |" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const branch = ctx.sessionManager.getBranch();
      const lastEdit = branch.findLast((entry: any) => entry.type === "context_edit" && entry.targetId === params.id);
      const original: any = isMarking(lastEdit) && branch.find((entry) => entry.id === params.id);
      if (original?.type !== "message" || original.message?.role !== "toolResult") throw new Error(`Nothing is folded under the id ${params.id}`);
      const text = textOf(original.message.content);
      const answer = params.match ? linesMatching(text, params.match) : undefined;
      // An answer that is not shorter than the original is not worth it: the original comes back instead.
      if (answer !== undefined && answer.length < text.length) return { content: [{ type: "text" as const, text: answer }], details: undefined };
      return { content: structuredClone(original.message.content), details: undefined }; // a copy: the score is never touched
    },
  });
}
