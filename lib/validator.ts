import type { Evidence } from "./evidence";
import { reportSchema, type Claim, type Report } from "./schema";
export interface Result {
  report: Report;
  removed: number;
}
export function validateReport(raw: unknown, evidence: Evidence[]): Result {
  const data = reportSchema.parse(raw);
  const allowed = new Set(evidence.map((e) => e.id));
  let removed = 0;
  function clean<T extends Claim>(items: T[]): T[] {
    return items.flatMap((item) => {
      const refs = [...new Set(item.refs.filter((id) => allowed.has(id)))];
      if (refs.length) return [{ ...item, refs }];
      removed++;
      return [];
    });
  }
  const report = {
    needs: clean(data.needs),
    facts: clean(data.facts),
    audit: clean(data.audit),
    questions: clean(data.questions),
    actions: clean(data.actions),
  };
  return { report, removed };
}
