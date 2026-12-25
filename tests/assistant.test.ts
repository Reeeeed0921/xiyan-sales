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
      channel: "微信",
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
