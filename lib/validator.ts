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
              /(?<![A-Za-z0-9-])[A-Z]-(?:录音|项目卡|微信|随记)-[0-9]{2,}(?![A-Za-z0-9-])/g,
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
    actions: clean(data.actions).map((a) => ({
      ...a,
      channel: verifiedChannel(a, evidence),
    })),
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
