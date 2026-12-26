import { Composer } from "./workspace";
import { useRef, useState, type RefObject } from "react";
import type { Evidence, Materials, Scene } from "../lib/evidence";
import type { Result } from "../lib/validator";
import ReportView, { References } from "./report";

import type { Card, Item, Reply } from "./timeline";
type Task = { action: number } | { question: string };
import { questions, internalAction } from "../lib/followup";

export default function Assistant({
  input,
  setInput,
  project,
  open,
  controls,
  heading,
  children,
  cards,
  append,
  finishMessage,
  context,
  evidence,
  result,
  mock,
  requiresCode,
  codeRef,
}: {
  input: string;
  setInput: (s: string) => void;
  project: string;
  open: () => void;
  controls: React.ReactNode;
  heading: React.ReactNode;
  children: (renderMessage: (c: Card) => React.ReactNode) => React.ReactNode;
  cards: Card[];
  append: (item: Item) => number;
  finishMessage: (
    id: number,
    patch: { answer?: Reply; error?: string },
  ) => void;
  context: { scene: Scene; materials: Materials };
  evidence: Evidence[];
  result: Result;
  mock: boolean;
  requiresCode: boolean;
  codeRef: RefObject<string>;
}) {
  const turns = cards.flatMap((c) =>
    c.kind === "chat" && c.answer
      ? [{ question: c.question, ...c.answer }]
      : [],
  );
  const [copiedId, setCopiedId] = useState(0);
  const [copy, setCopy] = useState("");

  const [pending, setPending] = useState<Task | null>(null);
  const [error, setError] = useState<{ action?: number; message: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<Task | null>(null);
  const [accessError, setAccessError] = useState("");
  const index = new Map(evidence.map((e) => [e.id, e]));

  function unlock(task: Task, message = "") {
    retry.current = task;
    setAccessError(message);
    dialog.current?.showModal();
  }
  async function run(task: Task, token = codeRef.current) {
    if (pending) return;
    if (requiresCode && !token) return unlock(task);
    setPending(task);
    const messageId =
      "question" in task
        ? append({ kind: "chat", question: task.question })
        : null;
    setError(undefined);
    setCopy("");
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        signal: AbortSignal.timeout("action" in task ? 125000 : 270000),
        headers: {
          "Content-Type": "application/json",
          ...(token
            ? { Authorization: "Bearer " + encodeURIComponent(token) }
            : {}),
        },
        body: JSON.stringify({
          context,
          report: result.report,
          mock,
          task:
            "question" in task
              ? {
                  ...task,
                  history: turns.slice(-6).map(({ question, text, refs }) => ({
                    question,
                    text,
                    refs: refs.slice(0, 8),
                  })),
                }
              : task,
        }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 403) {
        codeRef.current = "";
        if (messageId)
          finishMessage(messageId, { error: "需要重新输入访问码" });
        return unlock(task, data?.error || "请重新输入访问码");
      }
      if (
        !response.ok ||
        typeof data?.text !== "string" ||
        !data.text.trim() ||
        !Array.isArray(data.refs) ||
        !data.refs.length ||
        ("action" in task &&
          (data.unconfirmed || !data.refs.every((id: string) => index.has(id))))
      ) {
        throw Error(
          data?.error ||
            ("action" in task
              ? "草稿生成失败，未收到可核验的正文。"
              : "未收到有效回复，请重试。"),
        );
      }
      codeRef.current = token;
      if ("action" in task) {
        const a = result.report.actions[task.action];
        append({
          kind: "draft",
          target: a.target,
          internal: internalAction(a),
          answer: data,
        });
      } else {
        finishMessage(messageId!, { answer: data });
        if (input.trim() === task.question) setInput("");
      }
    } catch (err) {
      const message =
        err instanceof Error && err.name === "TimeoutError"
          ? "等待响应超时，请重试。"
          : err instanceof Error && err.message
            ? err.message
            : "请求失败，请重试。";
      if (messageId) finishMessage(messageId, { error: message });
      else if ("action" in task) setError({ action: task.action, message });
    } finally {
      setPending(null);
    }
  }
  async function copyDraft(id: number, text: string) {
    setCopiedId(id);
    try {
      await navigator.clipboard.writeText(text);
      setCopy("已复制");
    } catch {
      setCopy("请手动复制");
    }
  }
  function renderMessage(card: Card) {
    if (card.kind !== "draft" && card.kind !== "chat") return null;
    const turn = card.answer;
    return (
      <div
        key={card.id}
        id={"entry-" + card.id}
        data-tool={card.kind}
        className={card.kind === "draft" ? "flowCard messageDraft" : "turn"}
        aria-live="polite"
      >
        {card.kind === "chat" ? (
          <>
            <p className="ask">{card.question}</p>
            {card.error ? (
              <p role="alert">{card.error}</p>
            ) : (
              !turn && <p className="muted">正在核对原文…</p>
            )}
          </>
        ) : (
          <div className="line">
            <div>
              <strong>{card.internal ? "内部消息草稿" : "微信跟进草稿"}</strong>
              <small>
                收件人 · {card.internal ? "内部" : "客户"} · {card.target}
              </small>
            </div>
            <button onClick={() => copyDraft(card.id, card.answer.text)}>
              {copy && copiedId === card.id ? copy : "复制"}
            </button>
          </div>
        )}
        {turn && (
          <>
            {turn.points?.length ? (
              turn.points.map((point, k) => (
                <div key={k}>
                  <p>{point.text}</p>
                  <References refs={point.refs} index={index} />
                </div>
              ))
            ) : (
              <>
                <p>{turn.text}</p>
                <References refs={turn.refs} index={index} />
              </>
            )}
            {turn.unconfirmed && <small>已核查片段，仅供对照</small>}
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="flowCard" id="analysis" data-tool="report">
        {heading}
        <ReportView
          result={result}
          evidence={evidence}
          mock={mock}
          renderAction={(action) => {
            const recipient = result.report.actions[action];
            const label = internalAction(result.report.actions[action])
              ? "内部消息草稿"
              : "微信跟进草稿";
            return (
              <>
                <div id={"draft-" + action} aria-live="polite">
                  <small>
                    收件人 · {internalAction(recipient) ? "内部" : "客户"} ·{" "}
                    {recipient.target}
                  </small>
                  <button
                    type="button"
                    className="draftButton"
                    disabled={!!pending}
                    onClick={() => run({ action })}
                  >
                    {pending && "action" in pending && pending.action === action
                      ? "正在生成…"
                      : error?.action === action
                        ? "重试生成草稿"
                        : "生成" + label}
                  </button>
                  {error?.action === action && (
                    <p role="alert">{error.message}</p>
                  )}
                </div>
              </>
            );
          }}
        />
      </div>
      {children(renderMessage)}
      <div id="assistant">
        {mock && cards.map(renderMessage)}
        <div className="suggestions">
          {questions.map((question) => (
            <button
              key={question}
              disabled={!!pending}
              onClick={() => run({ question })}
            >
              {question}
            </button>
          ))}
        </div>
        <Composer
          controls={controls}
          project={project}
          open={open}
          disabled={!!pending}
          value={input}
          change={setInput}
          send={() => run({ question: input.trim() })}
        />
      </div>
      <dialog
        ref={dialog}
        aria-label="输入访问码"
        onClose={(e) => e.currentTarget.querySelector("form")?.reset()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const token = String(
              new FormData(e.currentTarget).get("code") ?? "",
            ).trim();
            if (!token) return setAccessError("请输入访问码");
            dialog.current?.close();
            if (retry.current) void run(retry.current, token);
          }}
        >
          <h2>输入访问码</h2>
          <input
            aria-label="访问码"
            name="code"
            required
            autoFocus
            autoComplete="off"
            type="password"
            placeholder="访问码"
          />
          {accessError && <p role="alert">{accessError}</p>}
          <div className="line">
            <button type="button" onClick={() => dialog.current?.close()}>
              取消
            </button>
            <button className="run">继续</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
