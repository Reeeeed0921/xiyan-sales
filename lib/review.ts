import { z } from "zod";
import type { Evidence } from "./evidence";
import { validateReport, type Result } from "./validator";
import { reportSchema } from "./schema";

export function reviewItems(result: Result) {
  const items = [...result.warnings];
  const unrelated = new Set(
    result.report.questions.flatMap((q) => ("reason" in q ? q.refs : [])),
  );
  for (const section of ["facts", "actions"] as const) {
    result.report[section].forEach((row, index) => {
      if (
        (row.refs.some((ref) => unrelated.has(ref)) ||
          /另一个?项目|其他项目|别的项目|疑似串扰|串入/.test(row.text)) &&
        !items.some((x) => x.section === section && x.index === index)
      )
        items.push({ section, index, missing: ["检查是否混入其他项目"] });
    });
  }
  return items.map(({ section, index, missing }, id) => ({
    id,
    section,
    index,
    missing,
    entry: result.report[section][index],
  }));
}
const change = z.object({
  id: z.number().int().nonnegative(),
  text: z.string().trim().min(1),
  refs: z.array(z.string()).min(1),
  time: z.string().trim().min(1).optional(),
  constraints: z.string().trim().min(1).optional(),
});
const correctionSchema = z.object({ changes: z.array(z.unknown()) });

// Recheck only flagged entries. A failed review cannot erase the validated draft.
export function applyReview(
  result: Result,
  evidence: Evidence[],
  raw: unknown,
): Result {
  const items = reviewItems(result);
  const draft = structuredClone(result.report);
  const ids = new Set(evidence.map((e) => e.id));
  const seen = new Set<number>();
  for (const proposed of correctionSchema.parse(raw).changes) {
    const parsed = change.safeParse(proposed);
    if (!parsed.success) continue;
    const { id, ...patch } = parsed.data;
    const item = items[id];
    if (!item || seen.has(id)) continue;
    seen.add(id);
    if (
      !patch.refs.some((ref) => item.entry.refs.includes(ref)) ||
      patch.refs.some((ref) => !ids.has(ref))
    )
      continue;
    const row = draft[item.section][item.index];
    const updated = { ...row, ...patch };
    if (!reportSchema.shape[item.section].element.safeParse(updated).success)
      continue;
    Object.assign(row, patch);
  }
  const checked = validateReport(draft, evidence);
  // Filtering an action shifts warning indexes. Never apply such a patch to the original positions.
  if (checked.removed) return result;
  for (const w of checked.warnings) {
    if (
      !result.warnings.some(
        (old) =>
          old.section === w.section &&
          old.index === w.index &&
          w.missing.every((m) => old.missing.includes(m)),
      )
    ) {
      Object.assign(
        draft[w.section][w.index],
        result.report[w.section][w.index],
      );
    }
  }
  return {
    ...result,
    ...validateReport(draft, evidence),
    removed: result.removed,
  };
}
