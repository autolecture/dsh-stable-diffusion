# Stable Diffusion by AutoLecture

English | [中文](README.zh.md)

Lets the DSH assistant make pictures, change pictures and turn a picture into a short silent video, all on your own computer. It uses [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp). No Python, no account, no cost per picture; after the download, making them needs no internet (the assistant itself still does).

## Install

```sh
dsh plugin --profile web add github:scao7/autolecture-dsh-plugins#path:/packages/stable-diffusion
```

Restart DSH and ask, for example: “Make a picture of a bookshop on a rainy evening”, “Now the same shop on a snowy morning”, “Make it move for two seconds”.

The first time, the assistant tells you the size of the download and DSH asks you to allow it. An interrupted download goes on where it stopped, and every file is checked against a fixed SHA-256.

## What it downloads

| | Size | Licence |
|---|---|---|
| Engine: stable-diffusion.cpp `master-1352-400a530` | 1.0 GB (NVIDIA, with CUDA), 24 MB (other cards, Vulkan), 50 MB (Mac, Metal) | MIT; the CUDA files are NVIDIA's |
| Pictures: FLUX.2 klein 4B, with Qwen3 4B and the FLUX.2 small decoder | 7.1 GB | Apache-2.0 |
| Videos: FastWan2.2 TI2V 5B, with UMT5-XXL and TAEHV | 7.9 GB | Apache-2.0; TAEHV is MIT |

The pinned addresses and checksums are in [downloads.json](downloads.json). The licences allow commercial use. The files go into the DSH folder; you can choose another folder in **Plugins > Stable Diffusion by AutoLecture**.

## What to expect

On an RTX 2070 SUPER (8 GB) with 32 GB of memory: a 1024×640 picture in 11 seconds, a changed picture in 14 seconds, a 2-second 768×480 video in 24 seconds.

- The videos are drafts: colours get stronger after the first frame, and camera movements are mostly ignored.
- The engine keeps several gigabytes of memory in use and ends itself after 5 idle minutes.
- Pictures up to 2048 pixels a side, videos up to 1280 pixels a side and 5 seconds. Larger ones need more graphics memory.

| System | |
|---|---|
| Windows, NVIDIA card | tested |
| Windows, other cards (Vulkan) | engine tested on an NVIDIA card (about 1 minute for a picture); not tested on AMD or Intel cards |
| Mac with Apple silicon | **not tested** |
| Intel Mac, Linux | not supported |

MIT licence. Not an official product of DeepSeek, Black Forest Labs or Stability AI.
