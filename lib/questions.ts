import type { Report } from "./schema";

type Question = Report["questions"][number];
const themes = [
  [
    /报价|价格|含税|税费|单价|总价|费用|差旅|估价/,
    /预算|经费/,
    /采购|付款|合同/,
    /范围|数量|配置/,
  ],
  [/排期|进场|档期|工期|日程/, /演示|借测/, /时间|期限|日期/],
  [/承诺|交付|验收|保证/, /能力|效果|验证|可行性/, /收件|发送|渠道|接收人/],
];
function classify(text: string) {
  for (const [rank, patterns] of themes.entries()) {
    const topic = patterns.findIndex((r) => r.test(text));
    if (topic !== -1) return { rank, topic: rank + "-" + topic };
  }
  return { rank: themes.length, topic: "" };
}
export function organizeQuestions(items: Question[]) {
  const rows: { item: Question; rank: number; topic: string }[] = [];
  for (const item of items) {
    if ("reason" in item) {
      rows.push({ item, rank: 99, topic: "" });
      continue;
    }
    const key = item.text
      .replace(/[，。；：、“”！？?\s]/g, "")
      .replace(
        /未确认|待确认|需确认|尚未明确|需核实|指代|含义|所指|不明|具体|需先向提出者核实|尚不明确|是什么/g,
        "",
      );
    if (
      /^(?:原文)?(?:这|那|它|他|她|此|其|该|上述|前述|对方)(?:个|些|件事|一项|事项|部分|内容|人|方|问题|项)?$/.test(
        key,
      ) ||
      /^(?:原文)?[“”‘’「」"']?\d+(?:\.\d+)?[“”‘’「」"']?(?:需向提出者核实)?$/.test(
        key,
      ) ||
      !key
    )
      continue;
    const { rank, topic } = classify(item.text);
    const existing = rows.find(
      (row) =>
        row.rank !== 99 &&
        (row.item.text === item.text ||
          (topic &&
            topic === row.topic &&
            row.item.refs.some((id) => item.refs.includes(id)))),
    );
    if (!existing) {
      rows.push({ item: { ...item }, rank, topic });
      continue;
    }
    existing.item.refs = [...new Set([...existing.item.refs, ...item.refs])];
    if (!existing.item.text.includes(item.text))
      existing.item.text =
        existing.item.text.replace(/[。；]$/, "") + "；" + item.text;
  }
  return rows.sort((a, b) => a.rank - b.rank).map((row) => row.item);
}
