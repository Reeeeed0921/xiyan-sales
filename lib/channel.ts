import type { Evidence } from "./evidence";
import type { Report } from "./schema";

// The message source is not an instruction about how to send a follow-up.
export function verifiedChannel(
  action: Report["actions"][number],
  rows: Evidence[],
) {
  const channel = action.channel;
  if (/^(?:未确认|材料未提及|需先确认|待定|未指定|未提及)$/.test(channel))
    return channel;
  const channels = [
    [/群/, /群/],
    [
      /个人微信|私聊|单聊|微信私信/,
      /个人微信|私聊|单聊|私信|微信单独|单独.{0,5}微信/,
    ],
    [/微信/, /微信/],
    [/邮件|邮箱|email/i, /邮件|邮箱|email/i],
    [/电话|手机/, /电话|手机/],
    [/短信/, /短信/],
    [/现场|当面|线下/, /现场|当面|线下/],
    [/钉钉/, /钉钉/],
    [/飞书/, /飞书/],
    [/企微/, /企微|企业微信/],
  ] as const;
  const clauses = rows
    .filter((r) => r.source !== "未注明渠道" && action.refs.includes(r.id))
    .flatMap((r) => r.clean.split(/[，。！？；\n]/))
    .filter(
      (c) => !/(?:别|不要|不能|禁止|不用|不发|不得|压缩|看不清|不走)/.test(c),
    );
  const rule = channels.find(([name]) => name.test(channel));
  if (!rule)
    return clauses.some((c) => c.includes(channel)) ? channel : "需先确认";
  const supported = clauses.some(
    (c) =>
      rule[1].test(c) &&
      /发|传|用|给|联系|打|回|提交|通知|同步|沟通|走|寄|转|渠道|私聊/.test(c),
  );
  if (!supported) {
    if (
      /个人微信|微信私信/.test(channel) &&
      clauses.some((c) => /发.{0,4}微信|微信.{0,4}发/.test(c))
    )
      return "微信";
    return "需先确认";
  }
  const label = channel.split(/[（(，,、或]/)[0].trim();
  if (clauses.some((c) => c.includes(label))) return label;
  if (label.includes("群")) return "群聊";
  return rule[0].exec(label)?.[0] || "需先确认";
}
