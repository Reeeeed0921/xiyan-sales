import type { Report } from "./schema";
import type { Evidence } from "./evidence";
import { numericTokens } from "./support";

// Source pointers, never conclusions. The model determines speaker, scope and recency.
export function checklist(rows: Evidence[]) {
  const select = (pattern: RegExp) =>
    rows
      .filter((e) => e.source !== "项目卡" && pattern.test(e.clean))
      .map((e) => e.id);
  return {
    逐项核对需求: select(
      /需要|希望|想|先|要|得有|能不能|能否|方便|仅看|仅做|只拍|仅拍|只看|只做|对比|最好|麻烦|请|要求/,
    ),
    时间与渠道: select(
      /(?:周|星期|礼拜)[一二三四五六日天]|天[早晚上下中]|午|明天|号以后|月底|月初|\d\s*月|发|群|邮件|邮箱|微信|电话|回拨|转交|现场/,
    ),
    否定项独立清单: select(
      /不(?:用|要|需要|要求|能|准|许|行|外发|让|发|可以|必|接受|含|确定|敢)|无需|无须|没(?:有|拿到|走|批|拍板|写|确认)|别(?!人|的|家)|禁止|暂缓|暂不|往后放/,
    ),
    项目卡逐项对账: rows.filter((e) => e.source === "项目卡").map((e) => e.id),
    无单位指代待确认: rows.flatMap((e) =>
      bareValues(e).map((value) => ({ id: e.id, value })),
    ),
  };
}

// Identify isolated values without interpreting a preceding speaker label, date or model as a quantity.
export function bareValues(e: Evidence) {
  const body = e.clean
    .replace(/^\d{2}:\d{2}(?::\d{2})?\s*/, "")
    .replace(/^(?:说话人|发言人)\s*\w+|^\d+号\s+/, "");
  const tokens = numericTokens(
    body.replace(/[零〇一二两三四五六七八九十百千\d]+年/g, " "),
  );
  return [
    ...new Set(
      tokens.filter(
        (n) =>
          /^\d+(?:\.\d+)?$/.test(n) &&
          !new RegExp(
            "(?:编号|尾号|型号|序号|第|页码|片段)\\s*[为是:：]?\\s*" +
              n +
              "(?!\\d)",
          ).test(body),
      ),
    ),
  ];
}

// A final pass after optional model review. Keep independently supported quantities
// and route unidentified values to a neutral question, never a candidate meaning.
export function isolateNumbers(report: Report, rows: Evidence[]) {
  const flagged = rows.flatMap((row) =>
    bareValues(row).map((value) => ({ value, id: row.id })),
  );
  if (!flagged.length) return report;
  const result = structuredClone(report);
  const source = new Map(rows.map((row) => [row.id, numericTokens(row.clean)]));
  const questions = new Map<string, Set<string>>();
  for (const section of Object.keys(result) as (keyof Report)[]) {
    const entries = result[section];
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if ("reason" in entry) continue;
      const supported = new Set(
        entry.refs.flatMap((ref) => source.get(ref) ?? []),
      );
      const suspect = (text: string) => {
        const tokens = numericTokens(text);
        return flagged.filter(
          ({ value, id }) =>
            entry.refs.includes(id) &&
            tokens.some(
              (token) =>
                token === value ||
                (token.match(/^\d+(?:\.\d+)?/)?.[0] === value &&
                  !supported.has(token)),
            ),
        );
      };
      const bad = Object.entries(entry).flatMap(([key, v]) =>
        typeof v === "string" ? suspect(v).map((hit) => ({ ...hit, key })) : [],
      );
      if (!bad.length) continue;
      for (const { value, id } of bad) {
        const refs = questions.get(value) ?? new Set<string>();
        refs.add(id);
        questions.set(value, refs);
      }
      const rest = entry.text
        .split(/(?<=[。；！？])/u)
        .filter((part) => !suspect(part).length)
        .join("")
        .trim();
      if (!rest || bad.some((hit) => hit.key !== "text")) entries.splice(i, 1);
      else entry.text = rest;
    }
  }
  for (const [value, refs] of questions)
    result.questions.unshift({
      text: "原文“" + value + "”指代未确认，需先向提出者核实。",
      refs: [...refs],
    });
  return result;
}

