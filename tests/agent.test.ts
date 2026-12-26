import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/api/agent/route";
import { splitEvidence, type Scene } from "../lib/evidence";
import { appendMaterial, applyIncrement } from "../lib/increment";
import { type Report } from "../lib/schema";

const context = {
  scene: "X" as Scene,
  materials: {
    项目卡: "范围：南岸、北岸",
    录音: "",
    随记: "猜测客户想周一开工",
    微信: "12:00 客户：我需要看原片。\n12:10 销售：周一仅答复排期。",
  },
};
const original = splitEvidence(context.scene, context.materials);
const report: Report = {
  needs: [{ text: "查看原片", refs: ["X-微信-01"] }],
  facts: [
    { text: "猜测客户想周一开工", type: "销售推测", refs: ["X-随记-01"] },
  ],
  audit: [
    {
      text: "南岸、北岸",
      field: "范围",
      status: "存疑",
      refs: ["X-项目卡-01"],
    },
  ],
  questions: [{ text: "范围需确认", refs: ["X-项目卡-01"] }],
  actions: [
    {
      text: "答复排期",
      time: "周一",
      target: "客户",
      channel: "未确认",
      constraints: "不承诺开工",
      refs: ["X-微信-02"],
    },
  ],
};
const check = { kind: "check", text: "S2可以自主巡航。周一进场！" };
const update = {
  kind: "update",
  source: "微信",
  text: "客户：只看南岸，取消北岸",
};
const gaps = { kind: "gaps" };
const delta = appendMaterial(context, "微信", update.text, original)!;
const refs = ["X-微信-03"];
const patch = {
  unchangedAudit: [],
  changes: [
    {
      section: "facts",
      op: "新增",
      refs,
      item: { type: "客户原话", text: "只看南岸，取消北岸" },
    },
    {
      section: "audit",
      id: "audit:0",
      op: "修改",
      refs,
      item: { text: "原南岸、北岸，现在只看南岸，取消北岸", status: "需更新" },
    },
    { section: "questions", id: "questions:0", op: "推翻", refs, item: null },
  ],
};
function run(task: unknown, code = "demo") {
  return POST(
    new Request("http://localhost/api/agent", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + code,
      },
      body: JSON.stringify({ context, report, task }),
    }),
  );
}
function stub(t: TestContext, output: unknown) {
  const previous = process.env;
  process.env = {
    ...previous,
    LLM_API_KEY: "unit-key",
    LLM_MODEL: "shared-model",
    REPORT_ACCESS_CODE: "demo",
  };
  t.after(() => {
    process.env = previous;
  });
  return t.mock.method(
    globalThis,
    "fetch",
    async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      assert.equal(body.model, "shared-model");
      assert.match(body.messages[0].content, /不能自主巡航/);
      return Response.json({
        choices: [{ message: { content: JSON.stringify(output) } }],
      });
    },
  );
}
test("三个入口拒绝缺码及错码，不消耗模型", async (t) => {
  const model = stub(t, {});
  for (const task of [check, gaps, update])
    for (const code of ["", "bad"])
      assert.equal((await run(task, code)).status, 403);
  assert.equal(model.mock.callCount(), 0);
});
test("逐句保留原话，拦截自主巡航误放行，允许一处多类风险", async (t) => {
  const risks = ["推测写成事实", "中间承诺升级", "承诺未确认事项"].map(
    (type) => ({
      type,
      reason: "仅答复排期",
      refs: ["X-微信-02"],
      revision: "周一答复排期。",
    }),
  );
  stub(t, {
    checks: [
      { number: 2, risks },
      { number: 1, risks: [] },
    ],
  });
  const { checks } = await (await run(check)).json();
  assert.equal(checks[0].original, "S2可以自主巡航。");
  assert.equal(checks[0].risks[0].type, "超能力承诺");
  assert.deepEqual(checks[0].risks[0].refs, ["S2-能力边界"]);
  assert.equal(checks[1].original, "周一进场！");
  assert.deepEqual(checks[1].risks, risks);
});
test("无风险话术正常通过，保留引用", async (t) => {
  stub(t, { checks: [{ number: 1, risks: [], refs: ["X-微信-02"] }] });
  const { checks } = await (
    await run({ ...check, text: "周一仅答复排期。" })
  ).json();
  assert.deepEqual(checks, [
    { original: "周一仅答复排期。", risks: [], refs: ["X-微信-02"] },
  ]);
});
test("漏检不得返回可发送，校验失败重试一次", async (t) => {
  const model = stub(t, { checks: [{ number: 1, risks: [] }] });
  assert.equal((await run(check)).status, 502);
  assert.equal(model.mock.callCount(), 2);
});
test("缺口清单保留对象、原因、问法和两组依据", async (t) => {
  const data = {
    customer: [
      {
        who: "客户",
        why: "范围未确认",
        ask: "需要看哪些区域？",
        refs: ["X-项目卡-01"],
      },
    ],
    internal: [
      {
        who: "工程",
        why: "排期待核实",
        ask: "可安排的时间是？",
        refs: ["X-微信-02"],
      },
    ],
  };
  stub(t, data);
  assert.deepEqual(await (await run(gaps)).json(), data);
});
test("跨场景引用不能进入缺口清单", async (t) => {
  stub(t, {
    customer: [
      { who: "客户", why: "范围未知", ask: "范围？", refs: ["A-项目卡-01"] },
    ],
    internal: [],
  });
  assert.equal((await run(gaps)).status, 502);
});
test("追加无时间戳微信不改变既有原文与编号，连续追加保持唯一", () => {
  assert.deepEqual(delta.evidence.slice(0, original.length), original);
  assert.deepEqual(delta.added, refs);
  const again = appendMaterial(
    { ...context, materials: delta.materials },
    "微信",
    "12:40 客户：收到",
    delta.evidence,
  )!;
  assert.deepEqual(again.added, ["X-微信-04"]);
  assert.deepEqual(again.evidence.slice(0, -1), delta.evidence);
});
test("增量更新原子合并，引用新旧证据，未影响字段逐字保留", async (t) => {
  stub(t, patch);
  const data = await (await run(update)).json();
  const next = data.result.report;
  assert.deepEqual(
    data.changes.map((c: { op: string }) => c.op),
    ["新增", "修改", "推翻"],
  );
  assert.deepEqual(next.audit[0].refs, ["X-微信-03", "X-项目卡-01"]);
  assert.equal(next.audit[0].status, "需更新");
  assert.equal(next.questions.length, 0);
  assert.deepEqual(next.actions, report.actions);
  assert.deepEqual(next.needs, report.needs);
  assert.deepEqual(next.facts[0], report.facts[0]);
  assert.equal(next.facts.length, 2);
});
test("拒绝遗漏对账、旧证据冒充新增、重复修改及越界删除，原报告不变", () => {
  const before = structuredClone(report);
  const apply = (changes: unknown[]) =>
    applyIncrement({ ...patch, changes }, report, delta.evidence, delta.added);
  assert.throws(() => apply([]));
  assert.throws(() =>
    apply([...patch.changes, { ...patch.changes[0], refs: ["X-微信-01"] }]),
  );
  assert.throws(() => apply([...patch.changes, patch.changes[1]]));
  assert.throws(() =>
    apply([...patch.changes, { ...patch.changes[2], id: "questions:5" }]),
  );
  assert.deepEqual(report, before);
});
test("无关材料允许零变更，拒绝超限材料及空噪声", () => {
  const data = applyIncrement(
    { changes: [], unchangedAudit: ["audit:0"] },
    report,
    delta.evidence,
    delta.added,
  );
  assert.deepEqual(data.result.report, report);
  assert.equal(appendMaterial(context, "微信", "以下为新消息", original), null);
  assert.equal(
    appendMaterial(context, "随记", "文".repeat(40000), original),
    null,
  );
});
test("明确推翻旧值应显示推翻，同时保留新旧项目卡引用", () => {
  const revised = {
    ...patch.changes[1],
    item: { status: "需更新", text: "原值被推翻，只看南岸" },
  };
  const data = applyIncrement(
    { ...patch, changes: [revised] },
    report,
    delta.evidence,
    delta.added,
  );
  assert.equal(data.changes[0].op, "推翻");
  assert.deepEqual(data.result.report.audit[0].refs, [
    "X-微信-03",
    "X-项目卡-01",
  ]);
});
test("校验拒绝夹带未声明的编号及无依据的金额", () => {
  for (const text of ["参照 A-微信-01", "已报价998万元"]) {
    const fake = { ...patch.changes[0], item: { type: "沟通记录", text } };
    assert.throws(() =>
      applyIncrement(
        { ...patch, changes: [...patch.changes, fake] },
        report,
        delta.evidence,
        delta.added,
      ),
    );
  }
});
test("体检拒绝无句子内容、超量输入，避免误报可发送", async (t) => {
  const model = stub(t, {});
  for (const text of ["。！？", "待检。".repeat(41)])
    assert.equal((await run({ ...check, text })).status, 400);
  assert.equal(model.mock.callCount(), 0);
});
test("错误引用与含绝对承诺的改法均拒绝展示", async (t) => {
  const risk = {
    type: "承诺未确认事项",
    reason: "进场未定",
    revision: "保证进场。",
    refs: ["X-微信-02"],
  };
  stub(t, { checks: [{ number: 1, risks: [risk] }] });
  for (const revised of [
    risk,
    { ...risk, revision: "请先核对。", refs: ["A-微信-01"] },
  ]) {
    Object.assign(risk, revised);
    assert.equal((await run({ ...check, text: "一定能进场。" })).status, 502);
  }
});
test("已保留的项目卡字段遭明确撤销，修改归为推翻", () => {
  const retained: Report = {
    ...report,
    audit: [{ ...report.audit[0], status: "保留" }],
  };
  const data = applyIncrement(patch, retained, delta.evidence, delta.added);
  assert.equal(data.changes[1].op, "推翻");
  assert.equal(data.result.report.audit[0].status, "需更新");
});
test("增量允许代码围栏、嵌套 refs 和省略未变字段列表，补丁仍引用新增材料", async (t) => {
  stub(
    t,
    JSON.stringify({
      changes: [
        {
          op: "add",
          section: "facts",
          item: { ...patch.changes[0].item, refs },
        },
      ],
    }),
  );
  const { result, changes, manual } = await (await run(update)).json();
  assert.equal(manual, undefined);
  assert.equal(changes.length, 1);
  assert.deepEqual(result.report.facts.at(-1).refs, refs);
  assert.deepEqual(result.report.audit, report.audit);
});
for (const [reason, raw] of [
  ["格式错误", "not json"],
  [
    "未通过证据",
    JSON.stringify({
      ...patch,
      changes: [{ ...patch.changes[0], refs: ["X-微信-01"] }],
    }),
  ],
  ["超时", null],
] as const) {
  test("增量失败保留新微信和旧报告：" + reason, async (t) => {
    const prev = process.env;
    process.env = { ...prev, REPORT_ACCESS_CODE: "demo", LLM_API_KEY: "stub" };
    t.after(() => {
      process.env = prev;
    });
    t.mock.method(globalThis, "fetch", async () => {
      if (raw === null) throw new DOMException("deadline", "TimeoutError");
      return Response.json({ choices: [{ message: { content: raw } }] });
    });
    const r = await run(update);
    const data = await r.json();
    assert.equal(r.status, 200);
    assert.ok(data.manual.includes(reason), data.manual);
    assert.ok(data.materials.微信.endsWith(update.text));
    assert.deepEqual(data.added, refs);
    assert.deepEqual(data.changes, []);
    assert.deepEqual(data.result.report, report);
  });
}
test("围栏 JSON 正常解析，不需要再次重试", async (t) => {
  const prev = process.env;
  process.env = { ...prev, REPORT_ACCESS_CODE: "demo", LLM_API_KEY: "stub" };
  t.after(() => {
    process.env = prev;
  });
  const call = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [
        { message: { content: "```json\n" + JSON.stringify(patch) + "\n```" } },
      ],
    }),
  );
  const data = await (await run(update)).json();
  assert.equal(data.changes.length, 3);
  assert.equal(call.mock.callCount(), 1);
});
test("逗号连接的三项承诺逐项检查，每项风险改法均进入复制正文", async () => {
  const { splitSentences } = await import("../lib/agent");
  const { combineRevisions } = await import("../lib/revisions");
  const sentences = splitSentences(
    "时间戳肯定没问题，借机下周二一定安排，价格就按48万全包",
  );
  assert.equal(sentences.length, 3);
  const revisions = [
    ["时间戳需核实。", "还需核实导出。"],
    ["借机排期待确认"],
    ["价格需核实。"],
  ];
  const combined = combineRevisions(
    sentences.map((original, i) => ({
      original,
      risks: revisions[i].map((revision) => ({
        type: "承诺未确认事项" as const,
        reason: "待确认",
        revision,
        refs,
      })),
    })),
  );
  assert.equal(
    combined,
    "时间戳需核实。还需核实导出。借机排期待确认。价格需核实。",
  );
});
test("增量新增与解决问题按合并后清单计数", () => {
  const next = applyIncrement(
    {
      changes: [
        {
          section: "questions",
          op: "新增",
          refs,
          item: { text: "排期需确认" },
        },
      ],
      unchangedAudit: ["audit:0"],
    },
    report,
    delta.evidence,
    refs,
  );
  assert.equal(next.result.report.questions.length, 2);
  const latest = applyIncrement(
    { changes: [patch.changes[2]], unchangedAudit: ["audit:0"] },
    next.result.report,
    delta.evidence,
    refs,
  );
  assert.equal(latest.result.report.questions.length, 1);
});
test("模型推翻问题却返回已解决说明时仅留在对比中，部分解决继续计数", () => {
  const apply = (text: string) =>
    applyIncrement(
      {
        changes: [{ ...patch.changes[2], item: { text } }],
        unchangedAudit: ["audit:0"],
      },
      report,
      delta.evidence,
      refs,
    );
  const closed = apply("范围已由客户确认，原“需向内部核实范围”事项取消。");
  assert.equal(closed.result.report.questions.length, 0);
  for (const text of [
    "原问题“负责人需向内部核实”已由对方明确取消，负责人已确定，无需再核实。",
    "此前未明确的责任方已确认。",
    "原先是否安排的问题已取消。",
  ])
    assert.equal(apply(text).result.report.questions.length, 0);
  assert.match(closed.changes[0].after!.text, /取消/);
  assert.equal(
    apply("范围已确认，但南岸排期仍需核实。").result.report.questions.length,
    1,
  );
});

