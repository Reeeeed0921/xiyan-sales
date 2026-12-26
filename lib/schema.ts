import { z } from "zod";
import { sceneIds } from "./evidence";
export const requestSchema = z
  .strictObject({
    scene: z.enum(sceneIds),
    materials: z.strictObject({
      项目卡: z.string(),
      微信: z.string(),
      随记: z.string(),
      录音: z.string(),
      未注明渠道: z.string().optional(),
    }),
  })
  .refine(({ materials }) => {
    const size = Object.values(materials).join("").length;
    return size <= 40000 && Object.values(materials).some((v) => v?.trim());
  });
const field = z.string().trim().min(1);
const claim = z.strictObject({
  text: field,
  refs: z.array(z.string()).default([]),
});
export const reportSchema = z.strictObject({
  needs: z.array(claim),
  facts: z.array(
    claim.extend({
      type: z.enum(["客户原话", "销售推测", "未确认", "互相冲突", "沟通记录"]),
      role: z.enum(["客户", "销售", "内部同事", "第三方", "未确认"]).optional(),
    }),
  ),
  audit: z.array(
    claim.extend({ field: field, status: z.enum(["保留", "需更新", "存疑"]) }),
  ),
  questions: z.array(
    z.union([
      claim,
      claim.extend({
        type: z.literal("疑似串扰"),
        reason: field,
      }),
    ]),
  ),
  actions: z.array(
    claim.extend({
      target: field,
      time: field,
      channel: field,
      constraints: field,
    }),
  ),
});
export type Report = z.infer<typeof reportSchema>;
export type Claim = z.infer<typeof claim>;
