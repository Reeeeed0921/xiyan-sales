"use client";
import { useEffect, useRef, useState } from "react";
import { scenes } from "../data/scenes";
import {
  sceneIds,
  sources,
  splitEvidence,
  type Source,
  type Scene,
} from "../lib/evidence";
import { mockReport } from "../lib/mock";
import type { Gaps } from "../lib/agent";
import type { Result } from "../lib/validator";
import { appendCard, type Card, type Item } from "./timeline";
import Agent, { type Update } from "./agent";
import { Composer, Icon, Wave } from "./workspace";
import Assistant from "./assistant";

const views = {
  report: "分析新拜访",
  draft: "准备跟进话术",
  chat: "追问助手",
  check: "检查承诺风险",
  gaps: "信息缺口",
  update: "增量更新",
};
type View = keyof typeof views;
const tasks = ["report", "draft", "check", "gaps"] as const;
const labels = {
  A: "高校科研团队",
  B: "桥梁巡查",
  C: "水库大坝",
  X: "粘贴新材料",
};
const sourceLabels = {
  项目卡: "项目卡",
  录音: "录音转写",
  随记: "销售随记",
  微信: "微信记录",
  未注明渠道: "未注明渠道",
};
function WaitTime({ mock }: { mock: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <small>
      {mock ? "Mock 占位演示" : "预计 60–150 秒"} · 已等待 {seconds} 秒
    </small>
  );
}

