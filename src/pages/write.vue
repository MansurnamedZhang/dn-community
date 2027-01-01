<template>
  <!-- #ifdef H5 -->
  <PageBar :title="pageTitle" />
  <!-- #endif -->
  <view
    v-if="state.me.active && owner === state.me.id && (!isEdit || editing) && (copyId === null || copySource)"
    class="page composer"
  >
    <EventPreview
      v-if="previewing"
      :title="title"
      :body="body"
      :category="category"
      :template-name="program.template"
      :location="location"
      :starts="startDay + ' ' + startTime"
      :ends="(finishDay === startDay ? '' : finishDay + ' ') + finishTime"
      :deadline="beijingDay(deadlineMs) + ' ' + clock(deadlineMs)"
      :capacity="capacity"
      :fee="pricing.paid ? '¥' + (pricing.fee || '待填写') + ' / 人' : '免费'"
      :blocks="program.blocks"
      :photos="safePhotos"
      :summary="admissionSummary"
      :questions="questionNames"
      @close="showPreview(false)"
    />
    <view v-else-if="postPreview" class="panel post-preview">
      <view class="between">
        <text class="section-title">{{ labels[kind] }}预览</text>
        <button
          class="post-link"
          role="button"
          tabindex="0"
          :disabled="busy"
          @tap="previewPost(false)"
          @keydown="editorKey"
        >
          返回修改
        </button>
      </view>
      <view class="row post-meta">
        <Avatar :user="state.me" :size="64" />
        <view class="cut"><MemberName :user="state.me" /></view>
        <text class="hint">{{ category }}</text>
        <text v-if="kind === 'topic'" class="tag">
          {{ isEdit ? topicSummary : topicTypeLabels[topicType] }}
        </text>
      </view>
      <view v-if="title.trim()" class="title post-heading">{{ title.trim() }}</view>
      <view class="post-content">{{ body.trim() }}</view>
      <view v-if="visiblePaths.length" class="row gallery">
        <view
          v-for="(path, index) in visiblePaths"
          :key="path"
          class="post-tile"
          :class="{ 'post-single': visiblePaths.length === 1 }"
          @tap="preview(index)"
        >
          <image
            class="post-photo"
            :src="path"
            :mode="visiblePaths.length === 1 ? 'widthFix' : 'aspectFill'"
            webp
          />
        </view>
      </view>
      <PostVideo v-if="originalClip && editingPost" :entry-id="editingPost.id" :path="originalClip" />
      <video
        v-else-if="clipPath"
        class="post-movie"
        :src="clipPath"
        controls
        object-fit="contain"
        :autoplay="false"
        @error="videoError"
      />
      <view class="hint post-privacy">{{ privacyText }}</view>
    </view>
    <view v-else class="writing">
      <template v-if="!isEdit && copyId === null">
        <view class="between post-head">
          <text class="section-title">发布到社区</text>
          <text class="hint">仅成员可读原文</text>
        </view>
        <view class="kinds" role="group" aria-label="发布类型">
          <view
            v-for="key in kinds"
            :key="key"
            class="kind"
            :class="['kind-' + key, { selected: kind === key }]"
            role="button"
            tabindex="0"
            :aria-pressed="kind === key"
            @tap="selectKind(key)"
            @keydown.enter.space.prevent="selectKind(key)"
          >
            <!-- #ifdef H5 -->
            <WebIcon class="kind-icon" :name="kindIcons[key]" :size="18" />
            <!-- #endif -->
            <text>{{ labels[key] }}</text>
          </view>
        </view>
      </template>
      <view v-else-if="editingPost" class="panel event-edit-info post-edit-info">
        <view v-if="kind === 'topic'" class="section-title">{{ topicSummary }}</view>
        <view>{{ kind === 'topic' ? '话题用途不变，' : '' }}保存后保留原帖的点赞和评论。</view>
      </view>
      <view v-else-if="editingEvent" class="panel event-edit-info">
        <view class="section-title">编辑活动</view>
        <view v-if="editingEvent.hidden" class="event-edit-hidden">
          活动已下架，保存修改会提醒管理员复核，不会自动恢复上架。
          <text v-if="editingEvent.hiddenReason">下架说明：{{ editingEvent.hiddenReason }}</text>
        </view>
        <view v-if="occupied">保存修改后，其他已报名成员会收到活动变更提醒。</view>
      </view>

      <view v-if="isPost && !isEdit && recoveryPost" class="row saved-draft post-saved" @keydown="editorKey">
        <view class="cut">
          <view class="cut">
            本机{{ labels[recoveryPost.kind] }}草稿 · {{ recoveryPost.title || recoveryPost.body }}
          </view>
          <view v-if="recoveryPost.attempt?.pending" class="hint">上次发布结果待核对，请优先恢复</view>
          <view v-else-if="recoveryPost.photoCount || recoveryPost.hasVideo" class="hint">
            恢复后请重新添加{{ missingLabel(recoveryPost.photoCount, !!recoveryPost.hasVideo) }}
          </view>
        </view>
        <button
          class="restore-post"
          role="button"
          tabindex="0"
          :disabled="postLocked || reading"
          @tap="restorePost"
        >
          恢复
        </button>
        <button class="clear-post" role="button" tabindex="0" :disabled="postLocked" @tap="clearPost">
          清除
        </button>
      </view>
      <view v-if="kind === 'event'" class="event-start" @keydown="editorKey">
        <view class="row template-intro">
          <image class="theme-art" :src="safePhotos[0] || themeArt" mode="aspectFill" webp />
          <view class="template-name">
            <view>{{ copyId ? '再办一期' : program.template }}</view>
            <view class="hint cut">
              {{
                copyId
                  ? '请核对时间，重新添加图片和私密信息'
                  : program.blocks.length
                    ? program.blocks.length + ' 个图文模块 · 可自由调整'
                    : '快速发布，也可使用模板'
              }}
            </view>
          </view>
          <button
            role="button"
            tabindex="0"
            class="template-toggle"
            :aria-expanded="showTemplates"
            @tap="showTemplates = !showTemplates"
          >
            {{ showTemplates ? '收起' : '选用模板' }}
          </button>
        </view>
        <view v-if="showTemplates" class="template-browser">
          <view class="hint">套用预设会更新分类与图文模块，保留正文和活动安排。</view>
          <view class="template-options">
            <button
              v-for="(preset, index) in presets"
              :key="preset.name"
              class="template-option"
              role="button"
              tabindex="0"
              :class="{ chosen: program.template === preset.name }"
              @tap="applyPreset(index)"
            >
              <image class="preset-art" mode="aspectFill" :src="presetImages[index]" />
              <view class="preset-info">
                <view class="between">
                  <text>{{ preset.name }}</text>
                  <DnIcon
                    v-if="program.template === preset.name"
                    name="circle-check"
                    color="green"
                    :size="28"
                  />
                </view>
                <view class="hint">{{ preset.hint }}</view>
              </view>
            </button>
          </view>
          <view class="section-title">我的模板</view>
          <view class="hint">仅保存在本机，不含图片、收款说明和受邀名单。复用时请重新核对时间。</view>
          <view v-for="(item, index) in templates" :key="item.name" class="between template-item">
            <button
              class="personal-template cut"
              role="button"
              tabindex="0"
              :disabled="isEdit"
              @tap="useTemplate(index)"
            >
              {{ item.name }}
            </button>
            <button role="button" tabindex="0" class="delete-template" @tap="deleteTemplate(index)">
              删除
            </button>
          </view>
          <view v-if="isEdit && templates.length" class="hint">新建活动时可以复用个人模板。</view>
          <view class="row template-save-row">
            <input
              class="field template-input"
              v-model="templateName"
              placeholder="模板名称"
              :maxlength="20"
            />
            <button role="button" tabindex="0" class="save-template" @tap="saveTemplate">存为模板</button>
          </view>
        </view>
        <view v-if="draft" class="row saved-draft">
          <text class="cut">本机草稿 · {{ draft.title || '未命名' }}</text>
          <button role="button" tabindex="0" class="restore-draft" @tap="restoreDraft">恢复</button>
          <button role="button" tabindex="0" class="clear-draft" @tap="clearDraft">清除</button>
        </view>
      </view>
      <view class="panel editor">
        <view v-if="kind === 'topic' && !isEdit" class="topic-picker" role="group" aria-label="话题用途">
          <view class="section-title">话题用途</view>
          <view class="row topic-options">
            <button
              v-for="type in topicTypes"
              :key="type"
              class="topic-option"
              :class="['topic-type-' + type, { chosen: topicType === type }]"
              role="button"
              tabindex="0"
              :aria-pressed="topicType === type"
              :disabled="postLocked"
              @tap="topicType = type"
              @keydown.enter.space.prevent="!postLocked && (topicType = type)"
            >
              <!-- #ifdef H5 -->
              <WebIcon class="desktop" :name="topicIcons[type]" :size="16" />
              <!-- #endif -->
              {{ topicTypeLabels[type] }}
            </button>
          </view>
          <view class="row topic-guide" aria-live="polite">
            <text v-if="topicStatus" class="tag topic-start">{{ topicStatus }}</text>
            <text>{{ topicGuide }}</text>
          </view>
        </view>
        <button
          v-if="kind === 'note' && !noteTitle && !title"
          class="post-link add-note-title"
          role="button"
          tabindex="0"
          @keydown="editorKey"
          @tap="noteTitle = true"
        >
          ＋ 添加标题（选填）
        </button>
        <view v-else class="title-row">
          <input
            v-model="title"
            :disabled="postLocked"
            class="headline"
            :maxlength="60"
            :aria-label="titles[kind]"
            :placeholder="titleHint"
          />
          <!-- #ifdef H5 -->
          <text class="desktop hint">{{ title.length }} / 60</text>
          <!-- #endif -->
        </view>
        <textarea
          v-model="body"
          :disabled="postLocked"
          class="body"
          :class="{ 'event-brief': kind === 'event' }"
          :maxlength="2000"
          :placeholder="bodyHint"
          aria-label="正文"
          :cursor-spacing="48"
        />
        <view class="hint count">{{ body.length }} / 2000</view>
        <view v-if="kind === 'event'" class="hint">
          成员可将活动信息、地点和简介制成海报对外分享，请勿填写私人联系方式或门禁密码。
        </view>
        <view v-else-if="isPost" class="hint post-privacy" aria-live="polite">{{ privacyText }}</view>
        <!-- #ifdef H5 -->
        <view v-photo-drop class="uploads" :class="{ dragging }">
          <!-- #endif -->
          <view class="between media-heading">
            <view class="row media-title">
              <text class="section-title">
                {{ kind === 'event' ? '封面与配图' : videoEnabled || originalClip ? '图片和视频' : '图片' }}
              </text>
              <text v-if="paths.length || hasClip" class="media-count">
                {{ paths.length }} / 3 张{{ hasClip ? ' · 1 段视频' : '' }}
              </text>
            </view>
            <!-- #ifdef H5 -->
            <button
              class="paste-files"
              role="button"
              tabindex="0"
              :disabled="reading || postLocked"
              @tap="pasteFromButton"
              @keydown="editorKey"
            >
              <WebIcon name="clipboard-list" :size="16" />
              粘贴
            </button>
            <!-- #endif -->
          </view>
          <view class="row gallery media-gallery">
            <view v-for="(path, index) in paths" :key="index" class="tile">
              <image
                v-if="canShow(path)"
                class="preview"
                :src="path"
                mode="aspectFill"
                webp
                @tap="preview(index)"
              />
              <view v-else class="preview unavailable"><text>保留原图</text></view>
              <view class="discard" @tap="discard(index)">
                <DnIcon name="x" color="white" :size="28" />
              </view>
            </view>
            <button
              v-if="paths.length < 3"
              class="tile add-photo"
              role="button"
              tabindex="0"
              :disabled="reading || postLocked"
              @tap="choose"
              @keydown="editorKey"
            >
              <DnIcon name="image-plus" color="green" :size="44" />
              <text>添加图片</text>
            </button>
            <button
              v-if="videoEnabled && !hasClip"
              class="tile add-movie"
              role="button"
              tabindex="0"
              :disabled="reading || postLocked"
              @tap="chooseMovie"
              @keydown="editorKey"
            >
              <view class="video-icon"><view class="play-triangle" /></view>
              <text>添加视频</text>
            </button>
          </view>
          <view v-if="hasClip" class="movie-preview">
            <PostVideo v-if="originalClip && editingPost" :entry-id="editingPost.id" :path="originalClip" />
            <video
              v-else
              class="post-movie"
              :src="clipPath"
              controls
              :autoplay="false"
              object-fit="contain"
              @error="videoError"
            />
            <view class="between clip-meta">
              <text>{{ originalClip ? '原视频' : 'MP4 · ' + clipSize }}</text>
              <button
                v-if="originalClip && videoEnabled"
                class="replace-video"
                role="button"
                tabindex="0"
                :disabled="reading || postLocked"
                @tap="chooseMovie"
                @keydown="editorKey"
              >
                替换视频
              </button>
              <button
                class="remove-video"
                role="button"
                tabindex="0"
                :disabled="reading || postLocked"
                @tap="discardClip"
                @keydown="editorKey"
              >
                移除视频
              </button>
            </view>
          </view>
          <view v-if="reading" class="media-status" role="status">正在处理附件…</view>
          <view
            v-else-if="mediaNotice"
            class="media-status"
            :class="{ 'media-warn': mediaWarn }"
            role="status"
          >
            {{ mediaNotice }}
          </view>
          <!-- #ifdef H5 -->
          <view class="drop-hint hint">
            <text class="paste-key">Ctrl / ⌘ + V</text>
            直接粘贴，也可以拖入文件
          </view>
          <!-- #endif -->
          <view class="hint limits">
            最多 3 张图片，单张小于 1.5 MB · JPG / PNG / WebP
            <text v-if="videoEnabled">。可加 1 段 MP4，推荐 H.264，附件合计不超过 5 MB</text>
          </view>
          <!-- #ifdef H5 -->
        </view>
        <!-- #endif -->
        <view class="section-title category-title">{{ kind === 'listing' ? '橱窗分类' : '选择分类' }}</view>
        <view class="row categories">
          <view
            v-for="item in categoryOptions"
            :key="item"
            class="category"
            :class="{ chosen: selectedCategory === item }"
            role="button"
            tabindex="0"
            :aria-pressed="selectedCategory === item"
            @tap="pickCategory(item)"
            @keydown.enter.space.prevent="pickCategory(item)"
          >
            {{ item }}
          </view>
        </view>
        <EventComposer
          v-if="kind === 'event'"
          :blocks="program.blocks"
          :photos="safePhotos"
          @change="program.blocks = $event"
        />
      </view>
      <view v-if="kind === 'event'" class="panel event-rules-panel">
        <EventRulesEditor
          :rules="program.rules"
          :capacity="Number(capacity)"
          :starts-at="startMs"
          :deadline="deadlineMs"
          :locked="rulesLocked"
          @change="program.rules = $event"
          @capacity="capacity = String($event)"
        />
      </view>
    </view>

    <view
      v-if="!previewing"
      class="publish-sidebar"
      :class="{ 'long-form': kind === 'event' && pricing.paid }"
    >
      <view v-if="kind === 'event'" class="panel settings">
        <view class="between">
          <text class="section-title">活动安排</text>
          <text class="hint">北京时间</text>
        </view>
        <view class="row label">
          <DnIcon name="calendar-days" color="green" :size="32" />
          开始时间
        </view>
        <!-- #ifdef MP-WEIXIN -->
        <EventMomentFields
          class="start-fields"
          label="开始"
          :day="startDay"
          :time="startTime"
          :start="today"
          @day="startDay = $event"
          @time="startTime = $event"
        />
        <!-- #endif -->
        <!-- #ifdef H5 -->
        <!-- Explicit day precision keeps uni-h5 on the same picker when the viewport changes. -->
        <view class="row dates">
          <picker
            class="date"
            mode="date"
            fields="day"
            :value="startDay"
            :start="today"
            @change="startDay = $event.detail.value"
          >
            <view class="field between">
              {{ startDay }}
              <DnIcon name="chevron-down" color="muted" :size="28" />
            </view>
          </picker>
          <picker class="time" mode="time" :value="startTime" @change="startTime = $event.detail.value">
            <view class="field between">
              {{ startTime }}
              <DnIcon name="chevron-down" color="muted" :size="28" />
            </view>
          </picker>
        </view>
        <!-- #endif -->
        <view class="between finish-label">
          <text>结束时间</text>
          <text class="hint">{{ finishDay !== startDay ? '跨天 · ' : '' }}最长 31 天</text>
        </view>
        <!-- #ifdef MP-WEIXIN -->
        <EventMomentFields
          class="finish-fields"
          label="结束"
          :day="finishDay"
          :time="finishTime"
          :start="startDay"
          :end="lastDay"
          @day="finish($event, finishTime)"
          @time="finish(finishDay, $event)"
        />
        <!-- #endif -->
        <!-- #ifdef H5 -->
        <view class="row dates">
          <picker
            class="finish-day"
            mode="date"
            fields="day"
            :value="finishDay"
            :start="startDay"
            :end="lastDay"
            @change="finish($event.detail.value, finishTime)"
          >
            <view class="field between">
              {{ finishDay }}
              <DnIcon name="chevron-down" color="muted" :size="28" />
            </view>
          </picker>
          <picker
            class="finish-time"
            mode="time"
            :value="finishTime"
            @change="finish(finishDay, $event.detail.value)"
          >
            <view class="field between">
              {{ finishTime }}
              <DnIcon name="chevron-down" color="muted" :size="28" />
            </view>
          </picker>
        </view>
        <!-- #endif -->
        <view v-if="durationError" class="hint event-edit-hidden">{{ durationError }}</view>
        <view class="between deadline">
          <text>报名截止</text>
          <view class="row">
            <text class="hint">与开始时间相同</text>
            <switch color="#167450" :checked="sameDeadline" @change="changeDeadline" />
          </view>
        </view>
        <!-- #ifdef MP-WEIXIN -->
        <EventMomentFields
          v-if="!sameDeadline"
          class="deadline-fields"
          label="报名截止"
          :day="endDay"
          :time="endTime"
          :start="today"
          :end="startDay"
          @day="endDay = $event"
          @time="endTime = $event"
        />
        <!-- #endif -->
        <!-- #ifdef H5 -->
        <view v-if="!sameDeadline" class="row dates">
          <picker
            class="date"
            mode="date"
            fields="day"
            :value="endDay"
            :start="today"
            :end="startDay"
            @change="endDay = $event.detail.value"
          >
            <view class="field between">
              {{ endDay }}
              <DnIcon name="chevron-down" color="muted" :size="28" />
            </view>
          </picker>
          <picker class="time" mode="time" :value="endTime" @change="endTime = $event.detail.value">
            <view class="field between">
              {{ endTime }}
              <DnIcon name="chevron-down" color="muted" :size="28" />
            </view>
          </picker>
        </view>
        <!-- #endif -->
        <view
          v-if="editingEvent && !sameDeadline && editingEvent.deadline && editingEvent.deadline <= now"
          class="hint privacy"
        >
          原报名截止时间已过。可以保留原时间，或改为未来的时间。
        </view>
        <view class="row label">
          <DnIcon name="map-pin" color="green" :size="32" />
          活动地点
        </view>
        <input
          v-model="location"
          class="field event-location"
          :maxlength="80"
          placeholder="集合地点或线上会议方式"
        />
        <view class="between capacity">
          <view class="row label">
            <DnIcon name="users" color="green" :size="32" />
            报名名额
          </view>
          <view class="row">
            <input
              v-model="capacity"
              class="field quota"
              :disabled="!!program.rules.roles.length"
              type="number"
              :maxlength="3"
              placeholder="1–500"
            />
            <text>人</text>
          </view>
        </view>
        <view v-if="program.rules.roles.length" class="hint">总名额由报名角色自动汇总。</view>
        <view v-if="editingEvent" class="hint event-occupied">
          已占用 {{ occupied }} 个名额，可设 {{ Math.max(1, occupied) }}–500 人。
        </view>
        <view v-else class="hint">可设 1–500 人。发起人如要参加，发布后也需报名。</view>
      </view>
      <view v-if="kind === 'event' || kind === 'listing'" class="panel pricing">
        <view class="section-title">{{ kind === 'event' ? '活动费用' : '价格与联系' }}</view>
        <view v-if="kind === 'event'" class="row choices">
          <button
            class="choice fee-free"
            :class="{ chosen: !pricing.paid }"
            :disabled="feeLocked"
            @tap="!feeLocked && (pricing.paid = false)"
          >
            免费
          </button>
          <button
            class="choice fee-paid"
            :class="{ chosen: pricing.paid }"
            :disabled="feeLocked"
            @tap="!feeLocked && (pricing.paid = true)"
          >
            付费
          </button>
        </view>
        <view v-else class="row choices">
          <button
            v-for="option in priceOptions"
            :key="option.key"
            class="choice"
            :class="['price-' + option.key, { chosen: priceMode === option.key }]"
            @tap="priceMode = option.key"
          >
            {{ option.label }}
          </button>
        </view>
        <view v-if="feeLocked" class="hint fee-locked" aria-live="polite">
          已有申请、报名或收款记录，费用和收款说明已锁定，保存时将保留原设置。
        </view>
        <template v-if="kind === 'event' && pricing.paid">
          <view class="label">每人费用（元）</view>
          <input
            v-model="pricing.fee"
            :disabled="feeLocked"
            class="field fee-input"
            :type="moneyInput"
            inputmode="decimal"
            placeholder="0.01–999999.99"
            :cursor-spacing="48"
          />
          <view class="between label">
            <text>收款说明</text>
            <text class="hint">{{ pricing.payNote.length }} / 200</text>
          </view>
          <textarea
            v-model="pricing.payNote"
            :disabled="feeLocked"
            class="field pay-note"
            :maxlength="200"
            placeholder="例如，活动当天到场后微信转账给发起人"
            :cursor-spacing="48"
          />
          <view class="hint privacy">
            说明仅向报名成功的成员展示。发起人自行通过微信转账或线下收款，社区不扣款。
          </view>
        </template>
        <template v-if="kind === 'listing'">
          <template v-if="priceMode === 'fixed'">
            <view class="label">标价（元）</view>
            <input
              v-model="price"
              class="field price-input"
              :type="moneyInput"
              inputmode="decimal"
              placeholder="0.01–999999.99"
              :cursor-spacing="48"
            />
          </template>
          <view class="between label">
            <text>联系方式</text>
            <text class="hint">{{ contact.length }} / 100</text>
          </view>
          <input
            v-model="contact"
            class="field listing-contact"
            :maxlength="100"
            placeholder="微信号、电话或其他联系方法"
            :cursor-spacing="48"
          />
          <view class="hint privacy">仅在册成员可按需查看联系方式，请勿写在名称、描述或图片中。</view>
        </template>
      </view>
      <!-- #ifdef H5 -->
      <view v-else-if="!postPreview" class="desktop panel draft-card">
        <view class="between">
          <text class="section-title">{{ isEdit ? '修改预览' : '发布预览' }}</text>
          <text v-if="kind === 'topic'" class="hint">{{ topicSummary }}</text>
        </view>
        <view class="row preview-author">
          <Avatar :user="state.me" :size="72" />
          <view class="cut"><MemberName :user="state.me" /></view>
          <text class="tag">{{ category }}</text>
        </view>
        <view
          v-if="title.trim() || kind === 'topic'"
          class="draft-title"
          :class="{ placeholder: !title.trim() }"
        >
          {{ title.trim() || titleHint }}
        </view>
        <view class="draft-body" :class="{ placeholder: !body.trim() }">
          {{ body.trim() || bodyHint }}
        </view>
        <view v-if="originalClip" class="clip-summary">保留原视频</view>
        <view v-else-if="clipPath" class="clip-summary">已添加视频 · MP4 · {{ clipSize }}</view>
        <view v-if="visiblePaths.length" class="row preview-images">
          <image v-for="path in visiblePaths" :key="path" :src="path" mode="aspectFill" class="thumbnail" />
        </view>
      </view>
      <!-- #endif -->
      <view v-if="eventConflict && !busy" class="event-edit-conflict" role="alert">
        活动信息或上下架状态已变更。请先复制需要保留的草稿，再返回重新编辑。
      </view>
      <view v-if="kind === 'event'" class="row event-actions" @keydown="editorKey">
        <button role="button" tabindex="0" class="secondary save-draft" :disabled="busy" @tap="saveDraft">
          存草稿
        </button>
        <button
          role="button"
          tabindex="0"
          class="secondary show-preview"
          :disabled="busy"
          @tap="showPreview(true)"
        >
          预览活动
        </button>
      </view>
      <view v-if="kind === 'event'" class="hint draft-note">
        本机草稿不含图片、受邀名单和收款说明。{{ draft ? '恢复后请重新核对。' : '首次返回时会尝试暂存。' }}
      </view>
      <template v-if="isPost">
        <view v-if="postEditConflict && !busy" class="event-edit-conflict post-edit-conflict" role="alert">
          原帖已有新版本。请复制你的修改，再返回原帖重新编辑。
          <button class="post-link copy-edit" role="button" tabindex="0" @tap="copyEdit" @keydown="editorKey">
            复制修改内容
          </button>
        </view>
        <view v-if="!postPreview" class="row event-actions post-actions" @keydown="editorKey">
          <button
            v-if="!isEdit"
            class="secondary save-post"
            role="button"
            tabindex="0"
            :disabled="postLocked || reading"
            @tap="savePost"
          >
            存草稿
          </button>
          <button
            class="secondary preview-post"
            role="button"
            tabindex="0"
            :disabled="busy || reading"
            @tap="previewPost(true)"
          >
            预览{{ labels[kind] }}
          </button>
        </view>
        <view v-if="!postPreview && !isEdit" class="hint draft-note" aria-live="polite">
          {{ draftHint }}
        </view>
        <view v-if="postAttempt?.pending && !busy" class="post-warning" role="alert">
          发布结果还未确认，请先核对。{{
            postAttempt.replayable ? '核对前请勿重复发布。' : '旧版服务请到「我的」查看发布记录。'
          }}
          <button
            class="post-link check-post"
            role="button"
            tabindex="0"
            @keydown="editorKey"
            @tap="checkPost"
          >
            核对发布结果
          </button>
        </view>
      </template>
      <button
        class="primary publish"
        role="button"
        tabindex="0"
        :disabled="busy || reading || eventConflict || postEditConflict || (isPost && postAttempt?.pending)"
        :loading="busy"
        @tap="publish"
        @keydown.enter.space.prevent="publish"
      >
        <!-- #ifdef H5 -->
        <WebIcon v-if="!busy" class="desktop" :name="isEdit ? 'check' : 'send'" :size="17" />
        <!-- #endif -->
        {{ isEdit ? '保存修改' : '发布' + labels[kind] }}
      </button>
    </view>
    <!-- #ifdef MP-WEIXIN -->
    <EventMomentSheet v-if="kind === 'event'" ref="momentSheet" />
    <!-- #endif -->
  </view>
  <view v-else-if="isPost && isEdit && original && state.me.active && owner === state.me.id" class="page">
    <view class="panel post-edit-unavailable">
      <view class="section-title">原帖已无法编辑</view>
      <view class="hint">请先复制需要保留的文字，离开后不会保存。</view>
      <text user-select class="post-content">{{ title ? title + '\n\n' + body : body }}</text>
      <button class="secondary copy-edit" @tap="copyEdit">复制修改内容</button>
      <button class="secondary" @tap="back()">返回</button>
    </view>
  </view>
  <view v-else-if="phase !== 'init'" class="empty" @tap="back()">{{ unavailableMessage }}，点此返回</view>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { onHide, onLoad, onUnload } from '@dcloudio/uni-app'
