import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReportView from "../app/report";
import { splitEvidence } from "../lib/evidence";
import { validateReport } from "../lib/validator";
import { analyze } from "../lib/model";
import { applyReview } from "../lib/review";
import { checklist, isolateNumbers, completeCoverage } from "../lib/checklist";
import { systemPrompt } from "../lib/prompt";
const evidence = splitEvidence("X", {
  项目卡: "需求：远程操作、自动定位",
  录音: "客户：先核实 67 那个。\n客户：仅看北侧，不用到场，别发群。\n客户：只拍两处。",
  微信: "同事：另一客户要合同。\n财务：另一客户发票已到。\n明天下午发我个人微信。",
  随记: "",
});
const [card, unknown, limit, scope, other, invoice, deadline] = evidence.map(
  (e) => e.id,
);
const empty = { needs: [], facts: [], audit: [], questions: [], actions: [] };
const noise = {
  type: "疑似串扰",
  text: "其他客户",
  reason: "客户不同",
  refs: [other, invoice],
};
const action = {
  text: "核对材料",
  target: "同事",
  channel: "需先确认",
  time: "需先确认",
  constraints: "需先确认",
  refs: [other],
};
test("仅引用串扰的动作硬剔除，去重、无效引用、行内编号不能绕过，界面单独计数", () => {
  const result = validateReport(
    {
      ...empty,
      questions: [noise],
      actions: [
        action,
        {
          ...action,
          text: "处理（" + invoice + "）",
          refs: [other, other, "X-微信-99"],
        },
        { ...action, refs: [] },
      ],
    },
    evidence,
  );
  assert.equal(result.removed, 3);
  assert.equal(result.removedInterference, 2);
  assert.deepEqual(result.report.actions, []);
  assert.match(
    renderToStaticMarkup(
      createElement(ReportView, { result, evidence, mock: false }),
    ),
    /2 条动作仅引用疑似串扰/,
  );
});
test("混合引用保留，复核不能移除最后一条本项目证据", () => {
  const draft = validateReport(
    {
      ...empty,
      questions: [noise],
      actions: [action, { ...action, refs: [other, limit] }],
    },
    evidence,
  );
  assert.equal(draft.report.actions.length, 1);
  assert.equal(draft.removedInterference, 1);
  const after = applyReview(draft, evidence, {
    changes: [{ id: 0, text: "改发其他项目", refs: [other] }],
  });
  assert.deepEqual(after, draft);
});
test("五节及动作限制中的裸数猜测只保留中性核实问题", async () => {
  const refs = [unknown];
  const raw = {
    needs: [{ text: "看67号", refs }],
    facts: [{ type: "未确认", text: "是否为67万元", refs }],
    audit: [{ text: "可能是67米", status: "存疑", field: "尺寸", refs }],
    questions: [{ text: "是否为第67个点？", refs }],
    actions: [{ ...action, refs, constraints: "可能是67厘米" }],
  };
  const result = await analyze(
    evidence.filter((e) => e.id === unknown),
    async (_, __, ___, items) => JSON.stringify(items ? { changes: [] } : raw),
  );
  assert.deepEqual(result.report, {
    ...empty,
    questions: [{ text: "原文“67”指代未确认，需先向提出者核实。", refs }],
  });
});
test("有单位的独立引文保留，未解释的数字不污染同条其他句子", () => {
  const rows = splitEvidence("X", {
    项目卡: "",
    录音: "先核实 45。\n已测量45米。",
    随记: "",
    微信: "",
  });
  const result = isolateNumbers(
    {
      ...empty,
      needs: [
        { text: "保留近景。猜测45号。", refs: [rows[0].id] },
        { text: "已测量45米。", refs: rows.map((e) => e.id) },
      ],
    },
    rows,
  );
  assert.deepEqual(
    result.needs.map((e) => e.text),
    ["保留近景。", "已测量45米。"],
  );
});
test("自检分列否定、渠道时间、需求、卡片和未定数字", () => {
  const list = checklist(evidence);
  assert.ok(list.否定项独立清单.includes(limit));
  assert.ok(list.时间与渠道.includes(deadline));
  assert.ok(list.逐项核对需求.includes(limit));
  assert.deepEqual(list.项目卡逐项对账, [card]);
  assert.deepEqual(list.无单位指代待确认, [{ id: unknown, value: "67" }]);
  assert.ok(scope);
});
test("能力沉默、取消、代理请求和未落实手续有独立约束", () => {
  for (const phrase of [
    "客户未确认",
    "已取消",
    "审批、排期",
    "代理索要估价",
    "对方要求",
    "我方承诺",
    "否定项清单",
  ])
    assert.ok(systemPrompt.includes(phrase));
});
test("已取消、未重申与再次确认三种能力分项对账，保留独立新需求", () => {
  const rows = splitEvidence("X", {
    项目卡: "需求：自动定位、远程复位、语音播报",
    录音: "客户：自动定位不要求了，只要语音播报。",
    随记: "",
    微信: "",
  });
  const draft = {
    ...empty,
    needs: [
      {
        text: "要求自动定位。远程复位。语音播报。",
        refs: rows.map((e) => e.id),
      },
    ],
  };
  const r = completeCoverage(draft, rows);
  assert.deepEqual(
    r.audit.map((a) => a.status),
    ["需更新", "存疑"],
  );
  assert.match(r.audit[0].text, /已取消/);
  assert.match(r.audit[1].text, /客户未确认/);
  assert.equal(r.needs[0].text, "语音播报。");
  assert.equal(r.questions.length, 1);
  assert.deepEqual(completeCoverage(r, rows), r);
});
test("遗漏的禁用渠道和无需到场按原句补入，不复述跨项目消息", () => {
  const rows = splitEvidence("X", {
    项目卡: "",
    录音: "客户：不要回这个电话。\n客户：周五不用专门过来。",
    随记: "",
    微信: "另一项目：别发邮件。",
  });
  const r = completeCoverage(
    {
      ...empty,
      questions: [{ ...noise, type: "疑似串扰", refs: [rows[2].id] }],
    },
    rows,
  );
  assert.equal(r.facts.length, 2);
  assert.ok(r.facts[0].text.includes("不要回这个电话"));
  assert.ok(r.facts[1].text.includes("周五不用专门过来"));
});
