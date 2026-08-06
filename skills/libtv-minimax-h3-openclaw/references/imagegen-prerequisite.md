# OpenClaw 生图接口生产门禁

## 适用边界

- **只读任务**：规划、审查、诊断、读取现有素材、检查已有收据。不得触发生图，也不要求先有收据。
- **生产任务**：生成或编辑参考图，创建、修改、绑定或运行 LibTV/H3 节点，交付新的广告生产产物。开始前必须通过本门禁。
- `openclaw infer image providers --json`、`image_generate action=list`、CLI `--help` 和 `check-receipt` 都是只读检查；`image_generate action=generate` 与 `openclaw infer image generate` 可能计费，必须先获明确授权。

## 为什么生产前必须验收

H3 图生视频依赖可靠首帧或首尾帧。仅能写 Prompt、看见 API key 或知道模型名称，都不能证明当前 OpenClaw 实例真的能生成并返回可用图片。

OpenClaw 官方说明：`image_generate` 只有在至少一个生图 Provider 可用时才出现在工具列表；聊天工具支持 `action=list`。聊天生成是异步任务，不能把 task id 当成输出。官方 headless 接口是 `openclaw infer image generate`，其 `--json` 稳定 envelope 至少包含 `ok`、`capability`、`transport`、`provider`、`model`、`attempts` 和 `outputs`，自动化应从 `outputs` 读取真实文件路径和媒体元数据。参考：

- https://github.com/openclaw/openclaw/blob/main/docs/tools/image-generation.md
- https://github.com/openclaw/openclaw/blob/main/docs/cli/infer.md
- https://github.com/openclaw/openclaw/blob/main/docs/tools/skills.md

## Gate 0.1：工具可见

在生产模式下，检查当前 Agent 工具列表是否有 `image_generate`。没有时停止生产，并让操作者根据当前 OpenClaw 配置 schema 完成以下任一方式；只读模式只报告缺失，不自动配置：

- 配置 `agents.defaults.imageGenerationModel` 或当前版本对应的图片媒体模型字段。
- 为该模型配置可用 Provider 凭据。
- 使用 OpenAI ChatGPT/Codex OAuth 等官方支持的认证路径。
- 安装能够注册同一核心 `image_generate` 工具契约的受信 Provider 插件。

不要把 API key 写进 Skill、Prompt、日志或验证收据，也不要为了诊断自动运行一次付费生图。

## Gate 0.2：列出当前能力

在聊天工具入口调用：

```text
/tool image_generate action=list
```

也可以在终端只读查询：

```bash
openclaw infer image providers --json
```

至少一个 Provider/模型必须显示为已配置并可用。记录项目准备采用的精确 `provider/model` 和当前支持的尺寸/比例提示。若返回列表为空、认证失败或模型不可用，停止生产。列表通过仍不等于真实生成通过。

## Gate 0.3：授权后运行真实 9:16 冒烟测试

先告诉用户单张冒烟图也可能消耗 Provider 额度，并取得对本次调用的明确授权。没有授权时停在 Gate 0.2，不能因用户只是调用了本 Skill 就推定授权。

授权后，使用项目正式准备采用的精确模型运行：

```bash
node {baseDir}/scripts/verify_imagegen.mjs smoke-test \
  --project-root "/absolute/project" \
  --model "provider/model"
```

不要先在聊天里生成一张图再把路径交给校验器。`smoke-test` 自己执行以下官方主命令，并把输出固定在显式项目根下：

```text
openclaw infer image generate --model <provider/model> --prompt <固定测试提示> --aspect-ratio 9:16 --count 1 --output-format png --timeout-ms <值> --output <项目内固定路径> --json
```

脚本会先只读调用同一子命令的 `--help`。若当前 CLI 不含 `--model`、`--prompt`、`--aspect-ratio`、`--count`、`--output-format`、`--timeout-ms`、`--output` 或 `--json`，它会在付费调用之前 fail closed。不要猜参数、改用非官方 HTTP 或放宽校验。