import Avatar from '@/components/Avatar.vue'
import MemberName from '@/components/MemberName.vue'
import PostVideo from '@/components/PostVideo.vue'
import DnIcon from '@/components/Icon.vue'
import EventComposer from '@/components/EventComposer.vue'
import EventRulesEditor from '@/components/EventRulesEditor.vue'
import EventPreview from '@/components/EventPreview.vue'
// #ifdef MP-WEIXIN
import { provide } from 'vue'
import EventMomentSheet from '@/components/EventMomentSheet.vue'
import EventMomentFields from '@/components/EventMomentFields.vue'
import { momentKey } from '@/lib/eventMoment'
// #endif
import {
  categories,
  listingCategories,
  type Entry,
  type EventProgram,
  type Kind,
  type TopicType,
} from '@/lib/model'
import { blankRules, presets, blockError, copyProgram, editorKey } from '@/lib/eventTemplates'
import { readLocal, saveLocal, reusable, type EventDraft, type PersonalTemplate } from '@/lib/eventDrafts'
import {
  newPostId,
  postDraftKey,
  publishedPost,
  readPostDraft,
  samePostDraft,
  updatePostDraft,
  type PostDraft,
} from '@/lib/postDrafts'
import { eventRulesError } from '@/lib/eventRules'
import { topicStatusLabels, topicStatuses, topicTypeLabels, topicTypeOf, topicTypes } from '@/lib/topics'
import { formatYuan, parseFen } from '@/lib/money'
import {
  act,
  apiBase,
  back,
  clock,
  confirm,
  eventPhotoDraft,
  img,
  isShared,
  listingPhotoDraft,
  now,
  phase,
  postPhotoDraft,
  refresh,
  state,
  toast,
} from '@/lib/store'
import { readPhoto, releasePhoto, type PhotoFile } from '@/lib/photos'
import { readClip, isClip, mediaLimit, photoLimit, encodedSize, fileSize } from '@/lib/postMedia'
// #ifdef H5
import { mediaFiles, clipboardMedia, preparePhoto, selectMovie } from '@/lib/webMedia'
import PageBar from '@/components/web/PageBar.vue'
import WebIcon from '@/components/web/WebIcon.vue'
const kindIcons = { event: 'calendar-days', topic: 'messages-square', note: 'notebook-pen', listing: 'tag' }
const topicIcons = {
  discussion: 'message-circle',
  feedback: 'flag',
  help: 'heart-handshake',
  recruit: 'users',
}
// #endif

