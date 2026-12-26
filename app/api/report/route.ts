import { checkAccess } from "../../../lib/access";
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
  const denied = checkAccess(request);
  if (denied) return denied;
  const parsed = requestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return fail("请检查材料格式并输入 1 至 40000 字。", 400);
  const evidence = splitEvidence(parsed.data.scene, parsed.data.materials);
  if (evidence.length > 600) return fail("材料超过 600 段，请分批提交。", 400);
  if (request.headers.get("accept") === "application/x-ndjson") {
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream({
        async start(controller) {
          const send = (value: unknown) => {
            if (controller.desiredSize !== null && !request.signal.aborted)
              controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"));
          };
          try {
            send({ step: 1 });
            const result = await analyze(
              evidence,
              undefined,
              (step) => send({ step }),
              request.signal,
            );
            send({ result });
          } catch (error) {
            send({
              error:
                error instanceof AnalysisError && !error.upstream
                  ? error.message
                  : "模型分析失败，请稍后重试。",
            });
          } finally {
            if (controller.desiredSize !== null && !request.signal.aborted)
              controller.close();
          }
        },
      }),
      {
        headers: {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      },
    );
  }
  try {
    return Response.json(
      await analyze(evidence, undefined, undefined, request.signal),
    );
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
