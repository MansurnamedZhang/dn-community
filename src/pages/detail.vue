<template>
  <!-- #ifdef H5 -->
  <PageBar :title="entry ? labels[entry.kind] + '详情' : '社区详情'" :from-share="fromShare" />
  <!-- #endif -->
  <view v-if="entry" class="page detail" @touchstart="cancelCommentFocus">
    <button
      v-if="fromShare"
      class="row share-home"
      role="button"
      tabindex="0"
      @tap="returnToCommunity"
      @keydown="buttonKeydown"
    >
      <DnIcon name="house" color="green" :size="30" />
      返回社区
    </button>
    <view class="panel story" :class="{ event: isEvent, feature: !!entry.program }">
      <view v-if="entry.program && coverPhoto.length" class="program-cover">
        <PhotoGallery :urls="coverPhoto" detail event />
      </view>
      <view v-else-if="illustrated && entry.program" class="program-art" :class="artClass">
        <image class="art" :src="cover(entry)" mode="aspectFill" />
        <view class="art-info">
          <view class="row art-label">
            <text class="art-mark">DN</text>
            <text>营里见</text>
            <text>·</text>
            <text>{{ entry.program.template }}</text>
          </view>
          <view class="title headline art-heading">{{ entry.title }}</view>
          <view class="row art-foot">
            <text>{{ entry.feeFen ? priceLabel(entry.feeFen) + ' / 人' : '免费' }}</text>
            <text>·</text>
            <text>{{ durationLabel }}</text>
          </view>
        </view>
      </view>
      <view class="between header">
        <view class="row author" @tap="person(entry.authorId)">
          <Avatar :user="member(entry.authorId)" :size="78" />
          <view class="identity">
            <view class="name">
              <template v-if="isEvent && entry.hostName">
                {{ entry.hostName }}
                <text class="tag">{{ member(entry.authorId).name }} 代发</text>
              </template>
              <MemberName v-else :user="member(entry.authorId)" />
              <text
                v-if="entry.createdBy && entry.createdBy !== entry.authorId"
                class="tag"
              >{{ member(entry.createdBy).name || '已离开成员' }} 创建</text>
            </view>
            <view class="hint entry-time">
              <text>{{ isEvent && !entry.hostName ? '发起于' : '发布于' }} {{ timeAgo(entry.createdAt) }}</text>
              <text v-if="isEvent && entry.editedAt" class="updated">
                更新于 {{ timeAgo(entry.editedAt) }}
              </text>
            </view>
          </view>
        </view>
        <view class="row share-tools">
          <text class="tag">{{ entry.category }}</text>
          <ShareTrigger v-if="!hiddenEvent" :item="entry" tone="green" />
        </view>
      </view>
      <view v-if="entry.kind === 'topic'" class="row topic-meta">
        <text v-if="entry.topic?.pinnedAt" class="tag topic-pinned">置顶</text>
        <text class="topic-type">{{ topicTypeLabels[topicTypeOf(entry)] }}</text>
        <text
          v-if="entry.topic?.status"
          class="tag topic-status"
          :class="{ open: isTopicOpen(entry), closed: !isTopicOpen(entry) }"
        >
          {{ topicStatusLabels[entry.topic.status] }}
        </text>
        <button
          v-if="admin && state.me.active"
          class="topic-pin"
          role="button"
          tabindex="0"
          :disabled="busy"
          @keydown="buttonKeydown"
          @tap="togglePin"
        >
          {{ entry.topic?.pinnedAt ? '取消置顶' : '置顶话题' }}
        </button>
      </view>
      <view v-if="hiddenEvent" class="event-hidden">
        <view class="notice-title">活动已下架</view>
        <view v-if="entry.cancelled">活动已取消，无法恢复上架。</view>
        <view v-else>暂停新报名、分享、点赞和评论。原报名、群聊和收退款记录保留。</view>
        <view v-if="canManage && entry.hiddenReason" class="hidden-reason">
          下架说明：{{ entry.hiddenReason }}
        </view>
        <view v-if="canEdit">修改后仍需管理员恢复上架。</view>
      </view>
      <view v-if="entry.program && !illustrated" class="row program-label">
        <view class="accent" />
        {{ entry.program.template }}
      </view>
      <view v-if="entry.title && !illustrated" class="title headline">{{ entry.title }}</view>
      <button
        v-if="entry.program && mobileSummary"
        class="row jump-schedule"
        role="button"
        tabindex="0"
        @tap="scrollDiscussion('#schedule', 220)"
        @keydown="buttonKeydown"
      >
        <view class="mobile-facts">
          <view class="row">
            <DnIcon name="calendar-days" color="green" :size="30" />
            <text>{{ eventRange(entry) }}</text>
          </view>
          <view class="row">
            <DnIcon name="map-pin" color="green" :size="30" />
            <text class="cut">{{ entry.location }}</text>
          </view>
        </view>
        <text class="jump-label">{{ status(entry) }}</text>
        <DnIcon name="chevron-right" color="green" :size="26" />
      </button>
      <view v-if="entry.body" class="copy">
        <text user-select>{{ entry.body }}</text>
      </view>
      <PhotoGallery v-if="gallery.length" :urls="gallery" detail :event="isEvent && !entry.program" />
      <PostVideo
        v-if="!isEvent && entry.video"
        :entry-id="entry.id"
        :path="entry.video"
        :covered="!!sharing || reportTarget !== null"
      />
      <EventStory
        v-if="entry.program?.blocks.length"
        :key="entry.id + '-' + entry.eventVersion"
        :program="entry.program"
        :images="photos"
      />
      <TopicProgress
        v-if="entry.kind === 'topic' && entry.topic?.status"
        :entry="entry"
        :accepted="accepted"
        :saved="progressSaved"
        :busy="busy"
        :reporting="reportTarget !== null"
        @progress="updateProgress"
        @claim="claimFeedback"
        @jump="scrollToComment"
        @reopen="acceptAnswer('')"
      >
        <template #answer>
          <view v-if="accepted" class="message">
            <text v-if="accepted.text" user-select>{{ accepted.text }}</text>
            <view v-if="accepted.code" class="message-art">
              <StickerArt :code="accepted.code" size="compact">{{ accepted.code }}</StickerArt>
            </view>
          </view>
        </template>
      </TopicProgress>
      <TopicEngagement
        v-if="topicTools"
        :key="entry.id + '-' + state.me.id"
        :entry="entry"
        :saved="summarySaved"
        :busy="busy"
        :reporting="reportTarget !== null"
        @follow="followTopic"
        @respond="respondToTopic"
        @summary="updateSummary"
      />
      <view class="between actions">
        <view class="row">
          <button
            v-if="!hiddenEvent"
            class="row action"
            :class="{ liked }"
            role="button"
            tabindex="0"
            :aria-pressed="liked"
            @keydown="buttonKeydown"
            @tap="like"
          >
            <DnIcon name="heart" :color="liked ? 'red' : 'muted'" :size="36" />
            <text>{{ liked ? '已赞' : '点赞' }} {{ entry.likes.length }}</text>
          </button>
          <button
            class="row action discuss"
            :class="{ readonly: hiddenEvent }"
            role="button"
            tabindex="0"
            @keydown="buttonKeydown"
            @tap="startReply('')"
          >
            <DnIcon name="message-circle" color="green" :size="34" />
            <text>{{ isEvent ? '讨论' : '评论' }} {{ replies.length }}</text>
          </button>
          <!-- #ifdef H5 -->
          <button
            v-if="!hiddenEvent"
            class="row action save-entry"
            v-bind="keyboardButton"
            :class="{ saved }"
            :aria-pressed="saved"
            :aria-label="saved ? '取消收藏' : '收藏'"
            title="仅保存在本机浏览器"
            @tap="toggleSaved(entry.id)"
          >
            <WebIcon :name="saved ? 'bookmark-check' : 'bookmark'" :size="18" />
            <text class="desktop">{{ saved ? '已收藏' : '收藏' }}</text>
          </button>
          <!-- #endif -->
        </view>
        <view
          v-if="isEvent && canManage"
          class="row event-actions"
          @keydown="eventActionKey"
          @keyup="eventActionKey"
        >
          <button
            v-if="!mine && !hiddenEvent"
            class="row event-report"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="report('')"
          >
            举报
          </button>
          <button
            v-if="canEdit"
            class="row edit-event"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="editEvent"
          >
            <DnIcon name="pencil" color="green" :size="30" />
            编辑活动
          </button>
          <button
            v-if="canModerate"
            class="row"
            :class="hiddenEvent ? 'restore-event' : 'hide-event'"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="openVisibility"
          >
            <DnIcon
              :name="hiddenEvent ? 'eye' : 'eye-off'"
              :color="hiddenEvent ? 'green' : 'amber'"
              :size="32"
            />
            {{ hiddenEvent ? '恢复上架' : '下架活动' }}
          </button>
          <view v-if="canEdit || canModerate" class="tool-divider" aria-hidden="true" />
          <button
            class="row delete-event"
            role="button"
            tabindex="0"
            aria-label="删除活动"
            :disabled="busy"
            @tap="removeEntry"
          >
            <DnIcon name="trash-2" color="muted" :size="30" />
            删除
          </button>
        </view>
        <view v-else class="row tools" @keydown="eventActionKey" @keyup="eventActionKey">
          <button v-if="!mine && !hiddenEvent" role="button" tabindex="0" @tap="report('')">举报</button>
          <button v-if="canManage" role="button" tabindex="0" @tap="removeEntry">删除</button>
        </view>
        <view v-if="isEvent && canEdit" class="row transfer-launch">
          <button class="transfer-event" role="button" tabindex="0" :disabled="busy" @tap="openTransfer">
            <DnIcon name="users" color="green" :size="28" />
            转让发起人
          </button>
          <text class="hint">转给其他在册成员负责，你将退出管理。</text>
        </view>
      </view>
    </view>

    <view v-if="isEvent" id="schedule" class="panel schedule" :class="{ detailed: !!entry.program }">
      <view class="between schedule-heading">
        <text class="section-title">活动安排</text>
        <text class="tag" :class="{ closed: closedLabel }">
          {{ closedLabel || (advanced ? status(entry) : full ? '已满员' : '报名中') }}
        </text>
      </view>
      <view class="row fact">
        <DnIcon name="calendar-days" color="green" :size="36" />
        <view>
          <view>
            {{ eventRange(entry) }}
            <text class="hint">北京时间</text>
          </view>
          <view class="hint deadline">报名截止于 {{ eventTime(entry.deadline || entry.startsAt || 0) }}</view>
        </view>
      </view>
      <view class="row fact">
        <DnIcon name="map-pin" color="green" :size="36" />
        <text class="location" user-select>{{ entry.location }}</text>
        <button
          v-if="entry.location"
          class="row copy-location"
          role="button"
          tabindex="0"
          aria-label="复制活动地址"
          @tap="copyLocation"
          @keydown="buttonKeydown"
        >
          <DnIcon name="copy" color="green" :size="30" />
          复制
        </button>
      </view>
      <view class="row fact">
        <DnIcon name="users" color="green" :size="36" />
        <text>已报名 {{ attendeeCount(entry) }} / {{ entry.capacity }} 人</text>
        <text v-if="joined && !entry.cancelled" class="tag">我已报名</text>
      </view>
      <view v-if="entry.capacity && !entry.cancelled" class="occupancy" aria-hidden="true">
        <view :style="{ width: Math.min(100, (attendeeCount(entry) / entry.capacity) * 100) + '%' }" />
      </view>
      <view v-if="attendees.length" class="attendees">
        <view v-for="user in attendees" :key="user.id" class="attendee" @tap="person(user.id)">
          <Avatar :user="user" :size="76" />
          <view class="nickname"><MemberName :user="user" :stacked="true" /></view>
        </view>
      </view>
      <view v-if="entry.attendees.length > 5" class="toggle" @tap="expanded = !expanded">
        {{ expanded ? '收起名单' : '查看全部 ' + entry.attendees.length + ' 位成员' }}
      </view>
      <view
        v-if="entry.program?.rules.roster === 'participants' && !joined && !mine && !attendees.length"
        class="hint deadline"
      >
        仅发布者和已报名成员可见名单
      </view>
      <button
        v-if="group"
        class="group-chat row"
        role="button"
        tabindex="0"
        @tap="openChat('event', entry.id)"
        @keydown.enter.prevent="openChat('event', entry.id)"
      >
        <DnIcon name="messages-square" color="green" :size="40" />
        <view class="group-copy">
          <view class="group-title">
            活动群聊
            <text class="group-count">{{ group.memberCount }} 人</text>
          </view>
          <view class="cut group-hint">
            {{ compactPreview(group.preview) || '集合、行程和临时安排可以在群里聊' }}
          </view>
        </view>
        <text v-if="group.unread" class="group-ping">{{ group.unread > 99 ? '99+' : group.unread }}</text>
        <text class="group-link">进入群聊</text>
        <DnIcon name="chevron-right" color="green" :size="26" />
      </button>
      <view v-else-if="!joined && !closedLabel && !full" class="hint group-join-hint">
        报名成功后自动加入活动群
      </view>
      <EventEnrollment v-if="entry.program" :entry="entry" :busy="busy" @submit="submit" />
      <view v-if="isPaid && !author.active && entry.payments?.length" class="event-hidden" role="status">
        发布者账号已停用。请保留转账凭证，联系管理员协助核对。发布者恢复账号后可处理账单。
      </view>
      <PaidEvent
        v-if="isPaid"
        :entry="entry"
        :can-join="canJoin"
        :started="started"
        :busy="busy"
        @payment="submit"
      />
      <button
        v-else-if="joined && !started && !entry.cancelled"
        class="secondary join"
        :disabled="busy"
        @tap="leave"
      >
        退出报名
      </button>
      <button v-else-if="canJoin" class="primary join" :disabled="busy" @tap="join">立即报名</button>
      <button
        v-if="mine && state.me.active && !hiddenEvent"
        class="row repeat-event"
        role="button"
        tabindex="0"
        :disabled="busy"
        @tap="repeatEvent"
        @keydown="buttonKeydown"
      >
        <DnIcon name="calendar-range" color="green" :size="30" />
        再办一期
      </button>
      <view v-if="canManage && !entry.cancelled && !started" class="cancel" @tap="cancelEvent">取消活动</view>
    </view>

    <!-- #ifdef H5 -->
    <view v-else class="desktop more">
      <view class="panel">
        <view class="section-title">关于作者</view>
        <button class="row profile" @tap="person(entry.authorId)">
          <Avatar :user="author" :size="84" />
          <view class="identity">
            <view class="name"><MemberName :user="author" /></view>
            <view class="hint">查看成员主页</view>
          </view>
          <WebIcon name="chevron-right" :size="18" />
        </button>
        <view v-if="author.bio" class="bio">{{ author.bio }}</view>
        <view v-if="author.tags.length" class="row interests">
          <text v-for="tag in author.tags" :key="tag" class="tag">{{ tag }}</text>
        </view>
      </view>
      <view v-if="related.length" class="panel">
        <view class="section-title">更多{{ labels[entry.kind] }}</view>
        <button v-for="item in related" :key="item.id" class="suggestion" @tap="detail(item.id)">
          <view class="excerpt">{{ item.title || item.body }}</view>
          <view class="hint cut">{{ item.category }} · {{ member(item.authorId).name }}</view>
        </button>
      </view>
    </view>
    <!-- #endif -->

    <view id="discussion" class="panel discussion">
      <view class="section-title">
        {{ isEvent ? '活动讨论' : '评论' }}
        <text class="hint">{{ replies.length }}</text>
      </view>
      <view v-if="hiddenEvent" class="hint discussion-closed">活动已下架，暂时无法发表评论。</view>
      <view
        v-if="!hiddenEvent && state.me.active && reportTarget === null && !visibility"
        id="comment-composer"
        class="comment-composer"
        @keydown.esc="pickerOpen = false"
      >
        <view v-if="replyTo" class="between replying">
          <text class="snippet">{{ quote(replyTo) }}</text>
          <button
            class="link"
            role="button"
            tabindex="0"
            :disabled="busy"
            @keydown="buttonKeydown"
            @tap="replyTo = ''"
          >
            取消回复
          </button>
        </view>
        <!-- #ifdef H5 -->
        <view v-send-shortcut>
          <!-- #endif -->
          <textarea
            v-model="draft"
            class="field comment"
            :focus="focused"
            :maxlength="1000"
            :disabled="busy"
            :cursor-spacing="80"
            @focus="pickerOpen = false"
            @blur="focused = false"
            :placeholder="
              picked
                ? '也可以配上一句话…'
                : replyTo
                  ? '写下你的回复…'
                  : isEvent
                    ? '想问问发布者，或和大家聊聊…'
                    : '写下你的评论…'
            "
          />
          <!-- #ifdef H5 -->
        </view>
        <!-- #endif -->
        <view v-if="picked" class="row sticker-preview">
          <StickerArt :code="picked.code" size="pending">{{ picked.code }}</StickerArt>
          <view class="preview-caption">
            <text class="preview-name">{{ picked.label }}</text>
            <text class="hint">可搭配文字发送</text>
          </view>
          <button
            class="remove-sticker"
            role="button"
            tabindex="0"
            aria-label="移除表情"
            :disabled="busy"
            @keydown="buttonKeydown"
            @tap="stickerCode = ''"
          >
            <DnIcon name="x" color="muted" :size="32" />
          </button>
        </view>
        <view class="row send-row">
          <button
            class="row comment-sticker-toggle"
            :class="{ active: pickerOpen }"
            role="button"
            tabindex="0"
            :aria-label="pickerOpen ? '收起表情包' : '表情包'"
            :aria-expanded="pickerOpen"
            :disabled="busy"
            @keydown="buttonKeydown"
            @tap="togglePicker"
          >
            <view class="comment-smile" />
            <text>{{ pickerOpen ? '收起' : picked ? '更换' : '表情' }}</text>
          </button>
          <text class="hint comment-count" :class="{ 'count-exceeded': length > 500 }">
            {{ counter }}
          </text>
          <!-- #ifdef H5 -->
          <text class="desktop hint shortcut">Ctrl / ⌘ + Enter 发送</text>
          <!-- #endif -->
          <button
            class="primary send"
            role="button"
            tabindex="0"
            :disabled="busy || !length || length > 500 || !state.me.active"
            @keydown="buttonKeydown"
            @tap="send"
          >
            发送
          </button>
        </view>
        <view v-if="length > 500" class="hint count-exceeded" role="alert">
          请删减 {{ length - 500 }} 个字{{
            picked && length - 500 <= picked.code.length + 1 ? '或移除表情' : ''
          }}
        </view>
        <StickerPicker
          v-if="pickerVisited"
          :open="pickerOpen"
          :busy="busy"
          :selected="stickerCode"
          @send="chooseSticker"
        >
          <text v-if="pickerOpen" class="hint">正在加载表情…</text>
        </StickerPicker>
      </view>
      <view v-if="!hiddenEvent && !replies.length" class="hint first">
        {{ isEvent ? '还没有讨论，来聊聊活动吧' : '还没有评论，来坐沙发吧' }}
      </view>
      <view
        v-for="item in replies"
        :id="'comment-' + item.id"
        :key="item.id"
        class="reply"
        :class="{ highlighted: item.id === highlight }"
      >
        <view @tap="person(item.authorId)"><Avatar :user="member(item.authorId)" :size="64" /></view>
        <view class="content">
          <view class="row byline" @tap="person(item.authorId)">
            <view class="name"><MemberName :user="member(item.authorId)" /></view>
            <text v-if="item.authorId === entry.authorId" class="tag">{{ isEvent ? '发布者' : '作者' }}</text>
            <text v-if="accepted?.id === item.id" class="tag accepted-mark">已采纳</text>
          </view>
          <view v-if="item.replyTo" class="quote" @tap="scrollToComment(item.replyTo)">
            {{ quote(item.replyTo) }}
          </view>
          <view class="message">
            <text v-if="item.text" user-select>{{ item.text }}</text>
            <view v-if="item.code" class="message-art">
              <StickerArt :code="item.code">{{ item.code }}</StickerArt>
            </view>
          </view>
          <view class="between reply-actions">
            <text class="hint">{{ timeAgo(item.createdAt) }}</text>
            <view class="row tools" @keydown="eventActionKey" @keyup="eventActionKey">
              <button
                v-if="canAccept(item)"
                class="link topic-accept"
                role="button"
                tabindex="0"
                :disabled="busy"
                @tap="acceptAnswer(item.id)"
              >
                采纳回答
              </button>
              <button v-if="!hiddenEvent" class="link" role="button" tabindex="0" @tap="startReply(item.id)">
                回复
              </button>
              <button
                v-if="!hiddenEvent && item.authorId !== state.me.id"
                role="button"
                tabindex="0"
                @tap="report(item.id)"
              >
                举报
              </button>
              <button
                v-if="item.authorId === state.me.id || admin"
                role="button"
                tabindex="0"
                @tap="removeComment(item.id)"
              >
                删除
              </button>
            </view>
          </view>
        </view>
      </view>
    </view>

    <view v-if="visibility && canModerate" class="scrim">
      <view class="panel dialog visibility-dialog" role="dialog" aria-modal="true">
        <view class="section-title">{{ visibility.hidden ? '下架活动？' : '恢复上架？' }}</view>
        <view class="hint disclosure">
          {{
            visibility.hidden
              ? '活动将从公开列表移除，暂停新报名、分享、点赞和评论。下架不会取消活动，原报名、群聊和收退款记录保留。管理员可恢复上架。'
              : '活动将重新公开，成员可以分享、点赞和评论。报名仍受活动状态、截止时间和名额限制。'
          }}
        </view>
        <template v-if="visibility.hidden">
          <textarea
            v-model="visibility.reason"
            class="field reason hide-reason"
            :maxlength="120"
            placeholder="选填下架说明，方便发布者修改活动"
            :cursor-spacing="80"
            :disabled="busy || visibilityChanged"
          />
          <view class="hint counter">仅发布者和管理员可见 · {{ visibility.reason.length }} / 120</view>
        </template>
        <view v-if="visibilityChanged && !busy" class="visibility-conflict">
          活动已更新，请关闭后核对最新内容。
        </view>
        <view class="row buttons" @keydown="buttonKeydown">
          <button
            class="secondary dismiss-visibility"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="visibility = null"
          >
            {{ visibilityChanged ? '关闭' : '返回' }}
          </button>
          <button
            class="primary confirm-visibility"
            role="button"
            tabindex="0"
            :disabled="busy || visibilityChanged"
            @tap="confirmVisibility"
          >
            {{ visibility.hidden ? '确认下架' : '确认恢复' }}
          </button>
        </view>
      </view>
    </view>
    <view v-if="transfer && canEdit" class="scrim">
      <view class="panel dialog transfer-dialog" role="dialog" aria-modal="true">
        <view class="section-title">转让发起人</view>
        <view class="hint disclosure">
          转让后这场活动改由对方负责（编辑、取消、收退款都随之转移），你与活动不再有关联，想参加可重新报名。有未处理完的报名款项时无法转让。
        </view>
        <input
          v-model="transfer.query"
          class="field transfer-search"
          :maxlength="40"
          placeholder="按昵称搜索在册成员"
        />
        <view class="transfer-list">
          <button
            v-for="user in transferCandidates"
            :key="user.id"
            class="transfer-member"
            :class="{ chosen: transfer.targetId === user.id }"
            role="button"
            tabindex="0"
            :aria-pressed="transfer.targetId === user.id"
            @tap="transfer.targetId = transfer.targetId === user.id ? '' : user.id"
          >
            {{ user.name }}
          </button>
          <text v-if="!transferCandidates.length" class="hint">未找到其他在册成员</text>
        </view>
        <view class="row buttons" @keydown="buttonKeydown">
          <button
            class="secondary dismiss-transfer"
            role="button"
            tabindex="0"
            :disabled="busy"
            @tap="transfer = null"
          >
            返回
          </button>
          <button
            class="primary confirm-transfer"
            role="button"
            tabindex="0"
            :disabled="busy || !transfer.targetId"
            @tap="confirmTransfer"
          >
            确认转让
          </button>
        </view>
      </view>
    </view>
    <view v-if="reportTarget !== null" class="scrim">
      <view class="panel dialog">
        <view class="section-title">举报{{ reportTarget ? '评论' : labels[entry.kind] }}</view>
        <view class="hint disclosure">请说明具体问题，管理员会收到并处理。</view>
        <textarea
          v-model="reason"
          class="field reason"
          :maxlength="200"
          placeholder="请输入举报原因"
          :cursor-spacing="80"
          :disabled="busy"
        />
        <view class="hint counter">{{ reason.length }} / 200</view>
        <view class="row buttons">
          <button class="secondary" :disabled="busy" @tap="reportTarget = null">取消</button>
          <button class="primary" :disabled="busy || !reason.trim()" @tap="submitReport">提交举报</button>
        </view>
      </view>
    </view>
  </view>
  <view v-else-if="phase !== 'init'" class="page unavailable">
    <view class="empty">
      <template v-if="phase === 'offline'">
        <text class="pull-retry">暂时无法加载，请下拉重试</text>
        <!-- #ifdef H5 -->
        <button class="desktop secondary" @tap="refresh()">暂时无法加载，点击重试</button>
        <!-- #endif -->
      </template>
      <template v-else>这条内容已删除或暂时不可见</template>
    </view>
    <button class="secondary" @tap="fromShare ? returnToCommunity() : back()">返回</button>
  </view>
  <ShareSheet v-if="sharing && entry && !hiddenEvent" :target="sharing" @close="closeShare" />
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { onLoad, onPullDownRefresh, onShow } from '@dcloudio/uni-app'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import DnIcon from '@/components/Icon.vue'
import EventStory from '@/components/EventStory.vue'
import EventEnrollment from '@/components/EventEnrollment.vue'
import { advancedSignup, attendeeCount, cover, eventRange, status } from '@/lib/events'
import { priceLabel } from '@/lib/money'
import PaidEvent from '@/components/PaidEvent.vue'
import PhotoGallery from '@/components/PhotoGallery.vue'
import PostVideo from '@/components/PostVideo.vue'
import StickerPicker from '@/room/StickerPicker.vue'
import StickerArt from '@/room/StickerArt.vue'
import { commentParts, commentSummary, commentLength, makeComment, readSticker } from '@/lib/stickers'
import ShareSheet from '@/components/ShareSheet.vue'
import ShareTrigger from '@/components/ShareTrigger.vue'
import TopicProgress from '@/components/TopicProgress.vue'
import TopicEngagement from '@/components/TopicEngagement.vue'
import type { Reply, TopicStatus } from '@/lib/model'
import { isTopicOpen, topicStatusLabels, topicTypeLabels, topicTypeOf } from '@/lib/topics'
import { compactPreview, returnToCommunity, usePageShare } from '@/lib/share'
// #ifdef H5
import PageBar from '@/components/web/PageBar.vue'
import WebIcon from '@/components/web/WebIcon.vue'
import { keyboardButton, useDesktop } from '@/lib/webLayout'
import { protectPageDraft } from '@/lib/pageRecovery'
import lake from '@/components/web/lakeside.webp'
const desktop = useDesktop()
import { isSaved, toggleSaved } from '@/lib/webSaved'
import { detail } from '@/lib/store'
// #endif
const mobileSummary = computed(() => {
  // #ifdef H5
  return !desktop.value
  // #endif
  // #ifdef MP-WEIXIN
  return true
  // #endif
})
import {
  act,
  back,
  confirm,
  eventTime,
  go,
  member,
  openChat,
  now,
  person,
  phase,
  refresh,
  state,
  timeAgo,
  toast,
} from '@/lib/store'