// #ifdef MP-WEIXIN
// A single native sheet per page serves all four pairs, including the rules editor.
const momentSheet = ref<InstanceType<typeof EventMomentSheet>>()
provide(momentKey, (label, spec, save) => momentSheet.value?.open(label, spec, save))
// #endif

type WriteKind = Kind | 'listing'
const kinds: WriteKind[] = ['topic', 'note', 'event', 'listing']
const labels = { event: '活动', topic: '话题', note: '动态', listing: '小橱窗' }
const titles = {
  event: '活动名称',
  topic: '话题标题',
  note: '添加标题（选填）',
  listing: '产品、服务或闲置物品名称',
}
const prompts = {
  event: '介绍一下活动安排和需要准备的物品（选填）',
  note: '分享今天的进展、灵感或生活瞬间…',
  listing: '介绍产品、服务或闲置物品，以及交付方式…',
}
const kind = ref<WriteKind>('event')
const isPost = computed(() => kind.value === 'topic' || kind.value === 'note')
const noteTitle = ref(false)
const postPreview = ref(false)
const privacyText = computed(() =>
  kind.value === 'topic'
    ? '成员可把标题和正文摘要制成海报对外分享，请检查是否含有私人信息。'
    : '仅作者可在海报上展示动态标题和分类。未填标题时，海报只展示社区邀请。',
)
const topicType = ref<TopicType>('discussion')
const topicCopy = {
  discussion: {
    title: '话题标题',
    body: '说说你的想法，邀请大家一起讨论…',
    guide: '邀请大家一起讨论，分享观点和经验。',
  },
  feedback: {
    title: '例：二楼会议室投影没有信号',
    body: '什么时间、在哪儿遇到了什么问题？可以附图说明，请留意遮挡个人信息。',
    guide: '管理员会收到提醒，进度更新后会通知你。',
  },
  help: {
    title: '例：园区里哪里能打印文件？',
    body: '遇到了什么困难？试过哪些办法？希望大家帮你解决什么？',
    guide: '你或管理员可标记为「已解决」。',
  },
  recruit: {
    title: '例：找两位周末徒步搭子',
    body: '写下时间、地点、想找几位伙伴，以及怎样加入。可让感兴趣的成员评论或私聊你。',
    guide: '你或管理员可结束招募。',
  },
}
const topicGuide = computed(() => {
  const type = topicType.value
  if (state.topicTools) {
    if (type === 'help') return '收到有用的回答后，你可以采纳答案。'
    if (type === 'recruit') return '只有你能查看意向名单。需要安排时间和名额时，请发活动。'
    if (type === 'discussion') return '邀请大家分享经验，之后可以补充讨论小结。'
  }
  return topicCopy[type].guide
})
const titleHint = computed(() =>
  kind.value === 'topic' ? topicCopy[topicType.value].title : titles[kind.value],
)
const bodyHint = computed(() =>
  kind.value === 'topic' ? topicCopy[topicType.value].body : prompts[kind.value],
)
const topicStatus = computed(() => {
  const status = isEdit.value ? editingPost.value?.topic?.status : topicStatuses[topicType.value][0]
  return status && topicStatusLabels[status]
})
const topicSummary = computed(
  () => topicTypeLabels[topicType.value] + (topicStatus.value ? ' · ' + topicStatus.value : ''),
)
const title = ref('')
const body = ref('')
const category = ref<string>('')
const listingCategory = ref<string>(listingCategories[0])
const categoryOptions = computed(() => (kind.value === 'listing' ? listingCategories : categories))
const selectedCategory = computed(() => (kind.value === 'listing' ? listingCategory.value : category.value))
let explicitCategory = false
function pickCategory(item: string) {
  if (postLocked.value) return
  if (kind.value === 'listing') {
    listingCategory.value = item
    return
  }
  explicitCategory = true
  category.value = item
}
const busy = ref(false)
// 网页保留输入原文供 parseFen 校验，避免浏览器自动改写金额。
let moneyInput = 'text'
// #ifdef MP-WEIXIN
moneyInput = 'digit'
// #endif
function eventPricing(item?: Entry) {
  return {
    paid: !!item?.feeFen,
    fee: item?.feeFen ? formatYuan(item.feeFen) : '',
    payNote: item?.payNote || '',
  }
}
const feeDraft = reactive(eventPricing())
const priceOptions = [
  { key: 'fixed', label: '标价' },
  { key: 'free', label: '免费' },
  { key: 'negotiable', label: '面议' },
] as const
const priceMode = ref<(typeof priceOptions)[number]['key']>('fixed')
const price = ref('')
const contact = ref('')
// A malformed edit link must never open a blank publication form.
const editId = ref<string | null>(null)
const isEdit = computed(() => editId.value !== null)
const pageTitle = computed(() => (isEdit.value ? '编辑' + labels[kind.value] : '发布'))
const unavailableMessage = computed(() => {
  if (copyId.value !== null) return '只能复用本人发布的活动'
  if (!isEdit.value) return '当前无法发布'
  if (kind.value === 'listing') return '该橱窗内容不存在或无权编辑'
  if (isPost.value) return '原帖不存在或暂时无法编辑'
  return '仅发起人可编辑尚未开始且未取消的活动'
})
const editingEvent = computed(() => {
  if (!editId.value || kind.value !== 'event' || !state.me.active) return
  return state.entries.find(
    (item) =>
      item.id === editId.value &&
      item.kind === 'event' &&
      item.authorId === state.me.id &&
      !item.cancelled &&
      (item.startsAt ?? 0) > Math.max(now.value, Date.now()),
  )
})
const owner = ref('')
const editingPost = computed(() => {
  if (
    !editId.value ||
    !isPost.value ||
    state.postEditing !== true ||
    !state.me.active ||
    state.me.id !== owner.value
  )
    return
  return state.entries.find(
    (item) => item.id === editId.value && item.kind === kind.value && item.authorId === state.me.id,
  )
})
const editing = computed(() => {
  if (!editId.value || !state.me.active) return
  if (kind.value === 'listing')
    return state.listings.find((item) => item.id === editId.value && item.authorId === state.me.id)
  return isPost.value ? editingPost.value : editingEvent.value
})
const original = ref<{ version: number; hidden?: boolean }>()
const editRejected = ref(false)
const postEditConflict = computed(() => {
  const item = editingPost.value
  return (
    editRejected.value || (!!item && !!original.value && (item.postVersion ?? 0) !== original.value.version)
  )
})
const eventConflict = computed(() => {
  const event = editingEvent.value
  if (!event || !original.value) return false
  return (event.eventVersion ?? 0) !== original.value.version || !!event.hidden !== original.value.hidden
})
const occupied = computed(
  () =>
    (editingEvent.value?.attendeeCount ?? editingEvent.value?.attendees.length ?? 0) +
    (editingEvent.value?.admission?.offered ?? 0),
)
const rulesLocked = computed(() => !!editingEvent.value?.admission?.locked || occupied.value > 0)
const feeLocked = computed(
  () => rulesLocked.value || !!editingEvent.value?.feeLocked || !!editingEvent.value?.payments?.length,
)
// A registration can arrive while the author is typing. Show the locked terms
// without replacing the local draft or sending its fee fields.
const pricing = computed(() => (feeLocked.value ? eventPricing(editingEvent.value) : feeDraft))

function selectKind(key: WriteKind) {
  if (postLocked.value || reading.value || isEdit.value || (copyId.value !== null && key !== 'event')) return
  if (clipPath.value && !['topic', 'note'].includes(key)) return toast('视频仅支持话题与动态，请先移除视频')
  mediaNotice.value = ''
  const firstEvent = key === 'event' && kind.value !== 'event' && recoveryBaseline === undefined
  kind.value = key
  if (!explicitCategory) category.value = key === 'event' ? '兴趣生活' : '日常闲聊'
  if (firstEvent) recoveryBaseline = JSON.stringify(snapshot())
}

