# Jellyfin Play with PotPlayer/QQPlayer

在 Jellyfin 网页端用 Chrome 浏览/检索，点页面左侧的 **▶** 按钮，调用**本地播放器（PotPlayer 或 QQ影音）** 播放媒体文件。

**解决的问题**：Jellyfin 网页播放器依赖浏览器解码（Chrome 对部分 4K / HEVC / 重编码流会掉帧、报错、无法播放）。PotPlayer 和 QQ影音 都自带全套解码器（HEVC / 10bit / 4K 都能放）。本方案把「播放」这一步交给本地播放器，**不转码、不重编码、不改片源**，同时**保留 Jellyfin 网页自带的播放器**（▶ 按钮只是补充，网页播不了时才用它）。

## 支持哪个播放器？

PotPlayer 和 QQ影音 **二选一**，都支持。只需在启动器「配置项 ③」里填你实际装的播放器路径即可：

| 播放器 | 默认安装路径 |
|---|---|
| **PotPlayer** | `C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe` |
| **QQ影音** | `C:\Program Files (x86)\Tencent\QQPlayer\QQPlayer.exe` |

## 工作原理

```
Chrome 点 ▶ 按钮
  └─> 油猴脚本拿到媒体在 Jellyfin 服务器上的路径（如 /media/Movie/xxx.mp4）
       └─> 映射成本机路径（/media/Movie → Z:\Movie）
            └─> 触发 jfpot:// 自定义协议（整段路径 encodeURIComponent，防 # 锚点截断/中文/空格出错）
                 └─> 注册表把 jfpot:// 指向 wscript，无窗口调用 jfpot_launcher.js
                      └─> 启动器 decodeURIComponent 还原路径 → 校验文件存在 → 启动本地播放器播放
```

## 文件结构（2 个）

| 文件 | 用途 |
|---|---|
| `jellyfin-potplayer.user.js` | 油猴脚本，装进 Tampermonkey |
| `README.md` | 本说明 + 部署所需其余文件的**源码**（启动器、注册表） |

> 部署时从下方「第 3 步」「第 4 步」的代码块复制出 `jfpot_launcher.js` 和 `potplayer.reg` 即可，无需额外下载任何东西。

## 快速部署

### 1. 安装 Tampermonkey
Chrome 应用商店安装 **Tampermonkey** 扩展。

### 2. 安装油猴脚本
1. Tampermonkey 图标 → 管理面板 →「添加新脚本」
2. 把 `jellyfin-potplayer.user.js` 的**全部内容**粘贴进去，覆盖默认模板
3. `Ctrl+S` 保存

### 3. 生成启动器 jfpot_launcher.js
新建文本文件，粘贴下方**全部内容**，保存为 `jfpot_launcher.js`，然后按「配置项」改 3 处：

```javascript
// jfpot_launcher.js
// Invoked by wscript.exe when the jfpot:// protocol is triggered.
// Decode the media path, map server path to local drive, launch the local player.
// NOTE: keep this file pure ASCII to avoid codepage issues when WSH parses it.

var url = WScript.Arguments.length > 0 ? WScript.Arguments(0) : '';
var path = url;

// strip protocol prefix
if (path.indexOf('jfpot://') === 0) {
    path = path.slice('jfpot://'.length);
}

// URL-decode (chinese chars, # and spaces were percent-encoded by the userscript)
path = decodeURIComponent(path);

// ===== Config 1: server media root -> local drive mapping =====
// The whole server media root /media maps to the local drive Z:\, so every
// library (/media/Movie, /media/TV, /media/Anime, ...) is covered at once.
// Change '/media' and 'Z:' below if your setup differs.
path = path.replace(/^\/media(?=\/|$)/i, 'Z:');

// normalize separators to Windows backslash
path = path.replace(/\//g, '\\');

// trim trailing separators
while (/[\\/]$/.test(path)) {
    path = path.slice(0, -1);
}

// ===== Config 2: log file path (optional) =====
var LOG = 'C:\\jellyfin-potplayer\\jfpot_launcher.log';

var fso = new ActiveXObject('Scripting.FileSystemObject');
function log(msg) {
    try {
        // 8 = append, -1 = Unicode (UTF-16) so Chinese paths display correctly
        var f = fso.OpenTextFile(LOG, 8, true, -1);
        f.WriteLine(new Date().toUTCString() + '  ' + msg);
        f.Close();
    } catch (e) {}
}

if (fso.FileExists(path)) {
    log('OPEN: ' + path);
    var sh = new ActiveXObject('WScript.Shell');
    // ===== Config 3: player executable path (pick ONE player) =====
    // Option A: PotPlayer
    sh.Run('"C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe" "' + path + '"', 1, false);
    // Option B: QQPlayer (comment Option A and uncomment this line if you use QQPlayer)
    // sh.Run('"C:\\Program Files (x86)\\Tencent\\QQPlayer\\QQPlayer.exe" "' + path + '"', 1, false);
} else {
    log('NOT FOUND: ' + path);
}
```

**配置项汇总**：① 路径映射 ② 日志路径 ③ 播放器（PotPlayer / QQ影音）路径。

> **重要**：启动器必须保持**纯 ASCII**（注释用英文）。若含中文且以 UTF-8 无 BOM 保存，在中文系统上 WSH 会按 GBK 解析，导致脚本行为异常（本机已实测踩坑）。

### 4. 生成注册表 potplayer.reg 并导入
新建文本文件，粘贴下方**全部内容**，保存为 `potplayer.reg`，把 `C:\jellyfin-potplayer\jfpot_launcher.js` 改成你**实际放置启动器的绝对路径**，然后**双击导入**。

