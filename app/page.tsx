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
import type { Result } from "../lib/validator";
import ReportView, { sections } from "./report";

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
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [mock, setMock] = useState(false);
  const [requiresCode, setRequiresCode] = useState(true);
  const accessDialog = useRef<HTMLDialogElement>(null);
  const [accessError, setAccessError] = useState("");
  const [scene, setScene] = useState<Scene>("A");
  const [source, setSource] = useState<Source>("项目卡");
  const [drafts, setDrafts] = useState(scenes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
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
    setBusy(true);
    try {
      if (mock) {
        setResult(mockReport(evidence));
        return;
      }
      const response = await fetch("/api/report", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(code
            ? { Authorization: "Bearer " + encodeURIComponent(code) }
            : {}),
        },
        body: JSON.stringify({ scene, materials }),
      });
      const payload = await response.json();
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
      setResult(payload);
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
        <nav>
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
        </nav>
        <div className="grid">
          <aside>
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
                  disabled={busy || materials[source] === scenes[scene][source]}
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
                ? "仅在本页处理，刷新后编辑内容会丢失。"
                : configured === false || statusError
                  ? "模型暂不可用，可切换至 Mock 演示。"
                  : "生成时会将本项目全部材料发送至模型服务。"}
            </small>
          </aside>
          <div className="paper" aria-busy={busy}>
            <div className="line">
              <h2>跟进报告</h2>
              <small>点击证据编号查看原文</small>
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
              <p role="status">正在核对材料与证据，请稍候…</p>
            ) : result ? (
              <ReportView result={result} evidence={evidence} mock={mock} />
            ) : (
              <div className="empty">
                <p>
                  {evidence.length
                    ? "材料已就绪，点击生成查看报告。"
                    : "粘贴材料后即可生成报告。"}
                </p>
                {Object.values(sections).map((title, i) => (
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
