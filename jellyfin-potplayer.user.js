// ==UserScript==
// @name         Jellyfin Play with PotPlayer/QQPlayer
// @namespace    local
// @version      0.8
// @description  在 Jellyfin 网页端详情页显示左侧 ▶ 播放按钮，点击后用本地 PotPlayer 或 QQ影音 直接播放服务器上的媒体文件（绕过网页播放器，不走转码）
// @author       tccoin (本地定制)
// @match        http://YOUR_JELLYFIN_IP:8096/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/* ============================================================================
 * 【这是什么】
 *   Jellyfin 网页端只用来「浏览、检索」；真正播放时把媒体文件交给本地
 *   播放器（PotPlayer 或 QQ影音）。两者都自带全套解码器（HEVC / 10bit /
 *   4K 都能放），不像 Chrome 网页播放器那样挑流、掉帧、报错。
 *   实现方式：油猴脚本在详情页左侧显示一个 ▶ 按钮，点击后通过自定义协议
 *   jfpot:// 唤起本地启动器，启动器把「服务器路径」映射成「本机盘符路径」
 *   后交给配置好的本地播放器打开。整个过程不经过服务器转码，Jellyfin
 *   网页自带的播放器也完全保留、不受影响。
 *
 * 【存档文件】（只有 2 个，其余部署所需文件由 README.md 提供源码生成）
 *   1. jellyfin-potplayer.user.js   本脚本（装进 Tampermonkey）
 *   2. README.md                    完整说明 + 启动器/注册表源码
 *   - 部署时按 README 复制出：jfpot_launcher.js（协议启动器）和
 *     potplayer.reg（协议注册表）。
 *
 * 【快速部署】（详见 README.md）
 *   1. Chrome 安装 Tampermonkey 扩展。
 *   2. Tampermonkey → 添加新脚本 → 粘贴本文件全部内容 → Ctrl+S。
 *   3. 从 README.md 复制 jfpot_launcher.js 源码，保存为同目录下
 *      jfpot_launcher.js，并改好 播放器(PotPlayer/QQ影音) 路径 / 路径映射 / 日志路径。
 *   4. 从 README.md 复制 potplayer.reg 源码保存，改好启动器路径，
 *      双击导入注册表（需管理员权限）。
 *   5. 打开 Jellyfin 网页，进视频详情页。首次点 ▶ 时 Chrome 会问
 *      「是否打开 jfpot 应用」，勾选「始终允许」→ 确定。
 *
 * 【换环境时只需要改这 3 处】
 *   - @match 行：改成你的 Jellyfin 地址，如 http://NAS的IP:8096/*
 *   - REMOTE_ROOT：Jellyfin 服务器（Docker 容器）里「媒体根」路径，一般是
 *     /media。填**根目录**而不是单个库，这样 Movie / TV / Anime 等全部覆盖。
 *   - LOCAL_ROOT：本机把媒体根挂载成的盘，如 Z:
 *
 * 【v0.8 变更】
 *   映射从单个库（/media/Media）改为整个媒体根（/media），修复切换到其他媒体库
 *   播放时报 NOT FOUND 的问题（启动器 jfpot_launcher.js 同步改动）。
 *
 * 【常见坑（别的 AI 接手时先看这个）】
 *   - 协议前缀必须自定义（如 jfpot://），不要用 potplayer://——
 *     PotPlayer 每次启动都会把自己注册为 potplayer:// 的处理器，
 *     用它的名字会被 PotPlayer 自己接管，启动器根本收不到参数。
 *   - 路径里含中文、空格、# 等特殊字符时，# 会被浏览器当成 URL 锚点截断，
 *     所以必须把整段路径 encodeURIComponent 后放进协议 URL，
 *     启动器里再 decodeURIComponent 还原。
 *   - 本脚本不劫持网页播放按钮，网页播放器原样可用，▶ 按钮只是补充。
 *   - Jellyfin 页面是 SPA，按钮位置靠 hashchange + MutationObserver 维护，
 *     改 DOM 结构的选择器时注意保持幂等（先查再建）。
 * ==========================================================================*/

