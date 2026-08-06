# libtv_agent_skill

面向 LibTV + MiniMax H3 短广告生产的双版本 Agent Skill：

- `libtv-minimax-h3-codex`：Codex 专用。可直接使用 Codex 的看图、生图、文件处理与 LibTV CLI 能力。
- `libtv-minimax-h3-openclaw`：OpenClaw 优化版。只读规划、审查和诊断不触发付费测试；开始生图、写画布或运行 H3 等生产动作前，必须完成一张获授权的真实 9:16 测试图及来源校验。

两套技能都来自一个 30 秒小青柑广告从 v1 到 v3.3 的实际迭代，固化了分镜时长、首尾帧、物理连续性、静音 H3、逐句 TTS、连续 BGM、直切转场、二维码尾卡和平台兼容排查方法。案例已匿名化，不包含客户联系方式、二维码或私有标识。

> 本仓库是非官方社区项目，与 LibTV、MiniMax、OpenClaw 及其运营主体不存在隶属、合作、认证或背书关系。产品名仅用于说明兼容目标；实际能力、费用与使用条款以各平台当前官方信息为准。

## 目录

```text
skills/
├─ libtv-minimax-h3-codex/
└─ libtv-minimax-h3-openclaw/
```

## 安装

### 前置条件

- 已安装 Node.js，并可直接运行 `node`。OpenClaw 版校验器只使用 Node 标准库，不依赖 Python 或第三方 npm 包。
- 已安装并配置 OpenClaw；当前版本的 `openclaw infer image generate --help` 必须提供 `--model`、`--prompt`、`--aspect-ratio`、`--count`、`--output-format`、`--timeout-ms`、`--output` 和 `--json`。
- OpenClaw 中至少配置一个可用生图 Provider，并能通过 `image_generate action=list` 或 `openclaw infer image providers --json` 查到。API key、Token 和认证文件不得放入本仓库。
- 生产模式需要官方 LibTV CLI、有效登录态、明确的 workspace/project，以及用户对冒烟生图和后续付费生成的逐阶段授权。

先克隆仓库：

```bash
git clone https://github.com/OuWayHey/libtv_agent_skill.git
```

Codex：把 `skills/libtv-minimax-h3-codex` 整个目录复制到 Codex 的个人或项目 Skill 目录，保持目录名不变。

OpenClaw：仓库根目录不是单一 Skill，不能直接把整仓当作一个 Git Skill 安装。请从克隆后的子目录安装：

```bash
openclaw skills install ./libtv_agent_skill/skills/libtv-minimax-h3-openclaw --as libtv-minimax-h3-openclaw
```

## 使用

在 Codex 中：

```text
使用 $libtv-minimax-h3-codex，把这份产品资料整理成 30 秒竖屏广告，并在 LibTV 中搭建可执行工作流。
```

在 OpenClaw 中：

```text
使用 $libtv-minimax-h3-openclaw，先验证生图接口，再制作这条 LibTV MiniMax H3 广告。
```

## 关键兼容边界

- LibTV 的模型、字段、时长和输入数量必须在每次执行时实时查询，不以仓库内快照代替当前 schema。
- 2026-08-06 的 LibTV CLI 1.1.1 实查中，H3 曾短暂出现在可选列表，随后从同一账号的列表消失；精确 key 仍能读到 5–15 秒、768P/2K 的残留 schema。能读 schema 不等于模型当前可选。只有 H3 同时出现在实时可选列表、完整 schema 可读、未运行节点回读正常时，才允许进入付费生成。
- 当前 H3 schema 没有可确认的音频关闭字段。Prompt 负责要求静音，最终合成必须再弃用或静音 H3 原声。
- 手机号、二维码、包装小字、精确字幕和精确尾卡不得交给生成式视频模型重绘。
- OpenClaw 的 `image_generate` 只有在至少一个生图 Provider 可用时才出现；仅配置环境变量不算验收完成，必须真实生成并校验输出。
- OpenClaw 聊天生图是异步任务；task id 不是成品。OpenClaw 版门禁改用官方 headless `infer image generate --json --output` 取得可核验文件，并从稳定 JSON envelope 读取实际 Provider、模型和输出元数据。
- 生图 Provider 可能忽略或归一化比例、尺寸和格式；校验器固定请求 PNG 9:16，并以实际 PNG 宽高生成归一化记录。CLI help 或核心 JSON 字段缺失时 fail closed，不猜测兼容行为。
- OpenClaw 版的验证收据固定写到目标项目的 `.libtv-minimax-h3/imagegen-verification.json`；冒烟生成后必须实际看图并用 `record-visual-check` 记录“一杯、一青柑、无文字、无 Logo、无人物”，否则最终复核失败。`.libtv-minimax-h3/`、`.libtv/`、环境变量文件、日志和常见私钥格式均应保持未跟踪。

OpenClaw 官方参考：[Image generation](https://github.com/openclaw/openclaw/blob/main/docs/tools/image-generation.md)、[Inference CLI](https://github.com/openclaw/openclaw/blob/main/docs/cli/infer.md)、[Skills](https://github.com/openclaw/openclaw/blob/main/docs/tools/skills.md)。

## 许可证

MIT

