"use client";

/**
 * Prompt 变量填充弹层：复制/使用含 {{var}} 的 Prompt 时提示填写变量，
 * 确认后回调最终文本。变量值不落库（契约见 src/lib/promptVariables.ts）。
 */
import { useEffect, useState } from "react";
import { X, Variable } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import type { PromptVariable } from "@/lib/seekdb/types";

export default function VariableFillModal({
  promptTitle,
  variables,
  onConfirm,
  onClose,
}: {
  promptTitle: string;
  variables: PromptVariable[];
  onConfirm: (values: Record<string, string>) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const v = t.promptVariables;
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const item of variables) initial[item.name] = item.defaultValue ?? "";
    setValues(initial);
  }, [variables]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const allRequiredFilled = variables.every(
    (item) => item.required === false || (values[item.name]?.trim().length ?? 0) > 0
  );

  return (
    <div
      className="vfill-backdrop"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="vfill-modal">
        <div className="vfill-header">
          <div>
            <h2>
              <Variable size={16} aria-hidden />
              {v.fillTitle}
            </h2>
            <p className="vfill-subtitle">
              <span className="vfill-title">{promptTitle}</span>
              <span className="vfill-sep">·</span>
              <span>{v.fillDesc(variables.length)}</span>
            </p>
          </div>
          <button
            type="button"
            className="vfill-close"
            onClick={onClose}
            aria-label={v.cancel}
          >
            <X size={18} />
          </button>
        </div>

        <div className="vfill-body">
          {variables.map((item) => {
            const empty = (values[item.name]?.trim().length ?? 0) === 0;
            return (
              <div className="vfill-field" key={item.name}>
                <label htmlFor={`vfill-${item.name}`}>
                  {item.label || item.name}
                  {item.required !== false && (
                    <span className={`vfill-required ${empty ? "is-empty" : ""}`}>
                      {v.required}
                    </span>
                  )}
                </label>
                <input
                  id={`vfill-${item.name}`}
                  type="text"
                  value={values[item.name] ?? ""}
                  placeholder={`{{${item.name}}}`}
                  autoFocus={item === variables[0]}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [item.name]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && allRequiredFilled) onConfirm(values);
                  }}
                />
              </div>
            );
          })}
        </div>

        <div className="vfill-footer">
          <button type="button" className="btn" onClick={onClose}>
            {v.cancel}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!allRequiredFilled}
            onClick={() => onConfirm(values)}
          >
            {v.confirmCopy}
          </button>
        </div>
      </div>

      <style jsx global>{`
        .vfill-backdrop {
          position: fixed;
          inset: 0;
          z-index: 1000;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
        }
        .vfill-modal {
          background: var(--bg-secondary, #1e1e1e);
          color: var(--text-primary, #eee);
          border: 1px solid var(--border-color, #333);
          border-radius: 12px;
          width: 100%;
          max-width: 440px;
          max-height: 80vh;
          display: flex;
          flex-direction: column;
          box-shadow: 0 16px 48px rgba(0, 0, 0, 0.4);
        }
        .vfill-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          padding: 16px 18px 12px;
          border-bottom: 1px solid var(--border-color, #333);
        }
        .vfill-header h2 {
          display: flex;
          align-items: center;
          gap: 6px;
          margin: 0;
          font-size: 15px;
          font-weight: 600;
        }
        .vfill-subtitle {
          margin: 4px 0 0;
          font-size: 12px;
          color: var(--text-secondary, #999);
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        .vfill-title {
          font-weight: 500;
          color: var(--text-primary, #eee);
        }
        .vfill-sep {
          opacity: 0.5;
        }
        .vfill-close {
          background: none;
          border: none;
          color: var(--text-secondary, #999);
          cursor: pointer;
          padding: 4px;
          border-radius: 6px;
          display: flex;
        }
        .vfill-close:hover {
          background: var(--bg-tertiary, #2a2a2a);
        }
        .vfill-body {
          padding: 14px 18px;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .vfill-field label {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 12px;
          font-weight: 500;
          margin-bottom: 6px;
          color: var(--text-primary, #eee);
        }
        .vfill-required {
          font-size: 10px;
          padding: 1px 6px;
          border-radius: 999px;
          background: rgba(34, 197, 94, 0.15);
          color: #22c55e;
          font-weight: 500;
        }
        .vfill-required.is-empty {
          background: rgba(239, 68, 68, 0.15);
          color: #ef4444;
        }
        .vfill-field input {
          width: 100%;
          padding: 8px 10px;
          font-size: 13px;
          border: 1px solid var(--border-color, #333);
          border-radius: 8px;
          background: var(--bg-primary, #141414);
          color: var(--text-primary, #eee);
          outline: none;
          box-sizing: border-box;
        }
        .vfill-field input:focus {
          border-color: var(--accent-color, #f59e0b);
        }
        .vfill-footer {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
          padding: 12px 18px 16px;
          border-top: 1px solid var(--border-color, #333);
        }
      `}</style>
    </div>
  );
}
