import type { Claim, Report } from "./schema";

export const questions = [
  "客户最在意什么？",
  "下一步先干哪件？",
  "哪些话不能跟客户说？",
];
type Action = Report["actions"][number];
export function internalAction(action: Action) {
  return (
    /内部|研发|工程部|工程团队|技术部|技术同事|同事|我方|本公司|销售本人/.test(
      action.target,
    ) ||
    /^(?:工程|销售|技术|产品|售前)(?:$|[、\/（(])/.test(action.target) ||
    /^(?:向|请|联系|对接)?(?:内部|研发|工程团队|工程部)/.test(action.text)
  );
}

export function recommendedAnswer(
  question: string,
  report: Report,
  usable: Set<string>,
) {
  const q = question.replace(/[？?。\s]/g, "");
  const pick = (items: Claim[]) =>
    items.filter((c) => c.refs.some((id) => usable.has(id)));
  const needs = pick(report.needs);
  const facts = pick(report.facts.filter((c) => c.type === "客户原话"));
  const open = pick(report.questions.filter((c) => !("reason" in c)));
  const actions = report.actions.filter((a) =>
    a.refs.some((id) => usable.has(id)),
  );
  const rows: Claim[] = [];
  function add(text: string, claim: Claim) {
    if (!rows.some((c) => c.text === text))
      rows.push({ text, refs: claim.refs });
  }
  if (q === "客户最在意什么") {
    const priorities = needs.length ? needs : facts;
    const ranked = [...priorities].sort(
      (a, b) =>
        Number(/最|优先|核心|首先/.test(b.text)) -
        Number(/最|优先|核心|首先/.test(a.text)),
    );
    ranked
      .slice(0, 2)
      .forEach((c, i) => add((i ? "还需关注：" : "客户关注：") + c.text, c));
  } else if (q === "下一步先干哪件") {
    const a = actions[0];
    if (a) {
      const details = [a.target, a.time, a.channel].filter(
        (x) => !(/未提及|未确认|需先确认/.test(x) || a.text.includes(x)),
      );
      add(
        "建议先做：" +
          a.text.replace(/^系统建议[：:]\s*/, "") +
          (details.length ? "\n" + details.join(" · ") : ""),
        a,
      );
    } else {
      const c = open[0] ?? needs[0] ?? facts[0];
      if (c) add("系统建议：先核实以下事项，再确定跟进安排。\n" + c.text, c);
    }
  } else if (q === "哪些话不能跟客户说") {
    const restrictions = actions.filter((a) =>
      /不[得能要可]|禁止|不能|不可|仅限|严禁|不得|不要|暂不|不承诺|别发/.test(
        a.constraints,
      ),
    );
    const direct = pick(
      report.facts.filter(
        (f) =>
          ["客户原话", "沟通记录"].includes(f.type) &&
          /暂不|暂时不要|不要|不能|禁止|不得|暂缓|不保证|不承诺|不允许/.test(f.text),
      ),
    );
    for (const c of direct.slice(0, 2)) add("已明确的限制：" + c.text, c);
    for (const a of restrictions.slice(0, Math.max(0, 2 - rows.length)))
      add("沟通限制：" + a.constraints, a);
    const guess = pick(report.facts.filter((f) => f.type === "销售推测"))[0];
    if (guess) add("不要把销售推测说成客户已确认：" + guess.text, guess);
    const unknown =
      open[0] ??
      pick(
        report.facts.filter((f) => ["未确认", "互相冲突"].includes(f.type)),
      )[0];
    if (unknown && rows.length < 2) add("不要对未核实事项作保证：" + unknown.text, unknown);
    if (!rows.length) {
      const c = needs[0] ?? facts[0] ?? actions[0];
      if (c)
        add(
          "系统建议：不要把需求或跟进计划说成已完成或已承诺。报告记录：" +
            c.text,
          c,
        );
    }
  }
  if (!rows.length) return null;
  return {
    text: rows
      .map((c) => c.text)
      .join("\n")
      .slice(0, 2000),
    refs: [
      ...new Set(rows.flatMap((c) => c.refs).filter((id) => usable.has(id))),
    ],
  };
}
export function finishDraft(text: string, internal: boolean) {
  const greeting = /(?:您好|你好|大家好|早上好|下午好|晚上好)/.test(text)
    ? ""
    : internal
      ? "大家好，"
      : "您好，";
  const ask = /[？?]/.test(text) ? "" : "请问以上要求是否准确？";
  const next =
    /我(?:们|方|这边)?[^。？]{0,12}(?:核实|核对|反馈|答复|回复|整理|跟进|确认|同步)/.test(
      text,
    );
  const timing =
    /收到.{0,8}后|核实后|确认后|后续|周[一二三四五六日]|[今明后]天|\d+[日号点]|时间.{0,8}待/.test(
      text,
    );
  const follow =
    next && timing
      ? ""
      : internal
        ? "收到回复后，我会整理结果，再核对对外答复时间。"
        : "收到您的回复后，我会先核实可行性，再与您确认具体时间。";
  return greeting + text + ask + follow;
}
