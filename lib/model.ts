import { ZodError } from "zod";
import type { Evidence } from "./evidence";
import { systemPrompt } from "./prompt";
import { validateReport } from "./validator";

interface UpstreamError {
  status: number;
  code: string | number | null;
  message: string;
}

export class AnalysisError extends Error {
  constructor(
    message: string,
    readonly upstream?: UpstreamError,
  ) {
    super(message);
  }
}

async function upstreamFailure(response: Response) {
  const body = await response.json().catch(() => null);
  const error = body?.error ?? body;
  const key = process.env.LLM_API_KEY?.trim();
  function redact(value: string) {
    const masked = key ? value.replaceAll(key, "[REDACTED]") : value;
    return masked
      .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
      .replace(/[\r\n]+/g, " ")
      .slice(0, 1024);
  }
  const code =
    typeof error?.code === "number"
      ? error.code
      : typeof error?.code === "string"
        ? redact(error.code)
        : null;
  const message =
    typeof error?.message === "string"
      ? redact(error.message)
      : "上游未返回可读错误信息";
  const upstream = { status: response.status, code, message };
  console.error("模型请求失败", upstream);
  return new AnalysisError(
    `模型请求失败（HTTP ${response.status}${code === null ? "" : "，code " + code}）${message}`,
    upstream,
  );
}
export function configured() {
  return Boolean(process.env.LLM_API_KEY?.trim());
}

async function complete(evidence: Evidence[], retry: boolean): Promise<string> {
  const base = (
    process.env.LLM_BASE_URL || "https://open.bigmodel.cn/api/paas/v4"
  ).replace(/\/+$/, "");
  const model = process.env.LLM_MODEL?.trim() || "glm-4.7-flash";
  const response = await fetch(base + "/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(model === "glm-5.3-flash" ? 240_000 : 90_000),
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.LLM_API_KEY?.trim(),
    },
    body: JSON.stringify({
      model,
      response_format: { type: "json_object" },
      // GLM-5.3 Flash rejects disabled thinking (upstream code 1210).
      ...(model === "glm-5.3-flash" ? { reasoning_effort: "low" } : {}),
      ...(model === "glm-4.7-flash" ? { thinking: { type: "disabled" } } : {}),
      messages: [
        {
          role: "system",
          content:
            systemPrompt +
            (retry
              ? "\n前一次格式错误，请核对所有字段名、枚举和数组，返回完整 JSON。"
              : ""),
        },
        { role: "user", content: JSON.stringify(evidence) },
      ],
    }),
  });
  if (!response.ok) throw await upstreamFailure(response);
  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

export async function analyze(evidence: Evidence[], call = complete) {
  for (const retry of [false, true]) {
    try {
      return validateReport(JSON.parse(await call(evidence, retry)), evidence);
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new AnalysisError("等待模型响应超时，请稍后重试。");
      }
      if (!(error instanceof SyntaxError || error instanceof ZodError))
        throw error;
    }
  }
  throw new AnalysisError(
    "模型输出未通过 JSON 结构校验，已重试一次。请重新生成。",
  );
}
