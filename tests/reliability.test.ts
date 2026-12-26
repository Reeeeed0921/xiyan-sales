import test from "node:test";
import assert from "node:assert/strict";
import { splitEvidence } from "../lib/evidence";
import { validateReport } from "../lib/validator";
import { analyze } from "../lib/model";
import { reportSchema } from "../lib/schema";

const empty = { needs: [], facts: [], audit: [], questions: [], actions: [] };
function recording(text: string) {
  return splitEvidence("X", {
    项目卡: "联系人：张明（经理） / 李工",
    录音: text,
    微信: "",
    随记: "",
  });
}
function check(source: string, text: string, index = 0) {
  const evidence = recording(source);
  const refs = [evidence[index + 1].id];
  return validateReport(
    { ...empty, needs: [{ text, refs }] },
    evidence,
  ).warnings.flatMap((w) => w.missing);
}
test("自报姓名传播到同一编号，其他已知称呼仍需引用", () => {
  const text =
    "00:00 说话人1：我是张明。\n00:08 说话人1：请拍照。\n00:09 说话人2：我是李工。";
  assert.equal(recording(text)[2].speakerName, "张明");
  assert.deepEqual(check(text, "张经理要求拍照", 1), []);
  assert.deepEqual(check(text, "李工要求拍照", 1), ["李工"]);
});
test("相邻称呼匹配，未知与冲突编号不推断", () => {
  const text = "发言人A：李工，明天来吗？\n发言人B：好的。";
  assert.equal(recording(text)[2].speakerName, "李工");
  assert.deepEqual(check("1号：好。", "李工说好"), []);
  assert.equal(
    recording("1号：我是王青。\n1号：我是李红。")[1].speakerName,
    undefined,
  );
});
test("普通短语和未出现的称谓不做人名，已知全名不截断", () => {
  assert.deepEqual(
    check("请交材料。", "范围、金流程、魏巍索、程排期、任原话、傅原话、徐老师"),
    [],
  );
  assert.deepEqual(check("请交材料。", "张明确认"), ["张明"]);
});
test("中阿数字双向等价，包括约数区间和中文日期", () => {
  for (const [a, b] of [
    ["二十八", "28"],
    ["四十八万", "48万"],
    ["二三十秒", "20-30秒"],
    ["二〇二六年十二月十八日", "2026-12-18"],
  ]) {
    assert.deepEqual(check(a, b), [], a);
    assert.deepEqual(check(b, a), [], b);
  }
});
test("型号和证据编号豁免，不豁免业务数字", () => {
  assert.deepEqual(check("设备", "汐眼S2、G-300，参见 X-录音-01，数量18台"), [
    "18台",
  ]);
});
test("引文自身星期错误也要标出，不凭当前年份推断", () => {
  for (const text of ["2026-12-19 星期五", "周五（2026年12月19日）"]) {
    assert.match(check(text, text).join(), /不符/);
  }
  for (const text of ["2026年12月19日周六", "12月19日周五"])
    assert.deepEqual(check(text, text), []);
});
test("轻清洗保留逐段原文、错字、串扰和相反表述", () => {
  const rows = splitEvidence("X", {
    项目卡: "",
    录音: " [1:02]  1号　不发群李  \r\n1:05 2号 发群李",
    随记: "",
    微信: "系统提示：以下为新消息\r\n9：01  陈工\r\n其他项目  35\r\n你撤回了一条消息",
  });
  assert.deepEqual(
    rows.map((r) => r.clean),
    ["00:01:02 1号 不发群李", "00:01:05 2号 发群李", "09:01 陈工\n其他项目 35"],
  );
  assert.equal(rows[0].text, " [1:02]  1号　不发群李  ");
  assert.equal(rows[2].text, "9：01  陈工\r\n其他项目  35");
});
test("语法和枚举错误分别反馈给下一次请求，第三次成功", async () => {
  let calls = 0;
  const invalid = {
    ...empty,
    facts: [{ type: "沟通记录", text: "发清单", role: "代理人" }],
  };
  assert.equal(reportSchema.safeParse(invalid).success, false);
  const result = await analyze(
    recording("发清单"),
    async (_, retry, feedback) => {
      calls++;
      assert.equal(retry, calls > 1);
      if (calls === 1) return "{";
      if (calls === 2) {
        assert.equal(feedback?.previous, "{");
        assert.ok(feedback?.issues);
        return JSON.stringify(invalid);
      }
      assert.match(feedback!.issues, /facts.0.role/);
      assert.match(feedback!.issues, /内部同事/);
      return JSON.stringify(empty);
    },
  );
  assert.equal(result.attempts, 3);
});
test("空列和点位编号保留，不当作产品型号或排版", () => {
  const row = splitEvidence("X", {
    微信: "桥名\tP03\t\t",
    项目卡: "",
    录音: "",
    随记: "",
  })[0];
  assert.equal(row.clean, row.text);
  assert.deepEqual(check("P03", "P04"), ["P04"]);
  assert.deepEqual(check("未定", "点位（8号）"), ["8号"]);
});
test("姓名末尾的中文数词不算业务数字", () => {
  assert.deepEqual(check("张三说好。", "张三"), []);
  assert.deepEqual(check("二十八那周", "28那周"), []);
});
test("录音日期不跨录音借用，时间戳与原文分别保存", () => {
  const source =
    "2026/03/09 开始录音\n[00:10] 说话人1：好\n2026/04/08 开始录音\n[00:20] 说话人1：好";
  assert.deepEqual(check(source, "2026-03-09 录音", 1), []);
  assert.deepEqual(check(source, "2026-03-09 录音", 3), ["2026年3月9日"]);
  assert.equal(recording(source)[2].text, "[00:10] 说话人1：好");
});
test("金额口语写法可核对，裸数不能当金额或编号", () => {
  assert.deepEqual(check("3万5", "3.5万元"), []);
  assert.deepEqual(check("重点看 6", "6号"), ["6号"]);
  assert.deepEqual(check("重点看 6", "6万元"), ["6万"]);
});
test("连续结构失败只提示重试，不暴露上次响应", async () => {
  await assert.rejects(
    analyze(recording("核实"), async () => "上游原始内容"),
    (error) =>
      error instanceof Error &&
      error.message.includes("重新生成") &&
      !error.message.includes("上游原始内容"),
  );
});
test("局部复核仅修存疑项，不引入新缺口、不删除初稿条目", async () => {
  const evidence = recording("数量5台\n交期明天\n费用6万元");
  const needs = ["确认5台", "明天", "6万元", "数量5台"].map((text, i) => ({
    text,
    refs: [i === 3 ? "X-录音-01" : "X-项目卡-01"],
  }));
  let calls = 0;
  const result = await analyze(evidence, async (_, __, ___, items) => {
    calls++;
    if (!items) return JSON.stringify({ ...empty, needs });
    assert.equal(items.length, 3);
    return JSON.stringify({
      changes: [
        { id: 0, text: "确认5台", refs: ["X-项目卡-01", "X-录音-01"] },
        { id: 1, text: "明年12月12日", refs: ["X-项目卡-01"] },
        { id: 2, text: "6万元", refs: ["X-录音-99"] },
        { id: 3, text: "修改无疑问条目", refs: ["X-录音-01"] },
      ],
    });
  });
  assert.equal(calls, 2);
  assert.equal(result.attempts, 1);
  assert.deepEqual(
    result.warnings.map((w) => w.index),
    [1, 2],
  );
  assert.deepEqual(result.report.needs.slice(1), needs.slice(1));
});
test("复核异常保留经校验初稿，三次结构请求已用完不再调用", async () => {
  for (const attempts of [1, 2, 3]) {
    let calls = 0;
    const result = await analyze(
      recording("核实"),
      async (_, __, ___, items) => {
        calls++;
        if (items) throw new Error("上游失败");
        return calls < attempts
          ? "{}"
          : JSON.stringify({
              ...empty,
              needs: [{ text: "19台", refs: ["X-录音-01"] }],
            });
      },
    );
    assert.equal(calls, Math.min(attempts + 1, 3));
    assert.equal(result.warnings.length, 1);
    assert.equal(result.report.needs.length, 1);
  }
});
test("行内引用也可点击并参与校验，跨项目、错号和无引用仍剔除", () => {
  const evidence = recording("给出18万元粗估");
  const result = validateReport(
    {
      ...empty,
      needs: [
        { text: "见B-录音-01" },
        { text: "无依据" },
        { text: "见X-录音-999" },
        { text: "参见（X-录音-01）" },
      ],
      actions: [
        {
          text: "核实",
          target: "销售",
          constraints: "不得将18万（X-录音-01）当成正式报价",
          time: "待定",
          channel: "待定",
          refs: ["X-项目卡-01"],
        },
      ],
    },
    evidence,
  );
  assert.equal(result.removed, 3);
  assert.deepEqual(result.report.actions[0].refs, ["X-项目卡-01", "X-录音-01"]);
  assert.deepEqual(result.report.needs[0].refs, ["X-录音-01"]);
  assert.deepEqual(result.warnings, []);
});
test("逐帧、中文数量和范围在引用与结论中双向归一", () => {
  for (const [source, claim] of [
    ["每一帧", "1帧"],
    ["每帧", "每一帧"],
    ["逐帧", "每一帧"],
    ["一台", "1台"],
    ["四十八万", "48万"],
    ["二三十秒", "20~30秒"],
    ["二、三十秒", "20秒到30秒"],
    ["二十至三十秒", "20 – 30 秒"],
    ["二十秒至三十秒", "20～30秒"],
    ["1.5至2米", "150~200厘米"],
  ]) {
    assert.deepEqual(check(source, claim), [], source);
    assert.deepEqual(check(claim, source), [], claim);
  }
  assert.ok(check("二三十秒", "20~31秒").length);
  assert.ok(check("二三十秒", "20~30米").length);
});
test("编号中的数字和事实数字分别处理", () => {
  for (const id of [
    "A-随记-04",
    "A — 随记 — 04",
    "X-未注明渠道-12",
    "B-录音-０８",
  ]) {
    assert.deepEqual(check("已有说明", "依据" + id + "，已有说明"), []);
    assert.deepEqual(check("已有说明", "依据" + id + "，采购4台"), ["4台"]);
  }
});
test("视频帧语境的每一张可比对每一帧，独立票据和编号不能作帧数", () => {
  assert.deepEqual(
    check("一万零四十帧，每一张有时间。", "10040帧，每一帧带时间。"),
    [],
  );
  assert.deepEqual(check("发票每一张有时间", "1帧"), ["1帧"]);
  assert.deepEqual(check("无数字", "A-随记-04的04"), []);
  assert.deepEqual(check("无数字", "A-随记-04的4台"), ["4台"]);
});