// Wait for the route before reading any draft or pending receipt for a new post.
const creating = ref(false)
onLoad((query) => {
  const key = query?.kind
  try {
    const value = decodeURIComponent(query?.category || '')
    category.value = categories.find((item) => item === value) || ''
    explicitCategory = !!category.value
  } catch {
    category.value = ''
  }
  selectKind(key === 'topic' || key === 'note' || key === 'listing' ? key : 'event')
  if (key === 'topic') {
    topicType.value = topicTypes.find((type) => type === query?.topicType) || 'discussion'
  }
  if (query && 'id' in query) {
    editId.value = key === kind.value ? query.id || '' : ''
    uni.setNavigationBarTitle({ title: pageTitle.value })
  } else if (key === 'event' && query && 'copy' in query) {
    copyId.value = query.copy || ''
    uni.setNavigationBarTitle({ title: '再办一期' })
  } else if (kind.value === 'event') recoveryBaseline = JSON.stringify(snapshot())
  creating.value = !isEdit.value
})

const paths = ref<string[]>([])
const images: string[] = []
const originalImageBytes: number[] = []
let imagesChanged = false
const canShow = (path: string) =>
  !path.startsWith(img('/api/images/')) || editing.value?.images.some((src) => img(src) === path)
const visiblePaths = computed(() => paths.value.filter(canShow))
const safePhotos = computed(() =>
  paths.value.map((path) => (canShow(path) && !path.startsWith('data:') ? path : '')),
)
// Keep the first version and preserve in-progress edits on subsequent refreshes.
function fillEditor(item: typeof editing.value) {
  if (!item || original.value) return
  title.value = item.title
  body.value = item.body
  if ('kind' in item && item.kind !== 'event') {
    original.value = { version: item.postVersion ?? 0 }
    category.value = item.category
    topicType.value = topicTypeOf(item)
    noteTitle.value = !!item.title
    images.push(...postPhotoDraft(item))
    originalImageBytes.push(...(item.postImageBytes ?? []))
  } else if ('kind' in item) {
    original.value = { version: item.eventVersion ?? 0, hidden: !!item.hidden }
    category.value = item.category
    const start = item.startsAt!
    setDates(start, item.deadline ?? start)
    if (item.program) program.value = copyProgram(item.program)
    else program.value.endsAt = start + defaultDuration
    location.value = item.location || ''
    capacity.value = String(item.capacity ?? '')
    Object.assign(feeDraft, eventPricing(item))
    images.push(...eventPhotoDraft(item))
    recoveryBaseline = JSON.stringify(snapshot())
  } else {
    original.value = { version: item.updatedAt }
    listingCategory.value = item.category
    contact.value = item.contact || ''
    priceMode.value = item.priceFen === null ? 'negotiable' : item.priceFen === 0 ? 'free' : 'fixed'
    if (item.priceFen) price.value = formatYuan(item.priceFen)
    images.push(...listingPhotoDraft(item))
  }
  paths.value = images.map(img)
}
// Posts must be ready before draft recovery. Keep event and listing hydration
// batched so the start-time watcher cannot shift a restored end time twice.
watch(editingPost, fillEditor, { flush: 'sync' })
watch(() => (isPost.value ? undefined : editing.value), fillEditor)
const reading = ref(false)
let unloaded = false
onUnload(() => {
  keepPost()
  unloaded = true
  // #ifdef H5
  window.removeEventListener('pagehide', keepPost)
  // #endif
  paths.value.forEach(releasePhoto)
  // A rejected request can still settle after unload. Remember the missing asset
  // even though its temporary URL and bytes must be released immediately.
  if (clipPath.value) missingVideo = true
  clearClip()
  keepEventText(false)
})

const videoEnabled = computed(() => isPost.value && state.videoPosts === true)
const clipPath = ref('')
const clipChanged = ref(false)
const originalClip = computed(() => !clipChanged.value && !postEditConflict.value && editingPost.value?.video)
const hasClip = computed(() => !!clipPath.value || !!originalClip.value)
const clipSize = ref('')
let clipData = ''
let clipBytes = 0
let missingVideo = false
const mediaNotice = ref('')
const mediaWarn = ref(false)
function mediaMessage(message: string, warn = true) {
  mediaNotice.value = message
  mediaWarn.value = warn
  // Pasting usually happens in the text field, away from the attachment controls.
  if (warn) toast(message)
}
function clearClip() {
  if (clipPath.value) releasePhoto(clipPath.value)
  clipPath.value = ''
  clipData = ''
  clipSize.value = ''
  clipBytes = 0
}
function discardClip() {
  if (postLocked.value || reading.value) return
  clipChanged.value = true
  clearClip()
  missingVideo = false
  photoVersion++
  mediaNotice.value = ''
}
function videoError() {
  mediaMessage('当前设备无法预览，请换用 H.264 编码的 MP4')
}
function currentEditor() {
  if (unloaded || owner.value !== state.me.id || !state.me.active || postPreview.value || previewing.value)
    return false
  const pages = getCurrentPages()
  const route = pages[pages.length - 1]?.route
  return !route || route === 'pages/write'
}
// A system picker can put the WebView in the background long enough for Android
// to reclaim it. Reuse the existing member-specific text-only draft policies.
function beforeMediaPicker() {
  // #ifdef H5
  if (!navigator.userAgent.includes('DNCommunityAndroid/')) return
  if (isPost.value) return keepPost()
  keepEventText(true)
  // #endif
}
// Only refresh a checkpoint created by this editor. Leave explicit saves and
// concurrent changes (including deletion in another window) alone.
function keepEventText(picker: boolean) {
  const key = draftKey.value
  if (!key || !recoveryBaseline || busy.value || eventConflict.value) return
  const existing = readLocal<EventDraft | undefined>(key, undefined)
  if (pickerCheckpoint) {
    if (pickerCheckpoint.key !== key || JSON.stringify(existing) !== pickerCheckpoint.value) return
  } else if (existing || draft.value) return
  const data = snapshot()
  const serialized = JSON.stringify(data)
  if (serialized === recoveryBaseline) {
    if (pickerCheckpoint && saveLocal(key)) {
      pickerCheckpoint = undefined
      draft.value = undefined
      activeDraft = ''
    }
    return
  }
  if (serialized === activeDraft) return
  if (saveLocal(key, data) && picker) {
    pickerCheckpoint = { key, value: serialized }
    draft.value = data
    activeDraft = serialized
  }
}
function choose() {
  if (postLocked.value || reading.value || paths.value.length >= 3) return
  beforeMediaPicker()
  const session = owner.value
  uni.chooseImage({
    count: 3 - paths.value.length,
    sizeType: ['compressed'],
    success({ tempFiles }) {
      if (session === owner.value) void appendMedia(Array.isArray(tempFiles) ? tempFiles : [tempFiles])
    },
    fail(error) {
      if (!error.errMsg?.includes('cancel')) toast('无法选择图片，请检查相册权限')
    },
  })
}
function chooseMovie() {
  if (postLocked.value || reading.value || !videoEnabled.value || clipPath.value) return
  beforeMediaPicker()
  const session = owner.value
  // #ifdef H5
  selectMovie((file) => {
    if (session === owner.value) void appendMedia([file], true)
  })
  // #endif
  // #ifdef MP-WEIXIN
  uni.chooseMedia({
    count: 1,
    mediaType: ['video'],
    sourceType: ['album', 'camera'],
    sizeType: ['compressed'],
    maxDuration: 60,
    success({ tempFiles }) {
      const file = tempFiles[0]
      if (file?.tempFilePath && session === owner.value)
        void appendMedia([{ path: file.tempFilePath, size: file.size }], true)
    },
    fail(error) {
      if (!error.errMsg?.includes('cancel')) mediaMessage('无法读取视频，请检查相册或相机权限')
    },
  })
  // #endif
}

// The view only sees a local path and size. Never pass large video data through
// setData, drafts, clipboard text, or the image/thumbnail pipeline.
async function appendMedia(files: PhotoFile[], forceMovie = false) {
  if (!currentEditor()) return
  if (postLocked.value || reading.value) return mediaMessage('请等待当前操作完成后再添加')
  reading.value = true
  mediaNotice.value = ''
  const author = owner.value
  const active = () => author === owner.value && currentEditor()
  let compressed = false,
    added = 0
  const errors = new Set<string>()
  try {
    for (const source of files.slice(0, 12)) {
      if (!active()) return
      const movie = forceMovie || isClip(source)
      const keptVideoBytes = !movie && originalClip.value ? (editingPost.value?.postVideoBytes ?? 0) : 0
      const room =
        mediaLimit -
        clipBytes -
        keptVideoBytes -
        images.reduce((n, data, i) => n + (originalImageBytes[i] ?? encodedSize(data)), 0)
      try {
        if (movie) {
          if (!videoEnabled.value)
            throw new Error(isPost.value ? '当前服务暂不支持视频' : '视频仅支持话题和动态')
          if (clipPath.value || (originalClip.value && !forceMovie))
            throw new Error('每帖限 1 段视频，替换请先移除')
          if (source.size > room) throw new Error('附件合计不能超过 5 MB，请剪短视频或减少图片')
          const clip = await readClip(source)
          if (!active() || clip.bytes > room || !videoEnabled.value) {
            releasePhoto(clip.path)
            if (!active()) return
            throw new Error('视频未添加，请检查大小和当前服务')
          }
          clipData = clip.data
          clipBytes = clip.bytes
          clipSize.value = fileSize(clip.bytes)
          clipPath.value = clip.path
          clipChanged.value = true
          missingVideo = false
        } else {
          if (paths.value.length >= 3) throw new Error('最多添加 3 张图片')
          let file = source
          // #ifdef H5
          file = await preparePhoto(source as File, Math.min(photoLimit, room + 1))
          compressed ||= file !== source
          // #endif
          const photo = await readPhoto(file)
          // #ifdef H5
          if (!photo.path) photo.path = URL.createObjectURL(file as File)
          // #endif
          if (!active() || encodedSize(photo.data) > room) {
            releasePhoto(photo.path)
            if (!active()) return
            throw new Error('附件合计不能超过 5 MB')
          }
          paths.value.push(photo.path)
          images.push(photo.data)
          imagesChanged = true
          missingPhotos = Math.max(0, missingPhotos - 1)
        }
        photoVersion++
        added++
        if (isPost.value)
          postNotice.value =
            missingVideo || missingPhotos
              ? '请重新添加 ' + missingLabel(missingPhotos, missingVideo) + '。'
              : ''
      } catch (error) {
        errors.add(error instanceof Error ? error.message : '无法读取附件，请重新选择')
      }
    }
    if (!active()) return
    if (files.length > 12) errors.add('请分批添加文件')
    if (errors.size) mediaMessage((added ? '部分未添加。' : '') + Array.from(errors).join('。'))
    else if (added)
      mediaMessage(compressed ? '已添加附件，较大的图片已在本机压缩' : '已添加 ' + added + ' 个附件', false)
  } finally {
    reading.value = false
  }
}

// #ifdef H5
const dragging = ref(false)
function onPaste(event: ClipboardEvent) {
  if (event.defaultPrevented || !currentEditor()) return
  const target = event.target
  if (
    target instanceof Element &&
    target !== document.body &&
    target !== document.documentElement &&
    !target.closest('.composer')
  )
    return
  const files = mediaFiles(event.clipboardData)
  if (!files.length) return
  event.preventDefault()
  void appendMedia(files)
}
async function pasteFromButton() {
  if (postLocked.value || reading.value || !currentEditor()) return
  const before = owner.value,
    kindAtClick = kind.value
  reading.value = true
  let files: File[] = []
  try {
    files = await clipboardMedia()
  } catch (error) {
    if (currentEditor()) mediaMessage(error instanceof Error ? error.message : '请直接粘贴或选择文件')
  } finally {
    reading.value = false
  }
  if (files.length && owner.value === before && kind.value === kindAtClick) await appendMedia(files)
}
// Native events preserve DataTransfer on both uni-app desktop and touch layouts.
// Register only for the active editor, never poll or read the clipboard on focus.
const vPhotoDrop = {
  mounted(el: HTMLElement) {
    document.addEventListener('paste', onPaste)
    el.addEventListener('dragover', dragOver)
    el.addEventListener('dragleave', dragLeave)
    el.addEventListener('drop', dropFiles)
  },
  unmounted(el: HTMLElement) {
    document.removeEventListener('paste', onPaste)
    el.removeEventListener('dragover', dragOver)
    el.removeEventListener('dragleave', dragLeave)
    el.removeEventListener('drop', dropFiles)
    dragging.value = false
  },
}
function dragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  dragging.value =
    !postLocked.value && !reading.value && (paths.value.length < 3 || (videoEnabled.value && !clipPath.value))
  event.dataTransfer.dropEffect = dragging.value ? 'copy' : 'none'
}
function dragLeave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
    dragging.value = false
}
function dropFiles(event: DragEvent) {
  const files = mediaFiles(event.dataTransfer)
  dragging.value = false
  if (!files.length) return
  event.preventDefault()
  void appendMedia(files)
}
// #endif

