# anime-prompt-toolkit

面向二次元生图与 ComfyUI 工作流的本地提示词工具包：自然语言提示词翻译机、提示词速查手册、两套 ComfyUI 工作流，以及对应的实测部署笔记。

全部为本地静态文件 / 本地 Python 服务，无需 API Key，不占用显存。

## 模型适配说明

- **最适配的模型类型**：本工具包中的 Booru 标签结构、角色/作品指向，以及带 `@` 前缀的画师标签（如 `@artist`），主要针对 **Anima** 等采用 Danbooru/Gelbooru 标签体系训练的二次元模型设计，在这些模型上能发挥最直接的风格与角色控制效果。
- **跨模型复用提示**：自然语言翻译机、构图/场景/服饰/表情词表及工作流思路也可作为其他二次元生图流程的参考或底稿，但不同模型对 `@` 前缀、角色词库、质量词（如 `score_*`）和权重语法的支持程度不同——若在其他模型或平台上使用，建议先去掉 `@` 前缀或改用通用画风/自然语言描述测试，避免出现标签失效或画风偏移。

## 目录结构

```text
anime-prompt-toolkit/
├── Anima翻译机/
│   ├── server.py               # 本地网页后端（仅标准库，requests 可选）
│   ├── index.html              # 翻译机前端
│   └── anima_dict.json         # 离线词典（角色 / 画师 / 专词）
├── Anima_Prompt_Lookup.html    # 提示词速查手册（单文件）
├── Anima_Anime_NSFW_T2I.json   # ComfyUI 文生图工作流
├── Anima_Anime_Ref.json        # ComfyUI 参考图重绘工作流
├── README_Anima_Uncensor.md    # 模型清单与实测参数笔记
├── 启动Anima自然语言翻译机.bat  # Windows 启动脚本
└── .gitignore
```

## 快速开始

### 1. 提示词翻译机（自然语言 → 二次元标签）

要求：Python 3.9+。联网引擎需要 `requests`（缺失时自动回退），离线词典引擎无第三方依赖。

```bat
:: Windows
启动Anima自然语言翻译机.bat
```

```bash
# 或者手动启动
python Anima翻译机/server.py
```

启动后会自动在浏览器打开 `http://127.0.0.1:<端口>/`。

- 可指定解释器：设置环境变量 `ANIMA_PYTHON` 为 `python.exe` 的完整路径。
- **双引擎**：联网时调用 Google / MyMemory 公共翻译接口 + 内置专词保护替换；断网时使用纯离线词典，秒出标准英文标签。
- 自动附带配套负面提示词。
- 历史记录保存在 `Anima翻译机/history.json`（仅存本机，已被 `.gitignore` 忽略，不会进入仓库）。

### 2. 提示词速查手册

直接用浏览器打开 `Anima_Prompt_Lookup.html`，单文件、纯前端，无需服务器。包含作品分区、角色/画师查询、自定角色捏人、正负提示词拼装台。

### 3. ComfyUI 工作流

把 `Anima_Anime_NSFW_T2I.json` 与 `Anima_Anime_Ref.json` 拖入 ComfyUI 工作流菜单即可。所需模型、节点与实测参数见 [README_Anima_Uncensor.md](README_Anima_Uncensor.md)。

- 参考图工作流依赖自定义节点 `ComfyUI-Cosmos-Reference`。
- 模型权重文件体积大，**未随本仓库分发**，请按笔记中的清单自行获取；模型遵循各自上游许可。

## 未包含的内容

- 模型权重（`*.safetensors`、`*.ckpt`、`*.pt`、`*.pth`）
- 本机使用记录 `history.json`
- `__pycache__`、虚拟环境等运行产物

## 说明与开源协议

- 词典与手册数据为人工整理，角色、作品、画师名称归各自版权方所有。
- 若准备正式公开，建议在 GitHub 创建仓库时直接附加一份开源协议（如常用的 **MIT License**）。