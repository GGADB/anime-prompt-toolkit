# Anima 二次元破甲 本地部署说明（清理后）

## 1. 当前保留的文件

```
ComfyUI\models\
├── diffusion_models\
│   ├── anima-aesthetic-v1.1.safetensors      3.90 GB   ← 二次元主力底模（官方）
│   └── qwen_image_2.1_int8_convrot.safetensors 6.76 GB  ← 原有，Qwen-Image 2.1 工作流用
├── text_encoders\
│   └── qwen_3_06b_base.safetensors           1.11 GB   ← Anima 官方 TE，必需
├── vae\
│   ├── qwen_image_vae.safetensors            0.24 GB   ← Anima 官方 VAE（16ch），必需
│   └── qwen_image_2.1_vae_bf16.safetensors   0.63 GB   ← 原有，但 64ch 与 Anima 不兼容
├── clip\clip_l.safetensors                   0.23 GB   ← 原有
└── workflows\
    ├── Anima_Anime_NSFW_T2I.json             ← 文生图（当前可用）
    ├── Anima_Anime_Ref.json                  ← 参考图图生图 / 去码
    └── README_Anima_Uncensor.md
```

ComfyUI 工作流菜单里同名可用。

## 2. 已删除（多余 / 写实路线）

| 文件 | 原因 |
|---|---|
| `Anima_Uncensor_Merge_v1.safetensors` (3.89 GB) | 底子是 realistic finetune，出图半写实油画风，不是二次元 |
| `Anima_Uncensored_Merge_Diff_V1.safetensors` (1.14 GB) | 在写实底模上训的 LoRA，挂上去会把二次元拉回写实 |
| `Anima_Uncensor_T2I.json` / `Anima_Uncensor_Ref.json` | 引用上面被删模型，已合并为二次元版 |
| `anima_uncensor*.json`（Civitai 官方工作流） | 依赖 Nvidia RTX / KJNodes / Easy-Use，本机跑不了 |

需要时可从下列地址重下：

```
https://hf-mirror.com/jspsoli/Anima_Uncensor_Merge/resolve/main/Anima_Uncensor_Merge_v1.safetensors
  SHA256 861077d98bda3aef26aa8618f247097b396fb5a4065426ac3d715d5b1ee956e1
https://hf-mirror.com/jspsoli/Anima_Uncensor_Merge/resolve/main/Anima_Uncensored_Merge_Diff_V1.safetensors
```

## 3. 参数（实测出来的）

| 项 | 值 | 备注 |
|---|---|---|
| sampler / scheduler | `euler` + `beta` | **不要用 `er_sde` + `simple`**，会出油画龟裂纹理，已做 4 组对照验证 |
| steps / CFG | 28 / 3.5 | |
| 分辨率 | 832×1216 或 1024×1024 | 8 GB 显存可跑 |
| 正面 | `uncensored, nsfw, 1girl, solo, mature female, ..., colored, vivid colors, anime screencap, cel shading, clean lineart, masterpiece, best quality, very aesthetic` | |
| 负面 | `censored, bar censor, mosaic censoring, monochrome, greyscale, sketch, lineart, lowres, bad anatomy, worst quality, realistic, photorealistic, 3d, oil painting, child, loli` | 不加 `monochrome/greyscale/sketch` 会直接出黑白线稿 |

## 4. 两个工作流

### Anima_Anime_NSFW_T2I.json
UNET(`anima-aesthetic-v1.1`) → CLIPLoader(`qwen_3_06b_base`, type `stable_diffusion`) → CLIPTextEncode×2 → EmptyLatentImage(832×1216) → KSampler(euler/beta/28/3.5) → VAEDecode → SaveImage

### Anima_Anime_Ref.json
LoadImage → VAEEncode → `ApplyCosmosReferenceLatent.ref_latent_1` + KSampler.latent_image（denoise 0.75）
用于参考图重绘/去码。节点来自 `ComfyUI-Cosmos-Reference`，已装在
`ComfyUI\custom_nodes\ComfyUI-Cosmos-Reference`。

> 注意：参考图如果是大头卡通比例，aesthetic 会顺着比例走，出幼态脸。用真人/正常比例参考图，
> 且提示词里带 `mature female`，负面保留 `child, loli`。
