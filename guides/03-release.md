# 在 GitHub 发布项目

发布者提供两个入口即可让别人使用。一个是 **Releases 下载页**，供 Windows 用户下载免安装包。另一个是 **手机阅读器网址**，供 iPhone 和 Android 用户打开安装。使用者另外建立自己控制的 GitHub 私有数据仓库。

## 发布源码和手机阅读器

1. 用于公开发布的 GitHub 账号创建新公开仓库。公开仓库会显示账号和提交元数据。如需独立发布身份，可用专门的公开账号，并启用该账号的提交邮箱隐私选项。 [GitHub 提交邮箱设置](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)
2. 将源码 ZIP 解压。把其根目录中的项目文件提交到新仓库的 `main` 分支，确保 `docs/.nojekyll` 已加入。用空白仓库可直接上传这些文件。
3. 进入仓库 **Settings → Pages**，选择 **Deploy from a branch**，分支设为 `main`，目录设为 `/docs`，保存。在部署完成后通过 **Visit site** 取得手机阅读器实际网址。也可把整个 `docs/` 发布到自己控制的 HTTPS 静态站点。 [GitHub Pages 配置文档](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
4. 将阅读器网址填到项目首页 **About → Website** 和 GitHub Release 说明中。下载者无需重复部署。希望自行控制阅读器的使用者可以 fork 项目并按相同步骤启用自己的 Pages。

应用仓库仅使用源码、说明和虚构笔记。每位使用者的实际数据放在自己创建的私有数据仓库。部署保留在公开应用仓库的 `docs/` 目录。

## 发布 Windows 下载包

1. 有现成的 Windows x64 ZIP 时，创建 GitHub Release（例如标签 `v1.0.0`），上传 Windows ZIP 和 `SHA256SUMS.txt`。Release 说明列出手机阅读器网址及[配置指南](01-setup.md)。
2. 重新打包时，从 Node.js 官方发行目录下载 Windows x64 ZIP，核对官方校验文件。用 PowerShell 在项目根目录运行：

```powershell
./scripts/package.ps1 -OutputDirectory ./dist -RuntimeZip ./node-windows-x64.zip -RuntimeSha256 '填官方SHA256'
```

脚本只收录清单里的项目文件，生成源码 ZIP 和 Windows x64 免安装 ZIP。后者附带官方 `node.exe` 及其许可证。仅打包源码时可省略两个运行时参数。可以用 `Get-FileHash -Algorithm SHA256` 和发布的校验值核对下载文件。 [Node.js 下载和校验说明](https://nodejs.org/en/download)

更新阅读器文件时，同时更新 `package.json` 版本号和 `docs/worker.js` 中的缓存版本号，再重新打包和部署。

## 发布前验证

运行 `node tests/smoke.mjs`，然后按[配置指南](01-setup.md)用全新的私有数据仓库和两份示例笔记走完一次真实手机同步及断网解锁。换一台电脑或账户时，令牌和两端密钥由该使用者新建。检查 Windows 下载包反解压后能启动，以及手机阅读器在 Pages 实际网址下能安装。

公开发布包从这份独立源码生成。配置、令牌、私钥和真实笔记保留在各使用者的设备或私有数据仓库内。预发测试也应使用虚构笔记。
