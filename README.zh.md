<div align="center">

<img src="docs/banner.zh.webp" alt="就在你的电脑上出图" width="100%">

# DSH 的 Stable Diffusion 插件

让 DSH 助手在你自己的电脑上出图、改图、把一张图变成一小段无声视频。

[English](README.md) · **中文** · [更多插件](https://github.com/autolecture/dsh-plugins/blob/main/README.zh.md)

</div>

**不用先装 Stable Diffusion。** 第一次要图时，助手替你装：它先告诉你多大，你点允许，程序和模型它自己下好。

用的是 [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)。不需要 Python，不用注册，出图不花钱；下载完以后，出图本身不用联网（助手还是要的）。

![助手在 DSH 对话里做出一张图](docs/screenshot.zh.jpg)

*图是真在 RTX 2070 SUPER 上画的，用了 10 秒；助手那句话来自测试脚本。*

## 安装

在 DSH 里打开「插件 > 添加插件」，粘贴这个地址，点「安装」，再点「立即启用」：

```
github:autolecture/dsh-stable-diffusion#v0.1.0
```

<details>
<summary>用命令行装（桌面版只能用上面的办法）</summary>

装完重启 DSH：

```sh
dsh plugin --profile web add "github:autolecture/dsh-stable-diffusion#v0.1.0"
```

</details>

然后直接说，比如：「画一张雨夜的书店」「同一家店，换成下雪的早晨」「让它动两秒」。

第一次用时，助手会先告诉你要下载多大，DSH 再弹卡片请你点允许。下载断了会接着下，每个文件都核对固定的 SHA-256。

## 会下载什么

| | 大小 | 许可 |
|---|---|---|
| 程序：stable-diffusion.cpp `master-1352-400a530` | 1.0 GB（NVIDIA 显卡，含 CUDA），24 MB（其他显卡，Vulkan），50 MB（Mac，Metal） | MIT；CUDA 文件归 NVIDIA |
| 出图：FLUX.2 klein 4B，配 Qwen3 4B 和 FLUX.2 small decoder | 7.1 GB | Apache-2.0 |
| 出视频：FastWan2.2 TI2V 5B，配 UMT5-XXL 和 TAEHV | 7.9 GB | Apache-2.0；TAEHV 是 MIT |

固定的下载地址和校验值在 [downloads.json](downloads.json)。这些许可都允许商用。文件放在 DSH 自己的文件夹里；想换地方，在「插件 > Stable Diffusion（AutoLecture）」里改。

## 从外面预设

`$DSH_HOME/cordis.patch.yml`，或者别的组合包的 patch，都可以设文件夹和下载地址。`mirrors` 左边写 downloads.json 里地址的开头（写整个地址也行），右边写换成什么；SHA-256 照样核对。

```yaml
- id: autolecture-stable-diffusion
  config:
    folder: D:/models
    mirrors:
      https://huggingface.co/: https://hf-mirror.com/
```

在设置页点过保存以后，这些值会整份存进 profile，以后以那一份为准。

## 大概什么水平

在 RTX 2070 SUPER（8 GB）、32 GB 内存的电脑上：1024×640 的图 11 秒，改一张图 14 秒，768×480 的 2 秒视频 24 秒。

- 视频只够当草稿：第一帧之后颜色会变浓，运镜基本不听。
- 出图程序会占几个 GB 内存，闲 5 分钟自己退出。
- 图片每边最多 2048 像素；视频每边最多 1280 像素、最长 5 秒。越大越吃显存。

| 系统 | |
|---|---|
| Windows，NVIDIA 显卡 | 测过 |
| Windows，其他显卡（Vulkan） | 程序在 NVIDIA 显卡上试过（一张图约 1 分钟）；AMD、Intel 显卡没测过 |
| Apple 芯片的 Mac | **没测过** |
| Intel Mac、Linux | 不支持 |

[AutoLecture](https://autolecture.ai) 出品，[MIT 许可](LICENSE)；用到的东西列在 [THIRD_PARTY.md](THIRD_PARTY.md)。不是 DeepSeek、Black Forest Labs 或 Stability AI 的官方产品。

形象、标志和横幅 © 2026 AutoLecture，保留所有权利，不在 MIT 许可之内，[可以怎么用看这里](https://github.com/autolecture/dsh-hand-drawn-theme/blob/main/art/LICENSE.md)。
