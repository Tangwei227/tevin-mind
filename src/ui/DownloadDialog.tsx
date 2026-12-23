import { useT } from '../i18n'
import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, Download, ExternalLink, X } from 'lucide-react'
import { downloads, installSteps, OS_NAMES, primaryDownload, RELEASES_URL, type Arch, type DesktopOs } from '../core/download'
import { APP_VERSION, latestReleaseVersion, visitorArch, visitorOs } from '../io/release'
import { ui, useUi } from '../state/ui'
import { Modal } from './Overlays'

const TABS: DesktopOs[] = ['mac', 'windows', 'linux']

/** Web version only: the installer for this computer, the other installers, and how to install an unsigned app. */
export function DownloadDialog() {
  const open = useUi((s) => s.downloadOpen)
  if (!open) return null
  return <DownloadBody />
}

function DownloadBody() {
  const tr = useT()
  const close = () => ui.setDownload(false)
  const known = visitorOs === 'mac' || visitorOs === 'windows' || visitorOs === 'linux'
  const [tab, setTab] = useState<DesktopOs>(known ? (visitorOs as DesktopOs) : 'mac')
  const [arch, setArch] = useState<Arch>('unknown')
  const [version, setVersion] = useState(APP_VERSION)
  useEffect(() => {
    let live = true
    void visitorArch().then((a) => live && setArch(a))
    void latestReleaseVersion().then((v) => live && setVersion(v))
    return () => { live = false }
  }, [])

  const list = useMemo(() => downloads(version, tr), [version, tr])
  // The large button is for this computer. On the tab of another system, the first file of that system leads.
  const main = tab === visitorOs ? primaryDownload(list, visitorOs, arch) : null
  const files = list.filter((d) => d.os === tab)
  const others = main ? files.filter((d) => d.id !== main.id) : files
  const noBuild = tab === visitorOs && !main // Linux on ARM

  const filesLabel = tr(`${main ? 'Other files' : 'Files'} for ${OS_NAMES[tab]}`, `${OS_NAMES[tab]} ${main ? '其他文件' : '文件'}`)

  return (
    <Modal onClose={close} label={tr('Download the desktop app', '下载桌面版')} width={600} top="7vh">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div>
          <h2 className="text-[15px] font-semibold">{tr('Get Mindroot for your desktop', '下载 Mindroot 桌面版')}</h2>
          <p className="text-[12.5px] text-muted">{tr(`Version ${version} · free and open source`, `版本 ${version} · 免费开源`)}</p>
        </div>
        <button className="btn icon" aria-label={tr('Close', '关闭')} onClick={close}><X size={16} /></button>
      </div>

      <div className="max-h-[74vh] overflow-y-auto p-5">
        <p className="mb-4 text-[13px] text-muted" style={{ textWrap: 'pretty' }}>
          {tr('The desktop app keeps your maps as plain files on your disk. It adds Git sync, quick capture from any app, and an AI assistant that works with all services.', '桌面版将导图以普通文件的形式保存在本地硬盘上，支持 Git 同步、跨应用快速记录，以及可连接多种服务的 AI 助手。')}
        </p>

        <div className="seg mb-4" role="tablist" aria-label={tr('Operating system', '操作系统')}>
          {TABS.map((os) => (
            <button key={os} role="tab" aria-selected={tab === os} className={tab === os ? 'on' : ''} onClick={() => setTab(os)}>
              {OS_NAMES[os]}{os === visitorOs ? tr(' · this computer', ' · 本机') : ''}
            </button>
          ))}
        </div>

        {!known && tab === 'mac' && (
          <p className="mb-3 text-[12.5px] text-muted" data-testid="download-unknown">
            {visitorOs === 'mobile'
              ? tr('Mindroot has no phone or tablet app yet. Open this page on a computer to install it, or get a file here for later.', 'Mindroot 暂无手机或平板应用。请在电脑上打开此页安装，也可以先下载安装包。')
              : tr('There is no installer for this system. Choose a system above if you want a file for a different computer.', '暂无适用于此系统的安装程序。可在上方选择其他系统，下载对应版本。')}
          </p>
        )}

        {main && (
          <a className="btn primary mb-2 w-full justify-center" style={{ height: 46, fontSize: 14 }} href={main.url} download data-testid="download-main">
            <Download size={17} /> {tr(`Download for ${OS_NAMES[main.os]}`, `下载 ${OS_NAMES[main.os]} 版`)} <span className="opacity-80">· {main.label}</span>
          </a>
        )}
        {main && <p className="mb-3 text-center text-[12px] text-muted">{main.file}</p>}
        {noBuild && (
          <p className="mb-3 text-[12.5px] text-muted" data-testid="download-nobuild">
            {tr('There is no build for Linux on ARM yet. The files below are for x86-64 computers. You can also build the app from source.', '暂未提供 Linux ARM 版。以下文件适用于 x86-64 电脑，也可以从源代码自行构建。')}
          </p>
        )}

        <div className="mb-5 space-y-1.5" aria-label={filesLabel} role="group">
          {main && others.length > 0 && <div className="label mb-1.5">{filesLabel}</div>}
          {others.map((d) => (
            <a key={d.id} href={d.url} download data-testid={`download-${d.id}`}
              className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-[13px] transition-colors hover:bg-hover">
              <Download size={15} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{d.label}</span>
                <span className="block truncate text-[12px] text-muted">{d.detail}</span>
              </span>
            </a>
          ))}
        </div>

        <div className="label mb-2">{tr(`How to install on ${OS_NAMES[tab]}`, `${OS_NAMES[tab]} 安装方法`)}</div>
        <ol className="space-y-2.5 text-[13px]" data-testid="install-steps">
          {installSteps(tab, tr).map((s, i) => (
            <li key={i} className="flex gap-3">
              <span className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full bg-hover text-[11px] font-semibold text-muted">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <span style={{ textWrap: 'pretty' }}>{s.text}</span>
                {s.code && <CodeLine code={s.code} />}
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[12.5px] text-muted" style={{ textWrap: 'pretty' }}>
          {tr('Why the warning? A signing certificate costs money each year, and this project has none yet. The code is open, and each installer is built from it by GitHub.', '为什么会出现警告？签名证书每年都需付费，项目目前尚无证书。源代码已公开，安装程序均由 GitHub 基于源代码构建。')}
        </p>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-2.5 text-[12.5px] text-muted">
        <span>{tr('Your maps in this browser stay here. Export them to move them to the app.', '导图仍保存在此浏览器中，请导出后再导入桌面版。')}</span>
        <a className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline" href={RELEASES_URL} target="_blank" rel="noreferrer">
          {tr('All files and notes', '所有文件和发行说明')} <ExternalLink size={12} />
        </a>
      </div>
    </Modal>
  )
}

function CodeLine({ code }: { code: string }) {
  const tr = useT()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch { /* no clipboard access: the user selects the text */ }
  }
  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-line bg-hover py-1 pl-2.5 pr-1">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[12px]" dir="ltr">{code}</code>
      <button className="btn icon shrink-0" style={{ width: 26, height: 26 }} aria-label={copied ? tr('Copied', '已复制') : tr('Copy the command', '复制命令')} onClick={() => void copy()}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  )
}
