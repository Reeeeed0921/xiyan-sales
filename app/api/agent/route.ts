import { z } from "zod";
import { checkAccess } from "../../../lib/access";
import {
  checkPromises,
  findGaps,
  splitSentences,
  comparisonSchema,
  updateGaps,
} from "../../../lib/agent";
import {
  appendMaterial,
  updateReport,
  updateFailure,
} from "../../../lib/increment";
import { splitEvidence, sources } from "../../../lib/evidence";
import { configured } from "../../../lib/model";
import { reportSchema, requestSchema } from "../../../lib/schema";
import { validateReport } from "../../../lib/validator";

export const maxDuration = 300;
const schema = z.strictObject({
  context: requestSchema,
  report: reportSchema,
  task: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("update"),
      source: z.enum(sources).default("未注明渠道"),
      text: z.string().trim().min(1).max(40000),
    }),
    z.strictObject({
      kind: z.literal("gaps"),
      comparison: comparisonSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("check"),
      text: z.string().trim().min(1).max(3000),
    }),
  ]),
});
export async function POST(request: Request) {
  const denied = checkAccess(request);
  if (denied) return denied;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  const invalid = () =>
    Response.json(
      { error: "请检查输入和当前报告，材料须在 40000 字、600 段以内。" },
      { status: 400 },
    );
  if (!parsed.success) return invalid();
  const { context, task } = parsed.data;
  if (!configured() && task.kind !== "update")
    return Response.json({ error: "未配置 API Key" }, { status: 503 });
  const evidence = splitEvidence(context.scene, context.materials);
  if (!evidence.length || evidence.length > 600) return invalid();
  const { report, removed } = validateReport(parsed.data.report, evidence);
  if (removed) return invalid();
  try {
    switch (task.kind) {
      case "update": {
        const delta = appendMaterial(context, task.source, task.text, evidence);
        if (!delta) return invalid();
        const stored = { materials: delta.materials, added: delta.added };
        try {
          if (!configured()) throw new TypeError();
          const change = await updateReport(
            report,
            delta.evidence,
            delta.added,
          );
          return Response.json({ ...change, ...stored });
        } catch (error) {
          return Response.json({
            ...stored,
            changes: [],
            result: validateReport(report, delta.evidence),
            manual: updateFailure(error),
          });
        }
      }
      case "gaps":
        return Response.json(
          task.comparison
            ? await updateGaps(evidence, report, task.comparison)
            : await findGaps(evidence, report),
        );
      case "check": {
        const length = splitSentences(task.text).length;
        if (!length || length > 40)
          return Response.json(
            { error: "请提交 1 到 40 句待检话术。" },
            { status: 400 },
          );
        return Response.json({
          checks: await checkPromises(task.text, evidence, report),
        });
      }
    }
  } catch (error) {
    return Response.json(
      { error: updateFailure(error) + "，请重试。原报告未更改。" },
      { status: 502 },
    );
  }
}
