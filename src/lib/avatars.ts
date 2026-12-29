// The numeric IDs are persisted on member records. Keep the order within each set stable.
export const avatarGroups = [
  {
    key: 'classic',
    label: '经典',
    first: 1,
    names: ['松绿', '橙光', '海蓝', '奶黄', '紫藤', '暖橘', '红茶', '蔷薇', '墨青', '青苔'],
  },
  {
    key: 'people',
    label: '创营伙伴',
    first: 11,
    names: [
      '耳机不离身',
      '灵感画手',
      '卷毛咖啡师',
      '晨跑搭子',
      '花花发夹',
      '针织帽书迷',
      '夏日墨镜',
      '双丸子',
      '旅行摄影师',
      '小蛙帽',
    ],
  },
  {
    key: 'animals',
    label: '动物邻居',
    first: 21,
    names: [
      '橘猫',
      '绿领巾柴柴',
      '小熊猫',
      '眼镜兔',
      '耳机企鹅',
      '橘子水豚',
      '铃铛黑猫',
      '围巾小狐',
      '渔夫帽小鸭',
      '小青蛙',
    ],
  },
  {
    key: 'city',
    label: '杭州灵感',
    first: 31,
    names: [
      '龙井新芽',
      '桂花拿铁',
      '小笼包',
      '荷叶团子',
      '雷峰晚照',
      '摇橹小鸭',
      '月亮云朵',
      '像素搭子',
      '湖畔相机',
      '桂花精灵',
    ],
  },
] as const

export const avatars = avatarGroups.flatMap((group) =>
  group.names.map((name, index) => ({ avatar: group.first + index, name, group: group.key })),
)

export function isAvatar(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && avatars[value - 1]?.avatar === value
}

export function avatarInfo(value: number) {
  return avatars[isAvatar(value) ? value - 1 : 0]
}
