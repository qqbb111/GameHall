# README 宣传横幅

`gamehall-banner.svg` 是可编辑源稿，`gamehall-banner.png` 是 GitHub README 使用的 1600×640 导出图。

图形沿用本站原创切面宝石、棋盘和扑克牌风格；宝石轮廓与配色取自 `GemMark`，不使用桌游官方美术。源稿保留文本，中文字体优先使用 Microsoft YaHei，其次 Noto Sans CJK SC；导出时须安装其中一种，避免文字缺失。

修改后使用支持 SVG 的绘图工具按原始 1600×640 尺寸导出 PNG，同步提交源稿与导出图。检查四款游戏名称与人数、中文无缺字、图形无裁切，并在 800×320 缩略尺寸复核可读性。README 使用相对路径，现有网站 `og.png` 保持独立。

## 德州扑克牌桌

- [52 张标准牌面及蓝色牌背](../../apps/web/src/assets/holdem/cards)来自 [Public-Domain-and-CC0-Playing-Cards](https://github.com/AustinGabriel/Public-Domain-and-CC0-Playing-Cards/tree/3765067c32fcef42a30e87022332db729658e7cd/svg%20cards) 的固定版本 `3765067c32fcef42a30e87022332db729658e7cd`，使用 [CC0 1.0](../../apps/web/src/assets/holdem/CC0-LICENSE.txt)。各 SVG 只将首个圆角纸底路径的填色从 `white` 改为 `#e5ddcb`，以 230 × 322 像素栅格化并导出 WebP。花色、角标、人像和牌背印刷纹样沿用上游。
- [筹码图集](../../apps/web/src/assets/holdem/chips-atlas.webp)使用经预览确认的 ImageGen 透明材质图，四种颜色由牌桌映射为 1、5、25、100。面额和枚数由 UI 根据实际金额叠加。
- [桌布纹理](../../apps/web/src/assets/holdem/felt-grain.png)是 124 × 124 像素的程序生成灰度颗粒。底色、桌边与缝线由 CSS 绘制。
- [电脑头像](../../apps/web/src/assets/holdem/avatars.webp)沿用八座牌桌预览的 ImageGen 水彩图集。4 × 4 网格的前两行用于电脑座位。