function discard(index: number) {
  if (postLocked.value || reading.value) return
  imagesChanged = true
  photoVersion++
  releasePhoto(paths.value[index])
  mediaNotice.value = ''
  paths.value.splice(index, 1)
  images.splice(index, 1)
  originalImageBytes.splice(index, 1)
  for (const block of program.value.blocks) {
    if (block.type !== 'image' || block.image === undefined) continue
    if (block.image === index) delete block.image
    else if (block.image > index) block.image--
  }
}

function preview(index: number) {
  if (canShow(paths.value[index])) uni.previewImage({ urls: visiblePaths.value, current: paths.value[index] })
}

// UTC arithmetic keeps the date pickers on Beijing time on overseas devices.
function beijingDay(timestamp: number) {
  return new Date(timestamp + 8 * 3600000).toISOString().slice(0, 10)
}
const today = computed(() => beijingDay(now.value))
const startDay = ref(beijingDay(Date.now() + 86400000))
const startTime = ref('19:00')
const sameDeadline = ref(true)
const endDay = ref('')
const endTime = ref('')
const location = ref('')
const capacity = ref('8')

const defaultDuration = 7200000
const maxDuration = 31 * 86400000
const startMs = computed(() => beijingTime(startDay.value, startTime.value, editingEvent.value?.startsAt))
const deadlineMs = computed(() =>
  sameDeadline.value ? startMs.value : beijingTime(endDay.value, endTime.value, editingEvent.value?.deadline),
)
const program = ref<EventProgram>({
  template: '自由活动',
  endsAt: startMs.value + defaultDuration,
  blocks: [],
  rules: blankRules(),
})
// Registrations can arrive while the editor is open. Bring newly locked fields
// back in sync, keeping capacity edits where the role names still match.
function lockedSettings(next: EventProgram, restoring = false) {
  const source = editingEvent.value
  if (!source || !rulesLocked.value) return
  const rules = source.program ? copyProgram(source.program).rules : blankRules()
  const previous = next.rules.roles
  const sameRoles =
    previous.length === rules.roles.length && previous.every((role, i) => role.name === rules.roles[i].name)
  if (!sameRoles) capacity.value = String(source.capacity)
  next.rules = {
    ...next.rules,
    mode: rules.mode,
    roles: sameRoles ? previous : rules.roles,
    questions: rules.questions,
    // The invitation list is editable after registration, but excluded from local drafts.
    invitees:
      !restoring && rules.mode === 'invite' && next.rules.mode === 'invite'
        ? next.rules.invitees
        : rules.invitees,
  }
}
watch(rulesLocked, (locked) => {
  if (locked) lockedSettings(program.value)
})
const finishDay = computed(() => beijingDay(program.value.endsAt))
const finishTime = computed(() => clock(program.value.endsAt))
const lastDay = computed(() => beijingDay(startMs.value + maxDuration))
const durationError = computed(() => {
  const d = program.value.endsAt - startMs.value
  return d <= 0 ? '结束时间须晚于开始' : d > maxDuration ? '活动时长不能超过 31 天' : ''
})
// Moving the start also moves the end. Explicit edits of the end set a new duration.
watch(
  startMs,
  (start, old) => {
    program.value.endsAt = start + (program.value.endsAt > old ? program.value.endsAt - old : defaultDuration)
  },
  { flush: 'sync' },
)
function setDates(start: number, deadline: number) {
  startDay.value = beijingDay(start)
  startTime.value = clock(start)
  sameDeadline.value = start === deadline
  endDay.value = beijingDay(deadline)
  endTime.value = clock(deadline)
}
function finish(day: string, time: string) {
  program.value.endsAt = beijingTime(day, time, editingEvent.value?.program?.endsAt)
}
// An untouched legacy event keeps its exact edit command and fee-lock semantics.
const upgraded = computed(
  () =>
    !isEdit.value ||
    !!editingEvent.value?.program ||
    program.value.endsAt !== startMs.value + defaultDuration ||
    program.value.template !== '自由活动' ||
    program.value.blocks.length > 0 ||
    JSON.stringify(program.value.rules) !== JSON.stringify(blankRules()),
)
const admissionSummary = computed(() => {
  const rules = program.value.rules
  const mode = { invite: '仅限受邀', review: '审核报名', direct: '直接报名' }[rules.mode]
  return [
    mode,
    rules.minimum + ' 人成团',
    rules.waitlist ? '可候补' : '',
    ...rules.roles.map((role) => role.name + ' ' + role.capacity + ' 人'),
  ]
    .filter(Boolean)
    .join(' · ')
})
const questionNames = computed(() =>
  program.value.rules.questions.map((q) => q.label + (q.required ? '（必填）' : '')),
)
const previewing = ref(false)
let editorScrollTop: number | undefined
async function showPreview(open: boolean) {
  if (open) {
    // Read the native viewport before replacing the long form with the shorter preview.
    uni
      .createSelectorQuery()
      .selectViewport()
      .scrollOffset((viewport) => {
        if (unloaded || previewing.value) return
        editorScrollTop = Array.isArray(viewport) ? viewport[0]?.scrollTop : viewport?.scrollTop
        previewing.value = true
        uni.pageScrollTo({ scrollTop: 0, duration: 0 })
      })
      .exec()
    return
  }
  previewing.value = false
  await nextTick()
  // Wait for the mini-program view layer to lay out the editor before restoring the offset.
  uni
    .createSelectorQuery()
    .select('.show-preview')
    .boundingClientRect()
    .exec(([button]) => {
      if (unloaded || previewing.value || !button) return
      if (editorScrollTop === undefined) uni.pageScrollTo({ selector: '.show-preview', duration: 0 })
      else uni.pageScrollTo({ scrollTop: editorScrollTop, duration: 0 })
    })
}

// A new login on the same device must never inherit a previous member's open form.
watch(
  () => state.me.active && state.me.id,
  (id) => {
    if (id && !owner.value) owner.value = id
  },
  { immediate: true },
)
const copyId = ref<string | null>(null)
const copySource = computed(
  () =>
    copyId.value &&
    state.entries.find((e) => e.id === copyId.value && e.kind === 'event' && e.authorId === state.me.id),
)
let copied = false
watch(copySource, (item) => {
  if (!item || copied) return
  copied = true
  title.value = item.title
  body.value = item.body
  category.value = item.category
  location.value = item.location || ''
  capacity.value = String(item.capacity ?? 8)
  Object.assign(feeDraft, eventPricing(item), { payNote: '' })
  if (item.program) {
    const next = copyProgram(item.program)
    next.endsAt = startMs.value + (next.endsAt - item.startsAt!)
    next.rules.invitees = []
    delete next.rules.opensAt
    program.value = next
  }
  recoveryBaseline = JSON.stringify(snapshot())
})

const showTemplates = ref(false)
function presetPoster(key: string) {
  // #ifdef MP-WEIXIN
  // Template cards must work before the editor subpackage is downloaded.
  if (key !== 'tea') return '/static/posters/thumbs/' + key + '.jpg'
  // #endif
  return '/static/posters/' + key + '.jpg'
}
const presetImages = [
  presetPoster('coffee'),
  presetPoster('ride'),
  '/static/art/studio.png',
  presetPoster('studio'),
  '/static/art/coffee.png',
  presetPoster('tea'),
  presetPoster('rain'),
  presetPoster('lotus'),
  '/static/art/lake.png',
]
const themeArt = computed(() => {
  const art = presets.find((p) => p.name === program.value.template)?.art || 'coffee'
  return '/static/art/' + art + '-thumb.png'
})
async function applyPreset(index: number) {
  const preset = presets[index]
  if (
    program.value.blocks.length &&
    !(await confirm('换用「' + preset.name + '」？', '当前图文模块将被替换，正文、图片与报名设置会保留。'))
  )
    return
  category.value = preset.category
  program.value.template = preset.name
  program.value.blocks = JSON.parse(JSON.stringify(preset.blocks))
  showTemplates.value = false
}
const storageKey = computed(() =>
  owner.value && owner.value === state.me.id && state.me.active && kind.value === 'event'
    ? 'dn-event-v1:' + JSON.stringify([apiBase, isShared.value, owner.value])
    : '',
)
const draftKey = computed(
  () => storageKey.value && storageKey.value + ':draft:' + JSON.stringify([editId.value, copyId.value]),
)
const templateKey = computed(() => storageKey.value && storageKey.value + ':templates')
const draft = ref<EventDraft>()
let recoveryBaseline: string | null | undefined
let activeDraft = ''
let pickerCheckpoint: { key: string; value: string } | undefined
const templates = ref<PersonalTemplate[]>([])
const templateName = ref('')
watch(
  draftKey,
  (key) => {
    draft.value = readLocal<EventDraft | undefined>(key, undefined)
  },
  { immediate: true },
)
watch(
  templateKey,
  (key) => {
    templates.value = readLocal<PersonalTemplate[]>(key, [])
  },
  { immediate: true },
)

function snapshot(template = false): EventDraft {
  return reusable(
    {
      title: title.value,
      body: body.value,
      location: location.value,
      category: category.value,
      capacity: String(capacity.value),
      startsAt: startMs.value,
      deadline: deadlineMs.value,
      paid: pricing.value.paid,
      fee: String(pricing.value.fee),
      program: copyProgram(program.value),
      version: original.value?.version,
    },
    template,
  )
}
function fillDraft(data: EventDraft, template = false) {
  title.value = data.title
  body.value = data.body
  location.value = data.location
  category.value = data.category
  capacity.value = data.capacity
  const next = copyProgram(data.program)
  if (template) {
    next.endsAt = startMs.value + (next.endsAt - data.startsAt)
  } else {
    setDates(data.startsAt, data.deadline)
    if (rulesLocked.value) lockedSettings(next, true)
    else if (next.rules.mode === 'invite')
      next.rules.invitees = editingEvent.value?.program?.rules.invitees?.slice() || []
  }
  program.value = next
  if (!feeLocked.value)
    Object.assign(feeDraft, {
      paid: data.paid,
      fee: data.fee,
      payNote: template ? '' : editingEvent.value?.payNote || '',
    })
  showTemplates.value = false
}
const localError = '本机存储不可用或空间不足'
async function saveDraft() {
  if (
    draft.value &&
    JSON.stringify(draft.value) !== activeDraft &&
    !(await confirm('覆盖本机草稿？', draft.value.title || '未命名活动'))
  )
    return
  const data = snapshot()
  if (!saveLocal(draftKey.value, data)) return toast(localError)
  pickerCheckpoint = undefined
  draft.value = data
  activeDraft = JSON.stringify(data)
  toast('已存本机，不含图片、受邀名单和收款说明')
}
async function restoreDraft() {
  const data = draft.value
  if (!data) return
  if (data.version !== original.value?.version || eventConflict.value)
    return toast('活动版本已变化，请先核对原活动')
  if (await confirm('恢复本机草稿？', '当前填写的内容将被替换。请核对图片、受邀名单和收款说明。')) {
    fillDraft(data)
    activeDraft = JSON.stringify(data)
  }
}
async function clearDraft() {
  if (!(await confirm('清除本机草稿？', '当前页面填写的内容仍会保留。'))) return
  if (!saveLocal(draftKey.value)) return toast(localError)
  pickerCheckpoint = undefined
  draft.value = undefined
  recoveryBaseline = null
  activeDraft = ''
}
function updateTemplate(
  key: string,
  name: string,
  expected: PersonalTemplate | undefined,
  content?: EventDraft,
) {
  if (!key || key !== templateKey.value) return
  // A confirmation dialog may be open while a second page changes local storage.
  // Merge unrelated names and require a fresh decision for a changed target.
  const latest = readLocal<PersonalTemplate[]>(key, [])
  templates.value = latest
  if (JSON.stringify(latest.find((item) => item.name === name)) !== JSON.stringify(expected))
    return toast('模板已在其他页面变更，请核对后重试')
  const items = latest.filter((item) => item.name !== name)
  if (content) {
    if (items.length >= 8) return toast('最多保存 8 份，请先删除旧模板')
    items.unshift({ name, content })
  }
  if (!saveLocal(key, items)) return toast(localError)
  templates.value = items
  if (content) templateName.value = ''
}
async function saveTemplate() {
  const name = templateName.value.trim() || title.value.trim().slice(0, 20)
  if (!name) return toast('请填写模板名称')
  const key = templateKey.value
  const expected = templates.value.find((item) => item.name === name)
  if (expected && !(await confirm('覆盖同名模板？', name))) return
  updateTemplate(key, name, expected, snapshot(true))
}
async function useTemplate(index: number) {
  if (isEdit.value) return
  const item = templates.value[index]
  if (
    await confirm(
      '使用「' + item.name + '」？',
      '保留当前开始时间、报名截止与图片，替换其余内容。请重新核对受邀名单和收款说明。',
    )
  )
    fillDraft(item.content, true)
}
async function deleteTemplate(index: number) {
  const key = templateKey.value
  const expected = templates.value[index]
  if (expected && (await confirm('删除本机模板？', expected.name)))
    updateTemplate(key, expected.name, expected)
}