(function () {
  'use strict';

  // ===== 需要按你的环境改的配置（见上面「换环境时只需要改这 3 处」） =====
  // 用「媒体根」而不是单个库，这样 Movie / TV / Anime 等所有库都被覆盖。
  // 注意：本地启动器 jfpot_launcher.js 里有一份等价的映射（/media -> Z:），
  // 两者保持一致即可；映射改错会导致「NOT FOUND」。
  var REMOTE_ROOT = '/media'; // 服务器(容器内)媒体根路径
  var LOCAL_ROOT  = 'Z:';     // 本机挂载盘根（如需指定单库也可写 Z:/Media）

  var BTN_ID = 'jf-potplayer-btn';

  // 从 URL hash 里取当前条目的 itemid，形如 #/item?id=xxx&serverId=yyy
  function getItemId() {
    var m = /id=(.*?)&serverId/.exec(window.location.hash);
    return m ? m[1] : null;
  }

  // 触发 jfpot:// 自定义协议（用隐藏锚点点击，不会新开标签页）
  function triggerProtocol(path) {
    var a = document.createElement('a');
    a.href = 'jfpot://' + encodeURIComponent(path);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // 查服务器上的文件路径 → 映射成本地路径 → 唤起本地播放器
  function openInPotPlayer(itemid) {
    if (!itemid) { console.warn('[jfpot] no item id'); return; }
    ApiClient.getCurrentUser().then(function (user) {
      ApiClient.getItem(user.Id, itemid).then(function (r) {
        var path = r.Path ? r.Path.replace(/\\/g, '/') : null;
        if (path) {
          if (path.indexOf(REMOTE_ROOT) === 0) {
            path = LOCAL_ROOT + path.slice(REMOTE_ROOT.length);
          }
          console.log('[jfpot] open', path);
          triggerProtocol(path);
        } else {
          // 合集/文件夹等聚合条目没有直接 Path，取第一个子项
          ApiClient.getItems(user.Id, itemid).then(function (items) {
            if (items.Items && items.Items.length) {
              openInPotPlayer(items.Items[0].Id);
            } else {
              console.warn('[jfpot] no playable path for', itemid);
            }
          });
        }
      }).catch(function (e) { console.error('[jfpot] getItem fail', e); });
    }).catch(function (e) { console.error('[jfpot] getUser fail', e); });
  }

  // 生成左侧圆角方形播放按钮（▶ 三角符号，SVG 矢量）
  function makeButton() {
    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.title = '用本地播放器播放（PotPlayer / QQ影音，不经服务器转码）';
    btn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
    btn.style.cssText = [
      'position:fixed',
      'left:0',
      'top:50%',
      'transform:translateY(-50%)',
      'width:56px',
      'height:56px',
      'border-radius:0 14px 14px 0',
      'background:rgba(24,26,38,.92)',
      'color:#fff',
      'border:1px solid rgba(255,255,255,.28)',
      'border-left:none',
      'box-shadow:0 2px 10px rgba(0,0,0,.35)',
      'z-index:99999',
      'cursor:pointer',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'transition:background .15s ease'
    ].join(';');
    btn.addEventListener('mouseenter', function () {
      btn.style.background = 'rgba(45,50,75,.95)';
    });
    btn.addEventListener('mouseleave', function () {
      btn.style.background = 'rgba(24,26,38,.92)';
    });
    btn.addEventListener('click', function () { openInPotPlayer(getItemId()); });
    return btn;
  }

  // 详情页显示按钮，其他页面移除；幂等（先查再建，避免 Observer 死循环）
  function refresh() {
    var btn = document.getElementById(BTN_ID);
    var onDetail = /id=.*&serverId/.test(window.location.hash);
    if (onDetail && btn) return;
    if (btn) btn.remove();
    if (onDetail) document.body.appendChild(makeButton());
  }

  var mo = new MutationObserver(refresh);
  mo.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('hashchange', function () { setTimeout(refresh, 300); });
  document.addEventListener('DOMContentLoaded', refresh);
})();