**方式 A：HKCR（全系统，需管理员权限）**。若双击无反应或报「Error accessing the registry」，改用方式 B。

```
Windows Registry Editor Version 5.00

[HKEY_CLASSES_ROOT\jfpot]
@="URL:jfpot Protocol"
"URL Protocol"=""

[HKEY_CLASSES_ROOT\jfpot\shell]

[HKEY_CLASSES_ROOT\jfpot\shell\open]

[HKEY_CLASSES_ROOT\jfpot\shell\open\command]
@="C:\\Windows\\System32\\wscript.exe \"C:\\jellyfin-potplayer\\jfpot_launcher.js\" \"%1\""
```

**方式 B：按用户注册（HKCU，无需管理员，Chrome 同样识别）**，把上面所有 `HKEY_CLASSES_ROOT\` 换成 `HKEY_CURRENT_USER\Software\Classes\`：

```
Windows Registry Editor Version 5.00

[HKEY_CURRENT_USER\Software\Classes\jfpot]
@="URL:jfpot Protocol"
"URL Protocol"=""

[HKEY_CURRENT_USER\Software\Classes\jfpot\shell]

[HKEY_CURRENT_USER\Software\Classes\jfpot\shell\open]

[HKEY_CURRENT_USER\Software\Classes\jfpot\shell\open\command]
@="C:\\Windows\\System32\\wscript.exe \"C:\\jellyfin-potplayer\\jfpot_launcher.js\" \"%1\""
```

> 注意：`@=` 里启动器路径的 `\` 要写成 `\\`（reg 格式要求）。本机已用**方式 B** 完成注册。

### 5. 测试
1. 打开 Jellyfin 网页（地址见油猴脚本 `@match` 行），进入任意视频**详情页**
2. 页面左侧应出现 **▶** 按钮
3. 首次点击时 Chrome 会问「是否打开 jfpot 应用？」→ 勾选**「始终允许」**→ 确定
4. 你配置的播放器（PotPlayer / QQ影音）弹出播放本地文件即成功

## 换环境时只需要改这 3 处

| 位置 | 改什么 |
|---|---|
| 油猴脚本 `@match` 行 | Jellyfin 地址，如 `http://YOUR_JELLYFIN_IP:8096/*` |
| 油猴脚本 `REMOTE_ROOT` | 服务器（容器内）**媒体根**路径，如 `/media`（后台 → 控制台 → 媒体库 → 该库的路径；填根目录可一次覆盖所有库） |
| 油猴脚本 `LOCAL_ROOT` | 本机挂载盘根，如 `Z:` |
| 启动器 Config ① 映射行 | 与上面等价，如 `path.replace(/^\/media(?=\/|$)/i, 'Z:')` |

> 映射关系必须在 油猴脚本 与 jfpot_launcher.js 中保持一致。
>
> **建议映射「媒体根」而不是单个库**：服务器 `/media` 整根映射到本机 `Z:\`，这样 `/media/Movie → Z:\Movie`、`/media/TV → Z:\TV` 全部自动生效，避免切换媒体库时报「NOT FOUND」。

## 常见坑（排查顺序）

1. **点按钮没反应** → Tampermonkey 里脚本是否「启用」？域名是否匹配 `@match`？刷新页面重试。
2. **播放器弹出但报「无法找到该文件」** → 看 `jfpot_launcher.log`：
   - 日志若为 `NOT FOUND: \media\xxx\...`（**没有盘符**），说明路径映射没生效 → 检查启动器 Config ① / 油猴脚本 `REMOTE_ROOT`。
   - 日志若为 `NOT FOUND: Z:\xxx\...`（盘符对但文件不存在），说明该库在本地没挂载 / 盘符不同 / 片源确实没同步到本机。
   - 只想临时验证映射是否正确：用一个**不存在的文件名**调用协议，日志里的 `NOT FOUND:` 就会打印出映射后的路径：
     `cscript //nologo jfpot_launcher.js "jfpot://%2Fmedia%2FMovie%2F__test__.mp4"` → 应打印 `Z:\Movie\__test__.mp4`。
3. **启动了但没弹播放器** → 启动器③ 的播放器路径是否正确？以及启动器里的播放器行是否只保留了一个（不要两条同时生效）。
4. **千万别用 `potplayer://` 作为协议名** → PotPlayer 每次启动都会把自己注册为 `potplayer://` 的处理器，你的启动器会被覆盖、永远收不到参数。协议前缀必须自定义（本方案用 `jfpot://`）。
5. **路径含 `#` 目录** → `#` 会被浏览器当作 URL 锚点截断，必须像脚本那样 `encodeURIComponent` 整段路径、启动器再 `decodeURIComponent` 还原。已内置，勿删。
6. **按钮不见了** → Jellyfin 页面是 SPA，脚本靠 `hashchange` + `MutationObserver` 维护按钮。升级 Jellyfin 若按钮消失，把详情页按钮 DOM 结构发来调整选择器。

## 回传播放进度（可选取舍）

本方案播放的是**本地文件路径**，Jellyfin 网页端看不到进度；但 **PotPlayer / QQ影音 自带续播记忆**（再次打开同文件会问「从上次位置继续？」），断点续播不受影响。

若希望 Jellyfin 网页端的「继续观看」也记录进度，可改为播放 Jellyfin 直连流地址（`/Videos/{id}/stream`，局域网内不转码）。有需要时把油猴脚本的 `triggerProtocol` 参数从本地路径换成流 URL 即可，其余逻辑不变。

## License

MIT
