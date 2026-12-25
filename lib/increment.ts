import { z } from "zod";
import { structured, requireValid } from "./agent";
import {
  splitEvidence,
  type Evidence,
  type Scene,
  type Materials,
  type Source,
} from "./evidence";
import { reportSchema, requestSchema, type Report, type Claim } from "./schema";
import { validateReport } from "./validator";

export function appendMaterial(
  context: { scene: Scene; materials: Materials },
  source: Source,
  text: string,
  original: Evidence[],
) {
  const previous = context.materials[source];
  // An untimed WeChat line otherwise becomes part of the previous timed message.
  const separator =
    source === "微信" && !/^\d{1,2}[:：]\d{2}/.test(text)
      ? "\n以下为新消息\n"
      : "\n";
  const materials = {
    ...context.materials,
    [source]: previous ? previous + separator + text : text,
  };
  if (!requestSchema.safeParse({ ...context, materials }).success) return null;
  const evidence = splitEvidence(context.scene, materials);
  const before = new Map(original.map((e) => [e.id, e.text]));
  const added = evidence.filter((e) => !before.has(e.id)).map((e) => e.id);
  if (
    !added.length ||
    evidence.length > 600 ||
    evidence.some((e) => before.has(e.id) && before.get(e.id) !== e.text)
  )
    return null;
  return { materials, evidence, added };
}
const section = z.enum(["needs", "facts", "audit", "questions", "actions"]);
const operation = z.object({
  section,
  op: z.enum(["新增", "修改", "推翻"]),
  id: z.string().nullish(),
  refs: z.array(z.string()).min(1),
  item: z.record(z.string(), z.unknown()).nullish(),
});
const response = z.object({
  changes: z.array(operation),
  unchangedAudit: z.array(z.string()),
});
export interface Change {
  section: keyof Report;
  op: z.infer<typeof operation>["op"];
  before?: Report[keyof Report][number];
  after?: Report[keyof Report][number];
  refs: string[];
}
const keys = section.options;
export function applyIncrement(
  raw: unknown,
  report: Report,
  evidence: Evidence[],
  added: string[],
) {
  const { changes, unchangedAudit } = response.parse(raw);
  const ids = new Set(evidence.map((e) => e.id));
  const excluded = new Set(
    report.questions.flatMap((q) => ("reason" in q ? q.refs : [])),
  );
  const patches = new Map<string, Claim | null>();
  const additions: Record<keyof Report, Claim[]> = {
    needs: [],
    facts: [],
    audit: [],
    questions: [],
    actions: [],
  };
  const diff: Change[] = [];
  for (const { section: key, op, id, item, refs } of changes) {
    const add = op === "新增";
    const index = report[key].findIndex((_, i) => key + ":" + i === id);
    const before = report[key][index];
    requireValid(
      add ? !id : before && !patches.has(id!),
      "引用原条目 id 不存在或重复 " + id,
    );
    requireValid(
      refs.every(
        (r) => ids.has(r) && (key === "questions" || !excluded.has(r)),
      ) && refs.some((r) => added.includes(r)),
      "每项变更必须引用新材料编号",
    );
    const merged = [...new Set([...refs, ...(before?.refs ?? [])])];
    let after: Change["after"];
    if (item) {
      const next = { ...before, ...item, refs: merged };
      after = reportSchema.shape[key].element.parse(next);
      if (key === "audit" && before)
        requireValid(
          "field" in after && "field" in before && after.field === before.field,
          "项目卡变更保留原字段名",
        );
      if (
        before &&
        JSON.stringify({ ...after, refs: [] }) ===
          JSON.stringify({ ...before, refs: [] })
      )
        continue;
    } else
      requireValid(
        op === "推翻" && key !== "audit",
        "请提供新条目内容；项目卡需保留新旧对账",
      );
    if (after) {
      const inline = Object.values(after).flatMap((value) =>
        typeof value === "string"
          ? (value.match(/[A-Z]-(?:录音|项目卡|微信|随记)-\d{2,}/g) ?? [])
          : [],
      );
      requireValid(
        inline.every((ref) => merged.includes(ref)),
        "正文证据必须包含在 refs 中",
      );
    }
    if (add) additions[key].push(after!);
    else patches.set(id!, after ?? null);
    // A previously retained card value that the customer now explicitly revokes
    // is a reversal, even when the model returned a replacement item.
    const revokedCard =
      before &&
      "status" in before &&
      before.status === "保留" &&
      after &&
      "status" in after &&
      after.status === "需更新" &&
      /取消|撤销|撤回|作废|不再|排除|收窄/.test(after.text) &&
      evidence.some(
        (row) =>
          added.includes(row.id) &&
          refs.includes(row.id) &&
          /取消|撤销|撤回|作废|不再|排除/.test(row.text) &&
          !/(?:没有|未|不|暂缓)取消|是否取消|取消[？?]/.test(row.text),
      );
    const overturned =
      op === "修改" &&
      after &&
      (revokedCard ||
        /(?:原值|原结论|旧口径|旧范围|原范围|旧值)(?:已被|已|被)(?:推翻|取消|撤销|废止|否定|失效)/.test(
          after.text,
        ));
    diff.push({
      section: key,
      op: overturned ? "推翻" : op,
      before,
      after,
      refs: merged,
    });
  }
  report.audit.forEach((_, i) => {
    const id = "audit:" + i;
    requireValid(
      unchangedAudit.includes(id) !== patches.has(id),
      "每个原项目卡字段都必须明确为变更或不变：" + id,
    );
  });
  const next: Record<string, Claim[]> = {};
  for (const key of keys) {
    next[key] = report[key]
      .flatMap((item, i) => {
        const id = key + ":" + i;
        const replacement = patches.has(id) ? patches.get(id) : item;
        return replacement ? [replacement] : [];
      })
      .concat(additions[key]);
  }
  const result = validateReport(next, evidence);
  requireValid(!result.removed, "引用无效或动作仅有串扰证据");
  for (const w of result.warnings) {
    const entry = next[w.section][w.index];
    if (diff.some((change) => change.after === entry))
      throw Error("变更缺少直接依据：" + w.missing.join("、"));
  }
  return { result, changes: diff };
}
export function updateReport(
  report: Report,
  evidence: Evidence[],
  added: string[],
) {
  const entries = keys.flatMap((key) =>
    report[key].map((item, i) => ({ id: key + ":" + i, ...item })),
  );
  return structured(
    `对本次新增证据 added 做增量分析。只返回直接受影响的条目，禁止重写整份报告、润色、改变无关内容。逐项对照旧项目卡 audit；范围、日期等被推翻时必须同步修改对应 audit（保留 field，status 需更新，text 明写原值、当前范围和排除项）。没有变化的原 audit 的 id 全放 unchangedAudit。核对 needs、facts、questions、actions，新事实新增到 facts，旧原话作为历史保留，已解决问题和失效动作推翻删除。销售推测不得改写为客户事实，不用作对账依据，串扰只进入 questions。客户明确取消、撤回、否定原范围或旧值失效时，旧结论（包括 audit）标推翻，item 写替代条目。只补充细节且不否定原意时才标修改。不要因新材料无关地追加动作或重新追问已确认事项。正文不写证据编号。无关或重复可返回空 changes。
严格格式 {"unchangedAudit":["audit:0"],"changes":[{"section":"needs","op":"修改","id":"needs:0","refs":["新增证据编号"],"item":{"text":"更新后的整条结论"}}]}。section 取 needs/facts/audit/questions/actions。op 为 新增/修改/推翻。id 精确复制 entries 的原 id，每个只能改一次；新增填 null。refs 放在 item 外，必须至少引用一个 added 中的编号，需要时补引其他原文，系统自动保留被修改条目的旧引用。item 仅放更新字段，推翻可放替代条目或 null 表示删除；audit 不可删除。新增时 item 必填 text；facts 另填 type（客户原话/销售推测/未确认/互相冲突/沟通记录）及 role（客户/销售/内部同事/第三方/未确认），audit 另填 field、status（保留/需更新/存疑），actions 另填 target、time、channel、constraints；questions 除疑似串扰需 type 和 reason 外只填 text。不得使用其他字段。`,
    { evidence, added, entries },
    (raw) => applyIncrement(raw, report, evidence, added),
  );
}