function changeDeadline(event: Event) {
  sameDeadline.value = (event as CustomEvent<{ value: boolean }>).detail.value
  if (!sameDeadline.value && (!editingEvent.value || !endDay.value)) {
    endDay.value = startDay.value
    endTime.value = startTime.value
  }
}

function beijingTime(day: string, time: string, originalTime?: number) {
  // Pickers only expose minutes. Preserve seconds and milliseconds on untouched dates.
  if (originalTime !== undefined && day === beijingDay(originalTime) && time === clock(originalTime))
    return originalTime
  return Date.parse(day + 'T' + time + ':00+08:00')
}

const postOwner = computed(() =>
  creating.value && state.me.active && owner.value === state.me.id ? owner.value : '',
)
const postKey = computed(() => postDraftKey(apiBase, isShared.value, postOwner.value))
const pendingKey = computed(() => postDraftKey(apiBase, isShared.value, postOwner.value, 'pending'))
const localPost = ref<PostDraft>()
const pendingPost = ref<PostDraft>()
const recoveryPost = computed(() => pendingPost.value || localPost.value)
const usingPending = ref(false)
const postAttempt = ref<PostDraft['attempt']>()
const postLocked = computed(() => busy.value || !!postAttempt.value?.pending)
const postNotice = ref('')
const usingPost = ref(false)
const draftHint = computed(
  () =>
    postNotice.value ||
    (pendingPost.value && !usingPending.value
      ? '请先恢复上次提交的文字，核对发布结果。'
      : localPost.value && !usingPost.value && !usingPending.value
        ? '本机已有草稿。想保存当前内容，请点「存草稿」。'
        : '草稿只保存本机文字，图片和视频需重新添加。'),
)
let photoVersion = 0
let missingPhotos = 0
let attemptContent = ''
let clearedContent = ''
let conflictContent = ''
watch(
  [postKey, pendingKey],
  ([key, pending]) => {
    localPost.value = readPostDraft(key)
    pendingPost.value = readPostDraft(pending)
    usingPending.value = false
    usingPost.value = false
    postAttempt.value = undefined
    conflictContent = ''
    postNotice.value = ''
  },
  { immediate: true, flush: 'sync' },
)

function missingLabel(count: number, video: boolean) {
  return [count ? count + ' 张图片' : '', video ? '1 段视频' : ''].filter(Boolean).join('和')
}
function postText(): PostDraft {
  return {
    kind: kind.value === 'note' ? 'note' : 'topic',
    title: title.value,
    body: body.value,
    topicType: topicType.value,
    category: category.value,
    photoCount: paths.value.length + missingPhotos,
    ...(clipPath.value || missingVideo ? { hasVideo: true } : {}),
  }
}
// Image data stays in memory. A re-selection is a new payload even at the same file path.
function postVersion() {
  return JSON.stringify([postText(), photoVersion])
}
function postConflict() {
  localPost.value = readPostDraft(postKey.value)
  pendingPost.value = readPostDraft(pendingKey.value)
  usingPost.value = false
  usingPending.value = false
  conflictContent = postVersion()
  postNotice.value = '本机草稿已变化或存储不可用，请先核对草稿与发布记录。'
  return false
}
function writePost(next?: PostDraft, pending = false) {
  const key = pending ? pendingKey.value : postKey.value
  const slot = pending ? pendingPost : localPost
  if (!updatePostDraft(key, slot.value, next)) return postConflict()
  slot.value = next
  if (pending) usingPending.value = !!next
  else usingPost.value = !!next
  return true
}
function currentPost(pending = false) {
  const data = postText()
  const previous = postVersion() === attemptContent && postAttempt.value
  data.attempt = {
    id: previous ? previous.id : newPostId(),
    replayable: !!state.topicTools,
    pending,
  }
  return data
}
function saveRevision() {
  if (conflictContent === postVersion()) {
    postNotice.value = '这份草稿已在其他页面变更，请先核对发布记录。'
    return false
  }
  const data = currentPost()
  if (!writePost(data, usingPending.value)) return false
  attemptContent = postVersion()
  postAttempt.value = data.attempt && { ...data.attempt }
  return true
}
function keepPost() {
  if (
    unloaded ||
    !isPost.value ||
    !postKey.value ||
    postLocked.value ||
    (localPost.value && !usingPost.value && !usingPending.value) ||
    clearedContent === postVersion() ||
    (!title.value.trim() && !body.value.trim())
  )
    return
  saveRevision()
}
onHide(keepPost)
// #ifdef H5
window.addEventListener('pagehide', keepPost)
// #endif

async function savePost() {
  if (postLocked.value || reading.value) return
  if (!title.value.trim() && !body.value.trim()) return toast('写点文字再保存吧')
  const key = postKey.value
  if (
    localPost.value &&
    !usingPost.value &&
    !usingPending.value &&
    !(await confirm('覆盖本机草稿？', localPost.value.title || localPost.value.body.slice(0, 45)))
  )
    return
  if (key !== postKey.value || postLocked.value || reading.value || unloaded) return
  if (!saveRevision()) return toast(postNotice.value)
  clearedContent = ''
  postNotice.value = ''
  toast('文字已存本机，恢复后请重新添加图片和视频')
}
async function restorePost() {
  const saved = recoveryPost.value
  const pending = !!pendingPost.value
  const key = pending ? pendingKey.value : postKey.value
  if (!saved || postLocked.value || reading.value) return
  if (
    (title.value || body.value || paths.value.length || clipPath.value) &&
    !(await confirm('恢复本机草稿？', '当前内容将被替换，草稿中的图片和视频需重新添加。'))
  )
    return
  if (key !== (pending ? pendingKey.value : postKey.value) || postLocked.value || reading.value || unloaded)
    return
  if (!samePostDraft(readPostDraft(key), saved)) {
    postConflict()
    return toast('草稿已变化，请重新核对')
  }
  while (paths.value.length) discard(paths.value.length - 1)
  if (clipPath.value) discardClip()
  missingVideo = !!saved.hasVideo
  mediaNotice.value = ''
  kind.value = saved.kind
  topicType.value = saved.topicType
  noteTitle.value = !!saved.title
  title.value = saved.title
  body.value = saved.body
  pickCategory(saved.category)
  usingPending.value = pending
  usingPost.value = !pending || (!!saved.attempt && saved.attempt.id === localPost.value?.attempt?.id)
  conflictContent = ''
  missingPhotos = saved.photoCount
  postAttempt.value = saved.attempt && { ...saved.attempt }
  attemptContent = saved.photoCount || saved.hasVideo ? '' : postVersion()
  // Upgrade older text drafts once, before two pages can submit different IDs for the same revision.
  if (!saved.attempt && !saved.photoCount && !saved.hasVideo && !saveRevision())
    return toast(postNotice.value)
  const missing = missingLabel(missingPhotos, missingVideo)
  postNotice.value = missing ? '已恢复文字，请重新添加 ' + missing + '。' : ''
  if (postAttempt.value?.pending) await checkPost()
  else toast(postNotice.value || '已恢复文字草稿')
}
async function clearPost() {
  const key = postKey.value
  const pending = !!pendingPost.value
  if (
    postLocked.value ||
    !(await confirm(
      pending ? '清除上次提交的恢复记录？' : '清除本机草稿？',
      '当前填写的内容仍会保留，不会撤销已提交的发布。',
    ))
  )
    return
  if (key !== postKey.value || postLocked.value || unloaded || !writePost(undefined, pending)) return
  clearedContent = postVersion()
  postNotice.value = '已清除草稿。继续修改后，离开时会重新暂存文字。'
}
function previewPost(open: boolean) {
  if (busy.value || reading.value) return
  if (open && kind.value === 'topic' && !title.value.trim()) return toast('请填写话题标题')
  if (open && !body.value.trim()) return toast('请填写正文')
  postPreview.value = open
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
}

// Keep an independent receipt while the request is in flight. Never take over an
// unopened draft, or an attempt another page is still checking.
function beginPost() {
  const data = currentPost(true)
  if (conflictContent === postVersion() || (pendingPost.value && !usingPending.value)) return postConflict()
  if (usingPost.value && !samePostDraft(localPost.value, readPostDraft(postKey.value))) return postConflict()
  if (!writePost(data, true)) return false
  // Link the active draft to its sent revision so recovery can clear just that revision.
  if (usingPost.value && !writePost({ ...data, attempt: { ...data.attempt!, pending: false } })) {
    updatePostDraft(pendingKey.value, data)
    return postConflict()
  }
  postAttempt.value = { ...data.attempt! }
  attemptContent = postVersion()
  return true
}

function settlePost(sent: boolean) {
  const attempt = postAttempt.value
  if (!attempt) return
  attempt.pending = false
  const matching = usingPost.value && localPost.value?.attempt?.id === attempt.id
  const pending = usingPending.value && pendingPost.value?.attempt?.id === attempt.id
  if (sent) {
    // Check the two slots independently. A newer ordinary draft must survive a late receipt.
    if (pending) writePost(undefined, true)
    if (matching && localPost.value?.attempt?.id === attempt.id) writePost()
    return
  }
  // If an unrelated draft occupies the ordinary slot, keep this retry in the recovery slot.
  if (pending && localPost.value && !matching) {
    writePost(currentPost(), true)
    return
  }
  if (writePost(currentPost()) && pending) writePost(undefined, true)
}

async function checkPost() {
  const attempt = postAttempt.value
  if (busy.value || !attempt?.pending) return
  busy.value = true
  const key = postKey.value
  const pages = getCurrentPages()
  const origin = pages[pages.length - 1]
  let leaving = false
  try {
    const ok = await refresh()
    if (!ok || unloaded || key !== postKey.value || !key || attempt !== postAttempt.value) return
    const found = publishedPost(state.entries, owner.value, attempt)
    if (found) {
      settlePost(true)
      leaving = true
      return finishPublish(found, origin)
    }
    if (
      (!attempt.replayable || !state.topicTools || !attemptContent) &&
      !(await confirm(
        '已核对过「我的」发布记录？',
        '无法自动确认上次结果。仅在确认没有发布成功后，才可继续编辑和重试。',
      ))
    ) {
      busy.value = false
      return
    }
    if (key === postKey.value && !unloaded && attempt === postAttempt.value) {
      settlePost(false)
      toast(postNotice.value || '未查到发布记录，请核对后重试')
    }
  } finally {
    if (!leaving) busy.value = false
  }
}

function copyEdit() {
  if (state.me.active && owner.value === state.me.id && isPost.value && isEdit.value) {
    const data = [title.value, body.value].filter(Boolean).join('\n\n')
    if (!data) return toast('没有可复制的文字')
    uni.setClipboardData({ data, fail: () => toast('请手动选择并复制文字') })
  }
}

