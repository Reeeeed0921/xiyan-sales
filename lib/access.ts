import { timingSafeEqual } from "node:crypto";
function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}
export function checkAccess(request: Request) {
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
}