const labels = { note: '动态', topic: '话题', event: '活动' }
const id = ref('')
const highlight = ref('')
const fromShare = ref(false)
onLoad((query) => {
  fromShare.value = query?.from === 'share'
  id.value = query?.id || ''
  highlight.value = query?.comment || ''
})
onShow(() => {
  void refresh(true)
})
onPullDownRefresh(() => {
  void refresh().finally(() => uni.stopPullDownRefresh())
})

const entry = computed(() => state.entries.find((item) => item.id === id.value))
const author = computed(() => member(entry.value?.authorId || ''))
const isEvent = computed(() => entry.value?.kind === 'event')
const hiddenEvent = computed(() => isEvent.value && !!entry.value?.hidden)
const { sharing, closeShare, shareMessage } = usePageShare(() =>
  hiddenEvent.value ? undefined : entry.value,
)
watch(hiddenEvent, (hidden) => {
  if (hidden) closeShare()
})
// #ifdef MP-WEIXIN
import { onShareAppMessage } from '@dcloudio/uni-app'
import { useCommentAnchor } from '@/lib/commentAnchor'
onShareAppMessage(shareMessage)
// #endif
const group = computed(() => state.chats.find((c) => c.kind === 'event' && c.targetId === id.value))
// #ifdef H5
const saved = computed(() => isSaved(id.value))
const related = computed(() =>
  state.entries
    .filter(
      (item) =>
        item.kind === entry.value?.kind && item.id !== id.value && !(item.kind === 'event' && item.hidden),
    )
    .sort(
      (a, b) => Number(b.category === entry.value?.category) - Number(a.category === entry.value?.category),
    )
    .slice(0, 3),
)
// Listen on the DOM element to keep modifier keys and IME composition state.
const vSendShortcut = {
  mounted(el: HTMLElement) {
    el.addEventListener('keydown', sendShortcut)
  },
  unmounted(el: HTMLElement) {
    el.removeEventListener('keydown', sendShortcut)
  },
}
function sendShortcut(event: KeyboardEvent) {
  if (event.isComposing || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  if (!desktop.value) return
  event.preventDefault()
  if (!event.repeat && !busy.value && reportTarget.value === null) void send()
}
// #endif
watch(
  () => entry.value?.kind,
  (kind) => {
    if (kind) uni.setNavigationBarTitle({ title: labels[kind] + '详情' })
  },
)
const photos = computed(
  () =>
    entry.value?.images.map((src) => {
      // #ifdef H5
      if (desktop.value && src === '/static/art/lake.png') return lake
      // #endif
      return src
    }) || [],
)
const coverPhoto = computed(() => photos.value.slice(0, 1))
const illustrated = computed(
  () => !!entry.value?.program && entry.value.program.template !== '极简约伴' && !photos.value.length,
)
const artClass = computed(() => {
  const src = entry.value && cover(entry.value)
  return src?.includes('studio') ? 'studio' : src?.includes('lake') ? 'lake' : 'coffee'
})
const durationLabel = computed(() => {
  const e = entry.value
  if (!e?.program) return ''
  const minutes = Math.max(1, Math.round((e.program.endsAt - e.startsAt!) / 60000))
  return (
    (minutes >= 1440 ? Math.floor(minutes / 1440) + ' 天 ' : '') +
    (minutes % 1440 >= 60 ? Math.floor((minutes % 1440) / 60) + ' 小时 ' : '') +
    (minutes % 60 ? (minutes % 60) + ' 分钟' : '')
  )
})
const gallery = computed(() => {
  const program = entry.value?.program
  if (!program) return photos.value
  const placed = new Set(program.blocks.filter((b) => b.type === 'image').map((b) => b.image))
  return photos.value.filter((_, i) => i > 0 && !placed.has(i))
})
const mine = computed(() => entry.value?.authorId === state.me.id)
const admin = computed(() => state.me.role === 'admin')
const canManage = computed(() => mine.value || admin.value)
const liked = computed(() => entry.value?.likes.includes(state.me.id))
const isPaid = computed(() => isEvent.value && (entry.value?.feeFen || 0) > 0)
const joined = computed(() => entry.value?.attendees.includes(state.me.id))
const expanded = ref(false)
const attendees = computed(() => {
  const ids = entry.value?.attendees || []
  if (expanded.value) return ids.map(member)
  const visible = ids.slice(0, 5)
  // Leave the member's own avatar visible after joining a large event.
  if (joined.value && !visible.includes(state.me.id)) visible[4] = state.me.id
  return visible.map(member)
})
const full = computed(() => !!entry.value && attendeeCount(entry.value) >= (entry.value.capacity || 0))
const advanced = computed(() => !!entry.value && advancedSignup(entry.value))
const canJoin = computed(
  () => isEvent.value && !advanced.value && !joined.value && !closedLabel.value && !full.value,
)
const started = computed(() => now.value >= (entry.value?.startsAt || 0))
const canEdit = computed(
  () => isEvent.value && state.me.active && mine.value && !started.value && !entry.value?.cancelled,
)
const canModerate = computed(() => isEvent.value && state.me.active && admin.value && !entry.value?.cancelled)
const closedLabel = computed(() => {
  if (entry.value?.cancelled) return '已取消'
  if (hiddenEvent.value) return '已下架'
  if (started.value && entry.value) return status(entry.value)
  if (entry.value?.deadline && now.value >= entry.value.deadline) return '报名已截止'
  return ''
})

const busy = ref(false)
async function submit(type: string, params: Record<string, unknown>, success?: string) {
  if (busy.value) return false
  busy.value = true
  try {
    const ok = !!(await act(type, params))
    if (ok && success) toast(success)
    return ok
  } finally {
    busy.value = false
  }
}

function buttonKeydown(event: KeyboardEvent) {
  // #ifdef H5
  keyboardButton.onKeydown(event)
  // #endif
}
function eventActionKey(event: KeyboardEvent) {
  // #ifdef H5
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  // uni.showModal confirms on Enter keyup. Consume that release before opening the dialog.
  if (event.type === 'keyup') {
    event.stopPropagation()
    keyboardButton.onKeydown(event)
  }
  // #endif
}
function togglePin() {
  const item = entry.value
  if (item?.kind !== 'topic' || !admin.value || !state.me.active) return
  const pinned = !item.topic?.pinnedAt
  void submit(
    'topicPin',
    { entryId: item.id, version: item.topic?.version ?? 0, pinned },
    pinned ? '话题已置顶' : '已取消置顶',
  )
}
// Reset the editor only after our own successful write. Remote snapshots must preserve drafts.
const progressSaved = ref(0)
async function updateProgress(version: number, status: TopicStatus, note: string) {
  if (await submit('topicProgress', { entryId: id.value, version, status, note }, '进度已更新')) {
    progressSaved.value++
  }
}
function like() {
  if (hiddenEvent.value) return
  void submit('like', { entryId: id.value })
}
function editEvent() {
  if (busy.value || !canEdit.value) return
  go('/pages/write?kind=event&id=' + encodeURIComponent(id.value))
}
function repeatEvent() {
  if (!busy.value && mine.value && !hiddenEvent.value)
    go('/pages/write?kind=event&copy=' + encodeURIComponent(id.value))
}
function copyLocation() {
  const data = entry.value?.location
  if (data) uni.setClipboardData({ data, fail: () => toast('请长按地址手动复制') })
}

// Keep the version the admin reviewed even when a background refresh replaces the entry.
const visibility = ref<{ entryId: string; version: number; hidden: boolean; reason: string } | null>(null)
const transfer = ref<{ query: string; targetId: string } | null>(null)
const transferCandidates = computed(() => {
  if (!transfer.value) return []
  const query = transfer.value.query.trim().toLowerCase()
  return state.members
    .filter(
      (user) =>
        user.active && user.id !== state.me.id && (!query || user.name.toLowerCase().includes(query)),
    )
    .slice(0, 30)
})
const visibilityChanged = computed(() => {
  const pending = visibility.value
  return (
    !!pending &&
    (pending.entryId !== id.value ||
      pending.version !== (entry.value?.eventVersion ?? 0) ||
      pending.hidden === hiddenEvent.value)
  )
})
watch(canModerate, (allowed) => {
  if (!allowed) visibility.value = null
})
watch(canEdit, (allowed) => {
  if (!allowed) transfer.value = null
})
function openTransfer() {
  if (busy.value || !canEdit.value || transfer.value || reportTarget.value !== null) return
  focused.value = false
  transfer.value = { query: '', targetId: '' }
}
async function confirmTransfer() {
  if (!transfer.value?.targetId || busy.value || !canEdit.value) return
  if (await submit('transferEvent', { entryId: id.value, memberId: transfer.value.targetId }, '已转让发起人')) {
    transfer.value = null
  }
}
function openVisibility() {
  if (busy.value || !canModerate.value || visibility.value || reportTarget.value !== null) return
  focused.value = false
  visibility.value = {
    entryId: id.value,
    version: entry.value?.eventVersion ?? 0,
    hidden: !hiddenEvent.value,
    reason: '',
  }
}
async function confirmVisibility() {
  if (!visibility.value || busy.value || !canModerate.value || visibilityChanged.value) return
  const { entryId, version, hidden, reason } = visibility.value
  const params = { entryId, version, hidden, ...(hidden && reason.trim() ? { reason: reason.trim() } : {}) }
  if (await submit('setEventHidden', params, hidden ? '活动已下架' : '活动已恢复上架')) {
    visibility.value = null
  }
}
async function join() {
  if (!canJoin.value || isPaid.value) return
  if (await submit('join', { entryId: id.value, version: entry.value?.eventVersion ?? 0 })) toast('报名成功')
}
async function leave() {
  const message = hiddenEvent.value
    ? '退出后会释放名额，活动下架期间无法重新报名。'
    : '退出后会释放名额，报名截止后无法重新加入。'
  if (!(await confirm('退出报名？', message))) return
  if (await submit('leave', { entryId: id.value })) toast('已退出报名')
}
async function cancelEvent() {
  const version = entry.value?.eventVersion ?? 0
  const message = isPaid.value
    ? '取消后无法恢复。待付款名额将释放，成员仍可补报已转账。请逐笔核实收款，已收款的报名需线下退款。'
    : '取消后将通知已报名成员，活动无法恢复。'
  if (!(await confirm('取消活动？', message))) return
  if (await submit('cancel', { entryId: id.value, version })) toast('活动已取消')
}
async function removeEntry() {
  if (!entry.value) return
  const version = isEvent.value ? (entry.value.eventVersion ?? 0) : entry.value.topic?.version
  const message = isPaid.value
    ? '请先核实每笔报名款项。已取消活动的待核款记录，可在收退款管理中逐笔核对。删除后活动、账单和讨论都无法恢复。'
    : isEvent.value
      ? '活动、报名记录和讨论都将删除，无法恢复。'
      : entry.value.topic?.status
        ? '话题、进度记录和所有评论都将删除，无法恢复。'
        : '内容和所有评论都将删除，无法恢复。'
  if (!(await confirm('删除' + labels[entry.value.kind] + '？', message))) return
  const stack = getCurrentPages()
  const original = stack[stack.length - 1]
  if (await submit('remove', { entryId: id.value, version })) {
    const current = getCurrentPages()
    if (original === current[current.length - 1]) back()
  }
}

const replies = computed(() =>
  state.comments
    .filter((item) => item.entryId === id.value)
    .map((item) => ({ ...item, ...commentParts(item.body) })),
)
const byId = computed(() => new Map(replies.value.map((item) => [item.id, item])))
const topicTools = computed(
  () => state.topicTools === true && state.me.active && entry.value?.kind === 'topic',
)
const helpTools = computed(() => topicTools.value && entry.value?.topic?.type === 'help')
const accepted = computed(() =>
  helpTools.value ? byId.value.get(entry.value?.engagement?.acceptedId || '') : undefined,
)
function canAccept(reply: Reply) {
  return (
    helpTools.value &&
    mine.value &&
    !entry.value?.engagement?.acceptedId &&
    reply.authorId !== state.me.id &&
    member(reply.authorId).active &&
    !state.unavailableDirectIds.includes(reply.authorId)
  )
}
function acceptAnswer(commentId: string) {
  const item = entry.value
  if (!helpTools.value || !mine.value || !item) return
  const reply = byId.value.get(commentId)
  if (commentId ? !reply || !canAccept(reply) : !accepted.value) return
  void submit(
    'topicAccept',
    { entryId: item.id, version: item.topic?.version ?? 0, commentId },
    commentId ? '已采纳，问题已解决' : '已取消采纳并重开',
  )
}
function claimFeedback(claimed: boolean) {
  const item = entry.value
  if (!topicTools.value || !admin.value || item?.topic?.type !== 'feedback' || !isTopicOpen(item)) return
  if (claimed ? !!item.engagement?.handlerId : item.engagement?.handlerId !== state.me.id) return
  void submit(
    'topicClaim',
    { entryId: item.id, version: item.topic.version, claimed },
    claimed ? '已认领反馈' : '已取消认领',
  )
}
function followTopic(mode: 'result' | 'progress' | 'off') {
  if (!topicTools.value) return
  void submit('topicFollow', { entryId: id.value, mode }, mode === 'off' ? '已取消关注' : '关注设置已更新')
}
function respondToTopic(enabled: boolean) {
  if (!topicTools.value || mine.value) return
  const feedback = entry.value?.topic?.type === 'feedback'
  const message = feedback ? (enabled ? '已记录反馈' : '已撤回反馈') : enabled ? '已表达意向' : '已撤回意向'
  void submit('topicRespond', { entryId: id.value, enabled }, message)
}
const summarySaved = ref(0)
async function updateSummary(version: number, summary: string) {
  if (!topicTools.value || !mine.value) return
  if (await submit('topicSummary', { entryId: id.value, version, summary }, '讨论小结已更新')) {
    summarySaved.value++
  }
}
function scrollDiscussion(selector: string, duration: number, offsetTop = 0) {
  // #ifdef H5
  // uni.pageScrollTo ignores offsetTop on H5. Respect the sticky header and skip cached pages.
  if (window.matchMedia('(min-width: 960px)').matches) {
    const matches = document.querySelectorAll('#' + CSS.escape(selector.slice(1)))
    const node = Array.from(matches).find((element) => element.getClientRects().length)
    node?.scrollIntoView({ behavior: duration ? 'smooth' : 'auto', block: 'start' })
    return
  }
  // #endif
  uni.pageScrollTo({ selector, duration, offsetTop })
}
const commentTarget = () => (byId.value.has(highlight.value) ? highlight.value : '')
let cancelCommentFocus: (() => void) | undefined
// #ifdef MP-WEIXIN
cancelCommentFocus = useCommentAnchor(commentTarget)
// #endif
// #ifdef H5
watch(commentTarget, async (found) => {
  if (!found) return
  await nextTick()
  scrollDiscussion('#comment-' + highlight.value, 220, -65)
})
// #endif
const replyTo = ref('')
const target = computed(() => byId.value.get(replyTo.value))
const draft = ref('')
const focused = ref(false)
const pickerOpen = ref(false)
const pickerVisited = ref(false)
const stickerCode = ref('')
const picked = computed(() => readSticker(stickerCode.value))
// Native inputs count UTF-16 units. Leave room for 500 emoji and enforce the
// service's actual limit on the trimmed text + separator + optional sticker.
const length = computed(() => commentLength(draft.value, stickerCode.value))
const counter = computed(() => {
  if (!picked.value) return length.value + ' / 500'
  const left = 500 - length.value - (draft.value.trim() ? 0 : 1)
  return left < 0 ? '超出 ' + -left + ' 字' : '还可写 ' + left + ' 字'
})
// #ifdef H5
// A sticker-only draft is invisible to the page recovery input scan.
protectPageDraft(() => !!(stickerCode.value || draft.value))
// #endif
function resetComment() {
  draft.value = ''
  stickerCode.value = ''
  replyTo.value = ''
  pickerOpen.value = false
  focused.value = false
}
watch(
  [id, () => state.me.id, () => state.me.active],
  () => {
    resetComment()
    pickerVisited.value = false
  },
  { flush: 'sync' },
)

async function togglePicker() {
  if (busy.value || !canCompose.value) return
  pickerOpen.value = !pickerOpen.value
  if (!pickerOpen.value) return
  pickerVisited.value = true
  focused.value = false
  // #ifdef MP-WEIXIN
  uni.hideKeyboard()
  // #endif
  await nextTick()
  if (pickerOpen.value) scrollDiscussion('#comment-composer', 120, -12)
}
function chooseSticker(code: string) {
  if (!pickerOpen.value || busy.value || !canCompose.value || !readSticker(code)) return
  stickerCode.value = code
  pickerOpen.value = false
}

function quote(commentId: string) {
  const parent = byId.value.get(commentId)
  return parent
    ? '回复 ' + member(parent.authorId).name + ' · ' + commentSummary(parent.body)
    : '原评论已删除'
}
function scrollToComment(commentId: string) {
  if (byId.value.has(commentId)) scrollDiscussion('#comment-' + commentId, 200)
}
async function startReply(commentId: string) {
  if (busy.value) return
  if (hiddenEvent.value) {
    scrollDiscussion('#discussion', 200)
    return
  }
  pickerOpen.value = false
  replyTo.value = commentId
  await nextTick()
  scrollDiscussion('#discussion', 0)
  focused.value = true
}
async function send() {
  if (busy.value || !canCompose.value || !length.value || length.value > 500) return
  if (replyTo.value && !target.value) return toast('原评论已删除，请取消回复后再发送')
  const body = makeComment(draft.value, stickerCode.value)
  const params = { entryId: id.value, body, ...(replyTo.value ? { replyTo: replyTo.value } : {}) }
  const owner = state.me.id
  busy.value = true
  pickerOpen.value = false
  try {
    const result = await act('comment', params)
    if (!result || owner !== state.me.id || params.entryId !== id.value) return
    resetComment()
    toast('发送成功')
    await nextTick()
    if (result.commentId) scrollToComment(result.commentId)
  } finally {
    busy.value = false
  }
}
async function removeComment(commentId: string) {
  const warning = accepted.value?.id === commentId ? '这条回答已被采纳，删除后将移除采纳标记。' : ''
  if (!(await confirm('删除评论？', warning + '删除后无法恢复。'))) return
  if (await submit('removeComment', { commentId })) toast('评论已删除')
}

// null closes the dialog, an empty id refers to the post itself.
const reportTarget = ref<string | null>(null)
const canCompose = computed(
  () =>
    !!entry.value &&
    state.me.active &&
    !hiddenEvent.value &&
    !visibility.value &&
    reportTarget.value === null &&
    !sharing.value,
)
watch(canCompose, (allowed) => {
  if (!allowed) pickerOpen.value = false
})
const reason = ref('')
function report(commentId: string) {
  if (busy.value) return
  focused.value = false
  reason.value = ''
  reportTarget.value = commentId
}
async function submitReport() {
  const commentId = reportTarget.value
  if (commentId === null || !reason.value.trim()) return
  const params = { entryId: id.value, reason: reason.value.trim(), ...(commentId ? { commentId } : {}) }
  if (await submit('report', params)) {
    reportTarget.value = null
    toast('已提交举报')
  }
}
</script>

<style scoped>
.share-tools {
  gap: 20rpx;
  flex-shrink: 0;
}
.share-home {
  gap: 10rpx;
  color: #167450;
  padding: 0 6rpx 20rpx;
  font-size: 26rpx;
}
/* #ifdef H5 */
@media (min-width: 960px) {
  .share-home {
    display: none;
  }
}
/* #endif */
.highlighted {
  background: #f2f8df;
  border-radius: 16rpx;
  padding: 22rpx;
}
.detail {
  padding-top: 24rpx;
  padding-bottom: calc(60rpx + env(safe-area-inset-bottom));
}
.panel + .panel {
  margin-top: 24rpx;
}
.header,
.author,
.byline,
.action {
  gap: 12rpx;
}
.author,
.identity,
.content {
  min-width: 0;
  flex: 1;
}
.identity {
  margin-left: 6rpx;
}
.entry-time {
  display: flex;
  flex-wrap: wrap;
  column-gap: 8px;
}
.snippet,
.quote {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.name {
  min-width: 0;
  font-weight: 600;
  margin-bottom: 4rpx;
}
.tag,
.link {
  flex-shrink: 0;
}
.headline {
  margin-top: 30rpx;
  line-height: 1.4;
  word-break: break-all;
}
.feature {
  overflow: hidden;
}
.program-cover {
  margin: -24rpx 0 24rpx;
}
.program-art {
  position: relative;
  display: flex;
  align-items: center;
  overflow: hidden;
  margin: -32rpx -32rpx 24rpx;
  min-height: 276rpx;
  background: #62422f;
}
.program-art.studio {
  background: #1b3e54;
}
.program-art.lake {
  background: #15453b;
}
.art-info {
  position: relative;
  width: 100%;
  min-height: inherit;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  padding: 34rpx 30rpx;
  color: #fff;
  background: linear-gradient(
    90deg,
    #62422f 0%,
    #62422f 37%,
    rgba(98, 66, 47, 0.83) 51%,
    rgba(98, 66, 47, 0.06) 91%
  );
}
.studio .art-info {
  background: linear-gradient(
    90deg,
    #1b3e54 0%,
    #1b3e54 37%,
    rgba(27, 62, 84, 0.83) 51%,
    rgba(27, 62, 84, 0.06) 91%
  );
}
.lake .art-info {
  background: linear-gradient(
    90deg,
    #15453b 0%,
    #15453b 37%,
    rgba(21, 69, 59, 0.83) 51%,
    rgba(21, 69, 59, 0.06) 91%
  );
}
.art-mark {
  display: inline-block;
  font-size: 23rpx;
  line-height: 1.5;
  letter-spacing: -1px;
  font-weight: 900;
  color: #174430;
  background: #d9f697;
  padding: 0 8rpx;
  border-radius: 9rpx;
}
.art-label,
.art-foot {
  font-size: 22rpx;
  gap: 10rpx;
  font-weight: 550;
  flex-wrap: wrap;
  max-width: 79%;
}
.art-foot {
  color: #edf9ec;
  font-size: 24rpx;
}
.art-info .art-heading {
  width: 75%;
  font-size: 40rpx;
  line-height: 1.3;
  color: white;
  font-weight: 750;
  letter-spacing: 0;
  order: 0;
  margin: 18rpx 0 13rpx;
  overflow-wrap: anywhere;
  text-shadow: 0 1px 5px #0f261e40;
}
.art {
  position: absolute;
  top: 0;
  right: 0;
  display: block;
  width: 86%;
  height: 100%;
}
.program-label {
  margin-top: 26rpx;
  gap: 0.6em;
  font-size: 25rpx;
  font-weight: 650;
  color: #167450;
  overflow-wrap: anywhere;
}
.accent {
  height: 2px;
  width: 1.6em;
  background: #e9a34c;
}
.program-label + .headline {
  margin-top: 0.25em;
}
.jump-schedule {
  width: 100%;
  margin-top: 20rpx;
  padding: 17rpx 14rpx;
  gap: 8rpx;
  color: #126b50;
  font-size: 25rpx;
  font-weight: 550;
  text-align: left;
  background: #eef7f0;
  border-radius: 14rpx;
}
.jump-label {
  margin-left: auto;
  white-space: nowrap;
}
.mobile-facts {
  flex: 1;
  min-width: 0;
}
.mobile-facts .row {
  gap: 10rpx;
}
.mobile-facts .row + .row {
  margin-top: 9rpx;
  font-weight: 400;
  color: #4a6459;
}
.copy-location,
.repeat-event {
  gap: 0.35em;
  color: #126b50;
  font-weight: 550;
  font-size: 25rpx;
  padding: 0.5em 0;
  flex: none;
}
.repeat-event {
  justify-content: center;
  width: 100%;
  margin-top: 1em;
  border: 1px solid #d4e8dc;
  border-radius: 10px;
  min-height: 40px;
}
.copy,
.message,
.location {
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.copy {
  font-size: 31rpx;
  line-height: 1.75;
  margin-top: 20rpx;
}
.actions {
  padding-top: 16rpx;
  margin-top: 28rpx;
  border-top: 1px solid #edf0ec;
  color: #65706a;
  font-size: 26rpx;
}
.action,
.tools button {
  padding: 6px 0;
  min-height: 40px;
  border-radius: 10px;
  line-height: 1.4;
}
.tools button {
  min-width: 44px;
  font-size: inherit;
  color: inherit;
}
.tools button.link {
  color: #126b50;
}
.liked {
  color: #b7483c;
}
.discuss {
  margin-left: 26rpx;
}
.discuss.readonly {
  margin-left: 0;
}
.event-hidden,
.discussion-closed,
.visibility-conflict {
  margin-top: 0.9em;
  font-size: 0.92em;
  line-height: 1.6;
}
.event-hidden {
  padding: 0.8em 1em;
  border-radius: 12px;
  color: #805011;
  background: #fff5e5;
}
.notice-title {
  font-weight: 650;
}
.hidden-reason {
  margin: 0.35em 0;
  white-space: pre-wrap;
  word-break: break-all;
  overflow-wrap: anywhere;
}
.event .actions {
  flex-wrap: wrap;
  gap: 8px 12px;
}
.event-actions {
  margin-left: auto;
  gap: 6px;
  color: #65736c;
  font-size: 13px;
  white-space: nowrap;
}
.event-actions button {
  justify-content: center;
  gap: 5px;
  padding: 0 10px;
  min-height: 40px;
  border-radius: 9px;
  line-height: 1.4;
}
.edit-event,
.restore-event {
  color: #126b50;
  background: #eaf6ef;
  font-weight: 600;
}
.hide-event {
  color: #925312;
  background: #fff5e6;
}
.tool-divider {
  height: 16px;
  width: 1px;
  margin: 0 3px;
  background: #dfe6e1;
}
.event-actions .delete-event {
  padding: 0 4px;
}
@media screen and (max-width: 359px) {
  .event-actions button {
    padding: 0 7px;
  }
}
.visibility-conflict {
  color: #b7483c;
}
.visibility-dialog {
  max-height: 90vh;
  overflow-y: auto;
}
.transfer-dialog {
  max-height: 90vh;
  overflow-y: auto;
}
.transfer-launch {
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 6px;
}
.transfer-event {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid #d7e0da;
  border-radius: 999px;
  padding: 4px 12px;
  color: #167450;
  font-size: 13px;
}
.transfer-search {
  margin-top: 10px;
}
.transfer-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 40vh;
  overflow-y: auto;
  margin-top: 10px;
}
.transfer-member {
  border: 1px solid #d7e0da;
  border-radius: 999px;
  padding: 4px 12px;
  color: #167450;
}
.transfer-member.chosen {
  background: #167450;
  color: #fff;
}
.tools {
  gap: 3px;
  color: #53665d;
  font-size: 13px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.schedule-heading {
  gap: 8px;
}
.schedule-heading .section-title {
  display: flex;
  gap: 9px;
  align-items: center;
}
.schedule-heading .section-title::before {
  content: '';
  width: 4px;
  height: 1em;
  border-radius: 3px;
  background: #238566;
}
.occupancy {
  height: 5px;
  border-radius: 5px;
  background: #e9f1ed;
  margin-top: 12px;
}
.occupancy > view {
  height: 100%;
  background: #25845f;
  border-radius: inherit;
}
.closed {
  background: #f3f4f2;
  color: #68716c;
}
.topic-meta {
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 24rpx;
  font-size: 25rpx;
}
.topic-type {
  font-weight: 600;
  color: #40584d;
}
.topic-pinned {
  color: #fff;
  background: #186749;
}
.topic-status.open {
  color: #885019;
  background: #fff4e1;
}
.topic-pin {
  margin-left: auto;
  color: #126b50;
  padding: 10rpx 0 10rpx 12rpx;
}
.topic-meta + .headline {
  margin-top: 12rpx;
}
.fact {
  gap: 16rpx;
  margin-top: 28rpx;
}
.deadline {
  margin-top: 6rpx;
}
.location {
  flex: 1;
  min-width: 0;
}
.group-chat {
  margin-top: 26rpx;
  width: 100%;
  padding: 20rpx;
  background: #edf6f0;
  border-radius: 20rpx;
  color: #146a50;
  text-align: left;
  line-height: 1.5;
}
.group-copy {
  margin: 0 16rpx;
  min-width: 0;
  flex: 1;
}
.group-title {
  font-size: 28rpx;
  font-weight: 650;
}
.group-count,
.group-hint {
  font-weight: 400;
  color: #597266;
  font-size: 23rpx;
}
.group-count {
  margin-left: 8rpx;
}
.group-hint {
  margin-top: 4rpx;
}
.group-link {
  font-size: 24rpx;
  font-weight: 600;
}
.group-ping {
  background: #c84a3e;
  color: #fff;
  border-radius: 32rpx;
  min-width: 34rpx;
  padding: 0 8rpx;
  margin-right: 12rpx;
  text-align: center;
  font-size: 21rpx;
}
.group-join-hint {
  margin: 20rpx 0 0;
  text-align: center;
}
.attendees {
  display: flex;
  flex-wrap: wrap;
  margin-top: 8rpx;
}
.attendee {
  width: 20%;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 24rpx;
}
.nickname {
  width: 92%;
  text-align: center;
  margin-top: 8rpx;
  font-size: 23rpx;
}
.toggle,
.cancel {
  margin-top: 16rpx;
  text-align: center;
  padding: 12rpx;
  font-size: 26rpx;
}
.toggle,
.link {
  color: #167450;
}
.cancel {
  color: #b7483c;
}
.join {
  width: 100%;
  margin-top: 30rpx;
}
.comment,
.reason {
  width: 100%;
  height: 156rpx;
  margin-top: 24rpx;
  line-height: 1.55;
}
.send-row {
  margin-top: 14rpx;
  gap: 10px;
}
.comment-composer {
  scroll-margin-top: 90px;
}
.comment-sticker-toggle {
  gap: 6px;
  flex: none;
  padding: 0 11px;
  height: 38px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 600;
  color: #14664d;
  background: #eff6f1;
}
.comment-sticker-toggle.active,
.comment-sticker-toggle:active {
  background: #d7eee1;
  color: #0f5a42;
}
.comment-smile {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid currentColor;
  position: relative;
  box-sizing: border-box;
}
.comment-smile::before,
.comment-smile::after {
  content: '';
  position: absolute;
  border-radius: 50%;
}
.comment-smile::before {
  left: 4px;
  top: 4px;
  width: 2px;
  height: 3px;
  background: currentColor;
  box-shadow: 6px 0 currentColor;
}
.comment-smile::after {
  left: 4px;
  top: 7px;
  width: 8px;
  height: 4px;
  border-bottom: 2px solid currentColor;
}
.comment-count {
  font-size: 12px;
  margin-right: auto;
}
.count-exceeded {
  color: #ad4229;
}
.sticker-preview {
  width: fit-content;
  max-width: 100%;
  margin-top: 12px;
  gap: 11px;
  padding: 8px 6px 8px 10px;
  border-radius: 14px;
  background: #f6f8f5;
  border: 1px solid #e1e9e2;
}
.preview-caption {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.preview-caption .hint {
  font-size: 12px;
}
.preview-name {
  font-size: 14px;
  color: #193b2f;
  font-weight: 600;
}
.remove-sticker {
  display: flex;
  justify-content: center;
  align-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
}
.remove-sticker:active {
  background: #e6ede7;
}
.remove-sticker .glyph {
  max-width: 18px;
  max-height: 18px;
}
.message-art {
  max-width: 100%;
  margin: 6px 0;
  line-height: 1.5;
}
@media (max-width: 350px) {
  .preview-caption .hint {
    display: none;
  }
  .sticker-preview {
    gap: 6px;
  }
}
.send {
  width: 146rpx;
  min-height: 68rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 27rpx;
  padding: 0;
  margin: 0;
}
.first {
  text-align: center;
  margin-top: 32rpx;
}
.reply {
  display: flex;
  gap: 18rpx;
  border-top: 1px solid #edf0ec;
  padding-top: 28rpx;
  margin-top: 22rpx;
}
.reply-actions {
  flex-wrap: wrap;
  gap: 0 8px;
}
.reply-actions .tools {
  margin-left: auto;
}
.accepted-mark {
  background: #167450;
  color: #fff;
}
.reply-actions .tools .topic-accept {
  font-weight: 600;
  padding-inline: 8px;
  background: #edf7f1;
}
.message {
  margin: 10rpx 0;
  line-height: 1.65;
}
.replying,
.quote {
  color: #65706a;
  font-size: 25rpx;
  padding: 16rpx;
  border-radius: 12rpx;
  background: #f5f6f3;
}
.replying {
  margin-top: 18rpx;
  gap: 12rpx;
}
.replying .link {
  flex: none;
}
.quote {
  margin-top: 12rpx;
}
.scrim {
  position: fixed;
  inset: 0;
  z-index: 20;
  background: #17292366;
  display: flex;
  align-items: center;
  justify-content: center;
}
.dialog {
  width: 650rpx;
  max-width: 92vw;
}
.disclosure,
.buttons {
  margin-top: 22rpx;
}
.reason {
  height: 200rpx;
}
.counter {
  text-align: right;
  margin-top: 8rpx;
}
.buttons {
  gap: 16rpx;
}
.buttons button {
  flex: 1;
}
@media screen and (max-width: 959px) {
  .detail {
    font-size: clamp(14px, 28rpx, 17px);
  }
  .detail .hint,
  .detail .tag,
  .nickname,
  .topic-meta,
  .group-hint,
  .group-count,
  .art-label,
  .art-mark,
  .art-foot {
    font-size: clamp(12px, 24rpx, 15px);
  }
  .detail .hint,
  .group-hint,
  .group-count {
    color: #526b60;
  }
  .detail .tag {
    padding: 4px 8px;
  }
  .detail .section-title {
    font-size: clamp(16px, 32rpx, 20px);
  }
  .copy {
    font-size: clamp(15px, 30rpx, 18px);
    line-height: 1.75;
  }
  .fact {
    gap: 9px;
    margin-top: 14px;
    font-size: clamp(14px, 28rpx, 16px);
    color: #253f34;
  }
  .fact .deadline {
    display: block;
  }
  .group-join-hint {
    margin-top: 15px;
  }
  .group-link,
  .actions,
  .jump-schedule,
  .share-home,
  .toggle,
  .cancel,
  .repeat-event,
  .copy-location {
    font-size: clamp(13px, 26rpx, 16px);
  }
  .actions {
    flex-wrap: wrap;
    padding-top: 9px;
    gap: 6px;
  }
  .actions > .row:first-child {
    flex-wrap: wrap;
  }
  .action {
    font-size: inherit;
    min-width: 42px;
    gap: 5px;
  }
  .copy-location {
    min-height: 40px;
    min-width: 58px;
    justify-content: center;
    background: #eef7f1;
    border-radius: 12px;
    padding-inline: 6px;
  }
  .group-chat {
    padding: 13px 11px;
    border: 1px solid #d7ebdf;
    border-radius: 14px;
    background: #f0f8f3;
  }
  .group-title {
    font-size: clamp(14px, 28rpx, 16px);
  }
  .group-copy {
    margin: 0 7px;
  }
  .jump-schedule {
    padding: 12px;
    border-radius: 13px;
  }
  .send {
    min-height: 40px;
    line-height: 40px;
    min-width: 78px;
    font-size: 14px;
  }
}
@media screen and (max-width: 374px) {
  .header {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .header .author {
    flex: 1 1 112px;
  }
  .share-tools {
    margin-left: auto;
    gap: 6px;
  }
  .fact {
    flex-wrap: wrap;
  }
}
/* #ifdef H5 */
.author,
.action,
.tools button,
.attendee,
.toggle,
.cancel,
.byline,
.quote,
.link {
  cursor: pointer;
}
.desktop {
  display: none;
}
.save-entry.saved {
  color: #126b50;
}
.event-actions button {
  transition:
    background-color 0.15s,
    color 0.15s;
}
.event-actions button:focus-visible {
  outline: 2px solid #3e9573;
  outline-offset: 2px;
}
@media (hover: hover) {
  .event-actions .edit-event:hover,
  .event-actions .restore-event:hover {
    background: #d8efe3;
  }
  .event-actions .hide-event:hover {
    background: #ffeac8;
  }
  .event-actions .event-report:hover,
  .event-actions .delete-event:hover {
    color: #ad3933;
    background: #fff0ef;
  }
}
@media (max-width: 959px) {
  .save-entry {
    padding: 12rpx 8rpx;
  }
  .event .save-entry {
    margin-left: 18rpx;
  }
  .event .save-entry .desktop {
    display: inline;
  }
  .actions {
    flex-wrap: wrap;
  }
}
.more + .discussion {
  margin-top: 24rpx;
}
@media screen and (min-width: 960px) {
  .desktop {
    display: flex;
  }
  .page.detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 336px;
    grid-template-rows: max-content 1fr;
    grid-template-areas: 'story rail' 'discussion rail';
    align-items: start;
    gap: 20px 24px;
    max-width: 1120px;
    width: calc(100% - 64px);
    padding: 28px 0 64px;
    color: #192d26;
    font-size: 15px;
  }
  .detail .panel {
    min-width: 0;
    margin: 0;
    padding: 24px;
  }
  .detail .story {
    grid-area: story;
    display: flex;
    flex-direction: column;
    padding: 30px 32px 16px;
    overflow: hidden;
  }
  .program-cover,
  .program-art {
    order: -3;
  }
  .program-cover {
    margin: 0;
  }
  .program-art {
    margin: -30px -32px 26px;
    min-height: clamp(180px, 16vw, 235px);
  }
  .program-art .art-info {
    padding: 32px;
  }
  .program-art .art {
    width: 74%;
  }
  .program-art .art-heading {
    max-width: 66%;
    font-size: clamp(26px, 2.3vw, 35px);
    margin: 16px 0 12px;
  }
  .art-mark {
    font-size: 15px;
    padding: 0 5px;
    border-radius: 6px;
  }
  .art-label,
  .art-foot {
    font-size: 14px;
    gap: 9px;
  }
  .program-label {
    order: -2;
    font-size: 14px;
    margin: 0;
  }
  .jump-schedule {
    display: none;
  }
  .copy-location,
  .repeat-event {
    font-size: 13px;
  }
  .copy-location {
    padding: 0;
  }
  .repeat-event:hover {
    background: #edf6f1;
  }
  .hint {
    font-size: 13px;
    font-weight: 400;
    color: #72827a;
  }
  .updated::before {
    content: '·';
    margin-right: 8px;
  }
  .section-title {
    font-size: 18px;
  }
  .tag {
    font-size: 12px;
    padding: 4px 10px;
    border-radius: 7px;
  }
  .headline {
    order: -1;
    font-size: 27px;
    letter-spacing: 0.01em;
    margin: 0 0 18px;
    word-break: normal;
    overflow-wrap: anywhere;
  }
  .topic-meta {
    order: -2;
    gap: 9px;
    margin: 0 0 10px;
    font-size: 14px;
  }
  .topic-meta + .headline {
    margin-top: 0;
  }
  .topic-pin {
    padding: 5px 8px;
    font-size: 13px;
  }
  .topic-pin:hover {
    background: #edf6f1;
  }
  .copy {
    font-size: 16px;
    color: #293e36;
    line-height: 1.9;
    margin-top: 22px;
    user-select: text;
  }
  .actions {
    margin-top: 24px;
    padding-top: 12px;
    font-size: 14px;
  }
  .event-actions {
    gap: 8px;
  }
  .event-actions button {
    min-height: 34px;
    gap: 6px;
    padding: 0 12px;
  }
  .action {
    align-items: center;
    padding: 9px 10px;
    border-radius: 9px;
  }
  .actions > .row:first-child {
    margin-left: -10px;
    gap: 4px;
  }
  .discuss {
    margin: 0;
  }
  .saved,
  .action:hover,
  .profile:hover,
  .suggestion:hover,
  .author:hover .name,
  .attendee:hover,
  .tools button:hover {
    color: #126b50;
  }
  .action:hover,
  .quote:hover {
    background: #edf6f1;
  }
  .tools {
    gap: 15px;
    font-size: 13px;
  }
  .schedule,
  .more {
    grid-area: rail;
    min-width: 0;
  }
  .more {
    flex-direction: column;
    gap: 18px;
  }
  .profile,
  .suggestion {
    width: 100%;
    text-align: left;
    border-radius: 0;
  }
  .profile {
    margin-top: 18px;
    gap: 8px;
  }
  .bio,
  .excerpt {
    overflow-wrap: anywhere;
    line-height: 1.7;
    font-size: 14px;
  }
  .bio {
    margin-top: 14px;
    color: #51645c;
  }
  .interests {
    margin-top: 12px;
    flex-wrap: wrap;
    gap: 7px;
  }
  .suggestion {
    padding-top: 14px;
  }
  .suggestion + .suggestion {
    border-top: 1px solid #edf0ec;
    margin-top: 14px;
  }
  .excerpt {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    margin-bottom: 4px;
    font-weight: 600;
  }
  .fact {
    gap: 10px;
    margin-top: 21px;
    font-size: 14px;
    align-items: flex-start;
  }
  .fact .hint {
    font-size: 12px;
  }
  .attendees {
    max-height: 230px;
    overflow-y: auto;
  }
  .join,
  .buttons button,
  .send {
    min-height: 44px;
    border-radius: 10px;
    font-size: 15px;
  }
  .join {
    margin-top: 22px;
  }
  .cancel,
  .toggle {
    margin-top: 12px;
    padding: 4px;
    font-size: 13px;
  }
  .toggle:hover,
  .cancel:hover,
  .link:hover {
    text-decoration: underline;
  }
  .detail .discussion {
    grid-area: discussion;
    padding: 26px 32px;
  }
  .discussion,
  .reply {
    scroll-margin-top: 88px;
  }
  .discussion .section-title .hint {
    margin-left: 6px;
  }
  .comment,
  .reason {
    font-size: 15px;
    height: 108px;
    margin-top: 16px;
    background: #f7f9f8;
    border: 1px solid #e5eae7;
    padding: 12px 14px;
    border-radius: 10px;
  }
  .field:focus-within {
    background: #fff;
    border-color: #67a38d;
    box-shadow: 0 0 0 3px #126b5010;
  }
  .send-row {
    margin-top: 12px;
  }
  .comment-sticker-toggle:hover,
  .remove-sticker:hover {
    background: #e2f1e8;
  }
  .shortcut {
    margin: 0 4px 0 auto;
    font-size: 12px;
  }
  .send {
    width: 92px;
    min-height: 38px;
    line-height: 38px;
    font-size: 14px;
  }
  .first {
    margin: 26px 0 8px;
  }
  .reply {
    padding-top: 20px;
    margin-top: 16px;
    gap: 14px;
  }
  .reply .name {
    font-size: 14px;
  }
  .message {
    margin: 8px 0;
    line-height: 1.8;
  }
  .replying,
  .quote {
    padding: 10px 14px;
    border-left: 3px solid #b2d2c5;
    font-size: 14px;
  }
  .scrim {
    z-index: 1000;
  }
  .detail .dialog {
    width: 460px;
    padding: 28px;
  }
  .unavailable .pull-retry {
    display: none;
  }
  .unavailable .secondary {
    margin: auto;
    max-width: 260px;
  }
}
@media screen and (min-width: 960px) and (max-width: 1080px) {
  .event .actions > .row:first-child {
    margin-left: -4px;
    gap: 2px;
  }
  .event .action {
    gap: 4px;
    padding-inline: 4px;
  }
  .event-actions {
    gap: 6px;
  }
  .event-actions button {
    gap: 4px;
    padding: 0 7px;
  }
}
@media screen and (min-width: 960px) and (min-height: 760px) {
  .schedule,
  .more {
    position: sticky;
    top: 96px;
  }
  .schedule.detailed {
    max-height: calc(100vh - 120px);
    overflow-y: auto;
    scrollbar-width: thin;
  }
}
/* #endif */
</style>
