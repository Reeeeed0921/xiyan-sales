# 汐眼 · 拜访工作台

给水下机器人销售使用的拜访材料核对工具。选择高校、桥梁、水库，或粘贴新材料，编辑后生成报告。点击每条结论下的编号展开原文。题目与业务判断见 [UNDERSTANDING](docs/UNDERSTANDING.md)。

## 本地启动

使用 Node.js 22 和 npm，在仓库根目录运行以下命令。初次配置可复制示例文件，已有 .env.local 时请保留自己的配置。

```sh
npm ci
cp -n .env.example .env.local
npm run dev
```

打开 [本地工作台](http://localhost:3000)。不配置密钥也可直接试用。页面默认展示 A 的 Mock 报告。切换项目后点击「生成 Mock 报告」。粘贴新材料时可分别填写各栏，混合文本也可只填销售随记。各项目草稿只保留在当前页面内存里，刷新即丢失。

| 服务端环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| LLM_BASE_URL | https://open.bigmodel.cn/api/paas/v4 | OpenAI 兼容基址，服务端追加 /chat/completions |
| LLM_MODEL | glm-4.7-flash | 模型标识 |
| LLM_API_KEY | 空 | 仅服务端读取。缺失时显示「未配置 API Key」，禁用模型模式 |

本地开发修改 .env.local 后重启。生产环境在启动时注入变量。切换至「模型分析」并点击生成才会把当前项目材料交给配置的模型服务。状态接口仅检查密钥是否存在，无法确认额度与有效性。请勿提交密钥或将其设为 NEXT_PUBLIC 变量。

## 从材料到报告

- **数据**　data/scenes.ts 保存飞书项目卡、随记、微信。B 的表格节选用制表符表示，保留五个空列。data/recordings.json 保存从三份 Word 提取的文本。无需原始 Word 即可运行。所有内置材料均为题面虚构样例，随前端公开。
- **切分**　lib/evidence.ts 按项目、来源、顺序编号，跳过空行。微信把发送人与消息合并，跳过独立系统提示。text 保留原文，clean 只规范空白、换行和时间戳，保留表格空列。lib/people.ts 从自报姓名和相邻问答生成说话人元数据，证据冲突时保留编号。编号只对当前输入有效。编辑后立即清空旧报告，生成中锁定输入。单次限制为 40000 字符和 600 段。
- **调用**　app/page.tsx 是客户端工作台。唯一 Node 路由 /api/report 的 GET 仅返回 configured，POST 接收 scene 和 materials，在服务端重新切分。lib/prompt.ts 给出产品边界、冲突处理和 JSON 结构。lib/model.ts 发起请求，默认单次超时 90 秒。glm-5.3-flash 使用 low 思考强度，单次超时 240 秒。上游非 2xx 时仅记录并返回状态及脱敏的 code、message。temperature 为 0.2。JSON 解析或结构校验失败时附上上一版和具体错误，最多再请求两次。成功响应的 attempts 统计五节 JSON 生成次数。通过后若有存疑或跨项目混用迹象且还有调用额度，lib/review.ts 针对这些条目再复核一次，包含复核在内最多调用三次。review 标识复核是否完成，复核失败保留初稿和存疑提示。失败时页面提供重新生成按钮，不展示上游原始报错。
- **校验**　lib/schema.ts 定义五组条目与枚举。lib/validator.ts 对照当前输入剔除无效编号、去重，缺少 refs 视作空数组，正文和动作字段中明确写出的有效证据编号也计入引用，没有任何有效引用的条目整条剔除并计数。app/report.tsx 就地展开证据。lib/support.ts 只在本条引用原文及其可展开上下文中检查数字与单位、日期、常见中文姓名和称谓。未匹配项在原处标为「引用存疑」，按结论计数并保留原文。校验时归一中文数字、日期和常见区间，跳过产品型号与证据编号。仅核对材料中识别出的姓名和称谓，编号无法映射时跳过姓名核验。明确日期与星期并列时按日历检查，缺年份时只参考材料中唯一的完整日期年份。此检查不推算相对日期、不解析所有人名别称，也不能判断语义蕴含。数字归属、否定和承诺强度仍需复核。
- **Mock**　lib/mock.ts 在浏览器按通用规则选取材料片段，展示需求、事实、项目卡对账、疑问和动作。对账最多展示六行，判断和行动信息仅作占位。每次加入一条无引用测试项，通过相同校验器剔除。没有按场景写死答案，模型失败也不会自动切回 Mock。

不使用 ISR、Server Actions、Edge、图片优化或应用层缓存。没有数据库、鉴权或限流。公开启用真实模型前请在部署入口限制请求频率、设置调用预算，并确认可向模型发送相关材料。

## 验证

```sh
npm run lint
npm run typecheck
npm test
npm run build
HOSTNAME=127.0.0.1 PORT=3000 npm start
```

构建使用 standalone，postbuild 将静态文件复制到服务目录。生产启动时如需加载本地配置，可在构建后改用以下命令。

```sh
HOSTNAME=127.0.0.1 PORT=3000 node --env-file=.env.local .next/standalone/server.js
```

单元测试使用 Node 测试运行器和注入的模拟响应，不消耗模型额度。真实模型回归时，分别检查 A 的时间戳与预算、B 的按次巡查与单独采购、C 的检查与清理边界。再修改一条输入并重跑，例如删除 C 的 17:10 微信，应不再断言林可无需赴会。记录误判、证据编号和调整后结果。

### 真实模型评测要点

把同一材料改动一处后重跑，记录前后报告、证据编号和误判原因。Mock 只测结构。模型结果中的 warnings 每条包含章节、从零开始的过滤后位置及未匹配词，removed 仅统计无有效引用的剔除项。评测时分别记录两者。

| 输入变化 | 检查重点 |
| --- | --- |
| 删除现场验证证据，只保留实验记录 | 现场效果列入待确认，明确不支持的能力不得承诺 |
| 删除单位或确认主体，保留口头数字 | 不补单位或报价，预算与单价分列 |
| 客户缩小范围并改变日期 | 对账保留新旧依据，明确排除项，区分中间动作和最终承诺 |
| 增加定级请求和禁发渠道 | 有资质第三方判定，动作明确收件人、渠道与限制 |
| 插入其他项目消息和销售推测 | 第四节单列疑似串扰及理由，推测不作为客户需求或更新依据 |

## Vercel

1. 将源码推送到自己的 GitHub 仓库，在 Vercel 导入，选择仓库根目录和 Next.js，使用 Node 22、npm ci 和 npm run build，保留框架默认输出目录。
2. 在目标环境设置上述变量，演示可省略密钥。部署后检查首页、/api/report 和一次完整生成。修改变量后重新部署。
3. 对照平台函数时限和实际模型耗时，尤其是重试路径。发布前从未登录窗口确认作品与仓库均可访问。

## Docker 与 Sealos

```sh
docker build -t xiyan-sales:local .
docker run --rm -p 127.0.0.1:3000:3000 --env-file .env.local xiyan-sales:local
```

仅演示可去掉 --env-file .env.local。Docker Hub 无法连接时可用同版官方镜像。

```sh
docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:22-bookworm-slim -t xiyan-sales:local .
```

镜像仅带 standalone 目录和静态资源，以 node 用户运行。向目标镜像仓库登录后，按集群 CPU 架构构建并推送。下例用于 amd64，替换镜像地址后执行。

```sh
docker buildx build --platform linux/amd64 -t registry.example.com/team/xiyan-sales:v1 --push .
```

在 Sealos 应用管理中新建镜像部署，填入推送的镜像地址，使用镜像默认启动命令，开放容器 HTTP 3000 端口。通过运行环境配置或密钥管理注入三个变量，配置公网域名和 HTTPS。用 /api/report 检查服务存活，再从公网验证编辑、生成和引用展开。
