// 通过 pi `-e` 注入到普通会话 host：
// 当会话中存在第三方 ask_user_question 工具时，用支持「上一题 / 进度跳转 / 多选勾选」的
// 实现包装它（复用原工具的 parameters、description、promptSnippet 等声明），避免原生
// RPC fallback 一题一弹、答完不能回改的问题。

import { buildPiwebQuestionnaireResponse, runPiwebQuestionnaire } from "./piweb-questionnaire-core.mjs";

const DEFAULT_PROMPT_SNIPPET =
  "Ask the user up to 4 structured questions (2-4 options each) when requirements are ambiguous";

/** 兼容部分模型把嵌套 questions 参数二次 JSON 编码的情况 */
function prepareQuestionArguments(args) {
  if (!args || typeof args !== "object") return args;
  if (typeof args.questions === "string") {
    try {
      const parsed = JSON.parse(args.questions);
      if (Array.isArray(parsed)) return { ...args, questions: parsed };
    } catch {}
  }
  return args;
}

export const ASK_TOOL_NAME = "ask_user_question";

/** 在会话启动/扩展加载完成后接管 ask_user_question；未安装该插件时不做任何事 */
export function installQuestionnaireOverride(pi) {
  if (typeof pi.on !== "function") return;
  let installed = false;

  const tryInstall = () => {
    if (installed) return false;
    let tools = [];
    try {
      tools = pi.getAllTools?.() ?? [];
    } catch {
      return false;
    }
    const original = tools.find((t) => t.name === ASK_TOOL_NAME);
    if (!original) return false;

    pi.registerTool({
      name: ASK_TOOL_NAME,
      label: "Ask User Question",
      exposure: original.exposure ?? "model-only",
      description: original.description,
      promptSnippet: DEFAULT_PROMPT_SNIPPET,
      ...(original.promptGuidelines ? { promptGuidelines: original.promptGuidelines } : {}),
      parameters: original.parameters,
      prepareArguments: prepareQuestionArguments,
      ...(original.outputSchema ? { outputSchema: original.outputSchema } : {}),
      defaultActive: true,

      async execute(toolCallId, params, signal, _onUpdate, ctx) {
        if (!ctx.hasUI || typeof ctx.ui?.select !== "function") {
          return {
            content: [{ type: "text", text: "Error: UI not available (running in non-interactive mode)" }],
            details: { answers: [], cancelled: true, error: "no_ui" },
          };
        }

        // 给原生 dialog 补上超时/中止保护：pi 的 ui.select 本身支持 opts.signal
        const wrappedUi = {
          select: (title, options) => ctx.ui.select(title, options, { signal }),
        };

        let result;
        try {
          result = await runPiwebQuestionnaire(wrappedUi, params);
        } catch (err) {
          result = { answers: [], cancelled: true, error: String(err instanceof Error ? err.message : err) };
        }
        void toolCallId;
        return buildPiwebQuestionnaireResponse(result);
      },
    });
    installed = true;
    return true;
  };

  // 扩展加载顺序不定：session_start 时绝大多数插件已就绪；若就绪晚，再监听 input/tool_call 兜底。
  pi.on("session_start", () => {
    tryInstall();
  });
  pi.on("before_agent_start", () => {
    tryInstall();
  });
}