async function publish() {
  if (postLocked.value || reading.value) return
  if (!state.me.active || owner.value !== state.me.id || (copyId.value !== null && !copySource.value))
    return toast('当前无法发布')
  if (isEdit.value && (!editing.value || !original.value)) return toast('当前无法编辑')
  if (eventConflict.value) return toast('活动已变更，请返回重新编辑')
  if (postEditConflict.value) return toast('原帖已更新，请返回重新编辑')
  if (clipPath.value && (!videoEnabled.value || !clipData)) return toast('视频服务已变更，请刷新后重试')
  const post = {
    category: selectedCategory.value,
    title: title.value.trim(),
    body: body.value.trim(),
    ...(!isEdit.value || !isPost.value || imagesChanged ? { images } : {}),
  }
  if (kind.value !== 'note' && !post.title) return toast('请填写' + titles[kind.value])
  if (kind.value !== 'event' && !post.body)
    return toast(kind.value === 'listing' ? '请填写描述' : '请填写正文')
  let action = 'create'
  if (kind.value === 'listing') {
    action = isEdit.value ? 'editListing' : 'createListing'
    let priceFen: number | null = null
    if (priceMode.value === 'fixed') {
      priceFen = parseFen(String(price.value))
      if (!priceFen) return toast('标价须为 0.01–999999.99 元，最多两位小数')
    } else if (priceMode.value === 'free') priceFen = 0
    if (!contact.value.trim()) return toast('请填写联系方式')
    Object.assign(post, { priceFen, contact: contact.value.trim() })
    if (isEdit.value) Object.assign(post, { entryId: editId.value, updatedAt: original.value?.version })
  } else if (isEdit.value && isPost.value) {
    action = 'editPost'
    Object.assign(post, { entryId: editId.value, version: original.value?.version, kind: kind.value })
    if (clipChanged.value) Object.assign(post, { video: clipData || null })
  } else {
    Object.assign(post, { kind: kind.value })
    if (kind.value === 'topic' && topicType.value !== 'discussion') {
      // A pre-upgrade server must reject this command, not silently save an ordinary discussion.
      action = 'createTopic'
      Object.assign(post, { topicType: topicType.value })
    }
    if (clipPath.value) {
      action = 'createVideoPost'
      Object.assign(post, { video: clipData })
    }
  }
  if (kind.value === 'event') {
    const event = editingEvent.value
    const currentTime = Date.now()
    if (isEdit.value) {
      if (!event || (event.startsAt ?? 0) <= currentTime) return toast('活动已开始，无法编辑')
      action = 'editEvent'
      Object.assign(post, { entryId: event.id, version: original.value?.version })
    }
    const startsAt = startMs.value
    const deadline = deadlineMs.value
    if (!(startsAt > currentTime)) return toast('请选择未来的开始时间')
    if (deadline !== event?.deadline && !(deadline > currentTime)) return toast('报名截止时间应晚于现在')
    if (deadline > startsAt) return toast('报名截止不能晚于活动开始')
    if (!location.value.trim()) return toast('请填写活动地点')
    const count = Number(capacity.value)
    if (!Number.isInteger(count) || count < 1 || count > 500) return toast('名额须为 1–500 的整数')
    if (count < occupied.value) return toast('名额不能少于已占用的 ' + occupied.value + ' 人')
    if (upgraded.value) {
      const data = copyProgram(program.value)
      const guests = state.members.filter((user) => user.active).map((user) => user.id)
      for (const block of event?.program?.blocks || [])
        if (block.type === 'guest' && block.memberId) guests.push(block.memberId)
      const problem =
        durationError.value ||
        blockError(data.blocks, images.length, guests) ||
        eventRulesError(data.rules, count, deadline)
      if (problem) return toast(problem)
      action = isEdit.value ? 'editEventProgram' : 'createEvent'
      Object.assign(post, { program: data })
    }
    Object.assign(post, { startsAt, deadline, location: location.value.trim(), capacity: count })
    if (!feeLocked.value && feeDraft.paid) {
      const feeFen = parseFen(String(feeDraft.fee))
      if (!feeFen) return toast('费用须为 0.01–999999.99 元，最多两位小数')
      if (!feeDraft.payNote.trim()) return toast('请填写收款说明')
      Object.assign(post, { feeFen, payNote: feeDraft.payNote.trim() })
    } else if (event && !feeLocked.value) {
      Object.assign(post, { feeFen: 0 })
    }
  }
  busy.value = true
  const pages = getCurrentPages()
  const origin = pages[pages.length - 1]
  const savedKey = draftKey.value
  const savedDraft = draft.value
  const key = postKey.value
  const posting = isPost.value && !isEdit.value
  let leaving = false
  try {
    if (posting) {
      if (missingPhotos || missingVideo) {
        const sendText = await confirm(
          paths.value.length || clipPath.value ? '仍按当前内容发布？' : '仅发布文字？',
          '原草稿还有 ' +
            missingLabel(missingPhotos, missingVideo) +
            '没有添加。可以返回补充，或确认按当前内容发布。',
        )
        if (!sendText || unloaded || key !== postKey.value) {
          busy.value = false
          return
        }
        missingPhotos = 0
        missingVideo = false
        postNotice.value = ''
      }
      if (!beginPost()) {
        const previous = attemptContent === postVersion() ? postAttempt.value : undefined
        await refresh(true)
        if (key !== postKey.value || unloaded) return
        const found = publishedPost(state.entries, owner.value, previous)
        if (found) {
          leaving = true
          return finishPublish(found, origin)
        }
        postPreview.value = false
        return toast(postNotice.value)
      }
      if (state.topicTools || clipPath.value) Object.assign(post, { clientPostId: postAttempt.value!.id })
    }
    let rejected = false
    const result = await act(action, post, (status) => {
      if (action === 'editPost' && status === 409) editRejected.value = true
      rejected = status >= 400 && status < 500 && status !== 408
    })
    let entryId = result?.entryId
    if (posting) {
      const attempt = postAttempt.value
      if (!attempt || !key || key !== postKey.value) return
      if (!entryId && !rejected) {
        await refresh(true)
        if (key !== postKey.value || attempt !== postAttempt.value) return
        entryId = publishedPost(state.entries, owner.value, attempt)
      }
      if (entryId || rejected) settlePost(!!entryId)
      if (!entryId) {
        busy.value = false
        if (rejected && !unloaded) postPreview.value = false
        return
      }
    }
    if (
      result &&
      savedDraft &&
      JSON.stringify(savedDraft) === activeDraft &&
      JSON.stringify(readLocal<EventDraft | undefined>(savedKey, undefined)) === JSON.stringify(savedDraft)
    )
      saveLocal(savedKey)
    if (!result && !entryId) {
      busy.value = false
      return
    }
    leaving = true
    finishPublish(entryId, origin)
  } finally {
    if (!leaving) busy.value = false
  }
}
function finishPublish(entryId: string | undefined, origin: unknown) {
  const stack = getCurrentPages()
  if (unloaded || stack[stack.length - 1] !== origin) {
    busy.value = false
    return
  }
  if (isEdit.value || !entryId) return back()
  const page = kind.value === 'listing' ? '/pages/listing' : '/pages/detail'
  uni.redirectTo({
    url: page + '?id=' + encodeURIComponent(entryId),
    success: () => toast('发布成功'),
    fail: () => {
      const current = getCurrentPages()
      if (!unloaded && current[current.length - 1] === origin) back()
    },
  })
}
</script>

