const repo = 'https://github.com/Tangwei227/tevin-mind'
const arrow = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'

// Both languages are complete HTML pages, including the preview switch and FAQ.
export function render(lang, base, origin) {
  const zh = lang === 'zh'
  const t = (cn, en) => zh ? cn : en
  const home = base + t('', 'en/')
  const app = base + 'app/?lang=' + lang
  const readme = repo + '/blob/main/' + t('README.md', 'README.en.md')
  const releases = repo + '/releases'
  const build = readme + t('#从源码构建', '#build-from-source')
  const title = t('Tevin Mind · 支持智能体的思维导图', 'Tevin Mind · Mind maps for you and your agent')
  const description = t('用键盘写大纲，在画布上整理分支。桌面版内置 MCP，让 Codex、Claude Code 和 Cursor 按你的授权读图、编辑和导出。',
    'Outline with the keyboard and arrange ideas on the canvas. Built-in MCP lets Codex, Claude Code and Cursor read, edit and export desktop maps with your permission.')
  const keys = [
    [t('添加子节点', 'Add a child'), 'Tab'],
    [t('添加同级节点', 'Add a sibling'), 'Enter'],
    [t('编辑节点文本', 'Edit text'), t('空格', 'Space')],
    [t('打开命令面板', 'Open commands'), '⌘ P'],
    [t('插入链接', 'Add a link'), '⌘ K'],
    [t('复制导图为 PNG', 'Copy map as PNG'), '⌘ ⇧ C'],
  ]
  const questions = [
    [t('网页版的导图存在哪里？', 'Where does the web editor save maps?'),
      t('默认保存在当前浏览器的站点数据里。换浏览器或清除数据前，请先导出备份。公开网页无法直接读取桌面导图库。',
        'By default, maps live in this browser’s site data. Export a backup before clearing it or switching browsers. The public editor cannot read your desktop library directly.')],
    [t('能离线编辑吗？', 'Can I work offline?'),
      t('桌面版支持离线编辑。网页版在首次联网加载并完成缓存后，也能在同一浏览器中离线打开。云同步和在线模型需要网络。',
        'Yes. The desktop app works offline. Once the web editor has cached its files, reopen it in the same browser to work offline. Cloud sync and hosted models require a connection.')],
    [t('智能体可以看到所有导图吗？', 'Can agents see my entire library?'),
      t('首次授权前，智能体无法读取导图。首次配置仅授予当前导图的读取权限。编辑与访问整个导图库需分别开启。本机 MCP 客户端共用授权范围，内容可能发送到模型服务商。',
        'Agents start with no map access. Initial setup grants read access to the current map. Editing and library access require separate permissions. Local MCP clients share these settings and may send content to model providers.')],
    [t('可以导入已有的思维导图吗？', 'Can I bring existing maps?'),
      t('在导图库选择「导入」，打开 XMind、FreeMind、OPML、Markdown 或 Obsidian Canvas 文件。导出支持 PNG、SVG、PDF、Markdown 等格式。',
        'Use Import in the library for XMind, FreeMind, OPML, Markdown and Obsidian Canvas. Export to PNG, SVG, PDF, Markdown and more.')],
  ]
  return `<!doctype html>
<html lang="${t('zh-CN','en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:title" content="${title}">
<meta property="og:image" content="${origin}${base}canvas-${lang}.png">
<meta property="og:url" content="${origin}${home}">
<link rel="canonical" href="${origin}${home}">
<link rel="alternate" hreflang="zh-CN" href="${origin}${base}">
<link rel="alternate" hreflang="en" href="${origin}${base}en/">
<link rel="alternate" hreflang="x-default" href="${origin}${base}">
<link rel="icon" href="${base}favicon.svg">
<link rel="stylesheet" href="${base}style.css">
</head>
<body>
<header>
  <a class="brand" href="${home}"><img width="32" height="32" src="${base}favicon.svg" alt="">Tevin Mind</a>
  <nav>
    <a href="#agents">${t('智能体','Agents')}</a>
    <a href="#keys">${t('快捷键','Shortcuts')}</a>
    <a href="#desktop">${t('桌面版','Desktop')}</a>
    <a href="${repo}">GitHub ↗</a>
  </nav>
  <a class="language" href="${base}${t('en/','')}" lang="${t('en','zh-CN')}">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/><path d="M2 12h20"/></svg>
    ${t('English','简体中文')}
  </a>
</header>
<main>
  <section class="hero">
    <h1>${t('让智能体读懂你的<em>思维导图</em>', 'Mind maps for you<br>and <em>your agent</em>')}</h1>
    <p>${description}</p>
    <div class="actions">
      <a class="primary" href="${app}">${t('打开网页版','Open web editor')} ${arrow}</a>
      <a class="secondary" href="${releases}">${t('下载桌面版','Get desktop app')}</a>
    </div>
  </section>
  <section class="preview" aria-label="${t('编辑器预览','Editor preview')}">
    <input type="radio" id="canvas" name="view" checked>
    <input type="radio" id="outline" name="view">
    <div class="views">
      <label for="canvas">${t('画布','Canvas')}</label>
      <label for="outline">${t('大纲','Outline')}</label>
    </div>
    <div class="frame">
      ${['canvas','outline'].map((view,i)=>`<a href="${base}${view}-${lang}.png">
        <img src="${base}${view}-${lang}.png" width="1890" height="1110" alt="${t('城市声音采集计划 · '+(i?'大纲':'画布'),'City sound walks · '+(i?'outline':'canvas'))}">
      </a>`).join('')}
    </div>
    <p>${t('下载后，在导图库中选择「导入」。','Download the sample, then select Import in the library.')}
      <a href="${base}sound-walk-${lang}.json" download>${t('下载示例导图','Download sample map')} ↓</a></p>
  </section>
  <section id="agents" class="split">
    <div>
      <h2>${t('让 Codex 帮你检查清单','Ask Codex to check your packing list')}</h2>
      <p>${t('打开示例导图，选中「录音路线」。先让智能体检查遗漏，确认后再开放编辑权限。','Open the example and select Field trips. Ask for a review before granting edit access.')}</p>
      <a class="text" href="${zh ? repo+'/blob/main/docs/mcp.md' : readme+'#connect-an-agent'}">${t('查看 MCP 工具和权限','How to connect an agent')} ${arrow}</a>
    </div>
    <div class="prompts">
      <h3>${t('只读 · 核对设备','Read only · Review gear')}</h3>
      <blockquote>${t('对照我选中的三条路线，看看「出发前检查」还缺哪些设备。先不要改图。','Compare the three selected stops with Gear check. What am I missing? Leave the map unchanged.')}</blockquote>
      <h3>${t('允许编辑 · 补充待办','Edit access · Add tasks')}</h3>
      <blockquote>${t('把防雨罩和备用存储卡加到「出发前检查」，设为待办，跳过重复项。','Add a rain cover and a spare memory card as tasks under Gear check. Skip duplicates.')}</blockquote>
    </div>
  </section>
  <section id="keys" class="split">
    <div><h2>${t('用键盘写出分支','Branch out with the keyboard')}</h2>
      <p>${t('在「设置 → 通用」自定义快捷键。Windows 和 Linux 请用 Ctrl 代替 ⌘。','Customize shortcuts in Settings → General. Use Ctrl instead of ⌘ on Windows and Linux.')}</p>
    </div>
    <dl>${keys.map(([name,key])=>`<div><dt>${name}</dt><dd><kbd>${key}</kbd></dd></div>`).join('')}</dl>
  </section>
  <section id="desktop" class="split">
    <div><h2>${t('连接桌面导图库','Connect your desktop library')}</h2>
      <p>${t('桌面版内置 MCP，无需单独启动服务。安装包沿用 Mindroot 名称，请按系统和芯片架构选择。','The desktop app runs MCP for you. Choose the Mindroot installer for your operating system and processor.')}</p>
      <a class="text" href="${readme}">${t('使用指南','Read the guide')} ${arrow}</a>
      <a class="text" href="${build}">${t('从源码构建桌面版','Build the desktop app')} ${arrow}</a>
    </div>
    <div class="steps">
      <h3>${t('连接智能体','Connect an agent')}</h3>
      <p>${t('进入「设置 → 智能体与连接」，选择客户端并点击「一键配置」。授权后，在客户端新建会话。','In Settings → Agents & connections, choose Configure for your client. Review access, then start a new session in the client.')}</p>
      <h3>${t('在同一台电脑上同步','Sync on the same computer')}</h3>
      <p>${t('在桌面端开启「Web 数据互通」，点击「打开网页版」，在本机页面确认合并整个导图库。这里的公开网页版使用独立存储。','Enable Web sync on desktop, select Open Web app and confirm the full library merge on that local page. The public editor here uses separate storage.')}</p>
      <h3>${t('找回旧版本','Recover a version')}</h3>
      <p>${t('离线修改会在重连后同步。在「Web 同步历史」中，可将最近 50 份快照恢复为新导图。','Offline changes sync on reconnect. In Web sync history, restore any of the last 50 snapshots as a new map.')}</p>
    </div>
  </section>
  <section class="split faq"><h2>${t('常见问题','Questions')}</h2>
    <div>${questions.map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>
  </section>
  <section class="start"><h2>${t('从一个想法开始','Start with one idea')}</h2>
    <a class="primary" href="${app}">${t('免费打开网页版','Open the free editor')} ${arrow}</a></section>
</main>
<footer>
  <span>Tevin Mind · ${t('基于','Based on')} <a href="https://github.com/falhad/mindroot">Mindroot</a></span>
  <a href="${repo}/blob/main/LICENSE">MIT</a><a href="${repo}">GitHub ↗</a>
</footer>
</body></html>`
}
