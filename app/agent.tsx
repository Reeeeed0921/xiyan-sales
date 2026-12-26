import type { Card, Item } from "./timeline";
import { useEffect, useRef, useState, type RefObject } from "react";
import { combineRevisions } from "../lib/revisions";
import type { Check, Gaps } from "../lib/agent";
import type { Change } from "../lib/increment";
import {
  sources,
  type Source,
  type Scene,
  type Materials,
  type Evidence,
} from "../lib/evidence";
import type { Result } from "../lib/validator";
import { appendMaterial } from "../lib/append";
import { s2Boundary } from "../lib/product";
import { References, sections } from "./report";

export type Update = {
  materials: Materials;
  result: Result;
  manual?: string;
  previousGaps?: Gaps;
  previousOpen?: number;
  changes: Change[];
  added: string[];
  source: Source;
};
type Task =
  | { kind: "check"; text: string }
  | { kind: "gaps"; comparison?: { previous: Gaps; added: string[] } }
  | { kind: "update"; source: Source; text: string };
const empty = "模型未返回结果，请重试。";
function describe(item: Change["after"]) {
  if (!item) return "已从当前报告移除";
  if ("field" in item)
    return item.field + " · " + item.status + "　" + item.text;
  if ("target" in item)
    return [
      item.text,
      item.target,
      item.time,
      item.channel,
      item.constraints,
    ].join(" · ");
  if ("type" in item) return item.type + "　" + item.text;
  return item.text;
}

// Use verbatim clauses for the compact view. The disclosure retains both full entries.
function preview(entry: NonNullable<Change["after"]>, old: boolean) {
  if (entry.text.startsWith("新增材料称")) return entry.text;
  if ("field" in entry) {
    const former = entry.text.match(
      /(?:原值|原记录|原为|旧值)[为是：: ]*["“「]([^"”」]+)["”」]/,
    )?.[1];
    const current = entry.text
      .split(/[，。；]/)
      .find((part) => /^(?:当前|现为|最新|调整为|更新为|改为|仅)/.test(part));
    const excerpt = old
      ? former
      : current?.replace(
          /^(?:当前|最新)[^，。；]{0,10}?(?:收窄为|调整为|更新为|改为|变更为)/,
          "",
        );
    if (excerpt) return entry.field + "：" + excerpt;
  }
  return entry.text.split(/[；。]/)[0] || entry.text;
}

function ChangeLines({ item }: { item: Change }) {
  const { before, after } = item;
  let oldText = before ? preview(before, true) : "";
  let newText = after ? preview(after, false) : "已从当前报告移除";
  if (before && after && oldText === newText) {
    const field = Object.keys(after).find(
      (key) =>
        key !== "refs" && Reflect.get(before, key) !== Reflect.get(after, key),
    );
    if (field) {
      oldText = String(Reflect.get(before, field) ?? "—");
      newText = String(Reflect.get(after, field) ?? "—");
    }
  }
  const words = new Intl.Segmenter("zh", { granularity: "word" });
  const previous = new Set(
    Array.from(words.segment(oldText), (s) => s.segment),
  );
  const parts = Array.from(words.segment(newText));
  const removedOnly =
    before &&
    !parts.some((part) => part.isWordLike && !previous.has(part.segment));
  return (
    <details className="diff">
      <summary>
        {before && <del>{oldText}</del>}
        <span>
          {parts.map(({ segment, isWordLike }, i) =>
            isWordLike && (removedOnly || !previous.has(segment)) ? (
              <strong key={i}>{segment}</strong>
            ) : (
              segment
            ),
          )}
        </span>
      </summary>
      <div className="diffFull">
        {before && <del>{describe(before)}</del>}
        <p>{describe(after)}</p>
      </div>
    </details>
  );
}

