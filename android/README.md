# Anima 提示词工具包 · Android

Android 8.0 起可用。运行时无需电脑、Python 或 API Key。应用只处理提示词和工具包文件，不在手机上运行生图模型。

- 随机组合：在正面目录点「随机组合」补齐未选分类。点「换一组」只替换随机项，保留手选词和负面词；点「撤销」返回上一组。
- 目录：按角色、人数、外貌、画风等步骤选词，分别编辑和复制正负提示词。成人分类默认关闭。
- 翻译：默认离线，显示词典未覆盖的片段。选用联网润色并确认后，处理过的描述会发给所选服务。自动模式依次尝试 Google 和 MyMemory。可取消或切回离线。
- 历史：本机保存，最多 200 条、2 MiB。优先保留收藏，保存失败时提示。
- 文件：预览、复制、分享文本，或通过系统文件选择器保存 JSON / TXT。

## 从源码构建

在本目录运行，使用 Python 3.10+、JDK 17、Gradle 8.9 和 Android SDK 35（设置 ANDROID_HOME）。

    python tools/build_assets.py
    gradle :app:assembleDebug

产物为 app/build/outputs/apk/debug/app-debug.apk。脚本从仓库根目录读取词库、页面及工作流，合并 tools/extra_characters.json。更新这些文件后请重新执行脚本。生成资源不纳入版本控制。

## 测试

生成资源后，使用 Node.js 22 和 Chrome / Edge（可通过 CHROME_PATH 指定可执行文件）运行：

    python tests/parity_ref.py
    node tests/parity_check.mjs
    node tests/e2e_handbook.mjs
    node tests/e2e_translator.mjs
    node tests/e2e_files_home.mjs

浏览器测试模拟原生桥和联网服务。发布前请用真机检查系统剪贴板、联网及取消、历史持久化和文件保存。
