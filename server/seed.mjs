// Fictional examples for local sessions only. No customer data is imported.
export function seedData(now = Date.now()) {
  const min = 60000
  const ago = (n) => now - n * min
  const day = 86400000
  const today = Math.floor((now + 8 * 3600000) / day) * day - 8 * 3600000
  const next = (offset, hour, minute = 0) => today + offset * day + (hour * 60 + minute) * min
  const members = [
    [
      'member',
      '林沐',
      '产品设计师，喜欢沿湖骑行和拍照。',
      ['产品设计', '骑行', '摄影'],
      '产品原型和设计评审',
      '约骑搭子和独立开发者',
    ],
    [
      'admin',
      '创营小管家',
      '社区活动和公共空间协调。',
      ['社区运营'],
      '场地协调、活动支持',
      '一起办活动的伙伴',
    ],
    [
      'other',
      '阿川',
      '独立开发者，在做面向海外的效率工具。',
      ['独立开发', '出海'],
      '前端开发、产品上架',
      '第一批产品体验官',
    ],
    ['xiaoyu', '小雨', '用周末收集城市的声音。', ['徒步', '播客'], '播客剪辑', '爱爬山的朋友'],
    ['susu', '苏打', '常驻一楼工位，手冲咖啡爱好者。', ['咖啡', '设计'], '手冲入门', '咖啡豆交换'],
    ['qiu', '邱一', '城市漫游，偶尔拍照。', ['摄影', '户外'], '骑行路线规划', '拍照搭子'],
    ['tang', '唐果', '认真工作，也认真打球。', ['羽毛球'], '羽毛球陪练', '双打搭档'],
    ['momo', '莫莫', '自由插画师。', ['绘画', '阅读'], '插画', '读书会'],
    ['yu', '余白', '在杭州写代码。', ['AI', '开源'], '技术交流', '共同创业'],
    ['shane', '山风', '爱山也爱水。', ['户外', '跑步'], '周边路线', '跑团'],
  ].map(([id, name, bio, tags, offer, seek], index) => ({
    id,
    name,
    bio,
    tags,
    offer,
    seek,
    avatar: index + 1,
    role: id === 'admin' ? 'admin' : 'member',
    active: true,
  }))
  const entries = []
  function add(id, authorId, kind, category, title, body, age, likes, extra = {}) {
    entries.push({
      id,
      authorId,
      kind,
      category,
      title,
      body,
      createdAt: ago(age),
      likes,
      images: [],
      attendees: [],
      ...extra,
    })
  }
  function event(id, author, category, title, body, age, startsAt, location, capacity, attendees, cover) {
    add(id, author, 'event', category, title, body, age, [], {
      startsAt,
      deadline: startsAt,
      location,
      capacity,
      attendees,
      cancelled: false,
      images: ['/static/art/' + cover + '.png'],
    })
  }
  event(
    'lake',
    'qiu',
    '运动户外',
    '西湖落日骑行计划',
    '在傍晚的湖风里，沿着西湖慢慢骑一圈。\n\n创营门口集合，沿杨公堤出发，到长桥公园等日落。全程休闲骑，预计 90 分钟，中途会停下来拍照。自备单车或使用共享单车，记得带好头盔。\n\n如果下雨会在本场讨论区通知大家。',
    240,
    next(1, 16, 0),
    '创营南门集合',
    12,
    ['other', 'susu', 'xiaoyu', 'shane', 'tang', 'momo'],
    'lake',
  )
  event(
    'coffee',
    'susu',
    '兴趣生活',
    '一杯咖啡认识新邻居',
    '带上你喜欢的豆子，或者空手来都行。本次聊聊最近在做的小项目。',
    290,
    next(2, 14, 30),
    '一楼共享厨房',
    8,
    ['member', 'qiu', 'other'],
    'coffee',
  )
  event(
    'indie',
    'other',
    '技术分享',
    '独立开发者作品开放麦',
    '每人五分钟，展示一个最近做的作品。可以带上还没做完的原型，也可以只来听听。',
    385,
    next(3, 19, 30),
    '二楼路演厅',
    30,
    ['yu', 'xiaoyu', 'susu', 'momo'],
    'studio',
  )
  event(
    'walk',
    'xiaoyu',
    '运动户外',
    '沿运河散步，边走边聊',
    '放下电脑，一起去看看河边的风景。',
    450,
    next(4, 17),
    '创营大厅',
    8,
    ['qiu', 'shane'],
    'lake',
  )
  event(
    'old',
    'member',
    '兴趣生活',
    '周日午后读书会',
    '谢谢来参加的朋友，欢迎在评论区留下你的书单。',
    5100,
    next(-2, 14),
    '创营书吧',
    10,
    ['xiaoyu', 'other', 'susu'],
    'coffee',
  )
  add(
    'desk',
    'other',
    'topic',
    '项目合作',
    '一个人做产品，怎么找到第一批用户？',
    '最近做了一款给自由职业者用的时间管理工具，刚开放内测。想听听大家第一次把产品推荐给陌生人的经历。',
    17,
    ['yu', 'xiaoyu', 'susu', 'tang', 'shane', 'momo'],
  )
  add(
    'beans',
    'susu',
    'note',
    '兴趣生活',
    '',
    '今天下午的共享厨房，第一壶留给刚搬来的新邻居。欢迎带杯子来喝一杯！',
    32,
    ['member', 'qiu', 'other'],
    { images: ['/static/art/coffee.png'] },
  )
  add(
    'meeting-screen',
    'susu',
    'topic',
    '邻里互助',
    '二楼小会议室的投影连不上了',
    '今天上午试了两台电脑，投影都提示无信号。下午有分享会，方便帮忙看一下吗？',
    45,
    ['qiu'],
    {
      topic: {
        type: 'feedback',
        status: 'processing',
        version: 1,
        updates: [
          {
            actorId: 'admin',
            status: 'processing',
            note: '已联系维修，下午的分享会可以先用隔壁路演厅。',
            createdAt: ago(20),
          },
        ],
      },
    },
  )
  add(
    'openshare',
    'yu',
    'topic',
    '技术分享',
    '想办一个每周两小时的开源共创夜',
    '可以带自己的项目来，也可以和别人搭档。大家周三还是周四方便？',
    65,
    ['other', 'qiu', 'xiaoyu'],
    { topic: { type: 'recruit', status: 'recruiting', version: 0, updates: [] } },
  )
  add(
    'plug',
    'momo',
    'note',
    '邻里互助',
    '',
    '有人有闲置的 Type-C 转 HDMI 转接头吗？下午开会借用一小时，我在二楼靠窗。',
    92,
    ['other'],
  )
  add(
    'photo',
    'qiu',
    'topic',
    '运动户外',
    '杭州有哪些适合下班后散步的路线？',
    '从创营出发，步行来回一小时以内，最好能看到水。来交换一下各自的私藏路线吧。',
    130,
    ['xiaoyu', 'susu', 'other', 'tang'],
    { topic: { type: 'help', status: 'seeking', version: 0, updates: [] } },
  )
  add(
    'workspace',
    'member',
    'note',
    '日常闲聊',
    '',
    '给周末一起写代码的伙伴留了一张合照，下次再来！',
    180,
    ['other'],
    { images: ['/static/art/studio.png'] },
  )
  const comments = [
    ['c1', 'desk', 'xiaoyu', '先约五个真正有这个问题的人聊聊，别急着发链接。', 12],
    ['c2', 'desk', 'yu', '我是去行业群里发了一段实际操作的录屏，收获了几个深度用户。', 9],
    ['c3', 'desk', 'other', '好主意，我先录一个最常用的小功能。', 5, 'c2'],
    ['c4', 'lake', 'susu', '新手可以一起吗？我平时骑得比较慢。', 132],
    ['c5', 'lake', 'qiu', '当然，全程不赶时间，沿途会等大家。', 120, 'c4'],
    ['c6', 'coffee', 'member', '我带一包云南的浅烘豆子。', 95],
    ['c7', 'coffee', 'susu', '太好啦，我来准备手冲壶和滤纸。', 49, 'c6'],
    ['c8', 'old', 'other', '推荐《看不见的城市》，下次一起读。', 75],
    ['c9', 'photo', 'shane', '沿着运河走到桥下再折返，晚霞很好看。', 99],
  ].map(([id, entryId, authorId, body, age, replyTo]) => ({
    id,
    entryId,
    authorId,
    body,
    createdAt: ago(age),
    ...(replyTo ? { replyTo } : {}),
  }))
  return {
    members,
    entries,
    comments,
    announcement: '创营共享空间本周开放预约，发起活动前请先和小管家确认场地。',
    notices: [
      {
        id: 'n1',
        userId: 'member',
        entryId: 'coffee',
        text: '苏打回复了你：太好啦，我来准备手冲壶和滤纸。',
        createdAt: ago(49),
        read: false,
      },
      {
        id: 'n2',
        userId: 'member',
        entryId: 'old',
        text: '阿川评论了你的活动「周日午后读书会」',
        createdAt: ago(75),
        read: true,
      },
    ],
  }
}
