import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { GET, POST } from "../app/api/report/route";
import { scenes } from "../data/scenes";
import { splitEvidence } from "../lib/evidence";

test("模型路径按原文发出 JSON 请求，格式重试后清除串号，响应不泄露凭证", async (t) => {
  const previous = process.env;
  const marker = randomUUID();
  process.env = {
    ...previous,
    LLM_API_KEY: marker,
    LLM_BASE_URL: "https://example.invalid/v4/",
    LLM_MODEL: "test-model",
  };
  t.after(() => {
    process.env = previous;
  });
  const materials = { ...scenes.X, 随记: "客户要求提供照片" };
  const evidence = splitEvidence("X", materials);
  const good = { text: "客户要求提供照片", refs: [evidence[0].id] };
  const modelReport = {
    needs: [good, { text: "错误归属", refs: ["C-录音-02"] }],
    facts: [],
    audit: [],
    questions: [],
    actions: [],
  };
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls++;
    assert.equal(url, "https://example.invalid/v4/chat/completions");
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer " + marker,
    );
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, "test-model");
    assert.equal(body.response_format.type, "json_object");
    assert.match(body.messages[0].content, /不能自主巡航/);
    assert.deepEqual(JSON.parse(body.messages[1].content), evidence);
    return Response.json({
      choices: [
        {
          message: {
            content: calls === 1 ? "{}" : JSON.stringify(modelReport),
          },
        },
      ],
    });
  });
  assert.deepEqual(await GET().json(), { configured: true });
  const response = await POST(
    new Request("http://localhost/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scene: "X", materials }),
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(await response.json(), {
    report: { ...modelReport, needs: [good] },
    removed: 1,
    warnings: [],
  });
});
