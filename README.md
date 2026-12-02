# Markdown 随身读

Markdown 随身读把 Windows 上选定文件夹里的 Markdown 笔记同步到手机。电脑负责编辑，手机负责搜索和阅读。电脑关机后，手机仍可解锁并查看上次保存的笔记。

电脑先加密文件名、相对路径和正文，再将签名后的密文上传到用户自己的 GitHub 私有数据仓库。手机通过 HTTPS 取回密文，在设备上验签、解密并保存离线副本。阅读器可以作为网页 App 安装到 iPhone 或 Android 的主屏幕。

## 项目提供什么

| 工具 | 用途 |
| --- | --- |
| Windows 免安装包 | 解压后双击 `start-publisher.cmd`，在本机浏览器选择文件夹、预览同步范围、配对和上传。包内含 Node.js 运行时。 |
| 手机阅读器 | `docs/` 中的 PWA。打开项目提供的 HTTPS 地址即可使用，也可添加到主屏幕。支持目录路径、标题与正文搜索、常见 Markdown 排版和离线阅读。 |
| 示例笔记 | `examples/Sample Notes/` 含两份虚构笔记，可用于首次配对。 |
| 源码与打包工具 | `publisher/` 是电脑发布器，`docs/` 是手机阅读器，`scripts/package.ps1` 用于生成 GitHub Release 下载包。 |

## 快速开始

1. 到项目的 GitHub Releases 下载 Windows x64 版 ZIP，解压后双击 `start-publisher.cmd`。
2. 在自己的 GitHub 账号创建一个独立的私有数据仓库，分别给电脑和手机创建该仓库的写入令牌和读取令牌。
3. 手机打开项目提供的阅读器网址，设置设备口令并生成手机配对码。把配对码和指纹填进电脑发布器。
4. 电脑选择示例笔记文件夹，预览、保存配对并立即同步。手机填入电脑验签码、电脑屏幕上的指纹和读取令牌，然后点「保存并同步」。
5. 手机看到「已验签并同步」后，断网重开并解锁，确认两份示例笔记仍然可读。通过后再选择正式笔记文件夹。

首次配置请按 [电脑和手机配置指南](guides/01-setup.md) 操作。发布者可按 [GitHub 发布指南](guides/03-release.md) 生成下载包并提供阅读器网址。使用 GitHub Pages 时，公开应用仓库的 `docs/` 文件夹提供手机页面。 [GitHub Pages 配置文档](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## 适用范围

- 一个 Windows 发布器配对一台手机。手机只读，新增、修改和删除都在电脑完成。
- 递归同步选定文件夹内的 UTF-8 `.md` 文件。每篇最多 256 KiB，每个快照最多 1,000 篇且加密前不超过 2 MiB（含路径和封装开销）。图片和其他附件留在电脑。
- 电脑发布器运行时可每 60 秒检查变化。手机打开并解锁时尝试同步，也可点「同步」手动刷新。
- 首次同步需要两端都能访问 GitHub。已成功保存的笔记可以离线阅读。源代码版需要 Node.js 22 或更新的 LTS。

[日常使用与排错](guides/02-use.md) · [隐私与安全](guides/04-privacy.md) · [MIT 许可证](LICENSE)
