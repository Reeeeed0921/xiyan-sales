import test from "node:test";
import assert from "node:assert/strict";
import { appendCard, type Card } from "../app/timeline";
import type { Update } from "../app/agent";

const delta: Update = {
  materials: { 微信: "记录", 录音: "", 随记: "", 项目卡: "" },
  source: "微信",
  added: ["X-微信-01"],
  changes: [],
  result: {
    report: { needs: [], facts: [], audit: [], actions: [], questions: [] },
    warnings: [],
    removed: 0,
  },
};
test("追加更新保持问答、收件人、体检、信息缺口的原顺序", () => {
  const answer = { text: "原文", refs: ["X-随记-01"] };
  const cards: Card[] = [
    { kind: "chat", question: "问题", answer, id: 1 },
    { kind: "draft", internal: false, target: "客户", answer, id: 2 },
    { kind: "check", id: 3 },
    { kind: "checked", checks: [], id: 4 },
    { kind: "gaps", id: 5 },
    { kind: "update", id: 6 },
  ];
  const next = appendCard(cards, { kind: "diff", update: delta, id: 7 });
  assert.deepEqual(next.slice(0, 6), cards);
  assert.equal(next.at(-1)?.kind, "diff");
  assert.equal(appendCard(next, { id: 8, kind: "check" }), next);
});
test("连续增量保留先前差异和当时缺口", () => {
  const gaps = {
    customer: [],
    internal: [],
    difference: { removed: ["已核实"], added: [] },
  };
  const first: Card = { kind: "diff", update: delta, id: 1 };
  const next = appendCard(
    [first],
    { kind: "diff", update: delta, id: 2 },
    gaps,
  );
  assert.deepEqual(next[0], { ...first, gaps });
  assert.equal(next.length, 2);
});
