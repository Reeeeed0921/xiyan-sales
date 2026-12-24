import type { Evidence } from "./evidence";
import { reportSchema, type Claim, type Report } from "./schema";
import { unsupported } from "./support";

export interface Result {
  report: Report;
  removed: number;
  warnings: { section: keyof Report; index: number; missing: string[] }[];
}

export function validateReport(raw: unknown, evidence: Evidence[]): Result {
  const data = reportSchema.parse(raw);
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const warnings: Result["warnings"] = [];
  let removed = 0;
  function clean<T extends Claim>(items: T[]): T[] {
    return items.flatMap((item) => {
      const refs = [...new Set(item.refs.filter((id) => byId.has(id)))];
      if (refs.length) return [{ ...item, refs }];
      removed++;
      return [];
    });
  }
  const report: Report = {
    needs: clean(data.needs),
    facts: clean(data.facts),
    audit: clean(data.audit),
    questions: clean(data.questions),
    actions: clean(data.actions),
  };
  for (const section of Object.keys(report) as (keyof Report)[]) {
    report[section].forEach((entry, index) => {
      const missing = unsupported(
        entry,
        entry.refs.map((id) => byId.get(id)!),
      );
      if (missing.length) warnings.push({ section, index, missing });
    });
  }
  return { report, removed, warnings };
}
