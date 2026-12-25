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
import Agent, { type Update } from "./agent";
import Assistant from "./assistant";
import { sections } from "./report";

const views = {
  report: "报告",
  chat: "追问助手",
  check: "承诺体检",
  gaps: "信息缺口",
  update: "增量更新",
};
type View = keyof typeof views;
const navigation = Object.keys(views) as View[];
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
};
export default function Home() {
  const [view, setView] = useState<View>("report");
  const [showMaterials, setShowMaterials] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<Update | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const modelOnly = (key: View) => mock && key !== "chat" && key !== "report";
  const gapCount = gaps
    ? gaps.customer.length + gaps.internal.length
    : undefined;
  const guidance = "请先生成分析报告，再使用助手功能";
  const waiting = "正在生成报告，请稍候…";
  function entryHint(key: View) {
    if (key === "report") return undefined;
    if (busy) return waiting;
    if (!result) return guidance;
    if (modelOnly(key)) return "请切换到模型分析并生成报告";
  }
  function entryLabel(key: View) {
    return (
      <>
        {views[key]}
        {key === "gaps" && result && !mock && gapCount !== undefined && (
          <span className="gapBadge" aria-label={gapCount + " 项信息缺口"}>
            {gapCount}
          </span>
        )}
      </>
    );
  }
  function navigate(next: View) {
    setView(next);
    requestAnimationFrame(() => {
      const element = paper.current;
      if (!element) return;
      const top = element.getBoundingClientRect().top;
      element.scrollIntoView({ block: top < 116 ? "start" : "nearest" });
    });
  }
  function goToGenerate() {
    if (modelOnly(view)) {
      setMock(false);
      clear();
    } else setView("report");
    setShowMaterials(true);
    requestAnimationFrame(() => {
      const button = generateButton.current;
      button?.scrollIntoView({ block: "center" });
      button?.focus({ preventScroll: true });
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
    setShowMaterials(false);
    accessCode.current = "";
    setGaps(undefined);
    setLast(null);
    setResult(null);
    setError("");
  }
  async function generate(code = "") {
    setError("");
    if (!evidence.length) return setError("请先粘贴项目卡或任意一类材料。");
    if (size > 40000 || evidence.length > 600)
      return setError("请将材料控制在 40000 字、600 段以内。");
    if (!mock && requiresCode && !code) {
      setAccessError("");
      accessDialog.current?.showModal();
      return;
    }
    clear();
    setStep(0);
    setBusy(true);
    const pause = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    try {
      if (mock) {
        for (let i = 1; i <= 3; i++) {
          await pause(230);
          setStep(i);
        }
        const preview = mockReport(evidence);
        await pause(230);
        setResult(preview);
        return;
      }
      const response = await fetch("/api/report", {
        method: "POST",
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
              accessCode.current = code;
              setResult(event.result);
              return;
            }
          }
        }
      }
      const payload = await response.json();
      if (response.ok) {
        accessCode.current = code;
        setResult(payload);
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
      setError("生成失败，请检查网络和服务状态后重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <div className="bar">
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
          <nav aria-label="工作区">
            {navigation.map((key) => (
              <button
                key={key}
                aria-current={view === key ? "page" : undefined}
                data-locked={!!entryHint(key)}
                title={entryHint(key)}
                onClick={(e) => {
                  navigate(key);
                  e.currentTarget.scrollIntoView({
                    block: "nearest",
                    inline: "nearest",
                  });
                }}
              >
                {entryLabel(key)}
              </button>
            ))}
          </nav>
          <div className="status">
            {statusError
              ? "配置读取失败"
              : configured === null
                ? "检查配置中"
                : configured
                  ? "模型已配置"
                  : "未配置 API Key"}
          </div>
        </div>
      </header>
      <main>
        <div className="line">
          <h1>拜访工作台</h1>
          <div className="switch">
            <button
              disabled={busy}
              aria-pressed={!mock}
              onClick={() => {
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
                if (!mock) clear();
                setMock(true);
              }}
            >
              Mock 演示
            </button>
          </div>
        </div>
        <div className="scenes" role="group" aria-label="选择场景">
          {sceneIds.map((s) => (
            <button
              key={s}
              aria-pressed={s === scene}
              disabled={busy}
              onClick={() => {
                if (s === scene) return;
                clear();
                setScene(s);
                setSource("项目卡");
              }}
            >
              <span>{s === "X" ? "＋" : s}</span>
              {labels[s]}
            </button>
          ))}
        </div>
        <div className="grid">
          <aside>
            <div
              className="materialCard"
              data-closed={!!result && !showMaterials}
            >
              {result && (
                <button
                  className="materialToggle"
                  aria-expanded={showMaterials}
                  onClick={() => setShowMaterials((v) => !v)}
                >
                  拜访材料{" "}
                  <small>
                    {evidence.length} 段证据　
                    {showMaterials ? "收起 −" : "展开 ＋"}
                  </small>
                </button>
              )}
              <div className="materialBody">
                <div className="line">
                  <h2>拜访材料</h2>
                  <small>{evidence.length} 段证据</small>
                </div>
                <div className="tabs">
                  {sources.map((s) => (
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
                  value={materials[source]}
                  placeholder={
                    "在这里粘贴" +
                    sourceLabels[source] +
                    "，也可以把混合材料一次贴入「销售随记」。"
                  }
                  onChange={(event) => {
                    setDrafts({
                      ...drafts,
                      [scene]: { ...materials, [source]: event.target.value },
                    });
                    clear();
                  }}
                />
                <div className="line foot">
                  <small>可直接编辑 · 当前 {materials[source].length} 字</small>
                  {scene !== "X" && (
                    <button
                      disabled={
                        busy || materials[source] === scenes[scene][source]
                      }
                      onClick={() => {
                        setDrafts({
                          ...drafts,
                          [scene]: {
                            ...materials,
                            [source]: scenes[scene][source],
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
                  disabled={busy || (!mock && !configured)}
                  onClick={() => generate()}
                >
                  {busy
                    ? "正在分析材料…"
                    : mock
                      ? "生成 Mock 报告"
                      : "生成分析报告"}{" "}
                  <span>→</span>
                </button>
                <dialog
                  ref={accessDialog}
                  aria-labelledby="access-title"
                  onClose={(event) =>
                    event.currentTarget.querySelector("form")?.reset()
                  }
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
                      <button
                        type="button"
                        onClick={() => accessDialog.current?.close()}
                      >
                        取消
                      </button>
                      <button className="run" type="submit">
                        开始分析
                      </button>
                    </div>
                  </form>
                </dialog>
                <small className="hint">
                  {mock
                    ? "报告在本页生成，追问和草稿由服务端模拟。"
                    : configured === false || statusError
                      ? "模型暂不可用，可切换至 Mock 演示。"
                      : "模型将分析全部材料，并自动整理信息缺口。"}
                </small>
              </div>
            </div>
            {!mock && (
              <div className="shortcuts">
                <h3>助手工具</h3>
                {navigation.slice(1).map((key) => (
                  <button
                    key={key}
                    data-locked={!!entryHint(key)}
                    title={entryHint(key)}
                    onClick={() => navigate(key)}
                  >
                    <span>{entryLabel(key)}</span>
                    <span aria-hidden>→</span>
                  </button>
                ))}
              </div>
            )}
          </aside>
          <div className="paper" ref={paper} aria-busy={busy}>
            <div className="paperHeading">
              <h2>{view === "report" ? "跟进报告" : views[view]}</h2>
              {result ? (
                <div className="reportStats">
                  <span>{scene === "X" ? "自定义场景" : labels[scene]}</span>
                  <span>{evidence.length} 段证据</span>
                  <span>
                    未确认{" "}
                    {
                      result.report.questions.filter((q) => !("reason" in q))
                        .length
                    }
                  </span>
                  <span>存疑 {result.warnings.length}</span>
                  <span>剔除 {result.removed}</span>
                </div>
              ) : (
                <small>
                  {scene === "X" ? "自定义场景" : labels[scene]}　·　
                  {evidence.length} 段证据
                </small>
              )}
            </div>
            {error && (
              <p role="alert">
                {error}{" "}
                <button
                  disabled={busy || (!mock && !configured)}
                  onClick={() => generate()}
                >
                  重新生成
                </button>
              </p>
            )}
            {busy ? (
              <>
                <p className="waiting" role="status">
                  {waiting}
                </p>
                <ol
                  className="progress"
                  aria-label="分析进度"
                  aria-live="polite"
                >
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
              </>
            ) : result ? (
              <>
                {modelOnly(view) && (
                  <div className="assistantGuide">
                    <p role="status">
                      Mock
                      演示仅支持报告和追问。请先生成分析报告，再使用助手功能。
                    </p>
                    <button className="primary" onClick={goToGenerate}>
                      切换到模型分析
                    </button>
                  </div>
                )}
                {!mock && (
                  <Agent
                    gaps={gaps}
                    setGaps={setGaps}
                    tab={view === "report" || view === "chat" ? null : view}
                    key={"agent-" + evidence.length}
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
                      setGaps(undefined);
                      setLast(update);
                      setResult(update.result);
                    }}
                  />
                )}
                <Assistant
                  view={view}
                  key={"assistant-" + evidence.length}
                  result={result}
                  evidence={evidence}
                  mock={mock}
                  context={{ scene, materials }}
                  codeRef={accessCode}
                  requiresCode={requiresCode}
                />
              </>
            ) : (
              <div className="empty">
                <div className="assistantGuide">
                  <p role="status">{guidance}</p>
                  <button className="primary" onClick={goToGenerate}>
                    {modelOnly(view) ? "切换到模型分析" : "前往生成报告"}{" "}
                    <span aria-hidden>→</span>
                  </button>
                  {!evidence.length && (
                    <small>请先粘贴项目卡或任意一类材料。</small>
                  )}
                  {!mock && (configured === false || statusError) && (
                    <small>模型暂不可用，请检查配置或切换至 Mock 演示。</small>
                  )}
                </div>
                {view === "report" &&
                  Object.values(sections).map((title, i) => (
                    <h3 key={title}>
                      <span>0{i + 1}</span>
                      {title}
                    </h3>
                  ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