function Summary({
  result,
  scene,
  count,
}: {
  result: Result;
  scene: Scene;
  count: number;
}) {
  const [note, setNote] = useState("");
  const stats = [
    [
      count + " 段证据",
      "按来源和顺序切分的材料片段，点击结论下的编号查看原文。",
    ],
    [
      "未确认 " +
        result.report.questions.filter((q) => !("reason" in q)).length,
      "需要进一步核实的事项数，已排除疑似串扰。",
    ],
    [
      "存疑 " + result.warnings.length,
      "引用中未匹配到数字、日期或称谓的结论数，请核对对应原文。",
    ],
    [
      "剔除 " + result.removed,
      "因缺少有效引用或只引用串扰证据而移除的条目数。",
    ],
  ];
  return (
    <>
      <div className="reportStats">
        <span>{scene === "X" ? "自定义场景" : labels[scene]}</span>
        {stats.map(([title, detail]) => (
          <span key={title}>
            <button
              aria-expanded={note === detail}
              onClick={() => setNote(note === detail ? "" : detail)}
            >
              {title}
            </button>
          </span>
        ))}
      </div>
      {note && <small role="status">{note}</small>}
    </>
  );
}
export default function Home() {
  const [view, setView] = useState<View>("report");
  const [showMaterials, setShowMaterials] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [question, setQuestion] = useState("");
  const [risk, setRisk] = useState<number | null>(null);
  const sequence = useRef(0);
  const pendingEntry = useRef<number | null>(null);
  const jumpPosition = useRef<number | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [guide, setGuide] = useState(false);
  function openProjects() {
    setDrawer(true);
    setShowMaterials(false);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>(".projectRow[aria-pressed=true]")
        ?.focus(),
    );
  }

  const generateButton = useRef<HTMLButtonElement>(null);
  const [gaps, setGaps] = useState<Gaps>();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [mock, setMock] = useState(false);
  const [requiresCode, setRequiresCode] = useState(true);
  const accessDialog = useRef<HTMLDialogElement>(null);
  const [accessError, setAccessError] = useState("");
  const [scene, setScene] = useState<Scene>("A");
  const [source, setSource] = useState<Source>("项目卡");
  const [drafts, setDrafts] = useState(scenes);
  const [step, setStep] = useState(0);
  const accessCode = useRef("");
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<Update | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const modelOnly = (key: View) =>
    mock && key !== "chat" && key !== "report" && key !== "draft";
  const gapCount = gaps
    ? gaps.customer.length + gaps.internal.length
    : undefined;

  const waiting = "正在生成报告，请稍候…";
  function append(item: Item) {
    const id = ++sequence.current;
    const card = { ...item, id };
    setCards((old) => appendCard(old, card, gaps));
    setView(
      item.kind === "checked"
        ? "check"
        : item.kind === "diff"
          ? "update"
          : item.kind,
    );
    if (item.kind !== "check" && item.kind !== "gaps" && item.kind !== "update")
      pendingEntry.current = id;
    return id;
  }
  useEffect(() => {
    const id = pendingEntry.current;
    if (id === null) return;
    const frame = requestAnimationFrame(() => {
      const entry = document.getElementById("entry-" + id);
      if (!entry || pendingEntry.current !== id) return;
      pendingEntry.current = null;
      entry.scrollIntoView({ block: "start" });
      jumpPosition.current = window.scrollY;
      setView(entry.dataset.tool as View);
    });
    return () => cancelAnimationFrame(frame);
  }, [cards]);
  function finishMessage(
    id: number,
    patch: { answer?: import("./timeline").Reply; error?: string },
  ) {
    setCards((old) =>
      old.map((c) =>
        c.id === id && c.kind === "chat" ? { ...c, ...patch } : c,
      ),
    );
  }
  function navigate(next: View) {
    pendingEntry.current = null;
    setDrawer(false);
    setView(next);
    setError("");
    if (!result) {
      setGuide(true);
      return;
    }
    reveal(next);
  }
  function reveal(next: View) {
    if (!mock && (next === "gaps" || next === "check" || next === "update"))
      append({ kind: next });
    requestAnimationFrame(() => {
      setView(next);
      if (next === "chat") {
        window.scrollTo(0, document.body.scrollHeight);
        jumpPosition.current = window.scrollY;
        document
          .querySelector<HTMLTextAreaElement>(".promptBox textarea")
          ?.focus();
        return;
      }
      const el =
        next === "draft"
          ? document.getElementById("actions")
          : (document.getElementById(
              next === "report" ? "analysis" : "tool-" + next,
            ) ?? document.getElementById("tool"));
      if (el instanceof HTMLDetailsElement) el.open = true;
      el?.scrollIntoView({ block: "start" });
      jumpPosition.current = window.scrollY;
    });
  }
  function allowDiscard() {
    return (
      !result ||
      window.confirm(
        "此操作会清空当前报告、对话和草稿。仅追加材料请使用「增量更新」。确定继续吗？",
      )
    );
  }
  function goToGenerate() {
    if (modelOnly(view)) {
      if (!allowDiscard()) return;
      setMock(false);
      clear();
    } else setView("report");
    setDrawer(true);
    setShowMaterials(true);
    requestAnimationFrame(() => {
      const button = generateButton.current;
      const target = !evidence.length
        ? button?.parentElement?.querySelector("textarea")
        : button;
      target?.scrollIntoView({ block: "center" });
      target?.focus({ preventScroll: true });
    });
  }
  const materials = drafts[scene];
  const evidence = splitEvidence(scene, materials);
  const size = Object.values(materials).join("").length;
  useEffect(() => {
    fetch("/api/report")
      .then(async (res) => {
        if (!res.ok) throw Error();
        const status = await res.json();
        setRequiresCode(status.requiresCode);
        setConfigured(status.configured);
      })
      .catch(() => setStatusError(true));
  }, []);
  function clear() {
    setView("report");
    setRisk(null);
    setCards([]);
    setGuide(false);
    accessCode.current = "";
    setGaps(undefined);
    setLast(null);
    setResult(null);
    setError("");
  }
  async function generate(code = "", direct = false) {
    setError("");
    if (!evidence.length) return setError("请先粘贴项目卡或任意一类材料。");
    if (size > 40000 || evidence.length > 600)
      return setError("请将材料控制在 40000 字、600 段以内。");
    if (!mock && requiresCode && !code) {
      setAccessError("");
      accessDialog.current?.showModal();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    function accept(next: Result) {
      signal.throwIfAborted();
      if (
        !next?.report ||
        !Array.isArray(next.report.questions) ||
        !Array.isArray(next.warnings)
      )
        throw Error();
      setLast(null);
      setGaps(undefined);
      accessCode.current = code;
      setShowMaterials(false);
      setRisk(null);
      setCards([]);
      setResult(next);
      if (!direct && !result && guide && view !== "report") {
        setView(view);
        reveal(view);
      }
    }
    setView("report");
    setStep(0);
    setDrawer(false);
    setGuide(false);
    setBusy(true);
    window.scrollTo(0, 0);
    const pause = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)).then(() =>
        signal.throwIfAborted(),
      );
    try {
      if (mock) {
        for (let i = 1; i <= 3; i++) {
          await pause(230);
          setStep(i);
        }
        const preview = mockReport(evidence);
        await pause(230);
        accept(preview);
        return;
      }
      const response = await fetch("/api/report", {
        method: "POST",
        signal,
        headers: {
          Accept: "application/x-ndjson",
          "Content-Type": "application/json",
          ...(code
            ? { Authorization: "Bearer " + encodeURIComponent(code) }
            : {}),
        },
        body: JSON.stringify({ scene, materials }),
      });
      if (
        response.ok &&
        response.body &&
        response.headers.get("content-type")?.includes("application/x-ndjson")
      ) {
        const reader = response.body
          .pipeThrough(new TextDecoderStream())
          .getReader();
        let buffer = "";
        let current = 0;
        while (true) {
          const { done, value } = await reader.read();
          signal.throwIfAborted();
          if (done) throw Error();
          const lines = (buffer + value).split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            const event = JSON.parse(line);
            if (event.error) return setError(event.error);
            if (event.step > current) {
              await pause(220);
              current = event.step;
              setStep(current);
            }
            if (event.result) {
              await pause(250);
              accept(event.result);
              return;
            }
          }
        }
      }
      const payload = await response.json();
      signal.throwIfAborted();
      if (response.ok) {
        accept(payload);
        return;
      }
      if (response.status === 403) {
        setAccessError(payload.error);
        accessDialog.current?.showModal();
        return;
      }
      if (!response.ok) {
        setError(
          payload.upstream
            ? "模型服务暂时不可用，请稍后重新生成。"
            : payload.error || "生成失败，请重试。",
        );
        return;
      }
    } catch {
      if (signal.aborted) return;
      setError("生成失败，请检查网络和服务状态后重试。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    if (!result) return;
    const sync = () => {
      if (jumpPosition.current === window.scrollY) return;
      jumpPosition.current = null;
      const line = Math.min(window.innerHeight * 0.4, 300);
      const entries = Array.from(
        document.querySelectorAll<HTMLElement>("[data-tool]"),
      );
      const active =
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 2
          ? entries.at(-1)
          : entries.filter((e) => e.getBoundingClientRect().top <= line).at(-1);
      if (active) setView(active.dataset.tool as View);
    };
    window.addEventListener("scroll", sync, { passive: true });
    return () => window.removeEventListener("scroll", sync);
  }, [result]);
  useEffect(() => {
    const active = document.querySelector<HTMLElement>(
      '.tools [aria-pressed="true"]',
    );
    if (active && active.parentElement)
      active.parentElement.scrollLeft =
        active.offsetLeft - active.parentElement.offsetLeft - 80;
  }, [view, result]);
  const controls = (
    <div className="tools">
      {(["report", "chat", "draft", "check", "gaps", "update"] as const).map(
        (k) => (
          <button
            type="button"
            key={k}
            aria-pressed={view === k}
            onClick={() => navigate(k)}
          >
            <Icon name={k} />
            {
              {
                report: "报告",
                chat: "追问",
                draft: "跟进话术",
                check: "承诺体检",
                gaps: "信息缺口",
                update: "增量更新",
              }[k]
            }
            {k === "gaps" && gapCount !== undefined && !mock && " " + gapCount}
          </button>
        ),
      )}
    </div>
  );
  return (
    <div className="workspace">
      {drawer && (
        <button
          className="veil"
          aria-label="收起项目栏"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside className="rail" data-open={drawer}>
        <div className="railHead">
          <div className="brand">
            <svg
              width="34"
              height="34"
              viewBox="0 0 36 36"
              fill="none"
              aria-hidden
            >
              <circle
                cx="18"
                cy="18"
                r="16"
                stroke="currentColor"
                strokeWidth="2"
              />
              <path
                d="M3 17Q10 11 18 17T33 17M5 23Q10 18 18 23T31 23"
                stroke="currentColor"
                strokeWidth="2.5"
              />
              <circle cx="21" cy="10" r="3" fill="currentColor" />
            </svg>
            汐眼 <span>销售助手</span>
          </div>
          <button
            className="mobileOnly"
            aria-label="关闭"
            onClick={() => setDrawer(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="library">
          <h3>项目</h3>
          {sceneIds.map((s) => (
            <button
              className="projectRow"
              key={s}
              disabled={busy}
              aria-pressed={scene === s}
              onClick={() => {
                if (scene !== s) {
                  if (!allowDiscard()) return;
                  clear();
                  setQuestion("");
                  setScene(s);
                  setSource("项目卡");
                }
                setShowMaterials(true);
              }}
            >
              <Icon name={s === "X" ? "plus" : "project"} />
              {labels[s]}
              {s !== "X" && <small>{s}</small>}
            </button>
          ))}
          <h3>
            参考资料 <small>{evidence.length} 段证据</small>
          </h3>
          {!showMaterials
            ? sources
                .filter((s) => s !== "未注明渠道" || materials[s])
                .map((s) => (
                  <button
                    key={s}
                    className="sourceRow"
                    onClick={() => {
                      setSource(s);
                      setShowMaterials(true);
                    }}
                  >
                    <Icon name="file" />
                    {sourceLabels[s]}
                    <small>›</small>
                  </button>
                ))
            : null}
          <div hidden={!showMaterials} className="editor">
            <button className="fold" onClick={() => setShowMaterials(false)}>
              收起原文 ↑
            </button>
            <div className="materialBody">
              <div className="line">
                <h2>拜访材料</h2>
                <small>{evidence.length} 段证据</small>
              </div>
              <div className="tabs">
                {sources
                  .filter(
                    (s) => s !== "未注明渠道" || materials[s] || source === s,
                  )
                  .map((s) => (
                    <button
                      key={s}
                      aria-pressed={source === s}
                      onClick={() => setSource(s)}
                    >
                      {sourceLabels[s]}
                    </button>
                  ))}
              </div>
              <textarea
                key={scene + source}
                aria-label={sourceLabels[source]}
                disabled={busy}
                value={materials[source] ?? ""}
                placeholder={
                  "在这里粘贴" +
                  sourceLabels[source] +
                  "，其他来源请切换到对应栏分别粘贴。"
                }
                onChange={(event) => {
                  if (!allowDiscard()) return;
                  setDrafts({
                    ...drafts,
                    [scene]: { ...materials, [source]: event.target.value },
                  });
                  clear();
                }}
              />
              <div className="line foot">
                <small>
                  请按来源分栏粘贴 · 当前 {materials[source]?.length ?? 0} 字
                </small>
                {scene !== "X" && (
                  <button
                    disabled={
                      busy || materials[source] === scenes[scene][source]
                    }
                    onClick={() => {
                      if (!allowDiscard()) return;
                      setDrafts({
                        ...drafts,
                        [scene]: {
                          ...materials,
                          [source]: scenes[scene][source] ?? "",
                        },
                      });
                      clear();
                    }}
                  >
                    还原本栏
                  </button>
                )}
              </div>
              <button
                ref={generateButton}
                className="run"
                disabled={busy || !evidence.length || (!mock && !configured)}
                onClick={() => generate()}
              >
                {busy
                  ? "正在分析材料…"
                  : mock
                    ? "生成 Mock 报告"
                    : "生成分析报告"}{" "}
                <span>→</span>
              </button>

              <small className="hint">
                {!evidence.length
                  ? "请先粘贴项目卡或任意一类材料。"
                  : mock
                    ? "Mock 为占位数据，仅演示版式和操作。"
                    : configured === false || statusError
                      ? "模型暂不可用，可切换至 Mock 演示。"
                      : "模型将分析全部材料，并自动整理信息缺口。"}
              </small>
            </div>
          </div>
        </div>
        <div className="mode">
          <div className="status">
            {statusError
              ? "配置读取失败"
              : configured === null
                ? "检查配置中"
                : configured
                  ? "模型已配置"
                  : "未配置 API Key"}
          </div>
          <div className="switch">
            <button
              disabled={busy}
              aria-pressed={!mock}
              onClick={() => {
                if (mock && !allowDiscard()) return;
                if (mock) clear();
                setMock(false);
              }}
            >
              模型分析
            </button>
            <button
              disabled={busy}
              aria-pressed={mock}
              onClick={() => {
                if (!mock && !allowDiscard()) return;
                if (!mock) clear();
                setMock(true);
              }}
            >
              Mock 占位演示
            </button>
          </div>
        </div>
      </aside>
      <dialog
        ref={accessDialog}
        aria-labelledby="access-title"
        onClose={(event) => event.currentTarget.querySelector("form")?.reset()}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const code = String(
              new FormData(event.currentTarget).get("code") ?? "",
            ).trim();
            if (!code) return setAccessError("请输入访问码");
            accessDialog.current?.close();
            void generate(code);
          }}
        >
          <h2 id="access-title">输入访问码</h2>
          <input
            aria-label="访问码"
            name="code"
            type="password"
            required
            autoComplete="off"
            autoFocus
            placeholder="访问码"
          />
          {accessError && <p role="alert">{accessError}</p>}
          <div className="line">
            <button type="button" onClick={() => accessDialog.current?.close()}>
              取消
            </button>
            <button className="run" type="submit">
              开始分析
            </button>
          </div>
        </form>
      </dialog>
      <div className="stage">
        <div className="overview">
          <button className="chosen" onClick={openProjects}>
            <Icon name="menu" />
            {labels[scene]} <span className="mobileOnly">⌄</span>
          </button>
          {mock && <small>Mock 占位数据</small>}
          {result ? (
            <div className="metrics">
              <button onClick={() => navigate("gaps")}>
                未确认{" "}
                {result.report.questions.filter((q) => !("reason" in q)).length}
              </button>
              <button onClick={() => navigate("check")}>
                承诺风险 {risk ?? "待检查"}
              </button>
              <button onClick={() => navigate("draft")}>
                下一步 {result.report.actions.length}
              </button>
            </div>
          ) : (
            <small>{busy ? waiting : "生成报告后查看销售概览"}</small>
          )}
        </div>
        <div className={"stream" + (!result && !busy ? " start" : "")}>
          {error && <p role="alert">{error}</p>}
          {result && last?.manual && view !== "update" && (
            <p className="manualNote">
              已记录新信息，待人工确认受影响项。当前报告仍为上次核验版本。
            </p>
          )}
          {busy ? (
            <div className="flowCard">
              <p className="waiting" role="status">
                {waiting}
              </p>
              <div className="waitControls">
                <WaitTime mock={mock} />
                <button
                  onClick={() => {
                    active.current?.abort();
                    active.current = null;
                    setBusy(false);
                    setView("report");
                  }}
                >
                  取消生成
                </button>
              </div>
              <ol className="progress" aria-label="分析进度" aria-live="polite">
                {["切分证据", "抽取事实", "项目卡对账", "校验引用"].map(
                  (label, i) => (
                    <li
                      key={label}
                      className={i <= step ? "lit" : ""}
                      aria-current={step === i ? "step" : undefined}
                    >
                      <span>{i < step ? "✓" : i + 1}</span>
                      {label}
                    </li>
                  ),
                )}
              </ol>
            </div>
          ) : result ? (
            <>
              <Assistant
                input={question}
                setInput={setQuestion}
                project={labels[scene]}
                open={openProjects}
                controls={controls}
                heading={
                  <>
                    <h2>拜访分析报告</h2>
                    <Summary
                      result={result}
                      scene={scene}
                      count={evidence.length}
                    />
                  </>
                }
                cards={cards}
                append={append}
                finishMessage={finishMessage}
                result={result}
                evidence={evidence}
                mock={mock}
                context={{ scene, materials }}
                codeRef={accessCode}
                requiresCode={requiresCode}
              >
                {(renderMessage) => (
                  <div id="tool">
                    {modelOnly(view) && (
                      <div className="assistantGuide">
                        <p role="status">
                          当前为 Mock
                          占位演示。请切换到模型分析并生成报告，再使用此功能。
                        </p>
                        <button className="primary" onClick={goToGenerate}>
                          切换到模型分析
                        </button>
                      </div>
                    )}
                    {!mock && (
                      <Agent
                        cards={cards}
                        onRisk={setRisk}
                        gaps={gaps}
                        setGaps={setGaps}
                        tab={
                          view === "report" ||
                          view === "chat" ||
                          view === "draft"
                            ? null
                            : view
                        }
                        renderMessage={renderMessage}
                        append={append}
                        scene={scene}
                        materials={materials}
                        result={result}
                        evidence={evidence}
                        codeRef={accessCode}
                        last={last}
                        onUpdate={(update) => {
                          setDrafts((prev) => ({
                            ...prev,
                            [scene]: update.materials,
                          }));
                          setSource(update.source);
                          setGaps(
                            update.manual ? update.previousGaps : undefined,
                          );
                          append({ kind: "diff", update });
                          setLast(update);
                          setResult(update.result);
                        }}
                      />
                    )}
                  </div>
                )}
              </Assistant>
            </>
          ) : (
            <>
              <div className="greeting">
                <Wave />
                <h1>你好，我是汐眼销售助手</h1>
                <p>
                  我可以帮你梳理拜访重点、准备跟进话术，发送前再检查承诺风险。
                </p>
                <div className="taskGrid">
                  {tasks.map((k, i) => (
                    <button
                      key={k}
                      onClick={() => {
                        if (
                          k === "report" &&
                          evidence.length &&
                          (mock || configured)
                        ) {
                          setView("report");
                          setGuide(false);
                          void generate("", true);
                        } else navigate(k);
                      }}
                    >
                      <Icon name={k} />
                      <strong>{views[k]}</strong>
                      <small>
                        {
                          [
                            "提炼需求与下一步",
                            "起草可复制的消息",
                            "核对待发内容",
                            "梳理信息缺口",
                          ][i]
                        }
                      </small>
                    </button>
                  ))}
                </div>
                {guide && (
                  <div className="introGuide" role="status">
                    <p>
                      {!evidence.length
                        ? "请先选择项目或粘贴拜访材料。"
                        : view === "chat"
                          ? "问题已保留，请先生成分析报告，再发送问题。"
                          : "请先选择项目并生成分析报告，再使用助手功能。"}
                    </p>
                    <button onClick={openProjects}>选择项目</button>{" "}
                    <button
                      className="primary"
                      onClick={() => {
                        if (!evidence.length || (!mock && !configured))
                          goToGenerate();
                        else void generate();
                      }}
                    >
                      {!evidence.length
                        ? "填写材料"
                        : !mock && !configured
                          ? "查看配置"
                          : "生成分析报告"}
                    </button>
                  </div>
                )}
              </div>
              <Composer
                value={question}
                change={setQuestion}
                send={() => navigate("chat")}
                project={labels[scene]}
                open={openProjects}
                disabled={false}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
