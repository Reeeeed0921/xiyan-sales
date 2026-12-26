import test from "node:test";
import assert from "node:assert/strict";
import { splitEvidence, type Materials } from "../lib/evidence";
import { validateReport } from "../lib/validator";
import { reportSchema, type Report } from "../lib/schema";
import { analyze } from "../lib/model";
import { systemPrompt } from "../lib/prompt";
import { scenes } from "../data/scenes";
import { mockReport } from "../lib/mock";

const materials: Materials = {
  项目卡: "预计 2026-04-09 签约，数量 12 台",
  录音: "王经理要求只看两台。\n上回只说了 36。\n李四在会议上说，费用粗估 3.5 万元。",
  随记: "我感觉周二能签，打算送配件。",
  微信: "4 月 8 日｜张三\n15:00　张三\n周三上午发样例给我，用个人微信，不要发群。\n15:05　张三\n另一个客户的仓库资料请另外处理。",
};
const ev = splitEvidence("X", materials);
const empty: Report = {
  needs: [],
  facts: [],
  audit: [],
  questions: [],
  actions: [],
};
function check(text: string, ...refs: string[]) {
  return validateReport({ ...empty, needs: [{ text, refs }] }, ev).warnings;
}
const action = {
  text: "发样例",
  target: "张三",
  time: "周三上午",
  channel: "个人微信",
  constraints: "不要发群",
  refs: ["X-微信-02"],
};

test("仅用本条引用，不能从项目其他位置借数字、人名或日期", () => {
  const warnings = check("王经理确认2026年4月9日购入12台", "X-微信-02");
  assert.equal(warnings.length, 1);
  assert.deepEqual(
    new Set(warnings[0].missing),
    new Set(["王经理", "2026年4月9日", "12台"]),
  );
});
test("数字按完整数值和单位核对，不能给裸数补单位", () => {
  for (const text of ["36万", "36米", "6", "36台"])
    assert.equal(check(text, "X-录音-02").length, 1, text);
  assert.equal(check("口头提及 36", "X-录音-02").length, 0);
  assert.equal(check("5万", "X-录音-03").length, 1);
  assert.equal(check("3.5万", "X-录音-03").length, 0);
});
test("日期、中文数量与多条引用允许常见等价写法，不拼接日期", () => {
  assert.deepEqual(
    check(
      "2026年4月9日原计划十二台，王经理要求２台",
      "X-项目卡-01",
      "X-录音-01",
    ),
    [],
  );
  assert.deepEqual(check("4月8号，星期三上午", "X-微信-02"), []);
  assert.equal(check("2026年4月8日", "X-项目卡-01", "X-微信-02").length, 1);
  assert.equal(check("下周三下午", "X-微信-02").length, 1);
});
test("称谓、句中人名和动作收件人逐条核验", () => {
  for (const text of ["李四在会议上说", "王经理要求"])
    assert.equal(check(text, "X-微信-02").length, 1, text);
  assert.deepEqual(check("向王经理确认", "X-录音-01"), []);
  assert.deepEqual(check("李四在会议上说", "X-录音-03"), []);
  const { warnings } = validateReport(
    {
      ...empty,
      actions: [
        action,
        {
          ...action,
          target: "刘明",
          time: "周六",
          channel: "赵工群",
          constraints: "不要发给陈老师",
        },
      ],
    },
    ev,
  );
  assert.deepEqual(warnings, [
    {
      section: "actions",
      index: 1,
      missing: ["周六"],
    },
  ]);
});
test("剔除和存疑分别计数，索引对应过滤后位置，所有章节覆盖", () => {
  const claim = { text: "签约价88万", refs: ["X-录音-02"] };
  const { report, removed, warnings } = validateReport(
    {
      needs: [{ text: "无引用" }, claim],
      facts: [{ ...claim, type: "未确认" }],
      audit: [{ ...claim, field: "付款", status: "存疑" }],
      questions: [claim],
      actions: [{ ...action, ...claim }],
    },
    ev,
  );
  assert.equal(removed, 1);
  assert.deepEqual(report.needs, [claim]);
  assert.deepEqual(
    warnings.map((w) => w.section),
    Object.keys(empty),
  );
  assert.ok(warnings.every((w) => w.index === 0));
});
test("疑似串扰只能在第四节附理由出现，不能冒充事实类型", () => {
  const noise = {
    type: "疑似串扰",
    text: "仓库资料",
    reason: "明确提到另一个客户",
    refs: ["X-微信-03"],
  };
  assert.equal(
    reportSchema.safeParse({ ...empty, questions: [noise] }).success,
    true,
  );
  assert.equal(
    reportSchema.safeParse({ ...empty, questions: [{ ...noise, reason: "" }] })
      .success,
    false,
  );
  assert.equal(
    reportSchema.safeParse({ ...empty, facts: [noise] }).success,
    false,
  );
});
test("缺少动作渠道或限制触发原有结构重试", async () => {
  for (const key of ["channel", "constraints"]) {
    let calls = 0;
    const result = await analyze(ev, async (_, retry) => {
      calls++;
      return JSON.stringify({
        ...empty,
        actions: [retry ? action : { ...action, [key]: undefined }],
      });
    });
    assert.equal(calls, 2);
    assert.deepEqual(result.warnings, []);
  }
});
test("内置 Mock 的摘录不新增误报", () => {
  for (const scene of ["A", "B", "C"] as const)
    assert.deepEqual(
      mockReport(splitEvidence(scene, scenes[scene])).warnings,
      [],
    );
});
test("系统规则覆盖现场验证、权责、范围与承诺且不包含样例答案", () => {
  for (const phrase of [
    "禁止承诺交付",
    "缺确认主体",
    "预算总额",
    "旧范围已过期",
    "有资质的第三方",
    "中间承诺",
    "个人微信",
    "疑似串扰",
    "销售推测",
    "未确认事项清单",
  ])
    assert.ok(systemPrompt.includes(phrase), phrase);
  assert.doesNotMatch(systemPrompt, /CT-\d+|[ABC]-录音-|湾屿|望桐|砚湖/);
});

