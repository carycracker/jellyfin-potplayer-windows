# Jellyfin Play with PotPlayer

在 Jellyfin 网页端用 Chrome 浏览/检索，点页面左侧的 **▶** 按钮，调用**本地 PotPlayer** 播放媒体文件。

**解决的问题**：Jellyfin 网页播放器依赖浏览器解码（Chrome 对部分 4K / HEVC / 重编码流会掉帧、报错、无法播放）。PotPlayer 自带全套解码器（HEVC / 10bit / 4K 都能放）。本方案把「播放」这一步交给 PotPlayer，**不转码、不重编码、不改片源**，同时**保留 Jellyfin 网页自带的播放器**（▶ 按钮只是补充，网页播不了时才用它）。

## 工作原理

```
Chrome 点 ▶ 按钮
  └─> 油猴脚本拿到媒体在 Jellyfin 服务器上的路径（如 /media/Media/xxx.mp4）
       └─> 映射成本机路径（/media/Media → Z:\Media）
            └─> 触发 jfpot:// 自定义协议（整段路径 encodeURIComponent，防 # 锚点截断/中文/空格出错）
                 └─> 注册表把 jfpot:// 指向 wscript，无窗口调用 jfpot_launcher.js
                      └─> 启动器 decodeURIComponent 还原路径 → 校验文件存在 → 启动 PotPlayer 播放本地文件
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
// Decode the media path, map server path to local drive, launch PotPlayer.
// No PowerShell -> no console window flash, faster startup.

var url = WScript.Arguments(0) || '';
var path = url;

// strip protocol prefix
if (path.indexOf('jfpot://') === 0) {
    path = path.slice('jfpot://'.length);
}

// URL-decode (chinese chars, # and spaces were percent-encoded by the userscript)
path = decodeURIComponent(path);

// ===== 配置项 ①：服务器媒体根路径 -> 本机盘符 映射 =====
// 把 /media/Media 换成你 Jellyfin 服务器(容器内)媒体库根路径，
// 把 Z:\Media 换成你本机挂载的盘符。
path = path.replace(/^\/media\/Media/i, 'Z:\\Media');

// normalize separators to Windows backslash
path = path.replace(/\//g, '\\');

// trim trailing separators
while (/[\\/]$/.test(path)) {
    path = path.slice(0, -1);
}

// ===== 配置项 ②：日志文件路径（可改） =====
var LOG = 'C:\\Tools\\jellyfin-potplayer\\jfpot_launcher.log';

var fso = new ActiveXObject('Scripting.FileSystemObject');
function log(msg) {
    try {
        var f = fso.OpenTextFile(LOG, 8, true); // 8 = append
        f.WriteLine(new Date().toUTCString() + '  ' + msg);
        f.Close();
    } catch (e) {}
}

if (fso.FileExists(path)) {
    log('OPEN: ' + path);
    var sh = new ActiveXObject('WScript.Shell');
    // ===== 配置项 ③：PotPlayer 可执行文件路径（可改） =====
    sh.Run('"C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe" "' + path + '"', 1, false);
} else {
    log('NOT FOUND: ' + path);
}
```

**配置项汇总**：① 路径映射 ② 日志路径 ③ PotPlayer 路径。

### 4. 生成注册表 potplayer.reg 并导入
新建文本文件，粘贴下方**全部内容**，保存为 `potplayer.reg`，把 `C:\Tools\jellyfin-potplayer\jfpot_launcher.js` 改成你**实际放置启动器的绝对路径**，然后**双击导入**（写 HKCR 需管理员权限；若双击无反应，右键 →「以管理员身份运行」）。

```
Windows Registry Editor Version 5.00

[HKEY_CLASSES_ROOT\jfpot]
@="URL:jfpot Protocol"
"URL Protocol"=""

[HKEY_CLASSES_ROOT\jfpot\shell]

[HKEY_CLASSES_ROOT\jfpot\shell\open]

[HKEY_CLASSES_ROOT\jfpot\shell\open\command]
@="C:\\Windows\\System32\\wscript.exe \"C:\\Tools\\jellyfin-potplayer\\jfpot_launcher.js\" \"%1\""
```

> 注意：`@=` 里启动器路径的 `\` 要写成 `\\`（reg 格式要求）。

### 5. 测试
1. 打开 Jellyfin 网页（地址见油猴脚本 `@match` 行），进入任意视频**详情页**
2. 页面左侧应出现 **▶** 按钮
3. 首次点击时 Chrome 会问「是否打开 jfpot 应用？」→ 勾选**「始终允许」**→ 确定
4. PotPlayer 弹出播放本地文件即成功

## 换环境时只需要改这 3 处

| 位置 | 改什么 |
|---|---|
| 油猴脚本 `@match` 行 | Jellyfin 地址，如 `http://NAS的IP:8096/*` |
| 油猴脚本 `REMOTE_ROOT` | 服务器（容器内）媒体库根路径，如 `/media/Media`（后台 → 控制台 → 媒体库 → 该库的路径） |
| 油猴脚本 `LOCAL_ROOT` | 本机挂载盘，如 `Z:/Media`（正斜杠） |

> 映射关系必须在 油猴脚本 与 jfpot_launcher.js 中保持一致。

## 常见坑（排查顺序）

1. **点按钮没反应** → Tampermonkey 里脚本是否「启用」？域名是否匹配 `@match`？刷新页面重试。
2. **PotPlayer 弹出但报「无法找到该文件」** → 看 `jfpot_launcher.log`：如果 `PATH` 显示的还是 `/media/...`，说明映射配置错（启动器① / 油猴脚本路径映射）；如果路径对但文件不存在，说明 NAS 挂载盘没挂上或盘符不同。
3. **启动了但没弹 PotPlayer** → 启动器③ 的 PotPlayer 路径是否正确？
4. **千万别用 `potplayer://` 作为协议名** → PotPlayer 每次启动都会把自己注册为 `potplayer://` 的处理器，你的启动器会被覆盖、永远收不到参数。协议前缀必须自定义（本方案用 `jfpot://`）。
5. **路径含 `#` 目录** → `#` 会被浏览器当作 URL 锚点截断，必须像脚本那样 `encodeURIComponent` 整段路径、启动器再 `decodeURIComponent` 还原。已内置，勿删。
6. **按钮不见了** → Jellyfin 页面是 SPA，脚本靠 `hashchange` + `MutationObserver` 维护按钮。升级 Jellyfin 若按钮消失，把详情页按钮 DOM 结构发来调整选择器。

## 回传播放进度（可选取舍）

本方案播放的是**本地文件路径**，Jellyfin 网页端看不到进度；但 **PotPlayer 自带续播记忆**（再次打开同文件会问「从上次位置继续？」），断点续播不受影响。

若希望 Jellyfin 网页端的「继续观看」也记录进度，可改为播放 Jellyfin 直连流地址（`/Videos/{id}/stream`，局域网内不转码）。有需要时把油猴脚本的 `triggerProtocol` 参数从本地路径换成流 URL 即可，其余逻辑不变。

## License

MIT
