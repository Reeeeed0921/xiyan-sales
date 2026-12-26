import { checklist, isolateNumbers, completeCoverage } from "./checklist";
import { ZodError } from "zod";
import type { Evidence } from "./evidence";
import { reviewItems, applyReview } from "./review";
import { reviewPrompt, systemPrompt } from "./prompt";
import { validateReport, type Result } from "./validator";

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
    this.name = "AnalysisError";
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

interface Correction {
  previous: string;
  issues: string;
}
async function complete(
  evidence: Evidence[],
  retry: boolean,
  correction?: Correction,
  items?: ReturnType<typeof reviewItems>,
  signal?: AbortSignal,
): Promise<string> {
  const rows = evidence.map(({ text, clean, ...meta }) => ({
    ...meta,
    text: clean || text,
  }));
  return requestCompletion(
    [
      {
        role: "system",
        content: items
          ? reviewPrompt
          : systemPrompt +
            "\n生成前核对清单（证据索引）" +
            JSON.stringify(checklist(evidence)),
      },
      {
        role: "user",
        content: JSON.stringify(items ? { evidence: rows, items } : rows),
      },
      ...(retry && correction
        ? [
            { role: "assistant", content: correction.previous },
            {
              role: "user",
              content:
                "上次输出校验失败。仅修复下列结构问题，保留有依据的事实。返回完整五个数组的 JSON 对象，不要代码围栏。错误详情：" +
                correction.issues,
            },
          ]
        : []),
    ],
    signal,
  );
}

export async function requestCompletion(
  messages: { role: string; content: string }[],
  signal?: AbortSignal,
) {
  const base = (
    process.env.LLM_BASE_URL || "https://open.bigmodel.cn/api/paas/v4"
  ).replace(/\/+$/, "");
  const model = process.env.LLM_MODEL?.trim() || "glm-4.7-flash";
  const timeout = AbortSignal.timeout(
    model === "glm-5.3-flash" ? 240_000 : 90_000,
  );
  const response = await fetch(base + "/chat/completions", {
    method: "POST",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + process.env.LLM_API_KEY?.trim(),
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      // GLM-5.3 Flash rejects disabled thinking (upstream code 1210).
      ...(model === "glm-5.3-flash" ? { reasoning_effort: "low" } : {}),
      ...(model === "glm-4.7-flash" ? { thinking: { type: "disabled" } } : {}),
      messages,
    }),
  });
  if (!response.ok) throw await upstreamFailure(response);
  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

export async function analyze(
  evidence: Evidence[],
  call = complete,
  progress?: (step: number) => void,
  signal?: AbortSignal,
) {
  let correction: Correction | undefined;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let previous = "";
    try {
      signal?.throwIfAborted();
      previous = await call(
        evidence,
        attempt > 1,
        correction,
        undefined,
        signal,
      );
      const result = validateReport(JSON.parse(previous), evidence);
      progress?.(2);
      const reviewed = await reviewDraft(
        evidence,
        result,
        attempt,
        call,
        signal,
      );
      signal?.throwIfAborted();
      progress?.(3);
      const final = validateReport(
        isolateNumbers(completeCoverage(reviewed.report, evidence), evidence),
        evidence,
      );
      return {
        ...reviewed,
        ...final,
        removed: reviewed.removed + final.removed,
      };
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError")
        throw new AnalysisError("等待模型响应超时，请稍后重试。");
      if (!(error instanceof ZodError || error instanceof SyntaxError))
        throw error;
      const issues =
        error instanceof ZodError
          ? error.issues
              .slice(0, 15)
              .map(
                (issue) =>
                  issue.path.join(".") +
                  " " +
                  issue.message +
                  (issue.code === "invalid_union"
                    ? JSON.stringify(issue.errors)
                    : ""),
              )
              .join("\n")
          : error.message;
      correction = { previous, issues: issues.slice(0, 3000) };
    }
  }
  throw new AnalysisError(
    "报告格式暂时不符合要求，已自动重试两次。请点击重新生成。",
  );
}

export async function reviewDraft(
  evidence: Evidence[],
  result: Result,
  attempt: number,
  call = complete,
  signal?: AbortSignal,
) {
  const items = reviewItems(result);
  if (attempt === 3 || !items.length) return { ...result, attempts: attempt };
  try {
    const raw = await call(evidence, false, undefined, items, signal);
    return {
      ...applyReview(result, evidence, JSON.parse(raw)),
      attempts: attempt,
      review: "completed",
    };
  } catch {
    return { ...result, attempts: attempt, review: "failed" };
  }
}