test("允许设备量词和等价单位、同句可推导数量，不把裸数或备选相加", () => {
  for (const [raw, claim, valid] of [
    ["设备一套", "1台设备", true],
    ["设备一台加一台", "合计2套", true],
    ["一主一备", "2台", true],
    ["两处各一套", "2套", true],
    ["1台或1台", "2台", false],
    ["报价2万元，线长1.5米", "报价20000元，线长150厘米", true],
    ["1.5米", "15厘米", false],
    ["36", "36台", false],
  ] as const) {
    const rows = splitEvidence("X", { ...scenes.X, 随记: raw });
    assert.equal(
      validateReport(
        { ...empty, needs: [{ text: claim, refs: [rows[0].id] }] },
        rows,
      ).warnings.length === 0,
      valid,
      raw,
    );
  }
});
test("未确认事项合并同主题、过滤空指代、按报价排期承诺排序", () => {
  const questions = [
    "承诺效果未确认",
    "那个指代不明",
    "进场排期未确认",
    "报价是否含税",
    "报价是否包含差旅",
  ].map((text) => ({ text, refs: ["X-微信-02"] }));
  const result = validateReport({ ...empty, questions }, ev);
  assert.equal(result.report.questions.length, 3);
  assert.match(result.report.questions[0].text, /含税.*差旅/);
  assert.match(result.report.questions[1].text, /排期/);
  assert.match(result.report.questions[2].text, /承诺/);
});
test("报告请求取消后不再触发下一次模型调用", async () => {
  const abort = new AbortController();
  abort.abort();
  let calls = 0;
  await assert.rejects(
    analyze(
      ev,
      async () => {
        calls++;
        return "{}";
      },
      undefined,
      abort.signal,
    ),
    { name: "AbortError" },
  );
  assert.equal(calls, 0);
});
test("中文数量、设备型号、录音文件名和星期不产生孤立数字", async () => {
  const { numericTokens } = await import("../lib/support");
  assert.deepEqual(
    numericTokens("一台，两台，四十八万，ROS2，ROS 2，WX161407_2.m4a"),
    ["1台", "2台", "48万"],
  );
  assert.deepEqual(numericTokens("ROS2另购3台，ABC 4台"), ["3台", "4台"]);
});
test("中文日期与引用中的星期、录音日期对应，错星期和错年保留存疑", () => {
  const rows = splitEvidence("X", {
    ...scenes.X,
    录音: "2026/12/16 周三 开始录音\n客户说周五答复。\n客户说12月18号周五答复。",
  });
  const warnings = (text: string, i: number) =>
    validateReport({ ...empty, needs: [{ text, refs: [rows[i].id] }] }, rows)
      .warnings;
  for (const i of [1, 2]) {
    assert.deepEqual(warnings("2026年12月18日/周五答复", i), []);
    assert.equal(warnings("2026年12月18日/周六答复", i).length, 1);
    assert.equal(warnings("2027年12月18日/周五答复", i).length, 1);
  }
});
test("不从微信来源和禁止渠道推定发送方式", () => {
  for (const [source, channel, expected] of [
    ["发给我", "微信", "需先确认"],
    ["别发群", "微信群", "需先确认"],
    ["走个人微信发给我", "个人微信", "个人微信"],
  ]) {
    const rows = splitEvidence("X", { ...scenes.X, 微信: source });
    const result = validateReport(
      { ...empty, actions: [{ ...action, channel, refs: [rows[0].id] }] },
      rows,
    );
    assert.equal(result.report.actions[0].channel, expected);
  }
});
test("纯数字指代不列入待确认，业务问题保留", () => {
  const questions = [
    "161407",
    "28",
    "原文“48”指代未确认，需先向提出者核实。",
    "2",
    "2台的费用是否含税？",
  ].map((text) => ({ text, refs: [ev[0].id] }));
  assert.deepEqual(
    validateReport({ ...empty, questions }, ev).report.questions,
    [questions[4]],
  );
});
test("设备序号与第几台等价，但不把序号算作采购数量", () => {
  const rows = splitEvidence("X", { ...scenes.X, 录音: "二号机列为选配。" });
  const check = (text: string) =>
    validateReport({ ...empty, needs: [{ text, refs: [rows[0].id] }] }, rows);
  assert.deepEqual(check("第二台选配").warnings, []);
  assert.equal(check("购买两台").warnings.length, 1);
});
test("动作正文与渠道字段同步剔除未指定的具体方式", () => {
  const rows = splitEvidence("X", { ...scenes.X, 录音: "我先发你微信上。" });
  const result = validateReport(
    {
      ...empty,
      actions: [{ ...action, refs: [rows[0].id], text: "通过个人微信答复" }],
    },
    rows,
  );
  assert.equal(result.report.actions[0].channel, "微信");
  assert.equal(result.report.actions[0].text, "通过微信答复");
});
test("口语中的一个答复不算数量，设备数量仍须有依据", async () => {
  const { numericTokens } = await import("../lib/support");
  assert.deepEqual(numericTokens("给您一个反馈、一个答复，再核实一个设备"), [
    "1个",
  ]);
});
