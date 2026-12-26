import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReportView from "../app/report";
import { splitEvidence } from "../lib/evidence";
import { validateReport } from "../lib/validator";
import { mockReport } from "../lib/mock";
import { scenes } from "../data/scenes";

const evidence = splitEvidence("X", {
  ...scenes.X,
  随记: "收件人是吴工。请发个人微信。\n另一家客户问样品。\n王经理在其他项目。",
});
test("固定五节展示，串扰理由和存疑数量就地显示", () => {
  const result = validateReport(
    {
      needs: [],
      facts: [],
      audit: [],
      questions: [
        {
          type: "疑似串扰",
          reason: "客户不同",
          text: "样品咨询",
          refs: ["X-随记-02"],
        },
      ],
      actions: [
        {
          text: "发送清单",
          time: "周六",
          target: "王经理",
          channel: "个人微信",
          constraints: "不要发群",
          refs: ["X-随记-01"],
        },
      ],
    },
    evidence,
  );
  const html = renderToStaticMarkup(
    createElement(ReportView, { result, evidence, mock: false }),
  );
  assert.equal(html.match(/<section>/g)?.length, 5);
  assert.match(
    html,
    /客户真正要什么.*事实清单.*项目卡对账.*未确认事项清单.*疑似串扰.*客户不同.*下一步动作/s,
  );
  assert.match(html, /引用存疑 1 条/);
  assert.match(html, /未匹配 周六、王经理/);
  assert.match(html, /个人微信.*不要发群/);
  assert.match(html, /<summary>X-随记-01<\/summary><blockquote>收件人是吴工。/);
});
test("Mock 的标识和测试项提示保持原样", () => {
  const result = mockReport(evidence);
  const html = renderToStaticMarkup(
    createElement(ReportView, { result, evidence, mock: true }),
  );
  assert.match(
    html,
    /Mock 演示 · 仅摘录原文展示结构，未调用模型。已剔除 1 条无有效引用的结论（含 1 条测试项）/,
  );
  assert.doesNotMatch(html, /渠道　需先确认/);
});

test("仅 Mock 隐藏对账存疑标签，保留条目与证据", () => {
  const evidence = splitEvidence("A", scenes.A);
  const result = mockReport(evidence);
  const render = (mock: boolean) =>
    renderToStaticMarkup(createElement(ReportView, { result, evidence, mock }));
  assert.doesNotMatch(render(true), /data-kind="存疑"/);
  assert.match(render(false), /data-kind="存疑"/);
  assert.ok(render(true).includes(result.report.audit[0].refs[0]));
});

test("工作台初始状态保留四个引导入口，提供生成跳转且不显示过期徽标", async () => {
  const { default: Home } = await import("../app/page");
  const html = renderToStaticMarkup(createElement(Home));
  const nav = html.match(/<nav[^>]*>(.*?)<\/nav>/s)?.[1] ?? "";
  assert.equal(nav.match(/data-locked="true"/g)?.length, 4);
  assert.match(nav, /报告.*追问助手.*承诺体检.*信息缺口.*增量更新/s);
  assert.match(
    html,
    /材料已就绪，生成报告后可查看分析结论和证据。<\/p>.*前往生成报告/s,
  );
  assert.doesNotMatch(html, /class="gapBadge"/);
});
