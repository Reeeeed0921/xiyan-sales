import { Composer } from "./workspace";
import { useRef, useState, type RefObject } from "react";
import type { Evidence, Materials, Scene } from "../lib/evidence";
import type { Result } from "../lib/validator";
import ReportView, { References } from "./report";

type Reply = {
  points?: { text: string; refs: string[] }[];
  text: string;
  refs: string[];
  unconfirmed?: boolean;
};
type Turn = Reply & { question: string };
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
  children: React.ReactNode;
  context: { scene: Scene; materials: Materials };
  evidence: Evidence[];
  result: Result;
  mock: boolean;
  requiresCode: boolean;
  codeRef: RefObject<string>;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Reply>>({});
  const copiedText = useRef("");
  const [copy, setCopy] = useState("");

  const [pending, setPending] = useState<Task | null>(null);
  const [error, setError] = useState<{ action?: number; message: string }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const retry = useRef<Task | null>(null);
  const [accessError, setAccessError] = useState("");
  const index = new Map(evidence.map((e) => [e.id, e]));
  const asking = pending && "question" in pending;
  function unlock(task: Task, message = "") {
    retry.current = task;
    setAccessError(message);
    dialog.current?.showModal();
  }
  async function run(task: Task, token = codeRef.current) {
    if (pending) return;
    if (requiresCode && !token) return unlock(task);
    setPending(task);
    if ("question" in task)
      requestAnimationFrame(() =>
        window.scrollTo(0, document.body.scrollHeight),
      );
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
      if ("action" in task) setDrafts({ ...drafts, [task.action]: data });
      else {
        setTurns([...turns, { ...task, ...data }]);
        if (input.trim() === task.question) setInput("");
      }
    } catch (err) {
      setError({
        action: "action" in task ? task.action : undefined,
        message:
          err instanceof Error && err.name === "TimeoutError"
            ? "等待响应超时，请重试。"
            : err instanceof Error && err.message
              ? err.message
              : "请求失败，请重试。",
      });
    } finally {
      setPending(null);
      if ("question" in task)
        requestAnimationFrame(() =>
          window.scrollTo(0, document.body.scrollHeight),
        );
      if ("action" in task)
        requestAnimationFrame(() => {
          document
            .getElementById("draft-" + task.action)
            ?.scrollIntoView({ block: "nearest" });
        });
    }
  }
  async function copyDraft(text: string) {
    copiedText.current = text;
    try {
      await navigator.clipboard.writeText(text);
      setCopy("已复制");
    } catch {
      setCopy("请手动复制");
    }
  }
  return (
    <>
      <div className="flowCard" id="analysis">
        {heading}
        <ReportView
          result={result}
          evidence={evidence}
          mock={mock}
          renderAction={(action) => {
            const draft = drafts[action];
            const label = internalAction(result.report.actions[action])
              ? "内部消息草稿"
              : "微信跟进草稿";
            return (
              <>
                <div id={"draft-" + action} aria-live="polite">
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
                        : draft
                          ? "重新生成草稿"
                          : "生成" + label}
                  </button>
                  {error?.action === action && (
                    <p role="alert">{error.message}</p>
                  )}
                  {draft && (
                    <div className="draft">
                      <div className="line">
                        <strong>
                          {error?.action === action ? "上次草稿" : label}
                        </strong>
                        <button onClick={() => copyDraft(draft.text)}>
                          {copy && draft.text === copiedText.current
                            ? copy
                            : "复制"}
                        </button>
                      </div>
                      <p>{draft.text}</p>
                      <References refs={draft.refs} index={index} />
                    </div>
                  )}
                </div>
              </>
            );
          }}
        />
      </div>
      {children}
      <div id="assistant">
        {mock && <small>Mock 演示</small>}
        <div aria-live="polite">
          {turns.map((turn, i) => (
            <div key={i} className="turn">
              <p className="ask">{turn.question}</p>
              {turn.points?.length ? (
                turn.points.map((point, k) => (
                  <div key={k}>
                    <p>{point.text}</p>
                    <References refs={point.refs} index={index} />
                  </div>
                ))
              ) : (
                <p>{turn.text}</p>
              )}
              {turn.unconfirmed && <small>已核查片段，仅供对照</small>}
              {!turn.points?.length && (
                <References refs={turn.refs} index={index} />
              )}
            </div>
          ))}
          {asking && (
            <div className="turn">
              <p className="ask">{pending.question}</p>
              <p className="muted">正在核对原文…</p>
            </div>
          )}
          {error && error.action === undefined && (
            <p role="alert">{error.message}</p>
          )}
        </div>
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
