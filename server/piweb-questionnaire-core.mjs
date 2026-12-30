// 支持「返回上一题 / 进度跳转 / 多选勾选」的问卷状态机（纯逻辑，便于单测）。
// 仅依赖原生 ui.select / ui.input：导航与多选勾选通过 control token 回传，
// 单选自定义文本直接回传文本本身（由 UiRequestCard 的内联输入框提交）。

import { buildQuestionnaireTitle, parseControlToken } from "./piweb-questionnaire-protocol.mjs";

const NO_INPUT = "(no input)";
// 哨兵选项文本固定用英文 Type something.：前端 parseUiSelectOption 会把它识别为 freeText
// 并渲染成「输入其他内容」+ 内联输入框；模型侧只接收最终答案，不受哨兵文本语言影响。
const SENTINEL_LABEL = "Type something.";
const SENTINEL_RAW = `${SENTINEL_LABEL}`;

function selectOptionLines(options) {
  return [...options.map(formatOptionLine), `${options.length + 1}. ${SENTINEL_LABEL}`];
}

function isSentinelReply(chosen, options) {
  const s = String(chosen ?? "").trim();
  return s === SENTINEL_RAW || s === `${options.length + 1}. ${SENTINEL_LABEL}` || s.toLowerCase() === "type something." || s === "输入内容";
}

async function promptCustomInput(ui, q, prevAnswer) {
  const header = q.header ? `[${q.header}] ` : "";
  const list = optionsListText(q.options);
  const promptTitle = `${header}${q.question}\n\n${list}\n\nType your answer (or leave blank / cancel to go back to options):`;
  const typed = await ui.input(promptTitle, prevAnswer?.kind === "custom" ? prevAnswer.answer : "");
  if (typed == null || typed.trim().length === 0) return { type: "redraw" };
  return { type: "answer", answer: { kind: "custom", answer: typed.trim() } };
}

function optionsListText(options) {
  return options.map(formatOptionLine).join("\n");
}

export function normalizeQuestions(params) {
  const list = Array.isArray(params?.questions) ? params.questions : [];
  return list
    .filter((q) => q && typeof q.question === "string")
    .map((q) => ({
      question: String(q.question).replace(/\r\n?/g, "\n"),
      header: String(q.header ?? "").replace(/\r\n?/g, "\n").slice(0, 16),
      multiSelect: Boolean(q.multiSelect),
      options: (Array.isArray(q.options) ? q.options : []).map((o) => ({
        label: String(o?.label ?? ""),
        description: String(o?.description ?? ""),
        preview: typeof o?.preview === "string" ? o.preview : "",
      })),
    }));
}

function formatOptionLine(option, index) {
  return `${index + 1}. ${option.label} — ${option.description}`;
}

function buildSelectTitle(q, qi, total, prevAnswer, maxReach = qi) {
  const header = q.header ? `[${q.header}] ` : "";
  const blocks = q.options
    .map((o, i) => (o.preview ? `--- ${i + 1}. ${o.label} preview ---\n${o.preview.slice(0, 600)}` : ""))
    .filter(Boolean);
  const previewText = blocks.length ? `\n\n${blocks.join("\n\n")}` : "";
  const meta = { q: qi, total, multi: q.multiSelect, maxReach: Math.max(qi, maxReach) };
  if (prevAnswer?.kind === "option") {
    const picked = q.options.findIndex((o) => o.label === prevAnswer.answer);
    if (picked >= 0) meta.picked = picked;
  } else if (prevAnswer?.kind === "custom") {
    meta.text = prevAnswer.answer;
  } else if (prevAnswer?.kind === "multi") {
    meta.sel = q.options.map((o, i) => ((prevAnswer.selected ?? []).includes(o.label) ? i : -1)).filter((i) => i >= 0);
    if (prevAnswer.answer) meta.text = prevAnswer.answer;
  }
  return buildQuestionnaireTitle(meta, `${header}${q.question}${previewText}`);
}

