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
    REPORT_ACCESS_CODE: "",
    LLM_API_KEY: marker,
    LLM_BASE_URL: "https://example.invalid/v4/",
    LLM_MODEL: "glm-5.3-flash",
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
    assert.equal(body.model, "glm-5.3-flash");
    assert.ok(!("thinking" in body));
    assert.equal(body.reasoning_effort, "low");
    assert.equal(body.response_format.type, "json_object");
    assert.match(body.messages[0].content, /不能自主巡航/);
    assert.equal(body.temperature, 0.2);
    assert.deepEqual(
      JSON.parse(body.messages[1].content),
      evidence.map(({ id, source, context, clean }) => ({
        id,
        source,
        context,
        text: clean,
      })),
    );
    if (calls === 2) {
      assert.equal(body.messages[2].content, "{}");
      assert.match(body.messages[3].content, /needs/);
    }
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
  assert.deepEqual(await GET().json(), {
    configured: true,
    requiresCode: false,
  });
  const response = await POST(
    new Request("http://localhost/api/report", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ scene: "X", materials }),
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(await response.json(), {
    report: { ...modelReport, needs: [good] },
    attempts: 2,
    removed: 1,
    warnings: [],
  });
});

test("上游错误仅返回状态和脱敏后的 code、message，日志同样脱敏", async (t) => {
  const previous = process.env;
  const marker = randomUUID();
  process.env = {
    ...previous,
    REPORT_ACCESS_CODE: "test-code",
    LLM_API_KEY: marker,
  };
  t.after(() => {
    process.env = previous;
  });
  const logs: unknown[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => logs.push(args));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      {
        error: {
          code: "1234",
          message: "参数不支持 " + marker,
          other: "private",
        },
      },
      { status: 400 },
    ),
  );
  const res = await POST(
    new Request("http://localhost/api/report", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-code",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        scene: "X",
        materials: { ...scenes.X, 随记: "测试" },
      }),
    }),
  );
  const data = await res.json();
  assert.equal(res.status, 502);
  assert.equal(logs.length, 1);
  assert.ok(!JSON.stringify([logs, data]).includes(marker));
  assert.deepEqual(data.upstream, {
    status: 400,
    code: "1234",
    message: "参数不支持 [REDACTED]",
  });
  assert.deepEqual(logs[0], ["模型请求失败", data.upstream]);
});

test("设置访问码后，缺码和错码均在调用模型前拒绝", async (t) => {
  const previous = process.env;
  process.env = {
    ...previous,
    LLM_API_KEY: randomUUID(),
    REPORT_ACCESS_CODE: "",
  };
  t.after(() => {
    process.env = previous;
  });
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    Response.json({}),
  );
  const send = (authorization = "") =>
    POST(
      new Request("http://localhost/api/report", {
        method: "POST",
        headers: { authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ scene: "A", materials: scenes.A }),
      }),
    );
  assert.deepEqual(await GET().json(), {
    configured: true,
    requiresCode: false,
  });
  process.env.REPORT_ACCESS_CODE = "test-code";
  assert.deepEqual(await GET().json(), {
    configured: true,
    requiresCode: true,
  });
  assert.equal((await send()).status, 403);
  assert.equal((await send("Bearer test-fake")).status, 403);
  assert.equal(upstream.mock.callCount(), 0);
});
