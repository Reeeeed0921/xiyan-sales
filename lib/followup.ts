import type { Claim, Report } from "./schema";

export const questions = [
  "客户最在意什么？",
  "下一步先干哪件？",
  "哪些话不能跟客户说？",
];
type Action = Report["actions"][number];
export function internalAction(action: Action) {
  return (
    /内部|研发|工程部|工程团队|工程排期|技术部|技术同事|同事|我方|本公司|销售本人/.test(
      action.target,
    ) ||
    /^(?:工程|销售|技术|产品|售前)(?:$|[、\/（(])/.test(action.target) ||
    /^(?:系统建议[：:]\s*)?(?:向|请|联系|对接)?(?:内部|研发|工程团队|工程部)/.test(
      action.text,
    )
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
    const disputed = pick(
      report.facts.filter((f) => f.type === "未确认" || f.type === "互相冲突"),
    );
    const restrictions = actions
      .map((a) => ({ text: a.constraints, refs: a.refs }))
      .filter((a) =>
        /不[得能要可]|禁止|仅限|严禁|暂不|不承诺|别发|未确认|仅承诺/.test(
          a.text,
        ),
      );
    const direct = pick(
      report.facts.filter(
        (f) =>
          ["客户原话", "沟通记录"].includes(f.type) &&
          /暂不|暂时不要|不要|不能|禁止|不得|暂缓|不保证|不承诺|不允许|别给|仅答复/.test(
            f.text,
          ),
      ),
    );
    const audit = pick(report.audit.filter((a) => a.status !== "保留"));
    const candidates = [
      ...open,
      ...disputed,
      ...audit,
      ...restrictions,
      ...direct,
    ];
    const topics = [
      [
        "不要承诺能力已满足",
        /能力|功能|兼容|支持|性能|精度|效果|接口|时间戳|时钟|固件|导出|可行性|清晰度/,
      ],
      [
        "不要承诺具体安排或交付日期",
        /排期|档期|借机|借用|借测|进场|到场|交付|演示|到货|发货|采购时间/,
      ],
      [
        "不要确认最终价格或全包范围",
        /金额|预算|总价|单价|费用|全包|含税|[万千]元|\d+\s*万/,
      ],
    ] as const;
    const used = new Set<string>();
    for (const [label, pattern] of topics) {
      const item =
        candidates.find((c) => !used.has(c.text) && pattern.test(c.text)) ??
        (label.includes("价格")
          ? candidates.find((c) => /报价|开票|价格/.test(c.text))
          : undefined);
      if (item) {
        add(label + "：" + item.text, item);
        used.add(item.text);
      }
    }
    for (const c of [...direct, ...restrictions]
      .filter((c) => !used.has(c.text))
      .slice(0, 2))
      add("沟通限制：" + c.text, c);
    const guess = pick(report.facts.filter((f) => f.type === "销售推测"))[0];
    if (guess) add("不要把销售推测说成客户已确认：" + guess.text, guess);
    if (!rows.length && candidates.length)
      add("不要对未核实事项作承诺：" + candidates[0].text, candidates[0]);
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
    ...(q === "哪些话不能跟客户说"
      ? {
          points: rows.map((c) => ({
            ...c,
            refs: c.refs.filter((id) => usable.has(id)),
          })),
        }
      : {}),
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
    /我(?:们|方|这边)?[^。？]{0,16}(?:核实|核对|反馈|答复|回复|整理|跟进|确认|同步|汇总|协调|转达|联系|评估|提供|发送|更新|告知)/.test(
      text,
    );
  const timing =
    /收到.{0,12}后|核实后|确认后|核实完|回复后|答复后|周[一二三四五六日]|[今明后]天|\d+[日号点]|时间.{0,8}待/.test(
      text,
    );
  const follow =
    next && timing
      ? ""
      : internal
        ? "收到回复后，我会整理结果，再核对对外答复时间。"
        : "收到您的回复后，我会先核实可行性，再与您确认具体时间。";
  return (
    greeting + text.trim().replace(/([^。！？!?])$/, "$1。") + ask + follow
  );
}