// Only supplement a restriction by quoting it. Never assign the speaker a
// customer role or infer that a channel used in a conversation was requested.
function contactRestrictions(text: string) {
  return text
    .split(/[。！？；\n]/)
    .filter(
      (line) =>
        /(?:不要|别(?!人|的|家)|不得|(?<!能)不能|禁止|无需|不用|不准|不必)/.test(
          line,
        ) &&
        /(?:电话|尾号|群|邮件|邮箱|微信|外发|转发|到场|出席|参会|(?:无需|不用|不必)[^，。]{0,8}(?:过来|跑一趟))/.test(
          line,
        ),
    )
    .map((line) =>
      line
        .replace(/^\d{2}:\d{2}(?::\d{2})?\s*/, "")
        .replace(/^(?:说话人|发言人)\s*\w+\s*[:：]?\s*/, "")
        .trim(),
    );
}

function listedCapabilities(text: string) {
  const field = text.match(
    /^(?:客户|产品|功能|技术|业务)?(?:需求|能力|功能|要求)(?:清单|描述)?[：:\s]+(.+)$/u,
  );
  if (!field) return [];
  return field[1]
    .split(/[，,、；;。]|以及|和|及/)
    .map((part) =>
      part
        .trim()
        .replace(
          /^(?:希望|要求|需要|支持|具备|可选|能够|可以|设备|机器人|系统|产品|具有|能)+/,
          "",
        ),
    )
    .filter(
      (part) =>
        /^[\p{Script=Han}A-Za-z]{2,24}$/u.test(part) &&
        !/(?:不|无需|暂缓|取消|待定)/.test(part),
    );
}

export function completeCoverage(report: Report, rows: Evidence[]) {
  const result = structuredClone(report);
  const excluded = new Set(
    report.questions.flatMap((q) => ("reason" in q ? q.refs : [])),
  );
  const direct = rows.filter(
    (e) => !excluded.has(e.id) && (e.source === "微信" || e.source === "录音"),
  );
  for (const row of direct) {
    for (const clause of contactRestrictions(row.clean)) {
      const covered = [...result.facts, ...result.actions].some(
        (entry) =>
          entry.refs.includes(row.id) &&
          /(?:不|别|无需|禁止|免于)/.test(
            entry.text + ("constraints" in entry ? entry.constraints : ""),
          ),
      );
      if (!covered)
        result.facts.push({
          type: "沟通记录",
          role: "未确认",
          text: "原文限制：“" + clause + "”",
          refs: [row.id],
        });
    }
  }
  for (const card of rows.filter(
    (e) => e.source === "项目卡" && !excluded.has(e.id),
  )) {
    for (const capability of listedCapabilities(card.clean)) {
      const matching = direct.filter((row) => row.clean.includes(capability));
      const revoked = matching.filter((row) =>
        row.clean
          .split(/[，。！？；]/)
          .some(
            (clause) =>
              clause.includes(capability) &&
              /不要求|不需要|取消|不再需要|不再要求|撤回/.test(clause) &&
              !/销售[：:]|[吗呢]$/.test(clause),
          ),
      );
      if (matching.length) {
        if (
          revoked.length === matching.length &&
          revoked.every(
            (row) =>
              /客户/.test(row.clean) ||
              result.facts.some(
                (f) => f.role === "客户" && f.refs.includes(row.id),
              ),
          )
        ) {
          if (
            !result.audit.some(
              (a) => a.field === capability && /已取消/.test(a.text),
            )
          )
            result.audit.push({
              field: capability,
              status: "需更新",
              text: "原需求“" + capability + "”已取消，客户明确不再要求。",
              refs: [card.id, ...revoked.map((row) => row.id)],
            });
        }
        if (
          !result.audit.some(
            (a) => a.field === capability && a.text.includes("已取消"),
          )
        )
          continue;
      }
      if (!matching.length) {
        // A missing exact mention is not evidence of a cancellation.
        const referenced = result.audit.some(
          (a) =>
            a.field.includes(capability) && /客户未确认|未重申/.test(a.text),
        );
        if (!referenced)
          result.audit.push({
            field: capability,
            status: "存疑",
            text:
              "旧卡列出“" +
              capability +
              "”，本轮未找到客户按原词重申的依据，客户未确认。",
            refs: [card.id],
          });
        if (!result.questions.some((q) => q.text.includes(capability)))
          result.questions.unshift({
            text: "需先向客户确认是否仍要求“" + capability + "”。",
            refs: [card.id],
          });
      }
      result.needs = result.needs.flatMap((n) => {
        if (!n.text.includes(capability)) return [n];
        const text = n.text
          .split(/(?<=[，。！？；])/)
          .filter((line) => !line.includes(capability))
          .join("")
          .trim();
        return text ? [{ ...n, text }] : [];
      });
    }
  }
  return result;
}
