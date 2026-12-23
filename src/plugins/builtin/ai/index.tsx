import { Sparkles } from 'lucide-react'
import { addChild, setText } from '../../../core/tree'
import { normalizeTag } from '../../../core/tags'
import type { Plugin, PluginContext } from '../../types'
import { beginActivity, shortModel } from './activity'
import { AiSettings } from './AiSettings'
import { AiStatus } from './AiStatus'
import { chat, MAP_MAX_TOKENS, parseAiJson, parseItems, parseText, parseTree, type AiConfig, type ChatMessage } from './client'
import { expandMessages, gapsMessages, generateMessages, MAX_SOURCE_CHARS, rewriteMessages, summarizeMessages } from './prompts'
import { t } from '../../../i18n'

export const AI_DEFAULTS: AiConfig = { kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini', timeoutMs: 60_000 }

type Task = 'expand' | 'gaps' | 'summarize' | 'rewrite'

const WORKING = new Set<string>()

async function run(ctx: PluginContext, task: Task) {
  const cfg = await ctx.settings.get(AI_DEFAULTS)
  const key = (await ctx.secrets!.get('apikey')) ?? ''
  if (!key.trim()) {
    ctx.ui.toast(t('Add your API key first (Settings → AI assistant)', '请先在“设置 → AI 助手”中添加 API 密钥'), 'error')
    ctx.ui.openSettings()
    return
  }
  const doc = ctx.docs.current()
  const mapId = ctx.docs.openId()
  const sel = ctx.docs.selection()
  const id = sel[sel.length - 1]
  if (!doc || !mapId || !id || !doc.nodes[id]) {
    ctx.ui.toast(t('Select an idea first', '请先选择一个节点'), 'info')
    return
  }
  if (WORKING.has(mapId)) return ctx.ui.toast(t('The AI is still working on this map', 'AI 仍在处理这张导图'), 'info')
  const messages: ChatMessage[] = { expand: expandMessages, gaps: gapsMessages, summarize: summarizeMessages, rewrite: rewriteMessages }[task](doc, id)

  const name = (doc.nodes[id].text.replace(/\s+/g, ' ').trim() || t('this idea', '此节点')).slice(0, 40)
  const activity = beginActivity(`${{ expand: t('Expanding', '正在扩展'), gaps: t('Finding gaps under', '正在查找遗漏'), summarize: t('Summarizing', '正在总结'), rewrite: t('Rewriting', '正在改写') }[task]} “${name}”`, t(`asking ${shortModel(cfg.model)}`, `正在请求 ${shortModel(cfg.model)}`))
  WORKING.add(mapId)
  try {
    const answer = await chat(cfg, key, messages, ctx.net!)
    // the map may have changed or closed while the model was thinking
    if (ctx.docs.openId() !== mapId || !ctx.docs.current()?.nodes[id]) {
      ctx.ui.toast(t('The map changed while the AI was working, so its answer was not used', 'AI 处理期间导图已更改，本次回答未应用'), 'info')
      return
    }
    activity.step(t('reading the answer', '正在读取回答'))
    const json = parseAiJson(answer)
    if (task === 'expand' || task === 'gaps') {
      const items = parseItems(json)
      if (!items) return ctx.ui.toast(t('The AI did not give a usable list. Nothing was changed.', 'AI 未返回可用的列表，导图未更改。'), 'error')
      ctx.docs.edit(task === 'expand' ? 'AI: expand' : 'AI: find gaps', (d) => {
        for (const text of items) {
          const nid = addChild(d, id, text)
          if (task === 'gaps') d.nodes[nid].tags = [normalizeTag('ai-gap')]
        }
      })
      ctx.ui.toast(t(`Added ${items.length} ideas. Undo removes them all.`, `已添加 ${items.length} 个节点，可一次撤销。`), 'success')
    } else {
      const text = parseText(json)
      if (!text) return ctx.ui.toast(t('The AI did not give a usable answer. Nothing was changed.', 'AI 未返回可用的回答，导图未更改。'), 'error')
      ctx.docs.edit(task === 'summarize' ? 'AI: summarize' : 'AI: rewrite', (d) => {
        if (task === 'summarize') {
          d.nodes[id].notes = text
          d.nodes[id].notesFmt = 'md'
        } else setText(d, id, text)
      })
      ctx.ui.toast(task === 'summarize' ? t('Summary written to the notes.', '已将摘要写入备注。') : t('Text rewritten. Undo restores it.', '文字已改写，撤销即可恢复。'), 'success')
    }
  } catch (e) {
    ctx.ui.toast(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    WORKING.delete(mapId)
    activity.end()
  }
}

/** Ask for a topic or a text, then make a new map from the model's answer and open it. */
async function generate(ctx: PluginContext) {
  const cfg = await ctx.settings.get(AI_DEFAULTS)
  const key = (await ctx.secrets!.get('apikey')) ?? ''
  if (!key.trim()) {
    ctx.ui.toast(t('Add your API key first (Settings → AI assistant)', '请先在“设置 → AI 助手”中添加 API 密钥'), 'error')
    ctx.ui.openSettings()
    return
  }
  await ctx.ui.prompt({
    title: t('New map with AI', '使用 AI 新建导图'),
    body: t(`Type a topic, or paste notes or an article. It is sent to the AI service you set up (${cfg.model}). Long text is cut at ${MAX_SOURCE_CHARS.toLocaleString('en')} characters.`, `输入主题，或粘贴笔记或文章。内容将发送至你设置的 AI 服务（${cfg.model}）。超出 ${MAX_SOURCE_CHARS.toLocaleString('zh-CN')} 个字符的部分将被截断。`),
    placeholder: t('For example: Plan a product launch for a mobile app', '例如，为一款移动应用制定发布计划'),
    multiline: true,
    confirmLabel: t('Make the map', '生成导图'),
    submit: async (source, state) => {
      let answer: string
      state.status(t(`Asking ${shortModel(cfg.model)} for the map…`, `正在请求 ${shortModel(cfg.model)} 生成导图…`))
      try {
        answer = await chat(cfg, key, generateMessages(source), ctx.net!, MAP_MAX_TOKENS)
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
      if (state.cancelled()) return
      state.status(t('Reading the answer…', '正在读取回答…'))
      const map = parseTree(parseAiJson(answer))
      if (!map) return t('The AI did not give a usable map. Try again, or use a different model.', 'AI 未返回可用的导图。请重试或更换模型。')
      state.status(t(`Building the map (${map.count} ideas)…`, `正在创建导图（${map.count} 个节点）…`))
      await ctx.library.create(map.tree, { open: true })
      ctx.ui.toast(t(`The AI made a map with ${map.count} ideas`, `AI 已生成包含 ${map.count} 个节点的导图`), 'success')
    },
  })
}

export const aiPlugin: Plugin = {
  manifest: {
    id: 'mindroot.ai',
    name: 'AI assistant',
    version: '1.1.0',
    description: 'Make a new map from a topic or a pasted text. Expand an idea, summarize a branch, find gaps, or rewrite text. Works with a model you choose (OpenAI-compatible or Anthropic-compatible). Only the text you give or the selected branch is sent.',
    permissions: ['net', 'secrets'],
  },
  activate(ctx) {
    const cmd = (id: Task, en: string, zh: string) => ctx.commands.register({ id, get title() { return t(en, zh) }, group: 'AI', run: () => run(ctx, id) })
    cmd('expand', 'AI: Expand this idea', 'AI · 扩展此节点')
    cmd('gaps', 'AI: Find what is missing under this idea', 'AI · 查找此节点下的遗漏')
    cmd('summarize', 'AI: Summarize this branch into notes', 'AI · 总结此分支并写入备注')
    cmd('rewrite', 'AI: Rewrite this idea’s text', 'AI · 改写此节点的文字')
    ctx.commands.register({ id: 'generate', get title() { return t('AI: New map from a topic or text', 'AI · 根据主题或文本新建导图') }, group: 'AI', run: () => generate(ctx) })
    ctx.newMap.register({ id: 'generate', title: 'Generate with AI', hint: 'Make a new map from a topic or a pasted text', icon: <Sparkles size={15} />, run: () => generate(ctx) })
    ctx.status.register({ id: 'working', order: 10, render: () => <AiStatus /> })
    ctx.settingsPanel.register({ title: 'AI assistant', render: () => <AiSettings ctx={ctx} /> })
  },
}
