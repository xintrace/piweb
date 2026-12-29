import { useEffect, useRef, useState } from "react";
import type { RpcRecord } from "../api";
import { useT } from "../i18n";
import { parseUiSelectRequest } from "../uiRequest";

export interface UiRequestCardProps {
  request: RpcRecord;
  input: string;
  onInputChange: (value: string) => void;
  onAnswer: (answer: Record<string, unknown>) => void | Promise<void>;
}

/**
 * 扩展 UI 请求卡片（confirm / select / input / editor）。
 * select 请求的题干与选项预览由 parseUiSelectRequest 拆成结构化内容分别渲染，
 * 「Type something.」哨兵选项会展开内联输入框；并提供取消入口，避免阻塞后续流程。
 */
export function UiRequestCard({ request, input, onInputChange, onAnswer }: UiRequestCardProps) {
  const tr = useT();
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState("");
  const customInputRef = useRef<HTMLInputElement>(null);

  // 切换到新的请求（同一问卷的下一题）时重置内联输入状态
  useEffect(() => {
    setCustomOpen(false);
    setCustomText("");
  }, [request.id, request.method]);

  useEffect(() => {
    if (customOpen) customInputRef.current?.focus();
  }, [customOpen]);

  const method = String(request.method ?? "");
  const title = String(request.title ?? "");
  const message = String(request.message ?? "");

  if (method === "confirm") {
    return (
      <div className="ui-request ui-request-confirm" role="alertdialog" aria-label={tr("需要你的确认")}>
        <div className="ui-request-body">
          <div className="ui-request-question">{title || tr("是否允许？")}</div>
          {message && <div className="ui-request-message">{message}</div>}
        </div>
        <div className="ui-request-actions">
          <button type="button" className="btn" onClick={() => void onAnswer({ cancelled: true })}>
            {tr("拒绝")}
          </button>
          <button type="button" className="btn primary" onClick={() => void onAnswer({ confirmed: true })}>
            {tr("允许")}
          </button>
        </div>
      </div>
    );
  }

  if (method === "select") {
    const rawOptions = Array.isArray(request.options) ? (request.options as string[]) : [];
    const view = parseUiSelectRequest(title, rawOptions);
    const firstPreview = view.options.find((o) => o.preview);

    const submitCustom = () => {
      const trimmed = customText.trim();
      if (!trimmed) return;
      void onAnswer({ value: trimmed });
    };

    return (
      <div className="ui-request ui-request-select" role="group" aria-label={view.question || tr("需要你选择")}>
        <div className="ui-request-head">
          <div className="ui-request-heading">
            {view.header && <span className="ui-request-badge">{view.header}</span>}
            {view.question && <div className="ui-request-question">{view.question}</div>}
          </div>
          <button
            type="button"
            className="btn ui-request-cancel"
            title={tr("取消本次询问")}
            onClick={() => void onAnswer({ cancelled: true })}
          >
            {tr("取消")}
          </button>
        </div>
        <div className="ui-request-options">
          {view.options.map((opt) => (
            <div className="ui-request-option" key={`${opt.index}-${opt.raw}`}>
              {opt.freeText ? (
                <>
                  <button
                    type="button"
                    className={"ui-request-option-btn" + (customOpen ? " active" : "")}
                    onClick={() => setCustomOpen(true)}
                  >
                    <span className="ui-request-option-index">{opt.index}</span>
                    <span className="ui-request-option-main">
                      <span className="ui-request-option-label">{tr("输入其他内容")}</span>
                    </span>
                  </button>
                  {customOpen && (
                    <div className="ui-request-custom-row">
                      <input
                        ref={customInputRef}
                        value={customText}
                        onChange={(e) => setCustomText(e.target.value)}
                        placeholder={tr("输入你的答案…")}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            submitCustom();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setCustomOpen(false);
                            setCustomText("");
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn primary"
                        disabled={!customText.trim()}
                        onClick={submitCustom}
                      >
                        {tr("发送")}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="ui-request-option-btn"
                    onClick={() => void onAnswer({ value: opt.raw })}
                  >
                    <span className="ui-request-option-index">{opt.index}</span>
                    <span className="ui-request-option-main">
                      <span className="ui-request-option-label">
                        {opt.label}
                        {opt.recommended && <span className="ui-request-recommended">{tr("推荐")}</span>}
                      </span>
                      {opt.description && <span className="ui-request-option-desc">{opt.description}</span>}
                    </span>
                  </button>
                  {opt.preview && (
                    <details className="ui-request-preview" open={opt === firstPreview}>
                      <summary>{tr("查看预览")}</summary>
                      <pre>{opt.preview}</pre>
                    </details>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (method === "input" || method === "editor") {
    const submit = () => void onAnswer({ value: input });
    return (
      <div className="ui-request ui-request-input" role="group" aria-label={tr("需要你的输入")}>
        <div className="ui-request-head">
          <div className="ui-request-question">{title}</div>
          <button
            type="button"
            className="btn ui-request-cancel"
            title={tr("取消本次询问")}
            onClick={() => void onAnswer({ cancelled: true })}
          >
            {tr("取消")}
          </button>
        </div>
        <div className="ui-request-input-row">
          <input
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={String(request.placeholder ?? "")}
          />
          <button type="button" className="btn primary" onClick={submit}>
            {tr("确定")}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
