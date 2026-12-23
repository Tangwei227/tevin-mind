import { useEffect, useState } from 'react'
import type { PluginContext } from '../../types'
import { chat, parseAiJson, parseText, type AiConfig, type AiKind } from './client'
import { useT } from '../../../i18n'

const DEFAULTS: AiConfig = { kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', timeoutMs: 60_000 }

const PRESETS: { id: string; name: string; kind: AiKind; baseUrl: string; model: string }[] = [
  { id: 'openrouter', name: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  { id: 'openai', name: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'anthropic', name: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5' },
]

export function AiSettings({ ctx }: { ctx: PluginContext }) {
  const tr = useT()
  const [cfg, setCfg] = useState<AiConfig>(DEFAULTS)
  const [hasKey, setHasKey] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void ctx.settings.get(DEFAULTS).then(setCfg)
    void ctx.secrets!.get('apikey').then((k) => setHasKey(!!k))
  }, [ctx])

  const save = (next: AiConfig) => {
    setCfg(next)
    void ctx.settings.set(next)
  }
  const preset = PRESETS.find((p) => p.kind === cfg.kind && p.baseUrl === cfg.baseUrl)?.id ?? 'custom'

  const saveKey = async () => {
    const k = keyInput.trim()
    if (!k) return
    await ctx.secrets!.set('apikey', k)
    setKeyInput('')
    setHasKey(true)
    setStatus({ ok: true, text: ctx.isDesktop ? tr('Key saved on this computer, outside your maps.', '密钥已单独保存在本机，不会写入导图。') : tr('Key kept for this tab only (the web version does not store keys).', '密钥仅保留在当前标签页，网页版不会长期存储密钥。') })
  }
  const removeKey = async () => {
    await ctx.secrets!.remove('apikey')
    setHasKey(false)
    setStatus({ ok: true, text: tr('Key removed.', '已移除密钥。') })
  }
  const test = async () => {
    setBusy(true)
    setStatus(null)
    try {
      const key = (await ctx.secrets!.get('apikey')) ?? ''
      const answer = await chat(cfg, key, [{ role: 'user', content: 'Reply with exactly this JSON and nothing else: {"text":"ok"}' }], ctx.net!)
      setStatus(parseText(parseAiJson(answer)) ? { ok: true, text: tr('Connected. The model answered.', '连接成功，模型已响应。') } : { ok: true, text: tr('Connected, but the model did not follow the JSON format. Try a stronger model.', '连接成功，但模型未按 JSON 格式回答。请尝试其他模型。') })
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted">
        {tr('Pick any service that speaks the OpenAI or the Anthropic format. When you run an AI command, only the selected idea, what is under it (up to 200 ideas) and the titles above it are sent. Your key stays on this computer.', '可选择兼容 OpenAI 或 Anthropic 格式的服务。执行 AI 命令时，仅会发送所选节点、其下最多 200 个节点及上级节点标题。密钥保存在本机。')}
      </p>
      <label className="block text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('Service', '服务')}</span>
        <select className="field" aria-label={tr('AI service', 'AI 服务')} value={preset} onChange={(e) => {
          const p = PRESETS.find((x) => x.id === e.target.value)
          if (p) save({ ...cfg, kind: p.kind, baseUrl: p.baseUrl, model: p.model })
        }}>
          {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="custom">{tr('Custom address (for example 9router or a local server)', '自定义地址（例如 9router 或本地服务器）')}</option>
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-[12.5px]">
          <span className="mb-1 block text-muted">{tr('Format', '格式')}</span>
          <select className="field" aria-label={tr('API format', 'API 格式')} value={cfg.kind} onChange={(e) => save({ ...cfg, kind: e.target.value as AiKind })}>
            <option value="openai">{tr('OpenAI-compatible', '兼容 OpenAI')}</option>
            <option value="anthropic">{tr('Anthropic-compatible', '兼容 Anthropic')}</option>
          </select>
        </label>
        <label className="block text-[12.5px]">
          <span className="mb-1 block text-muted">{tr('Model', '模型')}</span>
          <input className="field" aria-label={tr('Model', '模型')} value={cfg.model} spellCheck={false} onChange={(e) => save({ ...cfg, model: e.target.value })} />
        </label>
      </div>
      <label className="block text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('API address', 'API 地址')}</span>
        <input className="field" aria-label={tr('API address', 'API 地址')} value={cfg.baseUrl} spellCheck={false} onChange={(e) => save({ ...cfg, baseUrl: e.target.value })} />
      </label>
      <div className="text-[12.5px]">
        <span className="mb-1 block text-muted">{tr('API key', 'API 密钥')} {hasKey && <b className="text-ink">{tr('· saved', '· 已保存')}</b>}</span>
        <div className="flex gap-2">
          <input className="field" type="password" aria-label={tr('API key', 'API 密钥')} autoComplete="off" placeholder={hasKey ? tr('•••••••• (saved, type a new one to replace)', '••••••••（已保存，输入新密钥可替换）') : tr('Paste your key', '粘贴密钥')} value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
          <button className="btn bordered" onClick={() => void saveKey()} disabled={!keyInput.trim()}>{tr('Save key', '保存密钥')}</button>
          {hasKey && <button className="btn" onClick={() => void removeKey()}>{tr('Remove', '移除')}</button>}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button className="btn bordered" onClick={() => void test()} disabled={busy || !hasKey}>{busy ? tr('Testing…', '正在测试…') : tr('Test connection', '测试连接')}</button>
        {status && <span role="status" className="text-[12.5px]" style={{ color: status.ok ? undefined : 'var(--danger)' }}>{status.text}</span>}
      </div>
    </div>
  )
}