必须检查：

- CLI JSON 是单个有效 JSON 文档，核心字段齐全，且 `ok=true`、`capability=image.generate`。
- 实际 Provider/模型与精确请求一致，没有失败回退；输出路径就是项目内本次新建的固定路径。
- 文件是非符号链接的真实 PNG，CRC、压缩数据、尺寸和哈希均有效。
- 是纵向 9:16 或相对误差不超过 4% 的 Provider 邻近尺寸，最短边至少 512 像素。
- 画面确实恰好一只杯子、一个青柑，且没有文字、Logo 或人物，证明 Prompt 被执行，而不是复用旧缓存。
- 收据包含实际 Provider/模型、从 CLI 输出元数据与解码 PNG 得出的 applied settings，以及请求 9:16 到实际宽高的 normalization。CLI JSON 缺少建立这些证据所需的字段时失败，不靠手填补齐。

## Gate 0.4：复核固定收据

`smoke-test` 成功后已经把收据写到显式项目根下的固定位置：

```text
<project-root>/.libtv-minimax-h3/imagegen-verification.json
```

命令不接受任意 `--receipt` 或外部 `--input`；项目根、验证目录、收据和输出路径任一层出现符号链接都会拒绝。收据不保存 Prompt 正文、URL、Token 或完整 CLI JSON，只保存必要字段、脱敏摘要和证据哈希。

实际看图并满足上述五项视觉标准后，先显式记录人工验收：

```bash
node {baseDir}/scripts/verify_imagegen.mjs record-visual-check \
  --project-root "/absolute/project" \
  --expected-model "provider/model" \
  --confirm "one-cup,one-green-mandarin,no-text,no-logo,no-people"
```

`record-visual-check` 不调用 Provider，但会在覆盖当前收据前把旧收据改名保留。未记录视觉确认时，最终复核必须 fail closed。随后运行：

```bash
node {baseDir}/scripts/verify_imagegen.mjs check-receipt \
  --project-root "/absolute/project" \
  --expected-model "provider/model" \
  --max-age-hours 24
```

`check-receipt` 完全只读且不调用 Provider。它重新校验收据年龄、模型、文件路径、符号链接、PNG 结构、几何和 SHA-256。所有数值参数与收据数值都必须是有限数；`NaN`、`Infinity` 和 `-Infinity` 一律失败。

## Gate 0.5：运行期间的失效条件

出现任一情况，收据作废并重新验证：

- 更换 Provider 或模型。
- 输出文件被覆盖、移动或哈希变化。
- 收据超过 24 小时，或项目要求更短时效。
- Provider 返回的应用尺寸/比例发生变化。
- 首次正式参考图生成失败、认证过期或配额错误。
- OpenClaw 重启后 `image_generate` 不再出现在工具列表。
- OpenClaw 更新后 `infer image generate --help` 或稳定 JSON envelope 不再满足校验器要求。

## 失败报告模板

```text
OpenClaw 生图前置门禁未通过，广告生产已停止。
失败步骤：Gate 0.x
观察结果：工具缺失 / 无可用 Provider / 真实生成失败 / 输出比例或哈希校验失败
需要处理：配置并验证一个可用 image_generate Provider，或升级到具备所需 infer CLI/JSON 契约的 OpenClaw 版本，然后重新运行 Gate 0。
未执行：未生成正式参考图，未创建或运行 H3 节点，未消耗视频生成额度。
```

若失败发生在 `--help`、Provider 列表或收据复核阶段，还应明确“未调用付费生图”；若 Provider 已返回图片但后续校验失败，则不能承诺该次没有产生生图费用。

不得静默改用网页、生图脚本或虚构接口绕过此门禁。若用户明确提供另一个外部接口，必须先把它接入 OpenClaw 的可调用工具表，并用同一真实输出流程验收。
