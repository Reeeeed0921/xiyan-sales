import { ZodError } from "zod";
import type { Evidence } from "./evidence";
import { systemPrompt } from "./prompt";
import { validateReport } from "./validator";

export class AnalysisError extends Error {}
export function configured() {
  return Boolean(process.env.LLM_API_KEY?.trim());
}

async function complete(evidence: Evidence[], retry: boolean): Promise<string> {
  const base = (
    process.env.LLM_BASE_URL || "https://open.bigmodel.cn/api/paas/v4"
  ).replace(/\/+$/, "");
  const response = await fetch(base + "/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(90000),
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.LLM_API_KEY?.trim(),
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "glm-4.7-flash",
      response_format: { type: "json_object" },
      thinking: { type: "disabled" },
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
  if (!response.ok)
    throw new AnalysisError(
      "模型请求失败（HTTP " + response.status + "），请检查服务配置或额度。",
    );
  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

export async function analyze(evidence: Evidence[], call = complete) {
  for (const retry of [false, true]) {
    try {
      return validateReport(JSON.parse(await call(evidence, retry)), evidence);
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof ZodError))
        throw error;
    }
  }
  throw new AnalysisError(
    "模型输出未通过 JSON 结构校验，已重试一次。请重新生成。",
  );
}
