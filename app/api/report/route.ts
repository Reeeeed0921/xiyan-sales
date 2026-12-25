import { timingSafeEqual } from "node:crypto";
import { splitEvidence } from "../../../lib/evidence";
import { analyze, AnalysisError, configured } from "../../../lib/model";
import { requestSchema } from "../../../lib/schema";

export const maxDuration = 300;

export function GET() {
  return Response.json({
    configured: configured(),
    requiresCode: Boolean(process.env.REPORT_ACCESS_CODE?.trim()),
  });
}
function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}
export async function POST(request: Request) {
  if (!configured()) return fail("未配置 API Key", 503);
  const code = process.env.REPORT_ACCESS_CODE?.trim();
  if (code) {
    const expected = Buffer.from("Bearer " + encodeURIComponent(code));
    const supplied = Buffer.from(request.headers.get("authorization") ?? "");
    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    )
      return fail("访问码不正确，请重新输入。", 403);
  }
  if (!request.headers.get("content-type")?.includes("application/json"))
    return fail("请提交 JSON", 415);
  const parsed = requestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return fail("请检查材料格式并输入 1 至 40000 字。", 400);
  const evidence = splitEvidence(parsed.data.scene, parsed.data.materials);
  if (evidence.length > 600) return fail("材料超过 600 段，请分批提交。", 400);
  try {
    return Response.json(await analyze(evidence));
  } catch (error) {
    if (error instanceof AnalysisError && error.upstream) {
      return Response.json(
        { error: error.message, upstream: error.upstream },
        { status: 502 },
      );
    }
    return fail(
      error instanceof AnalysisError
        ? error.message
        : "模型服务连接失败或超时，请稍后重试。",
      502,
    );
  }
}
