import { test } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/assistant/route";
import { POST as generate } from "../app/api/report/route";
import { scenes } from "../data/scenes";

const context = {
  scene: "X",
  materials: { ...scenes.X, 随记: "客户希望查看样片。\n预算还没批。" },
};
const claim = { text: "查看样片", refs: ["X-随记-01"] };
const report = {
  needs: [claim],
  facts: [],
  questions: [],
  audit: [],
  actions: [
    {
      ...claim,
      target: "客户",
      channel: "需先确认",
      time: "需先确认",
      constraints: "先核实",
    },
  ],
};
const question = { question: "最关心什么？", history: [] };
const citation = { id: claim.refs[0], quote: "希望查看样片" };
function send(task: unknown, token = "demo", mock = false) {
  return POST(
    new Request("http://localhost/api/assistant", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({ context, report, task, mock }),
    }),
  );
}

test("对话与草稿沿用报告访问码，并核对证据和动作", async (t) => {
  const previous = process.env;
  process.env = {
    ...previous,
    REPORT_ACCESS_CODE: "demo",
    LLM_API_KEY: "test",
    LLM_MODEL: "test-model",
  };
  t.after(() => {
    process.env = previous;
  });
  let output: unknown = { text: "客户希望查看样片。", citations: [citation] };
  const calls: RequestInit[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      calls.push(init);
      return Response.json({
        choices: [{ message: { content: JSON.stringify(output) } }],
      });
    },
  );
  for (const task of [question, { action: 0 }]) {
    for (const mock of [true, false]) {
      assert.equal((await send(task, "", mock)).status, 403);
      assert.equal((await send(task, "wrong", mock)).status, 403);
    }
  }
  assert.equal((await send({ action: 1 })).status, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await send(question)).json(), {
    text: "客户希望查看样片。",
    refs: claim.refs,
  });
  const body = JSON.parse(String(calls[0].body));
  assert.equal(body.model, "test-model");
  const payload = JSON.parse(body.messages[1].content);
  assert.deepEqual(payload.report, report);
  assert.equal(payload.evidence.length, 2);
  for (output of [
    { text: "未知", citations: [] },
    { text: "错误归属", citations: [{ ...citation, id: "A-随记-01" }] },
    { text: "伪造", citations: [{ ...citation, quote: "已成交" }] },
    {
      text: "预算在走审批",
      citations: [{ id: "X-随记-02", quote: "预算还没批" }],
    },
    { text: "报价100万元", citations: [citation] },
  ]) {
    const answer = await (await send(question)).json();
    assert.match(answer.text, /未确认/);
    assert.ok(answer.unconfirmed);
    assert.ok(answer.refs.every((id: string) => id.startsWith("X-随记-")));
  }
  output = { text: "保证交付。", citations: [citation] };
  assert.equal((await send({ action: 0 })).status, 422);
  output = { text: "您好，想确认您需要哪类样片？", citations: [citation] };
  assert.equal((await send({ action: 0 })).status, 200);
  assert.deepEqual(
    JSON.parse(JSON.parse(String(calls.at(-1)?.body)).messages[1].content)
      .action,
    report.actions[0],
  );
  output = { ...report, actions: [] };
  const stream = await generate(
    new Request("http://localhost/api/report", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/x-ndjson",
        authorization: "Bearer demo",
      },
      body: JSON.stringify(context),
    }),
  );
  const events = (await stream.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(events.slice(0, 3), [{ step: 1 }, { step: 2 }, { step: 3 }]);
  assert.deepEqual(events[3].result.report.needs, [claim]);
});

for (const [question, pattern] of [
  ["客户最在意什么？", /查看样片/],
  ["下一步先干哪件", /建议先做.*查看样片/],
  ["哪些话不能跟客户说？", /不要.*承诺/],
] as const) {
  test(
    "推荐问题必答，直接引用报告且不依赖二次模型输出：" + question,
    async (t) => {
      const prev = process.env;
      process.env = {
        ...prev,
        REPORT_ACCESS_CODE: "demo",
        LLM_API_KEY: "test",
      };
      t.after(() => {
        process.env = prev;
      });
      const upstream = t.mock.method(globalThis, "fetch", async () => {
        throw Error("不应调用上游");
      });
      const response = await send({ question, history: [] });
      const data = await response.json();
      assert.equal(response.status, 200);
      assert.match(data.text, pattern);
      assert.deepEqual(data.refs, claim.refs);
      assert.ok(!data.unconfirmed);
      assert.equal(upstream.mock.callCount(), 0);
    },
  );
}
test("草稿补齐问候、核实问题和收到回复后的安排，区分内部动作", async () => {
  const { finishDraft, internalAction } = await import("../lib/followup");
  const draft = finishDraft("想核对一下样片格式。", false);
  assert.match(draft, /您好.*？.*收到您的回复后.*我会/);
  assert.ok(internalAction({ ...report.actions[0], target: "研发同事" }));
  assert.ok(!internalAction(report.actions[0]));
  assert.doesNotMatch(draft, /明天|周五|保证/);
});
test("第三问逐项输出技术、排期、报价限制及各自引用", async () => {
  const { recommendedAnswer } = await import("../lib/followup");
  const questions = ["接口能力待核实", "借测排期未定", "报价是否含税"].map(
    (text, i) => ({ text, refs: ["X-录音-" + i] }),
  );
  const result = recommendedAnswer(
    "哪些话不能跟客户说？",
    { ...report, questions },
    new Set(questions.flatMap((q) => q.refs)),
  );
  assert.deepEqual(
    result?.points?.map((p) => p.refs),
    questions.map((q) => q.refs),
  );
  for (const q of questions) assert.ok(result?.text.includes(q.text));
});
test("空草稿自动重试，连续无正文返回明确错误", async (t) => {
  const prev = process.env;
  process.env = { ...prev, REPORT_ACCESS_CODE: "demo", LLM_API_KEY: "test" };
  t.after(() => {
    process.env = prev;
  });
  const model = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [{ message: { content: '{"text":"","citations":[]}' } }],
    }),
  );
  const r = await send({ action: 0 });
  assert.equal(model.mock.callCount(), 2);
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /正文.*重试/);
});