export default function Agent({
  cards,
  renderMessage,
  append,
  onRisk,
  gaps,
  setGaps,
  tab,
  scene,
  materials,
  result,
  evidence,
  codeRef,
  last,
  onUpdate,
}: {
  cards: Card[];
  renderMessage: (card: Card) => React.ReactNode;
  append: (item: Item) => number;
  onRisk: (n: number | null) => void;
  gaps: Gaps | undefined;
  setGaps: (gaps: Gaps | undefined) => void;
  tab: Task["kind"] | null;
  scene: Scene;
  materials: Materials;
  result: Result;
  evidence: Evidence[];
  codeRef: RefObject<string>;
  last: Update | null;
  onUpdate: (update: Update) => void;
}) {
  const [text, setText] = useState("");
  const [copyStatus, setCopyStatus] = useState("复制整段");
  const [copied, setCopied] = useState(0);
  const [source, setSource] = useState<Source>("未注明渠道");
  const [addition, setAddition] = useState("");
  const [pending, setPending] = useState<"check" | "update">();
  const [errors, setErrors] = useState<Partial<Record<Task["kind"], string>>>(
    {},
  );
  const [refresh, setRefresh] = useState(0);
  const [locked, setLocked] = useState(false);
  const gapRequest = useRef<Promise<Gaps | undefined> | null>(null);
  const controller = useRef<AbortController | null>(null);
  async function copyRevision(id: number, revised: string) {
    setCopied(id);
    try {
      await navigator.clipboard.writeText(revised);
      setCopyStatus("已复制");
    } catch {
      setCopyStatus("请长按或选中复制");
    }
  }
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    if (last?.manual && last.previousGaps && !refresh)
      return () => abort.abort();
    const timer = setTimeout(async () => {
      try {
        const promise = request(
          {
            kind: "gaps",
            comparison:
              last?.previousGaps && !last.manual
                ? { previous: last.previousGaps, added: last.added }
                : undefined,
          },
          scene,
          materials,
          result,
          codeRef.current,
          abort.signal,
        );
        gapRequest.current = promise.catch(() => undefined);
        const data = await promise;
        if (!Array.isArray(data?.customer) || !Array.isArray(data?.internal))
          throw Error(empty);
        if (!abort.signal.aborted) setGaps(data);
      } catch (e) {
        if (abort.signal.aborted) return;
        if (e instanceof AccessError) setLocked(true);
        setErrors((prev) => ({
          ...prev,
          gaps: e instanceof Error ? e.message : empty,
        }));
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [scene, materials, result, codeRef, refresh, setGaps, last]);

  async function submit(task: Exclude<Task, { kind: "gaps" }>) {
    if (pending) return;
    setPending(task.kind);
    setErrors((prev) => ({ ...prev, [task.kind]: undefined }));
    if (task.kind === "check") {
      setCopyStatus("复制整段");
    }
    const signal = controller.current?.signal;
    try {
      const data = await request(
        task,
        scene,
        materials,
        result,
        codeRef.current,
        signal,
      );
      if (signal?.aborted) return;
      if (task.kind === "check") {
        append({ kind: "checked", checks: data.checks });
        onRisk(
          (data.checks as Check[]).reduce((n, row) => n + row.risks.length, 0),
        );
      } else {
        const previousGaps = gaps ?? (await gapRequest.current);
        if (signal?.aborted) return;
        setAddition("");
        setSource("未注明渠道");
        onUpdate({
          ...data,
          source: task.source,
          previousGaps: previousGaps ?? undefined,
          previousOpen: result.report.questions.filter((q) => !("reason" in q))
            .length,
        });
      }
    } catch (e) {
      if (signal?.aborted) return;
      if (
        task.kind === "update" &&
        (e instanceof TypeError ||
          e instanceof SyntaxError ||
          e instanceof GatewayError)
      ) {
        const delta = appendMaterial(
          { scene, materials },
          task.source,
          task.text.trim(),
          evidence,
        );
        if (delta) {
          onUpdate({
            added: delta.added,
            materials: delta.materials,
            result,
            source: task.source,
            changes: [],
            manual:
              e instanceof GatewayError
                ? e.message
                : e instanceof SyntaxError
                  ? "响应格式错误"
                  : "网络连接失败",
          });
          return;
        }
      }
      if (e instanceof AccessError) setLocked(true);
      setErrors((prev) => ({
        ...prev,
        [task.kind]: e instanceof Error ? e.message : empty,
      }));
    } finally {
      setPending(undefined);
    }
  }
  function reload() {
    setGaps(undefined);
    setErrors({});
    setRefresh((v) => v + 1);
  }
  const latest = last;
  return (
    <div className="agent">
      {locked && tab && (
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            codeRef.current = String(
              new FormData(e.currentTarget).get("code") ?? "",
            ).trim();
            setLocked(false);
            reload();
          }}
        >
          <input
            name="code"
            type="password"
            required
            aria-label="重新输入访问码"
            placeholder="重新输入访问码"
          />
          <button>验证</button>
        </form>
      )}
      {cards.map((card) => {
        if (card.kind === "chat" || card.kind === "draft")
          return renderMessage(card);
        const tab = card.kind;
        const checks = tab === "checked" ? card.checks : [];
        const last = tab === "diff" ? card.update : null;
        const current =
          tab === "diff"
            ? (card.gaps ?? (last === latest ? gaps : undefined))
            : (gaps ?? latest?.previousGaps);
        const count = current
          ? current.customer.length + current.internal.length
          : undefined;
        const revised = combineRevisions(checks);
        const risks = checks.reduce((n, c) => n + c.risks.length, 0);
        const kind =
          tab === "checked" ? "check" : tab === "diff" ? "update" : tab;
        const index: Map<
          string,
          Pick<Evidence, "text" | "recordingHeader" | "context">
        > = new Map(evidence.map((e) => [e.id, e]));
        index.set("S2-能力边界", { text: s2Boundary, context: "产品说明" });
        checks.forEach(({ original }, i) =>
          index.set("待发-" + (i + 1), {
            text: original,
            context: "待检原句，仅供对照",
          }),
        );

        return (
          <div
            key={card.id}
            data-tool={kind}
            id={
              tab === "checked" || tab === "diff"
                ? "entry-" + card.id
                : "tool-" + tab
            }
            className="agentPanel flowCard"
          >
            {tab === "check" && (
              <>
                <div className="line">
                  <h3>发送前检查</h3>
                  <small>逐句核对 · S2 能力与承诺</small>
                </div>
                <textarea
                  aria-label="待发话术"
                  maxLength={3000}
                  disabled={!!pending}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                  }}
                  placeholder="粘贴准备发给客户的微信或邮件…"
                />
                <div className="line">
                  <small>最多 40 句 · {text.length} / 3000 字</small>
                  <button
                    className="primary"
                    disabled={!!pending || !text.trim()}
                    onClick={() => submit({ kind: "check", text })}
                  >
                    {pending === "check" ? "正在逐句检查…" : "开始体检"}
                  </button>
                </div>
              </>
            )}
            {tab === "checked" && (
              <>
                {checks.length > 0 && (
                  <div
                    role="status"
                    className={risks ? "riskSummary" : "safeSummary"}
                  >
                    {risks
                      ? "发现 " + risks + " 处风险，建议修改后发送"
                      : "可发送 · 未发现承诺风险"}
                    <small>已核对 {checks.length} 句</small>
                  </div>
                )}
                {checks.map((row, i) => (
                  <div key={i} className="checkRow">
                    <strong>原句 {i + 1}</strong>　{row.original}
                    {!row.risks.length && <small>未发现风险</small>}
                    {row.risks.map((risk, j) => (
                      <div className="issue" key={j}>
                        <b>{risk.type}</b> {risk.reason}
                        <References
                          refs={[
                            ...new Set([
                              ...risk.refs,
                              ...row.refs.filter(
                                (id) => !id.startsWith("待发-"),
                              ),
                            ]),
                          ].slice(0, 3)}
                          index={index}
                        />
                        <p>
                          <strong>建议改为</strong>　{risk.revision}
                        </p>
                      </div>
                    ))}
                    {!row.risks.length && (
                      <References refs={row.refs.slice(0, 3)} index={index} />
                    )}
                  </div>
                ))}
                {checks.length > 0 && (
                  <div className="draft">
                    <div className="line">
                      <strong>{risks ? "合并改后整段" : "可发送原文"}</strong>
                      <button onClick={() => copyRevision(card.id, revised)}>
                        {copied === card.id ? copyStatus : "复制整段"}
                      </button>
                    </div>
                    <p>{revised}</p>
                  </div>
                )}
              </>
            )}
            {tab === "gaps" && (
              <>
                <div className="line">
                  <h3>信息缺口</h3>
                  <small>
                    {count === undefined
                      ? "根据当前报告整理"
                      : "还有 " + count + " 项待确认"}
                  </small>
                </div>
                {!current && !errors.gaps && (
                  <p role="status">正在核对未确认事项…</p>
                )}
                {current && (
                  <div className="gapGrid">
                    {(["customer", "internal"] as const).map((group) => (
                      <div key={group}>
                        <strong>
                          {group === "customer"
                            ? "该问客户的"
                            : "该问内部的 · 研发 / 工程"}
                        </strong>
                        {current[group].length === 0 && (
                          <small>暂无待确认事项</small>
                        )}
                        {current[group].map((item, i) => (
                          <details className="gap" key={i}>
                            <summary>
                              <strong>{item.who}</strong>
                              <span>{item.why}</span>
                            </summary>
                            <small>建议问法</small>
                            {item.ask}
                            <References refs={item.refs} index={index} />
                          </details>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {tab === "update" && (
              <>
                <div className="line">
                  <h3>追加一条材料</h3>
                  <label className="channelPick">
                    材料来源
                    <select
                      aria-label="新材料来源"
                      value={source}
                      disabled={!!pending}
                      onChange={(e) => setSource(e.target.value as Source)}
                    >
                      {[...sources].reverse().map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <textarea
                  aria-label="新材料"
                  disabled={!!pending}
                  placeholder="粘贴一条新记录。未注明渠道时，不推定答复人或对话对象。"
                  value={addition}
                  onChange={(e) => setAddition(e.target.value)}
                />
                <div className="line">
                  <small>仅更新受影响的结论</small>
                  <button
                    className="primary"
                    disabled={!!pending || !addition.trim()}
                    onClick={() =>
                      submit({ kind: "update", source, text: addition })
                    }
                  >
                    {pending === "update" ? "正在核对变更…" : "更新报告"}
                  </button>
                </div>
              </>
            )}
            {tab === "diff" && last && (
              <>
                {last.manual ? (
                  <div role="status" className="manualNote">
                    <strong>已记录新信息，待人工确认受影响项</strong>
                    <small>
                      {last.manual}
                      。新材料已追加至本页，原报告未覆盖。请人工核对或重新生成报告。
                    </small>
                  </div>
                ) : (
                  <div role="status" className="safeSummary">
                    本次更新 {last.changes.length} 处<small>项目卡已核对</small>
                  </div>
                )}
                <References refs={last.added} index={index} />
                {!last.manual && (
                  <div className="deltaCounts" aria-live="polite">
                    <strong>
                      未确认 {last.previousOpen} →{" "}
                      {
                        last.result.report.questions.filter(
                          (q) => !("reason" in q),
                        ).length
                      }
                    </strong>
                    {last.previousOpen !== undefined &&
                      last.previousOpen > 0 &&
                      last.result.report.questions.filter(
                        (q) => !("reason" in q),
                      ).length >= last.previousOpen && (
                        <p>
                          {last.changes.some(
                            (c) => c.section === "questions" && c.op === "推翻",
                          )
                            ? "本次有旧项关闭，同时增加了待核实的问题。"
                            : last.changes.some(
                                  (c) =>
                                    c.section === "questions" &&
                                    c.op === "修改",
                                )
                              ? "仅补充了部分信息，修改后的问题仍需核实。"
                              : "本次未销项。当前报告没有将原问题标记为已解决或取消。"}
                        </p>
                      )}
                    {last.result.report.questions.some(
                      (q) =>
                        !("reason" in q) &&
                        !q.refs.some((r) => last.added.includes(r)),
                    ) && (
                      <details className="remaining">
                        <summary>查看仍待核实的原问题</summary>
                        <small>
                          以下问题没有引用本次新增材料，原报告仍将其列为未确认。
                        </small>
                        {last.result.report.questions
                          .filter(
                            (q) =>
                              !("reason" in q) &&
                              !q.refs.some((r) => last.added.includes(r)),
                          )
                          .map((q, i) => (
                            <div key={i}>
                              {q.text}
                              <References refs={q.refs} index={index} />
                            </div>
                          ))}
                      </details>
                    )}
                    {current && last.previousGaps && current.difference ? (
                      <>
                        <strong>
                          信息缺口{" "}
                          {last.previousGaps.customer.length +
                            last.previousGaps.internal.length}{" "}
                          → {count}
                        </strong>
                        {current.difference.removed.map((why, i) => (
                          <p key={"r" + i}>
                            <b>减少</b>
                            {why}
                          </p>
                        ))}
                        {current.difference.added.map((why, i) => (
                          <p key={"a" + i}>
                            <b>新增</b>
                            {why}
                          </p>
                        ))}
                        {!current.difference.removed.length &&
                          !current.difference.added.length && (
                            <p>新增材料未改变原有信息缺口。</p>
                          )}
                      </>
                    ) : errors.gaps ? (
                      <p>
                        缺口对比失败，
                        <button onClick={reload}>重新核对</button>
                      </p>
                    ) : (
                      <small>
                        {!current
                          ? "正在核对信息缺口…"
                          : "上次缺口清单不可用，无法比较。"}
                      </small>
                    )}
                  </div>
                )}
                {last.changes.map((item, i) => (
                  <div className="change" key={i}>
                    <strong>
                      <b data-op={item.op}>{item.op}</b>
                      {sections[item.section]}
                    </strong>
                    <ChangeLines item={item} />
                    <References refs={item.refs} index={index} />
                  </div>
                ))}
              </>
            )}
            {tab !== "checked" && tab !== "diff" && errors[tab] && (
              <p role="alert">
                {errors[tab]}
                {tab === "gaps" && !locked && (
                  <button onClick={reload}>重试</button>
                )}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
class AccessError extends Error {}
class GatewayError extends Error {}
async function request(
  task: Task,
  scene: Scene,
  materials: Materials,
  result: Result,
  code: string,
  signal?: AbortSignal,
) {
  const response = await fetch("/api/agent", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(code ? { Authorization: "Bearer " + encodeURIComponent(code) } : {}),
    },
    body: JSON.stringify({
      context: { scene, materials },
      report: result.report,
      task,
    }),
    signal,
  });
  if (response.status === 403)
    throw new AccessError("访问码已失效，请重新输入。");
  if (response.status >= 500)
    throw new GatewayError(
      [504, 524].includes(response.status)
        ? "模型响应超时"
        : ((await response.json().catch(() => null))?.error ??
            "模型服务暂不可用"),
    );
  const data = await response.json();
  if (!response.ok) throw Error(data.error || empty);
  return data;
}