function optionAnswer(o) {
  const a = { kind: "option", answer: o.label };
  if (o.preview) a.preview = o.preview;
  return a;
}

function interpretReply(chosen, options) {
  const reply = String(chosen ?? "").trim();
  if (!reply) return { type: "cancel" };
  const lineIdx = options.map(formatOptionLine).indexOf(chosen);
  if (lineIdx >= 0) return { type: "answer", answer: optionAnswer(options[lineIdx]) };
  if (/^\d+\.?$/.test(reply)) {
    const n = Number.parseInt(reply, 10) - 1;
    if (n >= 0 && n < options.length) return { type: "answer", answer: optionAnswer(options[n]) };
  }
  const byLabel = options.findIndex((o) => o.label === reply);
  if (byLabel >= 0) return { type: "answer", answer: optionAnswer(options[byLabel]) };
  return { type: "answer", answer: { kind: "custom", answer: reply } };
}

function highestAnsweredIndex(answers) {
  for (let i = answers.length - 1; i >= 0; i--) {
    if (answers[i]) return i;
  }
  return -1;
}

function canGoto(target, answers) {
  return Number.isInteger(target) && target >= 0 && target < answers.length && target <= highestAnsweredIndex(answers) + 1;
}

async function askSingle(ui, q, qi, total, prevAnswer, maxReach) {
  const title = buildSelectTitle(q, qi, total, prevAnswer, maxReach);
  const chosen = await ui.select(title, selectOptionLines(q.options));
  if (chosen == null) return { type: "cancel" };
  const ctrl = parseControlToken(chosen);
  if (ctrl) return ctrl;
  if (isSentinelReply(chosen, q.options)) return promptCustomInput(ui, q, prevAnswer);
  return interpretReply(chosen, q.options);
}

async function askMulti(ui, q, qi, total, prevAnswer, maxReach) {
  const title = buildSelectTitle(q, qi, total, prevAnswer, maxReach);
  const chosen = await ui.select(title, selectOptionLines(q.options));
  if (chosen == null) return { type: "cancel" };
  const ctrl = parseControlToken(chosen);
  if (ctrl) return ctrl;
  // 非 piweb 前端把 select 当单选：选了哨兵或具体选项后进入编号输入兜底，保证原流程可用
  const single = isSentinelReply(chosen, q.options)
    ? { type: "answer", answer: { kind: "custom", answer: "" } }
    : interpretReply(chosen, q.options);
  if (single.type !== "answer") return single;
  if (single.answer.kind === "custom") {
    const typedStep = await promptCustomInput(ui, q, prevAnswer);
    if (typedStep.type !== "answer") return typedStep;
    return { type: "multi", sel: [], text: typedStep.answer.answer };
  }
  return askMultiInputFallback(ui, q, prevAnswer, single.answer.answer);
}

async function askMultiInputFallback(ui, q, prevAnswer, extraLabel) {
  const header = q.header ? `[${q.header}] ` : "";
  const list = q.options.map(formatOptionLine).join("\n");
  const presetLabels = prevAnswer?.selected ? [...prevAnswer.selected] : extraLabel ? [extraLabel] : [];
  const preset = q.options.map((o, i) => (presetLabels.includes(o.label) ? i + 1 : null)).filter(Boolean).join(",");
  const typed = await ui.input(
    `${header}${q.question}\n\n${list}\n\nEnter option numbers separated by commas (e.g. "1,3"), optionally followed by "; custom text". Enter PREV to go back:`,
    preset,
  );
  if (typed == null) return { type: "cancel" };
  const trimmed = typed.trim();
  if (trimmed.toUpperCase() === "PREV") return { type: "prev" };
  if (!trimmed) return { type: "multi", sel: [], text: "" };
  const [selPart = "", ...customParts] = trimmed.split(";");
  const sel = selPart
    .split(/[,\s]+/)
    .map((t) => Number.parseInt(t, 10) - 1)
    .filter((i) => Number.isInteger(i) && i >= 0 && i < q.options.length);
  return { type: "multi", sel: [...new Set(sel)].sort((a, b) => a - b), text: customParts.join(";").trim() };
}

