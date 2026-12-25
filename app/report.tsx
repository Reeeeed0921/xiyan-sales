import type { Evidence } from "../lib/evidence";
import type { Result } from "../lib/validator";
import type { Report } from "../lib/schema";
export const sections = {
  needs: "客户真正要什么",
  facts: "事实清单",
  audit: "项目卡对账",
  questions: "未确认事项清单",
  actions: "下一步动作",
};
export default function ReportView({
  result,
  evidence,
  mock,
}: {
  result: Result;
  evidence: Evidence[];
  mock: boolean;
}) {
  const index = new Map(evidence.map((e) => [e.id, e]));
  return (
    <>
      <div className="notice" role="status">
        {mock
          ? "Mock 演示 · 仅摘录原文展示结构，未调用模型。"
          : "模型分析 · 请对照原文复核。"}
        {result.removedInterference ? (
          <>
            已剔除 {result.removed} 条结论，其中 {result.removedInterference}{" "}
            条动作仅引用疑似串扰证据
          </>
        ) : (
          <>已剔除 {result.removed} 条无有效引用的结论</>
        )}
        {mock ? "（含 1 条测试项）" : "。"}
        {result.review === "failed" &&
          " 补充复核未完成，已保留初稿，请核对引用或重新生成。"}
        {result.warnings.length > 0 && (
          <> 引用存疑 {result.warnings.length} 条，请核对原文。</>
        )}
      </div>
      {(Object.keys(sections) as (keyof Report)[]).map((key, i) => (
        <section key={key}>
          <h3>
            <span>0{i + 1}</span>
            {sections[key]}
          </h3>
          {!result.report[key].length && (
            <p className="muted">暂无可引用的条目</p>
          )}
          {result.report[key].map((item, j) => {
            const warning = result.warnings.find(
              (w) => w.section === key && w.index === j,
            );
            return (
              <article key={j}>
                {warning && (
                  <b className="warning">
                    引用存疑 · 未匹配 {warning.missing.join("、")}
                  </b>
                )}
                {"type" in item && (
                  <b className="tag" data-kind={item.type}>
                    {"role" in item && item.role ? item.role + " · " : ""}
                    {item.type}
                  </b>
                )}
                {"field" in item && (
                  <>
                    <strong>{item.field}</strong>{" "}
                    {!(mock && item.status === "存疑") && (
                      <b className="tag" data-kind={item.status}>
                        {item.status}
                      </b>
                    )}
                  </>
                )}
                {item.text}
                {"reason" in item && (
                  <div className="meta">理由　{item.reason}</div>
                )}
                {"target" in item && (
                  <div className="meta">
                    对象　{item.target}　 ·　时间　{item.time}
                    {!mock && (
                      <>
                        　 ·　渠道　{item.channel}　 ·　限制　{item.constraints}
                      </>
                    )}
                  </div>
                )}
                <div className="refs">
                  {item.refs.map((id) => {
                    const source = index.get(id);
                    return (
                      <details key={id}>
                        <summary>{id}</summary>
                        <blockquote>
                          {source?.recordingHeader && (
                            <small>{source.recordingHeader}</small>
                          )}
                          {source?.context && <small>{source.context}</small>}
                          {source?.text}
                        </blockquote>
                      </details>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      ))}
    </>
  );
}