test("默认来源独立编号，不借用上一条微信的发言人、渠道或角色", async (t) => {
  const id = "X-未注明渠道-01";
  const text = "运输安排已确定。";
  stub(t, {
    changes: [
      {
        op: "新增",
        section: "facts",
        refs: [id],
        item: {
          role: "客户",
          type: "客户原话",
          text: "客户微信说运输已安排。",
        },
      },
      {
        op: "新增",
        section: "actions",
        refs: [id],
        item: {
          ...report.actions[0],
          text: "跟进运输",
          time: "需先确认",
          target: "王经理",
          channel: "微信",
        },
      },
    ],
  });
  const r = await run({ kind: "update", text });
  const data = await r.json();
  assert.deepEqual(data.added, [id]);
  assert.equal(data.materials.微信, context.materials.微信);
  assert.equal(data.materials.未注明渠道, text);
  assert.deepEqual(data.result.report.facts.at(-1), {
    role: "未确认",
    type: "沟通记录",
    text: "新增材料称“运输安排已确定。”，渠道与答复人未确认。",
    refs: [id],
  });
  assert.equal(data.result.report.actions.at(-1).target, "待确认");
  assert.equal(data.result.report.actions.at(-1).channel, "需先确认");
  assert.deepEqual(data.changes[0].after, data.result.report.facts.at(-1));
});
test("未注明渠道的材料可关闭原问题且不归入客户原话", async (t) => {
  const id = "X-未注明渠道-01";
  stub(t, {
    changes: [
      {
        op: "推翻",
        id: "questions:0",
        section: "questions",
        refs: [id],
        item: null,
      },
    ],
  });
  const data = await (
    await run({ kind: "update", text: "范围已经核实，仅南岸。" })
  ).json();
  assert.equal(data.result.report.questions.length, 0);
  assert.deepEqual(data.result.report.facts.at(-1).refs, [id]);
  assert.equal(data.changes[1].section, "questions");
});
test("增量缺口仅移除有编号的原问题，展示增减原因并清理混用的英文", async (t) => {
  const row = {
    who: "工程",
    why: "运输人未定",
    ask: "谁负责？",
    refs: ["X-微信-01"],
  };
  const previous = {
    customer: [{ ...row, who: "客户", why: "待核实地址" }],
    internal: [row],
  };
  const comparison = { previous, added: ["X-微信-02"] };
  stub(t, {
    remove: [{ id: "internal:0", reason: "运输人已明确" }],
    customer: [],
    internal: [
      {
        ...row,
        why: "排期 depends on 工程安排",
        ask: "何时可安排？",
        refs: comparison.added,
      },
    ],
  });
  const data = await (await run({ kind: "gaps", comparison })).json();
  assert.deepEqual(data.customer, previous.customer);
  assert.equal(data.internal.length, 1);
  assert.deepEqual(data.difference, {
    removed: ["工程 · 运输人未定。运输人已明确"],
    added: ["工程 · 排期取决于工程安排"],
  });
  assert.doesNotMatch(JSON.stringify(data), /depends/i);
});
test("缺口对比拒绝不存在的移除编号及缺少新依据的新增项", async () => {
  const { applyGapPatch } = await import("../lib/agent");
  const comparison = { previous: { customer: [], internal: [] }, added: refs };
  const apply = (raw: unknown) =>
    applyGapPatch(raw, comparison, delta.evidence, report);
  assert.throws(() =>
    apply({
      customer: [],
      internal: [],
      remove: [{ id: "internal:0", reason: "解决" }],
    }),
  );
  assert.throws(() =>
    apply({
      customer: [],
      internal: [
        { who: "工程", why: "未核实", ask: "是否确认？", refs: ["X-微信-01"] },
      ],
      remove: [],
    }),
  );
});