function formatScalar(a) {
  if (a.kind === "option") return a.answer || NO_INPUT;
  if (a.kind === "custom") return a.answer || NO_INPUT;
  const values = [...(a.selected ?? [])];
  if (a.answer) values.push(a.answer);
  return values.length ? values.join(", ") : NO_INPUT;
}

/** 与 rpiv-ask-user-question 的 buildQuestionnaireResponse 输出保持一致 */
export function buildPiwebQuestionnaireResponse(result) {
  if (!result || result.cancelled) {
    return {
      content: [{ type: "text", text: "User declined to answer questions" }],
      details: { answers: result?.answers ?? [], cancelled: true },
    };
  }
  const answers = Array.isArray(result.answers) ? result.answers : [];
  const segs = answers.map((a) => {
    const parts = [`"${a.question}"="${formatScalar(a)}"`];
    if (a.preview) parts.push(`selected preview: ${a.preview}`);
    return `${parts.join(". ")}.`;
  });
  return {
    content: [
      {
        type: "text",
        text: `User has answered your questions: ${segs.join(" ")} You can now continue with the user's answers in mind.`,
      },
    ],
    details: { answers, cancelled: false },
  };
}

/**
 * 主循环：依次回答每题；支持上一题（prev）、跳转到任意已答/下一道未答题（goto:index）、
 * 多选勾选提交（multi）、自定义文本（custom）。
 */
export async function runPiwebQuestionnaire(ui, params) {
  const questions = normalizeQuestions(params);
  if (questions.length === 0) return { answers: [], cancelled: true };
  const total = questions.length;
  const answers = new Array(total).fill(null);
  let qi = 0;
  // 用户主动点「上一题」或进度跳转回改后，进入顺序复核：逐题向后重走一遍，让用户确认后续已答选项
  let reviewing = false;

  while (qi < total) {
    const q = questions[qi];
    const prev = answers[qi] ?? null;
    const maxReach = highestAnsweredIndex(answers) + 1;
    const step = q.multiSelect
      ? await askMulti(ui, q, qi, total, prev, maxReach)
      : await askSingle(ui, q, qi, total, prev, maxReach);

    if (step.type === "redraw") continue;
    if (step.type === "cancel") {
      return { answers: answers.filter(Boolean), cancelled: true };
    }
    if (step.type === "prev") {
      if (qi > 0) {
        qi -= 1;
        reviewing = true;
      }
      continue;
    }
    if (step.type === "goto") {
      if (canGoto(step.index, answers)) {
        qi = step.index;
        reviewing = true;
      }
      continue;
    }
    if (step.type === "custom") {
      const text = String(step.text ?? "").trim();
      if (text) answers[qi] = { questionIndex: qi, question: q.question, kind: "custom", answer: text };
      continue;
    }
    if (step.type === "multi") {
      const selected = step.sel.filter((i) => i < q.options.length).map((i) => q.options[i].label);
      answers[qi] = { questionIndex: qi, question: q.question, kind: "multi", answer: step.text || null, selected };
    } else if (step.type === "answer") {
      answers[qi] = { questionIndex: qi, question: q.question, ...step.answer };
    } else {
      continue;
    }

    if (reviewing) {
      // 复核模式：顺着往后过一遍，直到最后一题后结束
      qi += 1;
      continue;
    }
    const nextEmptyAfter = answers.findIndex((a, i) => i > qi && !a);
    if (nextEmptyAfter !== -1) qi = nextEmptyAfter;
    else qi += 1;
  }

  const filled = questions.map((q, i) => {
    const a = answers[i] ?? { kind: "multi", answer: null, selected: [] };
    return { questionIndex: i, question: q.question, ...a };
  });
  return { answers: filled, cancelled: false };
}
