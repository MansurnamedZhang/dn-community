import { meetingPoint, type EventBlock, type EventProgram, type EventRules } from './model'

// #ifdef H5
import { keyboardButton } from './webLayout'
// #endif

export function editorKey(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}

export const blockNames: Record<EventBlock['type'], string> = {
  heading: '小标题',
  text: '段落',
  image: '图片',
  quote: '引用',
  list: '列表',
  agenda: '日程',
  guest: '嘉宾',
  tips: '注意事项',
  checklist: '准备清单',
  cost: '费用说明',
  place: '交通指引',
  link: '链接',
  faq: '常见问题',
}
export const blankRules = (): EventRules => ({
  mode: 'direct',
  minimum: 1,
  waitlist: false,
  roster: 'members',
  roles: [],
  questions: [],
  invitees: [],
})

function agenda(...steps: string[]): EventBlock {
  return { type: 'agenda', items: steps.map((text, i) => ({ label: '第' + (i + 1) + '环节', text })) }
}
export interface Preset {
  name: string
  category: string
  hint: string
  art: string
  blocks: EventBlock[]
}
export const presets: Preset[] = [
  {
    name: '生活社交',
    category: '兴趣生活',
    art: 'coffee',
    hint: '轻松破冰，结识新朋友',
    blocks: [
      { type: 'quote', text: '带一件最近喜欢的小物，和新朋友分享它的故事。' },
      agenda('围桌认识彼此', '轮流分享与自由交流'),
    ],
  },
  {
    name: '运动户外',
    category: '运动户外',
    art: 'lake',
    hint: '集合路线与装备准备',
    blocks: [
      agenda('集合热身，确认路线', '结伴出发，沿途休整', '返回集合点，清点人数'),
      { type: 'checklist', text: '饮用水\n适合运动的鞋服\n防晒与雨具' },
      { type: 'tips', text: '出发前请关注天气变化，量力而行。' },
    ],
  },
  {
    name: '技术分享',
    category: '技术分享',
    art: 'studio',
    hint: '案例拆解与现场问答',
    blocks: [
      { type: 'heading', title: '从一个真实问题出发' },
      agenda('背景与技术选型', '现场演示与踩坑复盘', '交流提问'),
      { type: 'tips', text: '欢迎带上同类问题，一起讨论可行的解决方案。' },
    ],
  },
  {
    name: '产品展示',
    category: '项目合作',
    art: 'studio',
    hint: '体验产品，收集反馈',
    blocks: [
      agenda('介绍使用场景', '功能演示与自由体验', '集中反馈'),
      {
        type: 'list',
        title: '想听听你的使用感受',
        text: '哪个步骤最顺手？\n遇到了什么困难？\n希望增加什么功能？',
      },
    ],
  },
  {
    name: '工作坊',
    category: '兴趣生活',
    art: 'studio',
    hint: '动手练习，完成小作品',
    blocks: [
      { type: 'text', title: '本次目标', text: '从示范开始，动手完成一件可以带走的作品。' },
      agenda('工具介绍与示范', '分组实践与答疑', '成果展示'),
      { type: 'faq', items: [{ label: '零基础可以参加吗？', text: '可以，现场会从基础步骤开始。' }] },
    ],
  },
  {
    name: '项目共创',
    category: '项目合作',
    art: 'studio',
    hint: '组队协作，明确分工',
    blocks: [
      { type: 'list', title: '期待这样的伙伴', text: '善于发现需求\n愿意动手实现\n乐于沟通和反馈' },
      agenda('明确问题和交付目标', '组队分工，制作原型', '展示成果，约定下一步'),
    ],
  },
  {
    name: '路演交流',
    category: '项目合作',
    art: 'coffee',
    hint: '项目介绍与资源对接',
    blocks: [
      agenda('项目依次路演', '嘉宾提问与建议', '自由对接'),
      { type: 'checklist', title: '路演准备', text: '一句话介绍项目\n准备简短演示\n列出最需要的支持' },
    ],
  },
  {
    name: '长期学习',
    category: '技术分享',
    art: 'coffee',
    hint: '周期计划与学习打卡',
    blocks: [
      {
        type: 'agenda',
        title: '学习计划',
        items: [
          { label: '第一周', text: '确定目标，制定计划' },
          { label: '第二周', text: '结对练习，互相反馈' },
          { label: '第三周', text: '分享成果，复盘收获' },
        ],
      },
      { type: 'tips', text: '活动时间为首次共学，后续安排在群里同步。' },
    ],
  },
  { name: '极简约伴', category: '兴趣生活', art: 'lake', hint: '只填名称和地点就能出发', blocks: [] },
]
export function copyProgram(program: EventProgram): EventProgram {
  return JSON.parse(JSON.stringify(program))
}

export function blockError(blocks: EventBlock[], imageCount: number, members: string[]) {
  for (const [i, b] of blocks.entries()) {
    const label = '第' + (i + 1) + '块 · ' + blockNames[b.type]
    if (b.type === 'place' && b.point?.trim() && !meetingPoint(b.point))
      return label + '请按经度、纬度的顺序填写坐标'
    if (b.type === 'heading') {
      if (!b.title?.trim()) return label + '不能为空'
    } else if (b.type === 'image') {
      if (b.image === undefined || b.image < 0 || b.image >= imageCount) return label + '请选择已上传的图片'
    } else if (b.type === 'guest') {
      if (!b.memberId || !members.includes(b.memberId)) return label + '请选择在册成员'
    } else if (b.type === 'link') {
      if (!b.title?.trim() || !/^https:\/\/[^/\s]+[^\s]*$/i.test(b.url?.trim() || ''))
        return label + '请填写标题和 HTTPS 地址'
    } else if (b.type === 'agenda' || b.type === 'faq') {
      if (!b.items?.length || b.items.some((row) => !row.label.trim() || !row.text.trim()))
        return label + '请填写完整'
    } else if (!b.text?.trim()) return label + '请填写内容'
  }
  return ''
}
