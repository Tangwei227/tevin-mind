import { TEMPLATES, type Template } from './templates'

// Only new maps use these translated outlines. Existing maps and user-created templates keep their content.
const zh: Record<string, Pick<Template, 'name' | 'blurb' | 'outline'>> = {
  blank: {
    name: '空白导图',
    blurb: '从一个中心主题开始。',
    outline: '# 中心主题',
  },
  brainstorm: {
    name: '头脑风暴',
    blurb: '先发散思考，再归类筛选。',
    outline: `# 头脑风暴主题
- 问题
  - 目标用户是谁？
  - 怎样算成功？
- 大胆的想法
  - 想法一
  - 想法二
- 限制条件
  - 时间
  - 预算
- 下一步
  - [ ] 选出最好的三个想法
  - [ ] 验证风险最高的想法`,
  },
  project: {
    name: '项目计划',
    blurb: '梳理目标、里程碑、风险和负责人。',
    outline: `# 项目名称
- 目标
  - 预期成果
  - 衡量标准
- 里程碑
  - 启动
  - 原型
  - 上线
- 风险
  - 需求范围扩大
  - 外部依赖
- 团队
  - 负责人
  - 评审人`,
  },
  weekly: {
    name: '周计划',
    blurb: '一页看清本周安排。',
    outline: `# 本周
- 周一
  - 优先事项
- 周二
- 周三
- 周四
- 周五
  - 本周回顾
- 习惯
  - [ ] 运动
  - [ ] 阅读 20 分钟`,
  },
  swot: {
    name: 'SWOT 分析',
    blurb: '分析优势、劣势、机会和威胁。',
    outline: `# SWOT
- 优势
  - 我们擅长什么？
- 劣势
  - 我们缺少什么？
- 机会
  - 有哪些可利用的趋势？
- 威胁
  - 有哪些潜在风险？`,
  },
  study: {
    name: '学习笔记',
    blurb: '整理概念、示例和待解问题。',
    outline: `# 学习主题
- 核心概念
  - 概念一
  - 概念二
- 示例
- 待解问题
  - 还有哪些不清楚的地方？
- 总结`,
  },
}

const chineseTemplates = TEMPLATES.map((template) => ({ ...template, ...zh[template.id] }))

export function builtinTemplates(language: 'en' | 'zh'): Template[] {
  return language === 'zh' ? chineseTemplates : TEMPLATES
}
