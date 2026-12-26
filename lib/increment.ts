import { z } from "zod";
import { structured, requireValid } from "./agent";
import type { Evidence } from "./evidence";
import { reportSchema, type Report, type Claim } from "./schema";
import { verifiedChannel } from "./channel";
import { validateReport } from "./validator";
export { appendMaterial } from "./append";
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
function resolvedQuestion(text: string, op: string) {
  // "推翻" closes the original question. Quoted descriptions of that
  // question may still contain words such as "需核实" or "未确认".
  const current = text
    .replace(/[“「"][^”」"]+[”」"]/g, "")
    .replace(
      /(?:不再需要|不再|无需|不用|不需要)(?:再)?(?:向.{1,10}?)?(?:核实|确认|询问)/g,
      "已解决",
    );
  if (
    /仍需|尚需|还需|仍待|尚待|仍未|尚未|需另|(?:但|另有|不过|其中)[^。；]{0,50}(?:未定|待定|未明确|需|待|未确认|是否|能否|何时|[?？])/.test(
      current,
    )
  )
    return false;
  if (op === "推翻") return true;
  return (
    /已(?:由.{1,10})?(?:确认|确定|明确|解决|取消|撤销|核实)|事项取消|不再适用/.test(
      current,
    ) &&
    !/(?:[，。；]|^)[^。；，]*(?:待核|未确认|待确认|需再|需向|未定|待定|未明确|是否|能否|何时|[?？])/.test(
      current,
    )
  );
}

export function applyIncrement(
  raw: unknown,
  report: Report,
  evidence: Evidence[],
  added: string[],
) {
  const { changes, unchangedAudit } = response.parse(raw);
  const anonymous = evidence.filter(
    (row) => added.includes(row.id) && row.source === "未注明渠道",
  );
  const priorWarnings = validateReport(report, evidence).warnings;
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
  // Record the verbatim source once, without promoting a model-assigned speaker.
  if (anonymous.length) {
    const fact: Report["facts"][number] = {
      text:
        "新增材料称“" +
        anonymous.map((row) => row.text).join("；") +
        "”，渠道与答复人未确认。",
      type: "沟通记录",
      role: "未确认",
      refs: anonymous.map((row) => row.id),
    };
    additions.facts.push(fact);
    diff.push({ section: "facts", op: "新增", after: fact, refs: fact.refs });
  }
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
    if (anonymous.length && key === "facts" && add) continue;
    const merged = [...new Set([...refs, ...(before?.refs ?? [])])];
    let after: Change["after"];
    if (item) {
      const next = { ...before, ...item, refs: merged };
      after = reportSchema.shape[key].element.parse(next);
      if (key === "actions") {
        const action = reportSchema.shape.actions.element.parse(after);
        after = { ...action, channel: verifiedChannel(action, evidence) };
      }
      if (anonymous.length) {
        if ("role" in after || key === "facts") {
          after = {
            text: after.text,
            refs: merged,
            type: "沟通记录",
            role: "未确认",
          };
        }
        if ("target" in after) {
          const old = before && "target" in before ? before : null;
          after.target = old?.target ?? "待确认";
          after.channel = old?.channel ?? "需先确认";
        }
        const prior = before
          ? Object.values(before)
              .filter((v) => typeof v === "string")
              .join(" ")
          : "";
        const attributed =
          Object.values(after)
            .filter((v) => typeof v === "string")
            .join(" ")
            .match(
              /(?:客户|对方|销售|研发|工程师|同事|[\u4e00-\u9fa5]{1,3}(?:老师|经理|总监|工程师))(?:(?:已|通过微信|明确|最新|再次|在微信中|直接|正式|在群里)){0,3}(?:称|答复|回复|说|表示|通知|反馈|告知|确认了|已确认|原话)|(?:微信|邮件|电话|群聊|录音)(?:中|里|记录|回复|答复|沟通|确认)/g,
            ) ?? [];
        requireValid(
          attributed.every((phrase) => prior.includes(phrase)),
          "新增材料不得归为特定人或渠道的答复，只说新增材料称，不推断对象",
        );
      }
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
          ? (value.match(
              /[A-Z]-(?:录音|项目卡|微信|随记|未注明渠道)-\d{2,}/g,
            ) ?? [])
          : [],
      );
      requireValid(
        inline.every((ref) => merged.includes(ref)),
        "正文证据必须包含在 refs 中",
      );
    }
    // Models sometimes return the resolution in item instead of null. Keep
    // that explanation in the diff, never as another open question.
    const closed =
      key === "questions" &&
      before &&
      after &&
      !("reason" in before) &&
      !("reason" in after) &&
      resolvedQuestion(after.text, op);
    if (closed) {
      patches.set(id!, null);
      diff.push({ section: key, op: "推翻", before, after, refs: merged });
      continue;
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
    const checked = result.report[w.section][w.index];
    const change = diff.find((change) =>
      w.section === "questions"
        ? change.section === w.section &&
          change.after &&
          checked.text.includes(change.after.text.replace(/[。；]$/, "")) &&
          change.after.refs.some((id) => checked.refs.includes(id))
        : change.after === entry,
    );
    if (!change) continue;
    const old = report[w.section].findIndex((row) => row === change.before);
    const known = priorWarnings.find(
      (prev) => prev.section === w.section && prev.index === old,
    );
    const missing = w.missing.filter(
      (value) => !known?.missing.includes(value),
    );
    if (missing.length) throw Error("变更缺少直接依据：" + missing.join("、"));
  }
  return { result, changes: diff };
}

// Normalize transport variants before enforcing the same evidence and patch invariants.
export function readPatch(raw: unknown, report: Report) {
  const data = z
    .object({
      changes: z.array(z.record(z.string(), z.unknown())),
      unchangedAudit: z.array(z.string()).nullish(),
    })
    .parse(raw);
  const changes = data.changes.map((row) => {
    const nested = row.item ?? row.after;
    const item = typeof nested === "string" ? { text: nested } : nested;
    const fields =
      item && typeof item === "object"
        ? (item as Record<string, unknown>)
        : undefined;
    const op =
      (
        {
          add: "新增",
          update: "修改",
          modify: "修改",
          remove: "推翻",
          delete: "推翻",
          replace: "修改",
        } as Record<string, string>
      )[String(row.op)] ?? row.op;
    const id =
      op === "新增"
        ? null
        : typeof row.id === "number"
          ? String(row.section) + ":" + row.id
          : typeof row.id === "string"
            ? row.id.trim().replace("：", ":")
            : row.id;
    const refs = row.refs ?? fields?.refs;
    return {
      ...row,
      id,
      op,
      section:
        row.section ?? (typeof id === "string" ? id.split(":")[0] : undefined),
      item: fields
        ? Object.fromEntries(
            Object.entries(fields).filter(([k, v]) => k !== "id" && v !== null),
          )
        : item,
      refs: typeof refs === "string" ? refs.split(/[、,，\s]+/) : refs,
    };
  });
  const changed = new Set(changes.map((c) => c.id));
  const unchangedAudit = report.audit
    .map((_, i) => "audit:" + i)
    .filter((id) => !changed.has(id));
  return { changes, unchangedAudit };
}
export function updateFailure(error: unknown) {
  if (
    error instanceof Error &&
    (/Timeout|Abort/.test(error.name) ||
      /超时|HTTP (504|408)/.test(error.message))
  )
    return "模型响应超时";
  if (error instanceof SyntaxError || error instanceof z.ZodError)
    return "模型返回格式错误";
  if (
    error instanceof TypeError ||
    (error instanceof Error && error.name === "AnalysisError")
  )
    return "模型服务暂不可用";
  return "变更未通过证据或条目校验";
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
    `对本次新增证据 added 做增量分析。来源为未注明渠道时，系统会自动保留原文，不必新增 facts。只按新增材料的字面内容更新受影响结论；禁止写成客户、内部、销售或具体姓名的表态，不推断对话对象或归属，不推断微信等渠道。需要说明来源时只写“新增材料称”。即使来源未注明，也要按材料中明确的解决或取消结论移除对应的原 questions，不另建追问身份或渠道的条目。只返回直接受影响的条目，禁止重写整份报告、润色、改变无关内容。逐项对照旧项目卡 audit；范围、日期等被推翻时必须同步修改对应 audit（保留 field，status 需更新，text 明写原值、当前范围和排除项）。没有变化的原 audit 的 id 全放 unchangedAudit。核对 needs、facts、questions、actions，新事实新增到 facts，旧原话作为历史保留，逐条核对原 questions，已解决或取消的问题必须用 op 推翻加原 id、item:null 删除，部分解决必须用修改保留仍未确认的部分，questions 的推翻代表整条问题已关闭，不能用推翻表示部分变化。新增未决事项用新增，不能只写在 facts 中。失效动作推翻删除。不得依据消息来源推测发送渠道，原文未指定写需先确认。销售推测不得改写为客户事实，不用作对账依据，串扰只进入 questions。客户明确取消、撤回、否定原范围或旧值失效时，旧结论（包括 audit）标推翻，item 写替代条目。只补充细节且不否定原意时才标修改。不要因新材料无关地追加动作或重新追问已确认事项。正文不写证据编号。无关或重复可返回空 changes。
严格格式 {"unchangedAudit":["audit:0"],"changes":[{"section":"needs","op":"修改","id":"needs:0","refs":["新增证据编号"],"item":{"text":"更新后的整条结论"}}]}。section 取 needs/facts/audit/questions/actions。op 为 新增/修改/推翻。id 精确复制 entries 的原 id，每个只能改一次；新增填 null。refs 放在 item 外，必须至少引用一个 added 中的编号，需要时补引其他原文，系统自动保留被修改条目的旧引用。item 仅放更新字段，推翻可放替代条目或 null 表示删除；audit 不可删除。新增时 item 必填 text；facts 另填 type（客户原话/销售推测/未确认/互相冲突/沟通记录）及 role（客户/销售/内部同事/第三方/未确认），audit 另填 field、status（保留/需更新/存疑），actions 另填 target、time、channel、constraints；questions 除疑似串扰需 type 和 reason 外只填 text。不得使用其他字段。`,
    {
      evidence,
      added,
      entries,
      openQuestions: entries.filter(
        (e) => e.id.startsWith("questions:") && !("reason" in e),
      ),
    },
    (raw) => applyIncrement(readPatch(raw, report), report, evidence, added),
    AbortSignal.timeout(255000),
  );
}
