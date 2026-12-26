import type { Evidence } from "./evidence";
import { reportSchema, type Claim, type Report } from "./schema";
import { verifiedChannel } from "./channel";
import { organizeQuestions } from "./questions";
import { nameChecker } from "./people";
import { calendarYear, unsupported } from "./support";

export interface Result {
  report: Report;
  review?: "failed" | "completed";
  removed: number;
  removedInterference?: number;
  warnings: { section: keyof Report; index: number; missing: string[] }[];
}

export function validateReport(raw: unknown, evidence: Evidence[]): Result {
  const data = reportSchema.parse(raw);
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const checkNames = nameChecker(evidence),
    year = calendarYear(evidence);
  const warnings: Result["warnings"] = [];
  let removed = 0;
  function clean<T extends Claim>(items: T[]): T[] {
    return items.flatMap((item) => {
      // Keep explicit inline citations clickable. Never search for an ID by matching a claim's values.
      const inline = Object.values(item).flatMap((value) =>
        typeof value === "string"
          ? (value.match(
              /(?<![A-Za-z0-9-])[A-Z]-(?:录音|项目卡|微信|随记|未注明渠道)-[0-9]{2,}(?![A-Za-z0-9-])/g,
            ) ?? [])
          : [],
      );
      const refs = [
        ...new Set([...item.refs, ...inline].filter((id) => byId.has(id))),
      ];
      if (refs.length) return [{ ...item, refs }];
      removed++;
      return [];
    });
  }
  const report: Report = {
    needs: clean(data.needs),
    facts: clean(data.facts),
    audit: clean(data.audit),
    questions: organizeQuestions(clean(data.questions)),
    actions: clean(data.actions).map((a) => {
      const channel = verifiedChannel(a, evidence);
      const text = a.text.replace(
        /(?:通过|使用|经由|走|采用|用)(?:个人微信|微信群|微信|邮件|邮箱|电话|短信|飞书|钉钉)(?:向|给)?/g,
        (route) => {
          const name = route.replace(
            /^(?:通过|使用|经由|走|采用|用)|[向给]$/g,
            "",
          );
          const checked = verifiedChannel({ ...a, channel: name }, evidence);
          return checked === "需先确认"
            ? (route.match(/[向给]$/)?.[0] ?? "")
            : route.replace(name, checked);
        },
      );
      return { ...a, channel, text: text.trim() || a.text };
    }),
  };
  const excluded = new Set(
    report.questions.flatMap((q) => ("reason" in q ? q.refs : [])),
  );
  const actionCount = report.actions.length;
  report.actions = report.actions.filter((action) =>
    action.refs.some((id) => !excluded.has(id)),
  );
  const removedInterference = actionCount - report.actions.length;
  removed += removedInterference;
  for (const section of Object.keys(report) as (keyof Report)[]) {
    report[section].forEach((entry, index) => {
      const missing = unsupported(
        entry,
        entry.refs.map((id) => byId.get(id)!),
        checkNames,
        year,
      );
      if (missing.length) warnings.push({ section, index, missing });
    });
  }
  return {
    report,
    removed,
    warnings,
    ...(removedInterference ? { removedInterference } : {}),
  };
}
