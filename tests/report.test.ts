import test from "node:test";
import assert from "node:assert/strict";
import {
  splitEvidence,
  sceneIds,
  standardSources as sources,
} from "../lib/evidence";
import { scenes } from "../data/scenes";
import { mockReport } from "../lib/mock";
import { analyze } from "../lib/model";
import { validateReport } from "../lib/validator";
import { requestSchema } from "../lib/schema";

for (const scene of sceneIds)
  test(scene + " 输入与 Mock 五部分可回查", () => {
    const data =
      scene === "X"
        ? { ...scenes.X, 项目卡: "项目：鱼塘", 随记: "请给我一份计划" }
        : scenes[scene];
    if (scene !== "X") {
      assert.ok(data.录音.length > 2000);
      for (const key of sources) assert.ok(data[key].trim());
    }
    const ev = splitEvidence(scene, data);
    assert.equal(new Set(ev.map((e) => e.id)).size, ev.length);
    const { report, removed } = mockReport(ev);
    assert.equal(removed, 1);
    assert.equal(Object.keys(report).length, 5);
    for (const section of Object.values(report)) {
      assert.ok(section.length);
      for (const row of section)
        for (const ref of row.refs)
          assert.ok(
            ev.some((e) => e.id === ref && data[e.source]?.includes(e.text)),
          );
    }
  });
const ev = splitEvidence("B", scenes.B);
const { report } = mockReport(ev);
test("重复时间码保留片段，微信文件保留空列", () => {
  assert.deepEqual(
    ev.filter((e) => e.text.startsWith("[00:00]")).map((e) => e.context),
    ["片段 1", "片段 2"],
  );
  assert.ok(
    ev.some(
      (e) =>
        e.text.startsWith("13:46") && e.text.endsWith("P07" + "\t".repeat(5)),
    ),
  );
});
test("跨项目、未知、重复和缺失引用", () => {
  const id = ev[0].id;
  const result = validateReport(
    {
      ...report,
      needs: [
        { text: "甲" },
        { text: "乙", refs: ["A-录音-01"] },
        { text: "丙", refs: ["B-录音-999"] },
        { text: "丁", refs: [id, id, "bad"] },
      ],
    },
    ev,
  );
  assert.equal(result.removed, 3);
  assert.deepEqual(result.report.needs, [{ text: "丁", refs: [id] }]);
});
test("JSON 异常后第二次恢复", async () => {
  const calls: boolean[] = [];
  const result = await analyze(ev, async (_, retry) => {
    calls.push(retry);
    return retry ? JSON.stringify(report) : "{";
  });
  assert.deepEqual(result.report, report);
  assert.deepEqual(calls, [false, true]);
});
test("枚举无效只重试两次，拒绝返回结果", async () => {
  let count = 0;
  await assert.rejects(
    analyze(ev, async () => {
      count++;
      return JSON.stringify({
        ...report,
        facts: [{ text: "x", type: "猜测" }],
      });
    }),
    /已自动重试两次/,
  );
  assert.equal(count, 3);
});
test("拒绝空输入或超长输入", () => {
  for (const text of ["  ", "文".repeat(40001)])
    assert.equal(
      requestSchema.safeParse({
        scene: "X",
        materials: { ...scenes.X, 随记: text },
      }).success,
      false,
    );
});

test("缺少密钥时状态接口只返回布尔值，POST 明确拒绝", async () => {
  const { GET, POST } = await import("../app/api/report/route");
  const previous = process.env.LLM_API_KEY;
  try {
    delete process.env.LLM_API_KEY;
    assert.deepEqual(await GET().json(), {
      configured: false,
      requiresCode: Boolean(process.env.REPORT_ACCESS_CODE?.trim()),
    });
    const response = await POST(
      new Request("http://localhost/api/report", { method: "POST" }),
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "未配置 API Key" });
  } finally {
    if (previous !== undefined) process.env.LLM_API_KEY = previous;
  }
});

test("编辑输入后按新材料生成，不能残留旧证据", () => {
  const data = { ...scenes.X, 随记: "客户希望看原片" };
  const before = mockReport(splitEvidence("X", data));
  const after = mockReport(
    splitEvidence("X", { ...data, 随记: "客户希望看报价" }),
  );
  assert.match(before.report.needs[0].text, /原片/);
  assert.match(after.report.needs[0].text, /报价/);
  assert.doesNotMatch(JSON.stringify(after), /原片/);
});