<style scoped>
.composer {
  padding-top: 24rpx;
  padding-bottom: calc(60rpx + env(safe-area-inset-bottom));
}
.event-start {
  background: #edf4ec;
  border-radius: 16px;
  margin-bottom: 16px;
  padding: 12px;
  font-size: 14px;
  color: #194935;
}
.template-intro,
.template-save-row,
.event-actions,
.saved-draft {
  gap: 10px;
}
.template-name,
.template-input,
.saved-draft text {
  flex: 1;
  min-width: 0;
}
.template-name {
  font-weight: 650;
}
.theme-art {
  width: 52px;
  height: 52px;
  border-radius: 12px;
}
.event-start .hint {
  font-size: 12px;
  font-weight: 400;
  color: #526c5e;
}
.template-toggle,
.save-template {
  font-size: 13px;
  color: #126b50;
  background: white;
  padding: 9px 12px;
  border-radius: 10px;
}
.template-browser,
.saved-draft {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid #d7e5d8;
}
.template-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin: 12px 0 16px;
}
.template-option {
  width: 100%;
  padding: 0;
  overflow: hidden;
  font-weight: 600;
  text-align: left;
  border: 1px solid #dce9e0;
  border-radius: 12px;
  background: white;
  color: #1c4233;
}
.preset-art {
  display: block;
  width: 100%;
  height: 108rpx;
}
.preset-info {
  padding: 10px 12px;
}
.preset-info .hint {
  margin-top: 3px;
  line-height: 1.5;
}
.template-option.chosen,
.template-option:hover {
  border-color: #51a37d;
}
.template-save-row {
  margin-top: 10px;
}
.template-save-row .template-input {
  height: 40px;
  font-size: 14px;
  background: white;
  padding: 8px 12px;
}
.saved-draft button,
.template-item button {
  font-size: 13px;
  padding: 7px 3px;
  color: #126b50;
}
.template-item .personal-template {
  flex: 1;
  text-align: left;
}
.saved-draft .clear-draft,
.saved-draft .clear-post,
.template-item .delete-template {
  color: #9c4b35;
}
.event-rules-panel,
.event-actions {
  margin-top: 16px;
}
.draft-note {
  margin-top: 8px;
  font-size: 12px;
}
.event-actions button {
  font-size: 14px;
  min-height: 42px;
  padding: 0;
  flex: 1;
  border-radius: 12px;
  background: #e6eee9;
  color: #205f43;
}
.finish-label {
  margin: 14px 0 8px;
}
.event-edit-info,
.event-edit-conflict {
  padding: 22rpx 28rpx;
  border-radius: 20rpx;
  font-size: 26rpx;
  overflow-wrap: anywhere;
}
.event-edit-info {
  margin-bottom: 24rpx;
  color: #23563e;
  background: #e7f3ea;
}
.event-edit-info .section-title {
  margin-bottom: 8rpx;
}
.event-edit-hidden,
.pricing .fee-locked,
.event-edit-conflict {
  color: #88501e;
}
.event-edit-hidden text {
  display: block;
}
.event-edit-conflict {
  margin-top: 24rpx;
  background: #fff2dc;
}
.fee-locked {
  margin-top: 16rpx;
}
.pricing .choice.chosen[disabled] {
  opacity: 1;
  color: #116443;
  background: #e4f2e8;
}
.post-head {
  margin: 0 2px 12px;
}
.kinds {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  border: 1px solid #e0e9e3;
  border-radius: 15px;
  background: #fff;
}
.kind {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 44px;
  border-radius: 11px;
  color: #496256;
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  line-height: 1.4;
}
.kind.selected {
  color: #fff;
  background: #126d50;
  font-weight: 650;
}
@media screen and (max-width: 369px) {
  .kind-icon {
    display: none;
  }
}
.post-saved,
.post-warning {
  padding: 10px 14px;
  border-radius: 12px;
  margin-bottom: 12px;
  background: #eef4ef;
  font-size: 14px;
  line-height: 1.6;
}
.post-saved > .cut,
.post-meta > .cut {
  flex: 1;
  min-width: 0;
}
.post-saved button {
  flex: none;
}
.post-warning {
  color: #865320;
  background: #fff2dc;
  margin-top: 12px;
}
.post-link {
  font-size: 14px;
  font-weight: 600;
  color: #14694b;
  text-align: left;
  min-height: 36px;
  line-height: 36px;
}
.post-preview {
  min-width: 0;
  font-size: 16px;
}
.post-meta {
  gap: 8px;
  margin: 16px 0;
  font-size: 14px;
}
.post-privacy {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  color: #466357;
  background: #f3f8f4;
}
.post-preview .post-heading {
  font-size: 21px;
  margin-bottom: 10px;
  overflow-wrap: anywhere;
}
.post-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.8;
}
.post-edit-unavailable .copy-edit {
  margin-bottom: 12px;
}
.post-edit-conflict .copy-edit {
  display: block;
  margin: 6px 0 0;
  padding: 6px 0;
}
.post-edit-unavailable .post-content {
  display: block;
  margin: 16px 0;
  user-select: text;
}
.post-preview .post-single {
  width: 100%;
  max-width: 460px;
  height: auto;
}
.post-single .post-photo {
  display: block;
  height: auto;
}
.post-preview + .publish-sidebar .publish {
  margin-top: 14px;
}
.topic-picker {
  padding-bottom: 24rpx;
  margin-bottom: 18rpx;
  border-bottom: 1px solid #edf0ec;
}
.topic-options {
  margin: 18rpx 0;
  gap: 10rpx;
}
.topic-option {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-width: 0;
  min-height: 80rpx;
  padding: 0;
  border: 1px solid #e5eae7;
  border-radius: 16rpx;
  color: #526259;
  font-size: 26rpx;
  line-height: 1.4;
}
.topic-option.chosen {
  border-color: #78b898;
}
.topic-guide {
  color: #52665c;
  gap: 12rpx;
  font-size: 25rpx;
  line-height: 1.5;
  min-height: 48rpx;
}
.topic-start {
  padding: 6rpx 12rpx;
}
.headline {
  font-size: 36rpx;
  font-weight: 650;
  height: 76rpx;
  padding-bottom: 14rpx;
  border-bottom: 1px solid #edf0ec;
}
.body {
  width: 100%;
  height: 200rpx;
  margin-top: 26rpx;
  line-height: 1.65;
  font-size: 30rpx;
}
.count {
  text-align: right;
}
.gallery {
  gap: 18rpx;
  margin-top: 16rpx;
}
.post-tile,
.tile {
  width: 176rpx;
  height: 176rpx;
  position: relative;
}
.post-photo,
.preview {
  width: 100%;
  height: 100%;
  border-radius: 18rpx;
}
.unavailable {
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  color: #586c63;
  background: #f0f4f2;
  font-size: 22rpx;
}
.discard,
.add-photo {
  display: flex;
  align-items: center;
  justify-content: center;
}
.discard {
  position: absolute;
  right: 4rpx;
  top: 4rpx;
  width: 52rpx;
  height: 52rpx;
  border-radius: 50%;
  background: #172923bd;
}
.add-photo {
  flex-direction: column;
  gap: 10rpx;
  border: 1px dashed #b6cec0;
  background: #f3f8f4;
  border-radius: 18rpx;
  color: #167450;
  font-size: 23rpx;
}
.limits {
  margin-top: 16rpx;
}
.media-heading {
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.media-title {
  gap: 10px;
  flex-wrap: wrap;
}
.media-count,
.drop-hint,
.clip-meta,
.clip-summary,
.media-status {
  font-size: 12px;
  line-height: 1.6;
  color: #64766b;
}
.media-title .section-title {
  font-size: 16px;
}
.media-gallery {
  flex-wrap: wrap;
  align-items: stretch;
  gap: 9px;
  margin-top: 10px;
}
.media-gallery .tile {
  width: calc((100% - 27px) / 4);
  height: auto;
  min-height: 75px;
  aspect-ratio: 1;
  flex: none;
  max-width: 108px;
  overflow: hidden;
  border-radius: 12px;
}
.media-gallery .preview {
  position: absolute;
  inset: 0;
}
.media-gallery .add-photo,
.media-gallery .add-movie {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: auto;
  flex: 1;
  aspect-ratio: auto;
  min-width: 65px;
  max-width: none;
  min-height: 77px;
  padding: 7px 1px;
  border: 1px dashed #9fc7b0;
  border-radius: 12px;
  color: #176a4b;
  background: #f4faf5;
  font-size: 13px;
  line-height: 1.5;
  font-weight: 550;
}
.media-gallery .add-movie {
  background: #f1f7f7;
  border-color: #acc9c7;
  color: #276963;
}
.video-icon {
  display: flex;
  justify-content: center;
  align-items: center;
  width: 24px;
  height: 19px;
  border: 2px solid currentColor;
  border-radius: 6px;
  margin: 2px 0;
}
.play-triangle {
  height: 0;
  width: 0;
  margin-left: 2px;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 6px solid currentColor;
}
.media-gallery .discard {
  top: 3px;
  right: 3px;
  z-index: 1;
  width: 26px;
  height: 26px;
}
.paste-files,
.replace-video,
.remove-video {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 34px;
  padding: 0 11px;
  font-size: 13px;
  line-height: 1.3;
  color: #126947;
  border-radius: 9px;
  background: #e9f5ed;
  font-weight: 600;
}
.drop-hint,
.media-status,
.clip-summary {
  margin-top: 10px;
}
.paste-key {
  font-weight: 600;
  color: #436351;
}
.media-status {
  color: #137044;
}
.media-status.media-warn {
  color: #96521b;
}
.post-movie {
  display: block;
  margin: 14px 0 0;
  background: #112a23;
  width: 100%;
  height: 338rpx;
  max-height: 375px;
  border-radius: 12px;
  overflow: hidden;
}
.clip-meta {
  margin-top: 7px;
  gap: 8px;
}
.remove-video {
  background: #faf1ec;
  color: #97512e;
}
@media screen and (min-width: 960px) {
  .media-heading {
    margin-top: 0;
  }
  .media-gallery .tile {
    height: 98px;
    width: 98px;
  }
  .media-gallery .add-movie,
  .media-gallery .add-photo {
    height: 98px;
    max-width: 184px;
  }
  .media-gallery .add-photo:hover,
  .media-gallery .add-movie:hover,
  .paste-files:hover {
    border-color: #459a76;
    background: #e6f4e8;
  }
  .post-movie {
    height: 310px;
  }
  .clip-summary {
    font-size: 14px;
    color: #216448;
  }
}
@media screen and (max-width: 355px) {
  .media-gallery {
    gap: 6px;
  }
  .media-gallery .add-movie,
  .media-gallery .add-photo {
    font-size: 12px;
    min-width: 56px;
  }
}
.category-title {
  margin: 32rpx 0 20rpx;
}
.categories {
  flex-wrap: wrap;
  gap: 14rpx;
}
.category,
.choice {
  text-align: center;
  border-radius: 36rpx;
  width: 31.5%;
  background: #f4f5f3;
  color: #526259;
  line-height: 68rpx;
  font-size: 26rpx;
}
.choices {
  gap: 14rpx;
  margin-top: 20rpx;
}
.choice {
  flex: 1;
  min-width: 0;
  padding: 0;
}
.chosen {
  color: #116443;
  background: #e4f2e8;
  font-weight: 600;
}
.settings,
.pricing {
  margin-top: 24rpx;
}
.pricing .hint {
  font-weight: 400;
}
.privacy {
  margin-top: 14rpx;
}
.pricing .pay-note {
  height: 180rpx;
}
.label {
  gap: 12rpx;
  margin: 30rpx 0 16rpx;
}
.dates {
  gap: 16rpx;
}
.date,
.finish-day {
  flex: 1.5;
}
.time,
.finish-time {
  flex: 1;
}
.deadline {
  margin: 24rpx 0 16rpx;
}
.deadline switch {
  transform: scale(0.78);
  transform-origin: right;
}
.capacity {
  margin: 28rpx 0 16rpx;
}
.capacity .label {
  margin: 0;
}
.quota {
  width: 156rpx;
  margin-right: 16rpx;
  text-align: center;
}
.publish {
  margin-top: 32rpx;
  width: 100%;
}
/* #ifdef H5 */
.composer [tabindex='0']:focus-visible {
  outline: 3px solid #78bb9d;
  outline-offset: 2px;
}
.kind,
.category,
.tile {
  cursor: pointer;
}
.composer .desktop {
  display: none;
}
@media screen and (min-width: 960px) {
  .page.composer {
    width: calc(100% - 64px);
    max-width: 1120px;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 344px;
    gap: 24px;
    align-items: start;
    padding: 28px 0 64px;
    font-size: 15px;
    color: #192d26;
  }
  .composer .desktop {
    display: flex;
  }
  .event-preview {
    grid-column: 1/-1;
    width: 100%;
  }
  .event-start {
    padding: 16px 20px;
  }
  .theme-art {
    width: 100px;
    height: 58px;
  }
  .template-options {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .preset-art {
    height: 74px;
  }
  .preset-info {
    padding: 10px 13px 12px;
  }
  .template-option {
    font-size: 15px;
    transition: box-shadow 0.15s;
  }
  .template-option:hover {
    box-shadow: 0 4px 14px #17482912;
  }
  .template-option.chosen {
    background: #f8fff9;
    box-shadow: 0 0 0 1px #51a37d;
  }
  .event-rules-panel {
    padding: 24px 30px;
  }
  .writing,
  .publish-sidebar {
    min-width: 0;
  }
  .hint {
    font-size: 13px;
    color: #72827a;
  }
  .section-title {
    font-size: 16px;
  }
  .event-edit-info,
  .event-edit-conflict {
    padding: 14px 20px;
    border-radius: 14px;
    font-size: 14px;
  }
  .event-edit-info {
    margin-bottom: 18px;
  }
  .event-edit-info .section-title {
    margin-bottom: 4px;
  }
  .event-edit-conflict {
    margin-top: 16px;
  }
  .fee-locked {
    margin-top: 10px;
  }
  .kind {
    gap: 8px;
    font-size: 15px;
  }
  .kind:not(.selected):hover {
    background: #eff6f1;
    color: #126b50;
  }
  .editor {
    padding: 26px 30px 30px;
  }
  .topic-picker {
    padding-bottom: 16px;
    margin-bottom: 16px;
  }
  .topic-options {
    margin: 12px 0;
    gap: 8px;
  }
  .topic-option {
    gap: 6px;
    min-height: 40px;
    border-radius: 10px;
    font-size: 14px;
  }
  .topic-option:hover {
    border-color: #67a38d;
  }
  .topic-guide {
    min-height: 24px;
    gap: 8px;
    font-size: 13px;
  }
  .topic-start {
    padding: 3px 8px;
    font-size: 12px;
    border-radius: 6px;
  }
  .title-row {
    display: flex;
    align-items: center;
    padding-bottom: 15px;
    border-bottom: 1px solid #e5eae7;
    gap: 12px;
  }
  .title-row:focus-within {
    border-color: #67a38d;
  }
  .headline {
    flex: 1;
    min-width: 0;
    font-size: 23px;
    height: 38px;
    padding: 0;
    border: none;
  }
  .body {
    height: clamp(172px, 24vh, 340px);
    margin-top: 18px;
    line-height: 1.85;
    font-size: 16px;
    background: white;
    color: #192d26;
  }
  .body.event-brief {
    height: 110px;
  }
  .count,
  .title-row .hint {
    font-variant-numeric: tabular-nums;
  }
  .count {
    padding: 8px 0 14px;
    border-bottom: 1px solid #edf0ec;
  }
  .uploads {
    padding-top: 18px;
  }
  .dragging .gallery {
    outline: 2px dashed #67a38d;
    outline-offset: 4px;
    background: #f3faf6;
    border-radius: 10px;
  }
  .gallery {
    margin-top: 12px;
    gap: 14px;
  }
  .post-tile,
  .tile {
    width: 106px;
    height: 94px;
  }
  .preview,
  .add-photo {
    border-radius: 10px;
  }
  .post-photo,
  .preview {
    cursor: zoom-in;
  }
  .discard {
    top: 5px;
    right: 5px;
    width: 25px;
    height: 25px;
  }
  .discard:hover {
    background: #b7483c;
  }
  .add-photo {
    background: #f5faf7;
    border-color: #99bfad;
    color: #126b50;
    font-size: 13px;
  }
  .add-photo:hover,
  .category:hover {
    border-color: #67a38d;
  }
  .limits {
    margin-top: 12px;
    font-size: 12px;
  }
  .category-title {
    margin: 24px 0 12px;
  }
  .categories,
  .choices {
    gap: 8px;
  }
  .choices {
    margin-top: 14px;
  }
  .category,
  .choice {
    width: auto;
    padding: 0 14px;
    border-radius: 20px;
    border: 1px solid transparent;
    background: #f4f6f5;
    font-size: 14px;
    line-height: 34px;
  }
  .choice {
    padding: 0;
    border-radius: 9px;
    line-height: 38px;
  }
  .choice:hover {
    border-color: #67a38d;
  }
  .chosen {
    color: #126b50;
    background: #eaf6ef;
    border-color: #b2d9c6;
  }
  .settings,
  .pricing,
  .draft-card {
    margin: 0;
    padding: 24px;
    font-size: 14px;
  }
  .settings + .pricing {
    margin-top: 16px;
  }
  .pricing .pay-note {
    height: 100px;
    padding: 10px 12px;
  }
  .privacy {
    margin-top: 10px;
  }
  .publish-sidebar .section-title {
    font-size: 18px;
  }
  .label {
    font-weight: 600;
    margin: 20px 0 10px;
    gap: 8px;
  }
  .dates {
    gap: 10px;
  }
  .field {
    height: 44px;
    padding: 0 12px;
    border-radius: 9px;
    background: #f7f9f8;
    border: 1px solid #e5eae7;
    font-size: 14px;
  }
  .field:hover,
  .field:focus-within {
    background: white;
    border-color: #67a38d;
  }
  .deadline {
    margin: 16px 0 10px;
  }
  .capacity {
    margin: 20px 0 12px;
  }
  .quota {
    width: 84px;
    margin-right: 10px;
  }
  .draft-card {
    flex-direction: column;
    gap: 14px;
  }
  .preview-author {
    border-top: 1px solid #edf0ec;
    padding-top: 20px;
    gap: 10px;
    font-weight: 600;
  }
  .preview-author .tag {
    margin-left: auto;
  }
  .draft-title,
  .draft-body {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  .draft-title {
    font-size: 17px;
    font-weight: 650;
  }
  .draft-body {
    white-space: pre-line;
    line-height: 1.8;
    color: #51645c;
    -webkit-line-clamp: 5;
  }
  .placeholder {
    color: #82918a;
  }
  .preview-images {
    gap: 6px;
  }
  .thumbnail {
    flex: 1;
    min-width: 0;
    height: 94px;
    border-radius: 8px;
  }
  .thumbnail:only-child {
    height: 140px;
  }
  .publish {
    margin-top: 16px;
    min-height: 48px;
    font-size: 16px;
    border-radius: 12px;
    gap: 9px;
  }
}
@media screen and (min-width: 960px) and (min-height: 1040px) {
  .publish-sidebar:not(.long-form) {
    position: sticky;
    top: 96px;
  }
}
/* #endif */
</style>
