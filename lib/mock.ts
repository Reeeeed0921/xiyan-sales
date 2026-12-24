import type { Evidence } from "./evidence";
import { validateReport } from "./validator";

// Illustrate the layout using excerpts only. Never infer a customer decision.
export function mockReport(evidence: Evidence[]) {
  const card = evidence.filter((e) => e.source === "项目卡");
  const notes = evidence.filter((e) => e.source !== "项目卡");
  const pool = notes.length ? notes : card;
  const focus =
    pool.find((e) => /我要|我得|先要|我拿去|需要|希望/.test(e.text)) ?? pool[0];
  if (!focus) throw new Error("请先填写材料。");
  const issue =
    pool.find(
      (e) => e.source === "随记" && /[？?]|不确定|待确认/.test(e.text),
    ) ??
    pool.find((e) => /[？?]|不确定|待确认/.test(e.text)) ??
    focus;
  const follow =
    pool.find(
      (e) => e.source === "微信" && /直接发我|给我|照这个/.test(e.text),
    ) ??
    [...pool].reverse().find((e) => /发我|给我|给您|发您|请/.test(e.text)) ??
    focus;
  const quote = (e: Evidence) =>
    "「" + e.text.slice(0, 85) + (e.text.length > 85 ? "…" : "") + "」";
  return validateReport(
    {
      needs: [
        { text: "待核实的需求片段 " + quote(focus), refs: [focus.id] },
        { text: "无引用测试项", refs: [] },
      ],
      facts: [...new Set([focus, issue, follow])].map((e) => ({
        type: "未确认",
        text: quote(e),
        refs: [e.id],
      })),
      audit: card
        .filter((e) => !/^(沧汀销售系统|最后保存|跟进记录)/.test(e.text))
        .slice(0, 6)
        .map((e) => {
          const [label, ...rest] = e.text.split(/[　：:]/);
          return {
            field: rest.length ? label : "卡片记录",
            status: "存疑",
            text: quote(e) + " 需先确认当前是否有效。",
            refs: [e.id],
          };
        }),
      questions: [
        {
          text: "需先确认这条记录是否已有答复 " + quote(issue),
          refs: [issue.id],
        },
      ],
      actions: [
        {
          text: "向相关方核对原文中的跟进要求 " + quote(follow),
          target: "需先确认",
          time: "需先确认",
          channel: "需先确认",
          constraints: "需先确认",
          refs: [follow.id],
        },
      ],
    },
    evidence,
  );
}
