# 电脑和手机配置指南

准备一台 Windows x64 电脑、一台可使用 Safari 或 Chrome 的手机，以及自己可管理的 GitHub 账号。手机和电脑需要能访问 GitHub。首次仅同步应用附带的虚构笔记。

## 1. 创建私有数据仓库

1. 在 GitHub 新建一个专用于同步的仓库，选择 **Private**，勾选创建 README，确保有初始提交。记下仓库全名，例如 `example-user/private-markdown-notes`，填写时换成你自己的。
2. GitHub 头像菜单进入 **Settings → Developer settings → Personal access tokens → Fine-grained tokens**，点 **Generate new token**。为两台设备分别创建令牌。
3. 每次都给令牌起一个便于辨认的名字，设置自己能维护的有效期，选择数据仓库的所有者。仓库访问范围选择 **Only select repositories**，只勾选刚创建的私有仓库。

| 令牌名称示例 | Repository permissions → Contents | 填到哪里 |
| --- | --- | --- |
| Markdown Windows publisher | Read and write | 电脑发布器的「电脑写入令牌」 |
| Markdown phone reader | Read-only | 手机阅读器的「手机读取令牌」 |

生成后复制令牌，按下文填入相应设备。配对时用的两段公开配对码可跨设备传递，令牌留在各自使用的设备。 [GitHub 令牌管理文档](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)

## 2. 在手机创建设备

1. 用浏览器打开项目发布者在 GitHub 首页或 Release 说明中提供的 HTTPS 阅读器网址。也可以用自己部署的网址，步骤见[发布指南](03-release.md)。
2. 如需主屏图标，iPhone 在 Safari 的分享菜单点「添加到主屏幕」，系统出现「作为网页 App 打开」时开启。Android 在 Chrome 菜单点「添加到主屏幕」或「安装」。如选择安装，请从主屏图标打开后再配对。直接在浏览器中阅读也可以。 [Apple 安装说明](https://support.apple.com/guide/iphone/iphea86e5236/ios) · [Chrome 安装说明](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid)
3. 点「创建设备」，输入两次至少 12 个字符的独立口令。保存口令后，手机显示**手机配对码**和一组分段指纹。

## 3. 在电脑配对并发布

1. 下载并**解压整个** Windows x64 版 ZIP。双击 `start-publisher.cmd`，默认浏览器会打开本机设置页。若未打开，复制启动窗口显示的本机地址到电脑浏览器。
2. 点「选择文件夹」，选择解压目录下的 `examples/Sample Notes/`。点「预览扫描」，确认找到两份示例笔记。
3. 填写仓库全名和电脑写入令牌。把手机配对码复制到电脑，在「手机屏幕上的指纹」中输入手机实际显示的指纹。
4. 勾选确认同步范围，点「保存配对」。右侧会显示**电脑验签码**和电脑指纹。点「立即同步」，等状态显示「已加密并上传 2 篇笔记」。

源码 ZIP 也可启动发布器。使用源码时需先安装 Windows 版 Node.js 22 或更新的 LTS。 [Node.js 官方下载](https://nodejs.org/en/download)

## 4. 在手机验收

1. 回到阅读器的「设备配对」，填入相同的仓库全名、手机读取令牌、电脑验签码，以及电脑发布器屏幕上的指纹。
2. 点「保存并同步」，看到「已验签并同步」后打开两篇示例笔记。
3. 断开手机网络，彻底退出再打开阅读器。输入设备口令，确认显示「已验签的本机缓存」且还能打开示例笔记。
4. 完成上述检查后，在电脑选择实际需要同步的目录，重新预览、确认范围并保存。点「立即同步」，手机点「同步」检查新范围。需要自动上传时，勾选发布器的「运行时每 60 秒检查文件变化」。

[日常使用与排错](02-use.md) · [隐私与安全](04-privacy.md)
