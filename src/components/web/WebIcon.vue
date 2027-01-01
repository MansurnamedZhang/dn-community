<template>
  <view
    class="web-icon"
    aria-hidden="true"
    :style="{ width: size + 'px', height: size + 'px', color }"
    v-html="icons[name]"
  />
</template>
<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number; color?: string }>(), {
  size: 20,
  color: 'currentColor',
})
</script>
<script lang="ts">
// Only bundled Lucide artwork can be rendered. No member-provided markup.
const files = import.meta.glob<string>(
  '/node_modules/lucide-static/icons/{house,users,heart,hash,user-round,user-round-plus,send,plus,x,calendar-days,chevron-left,chevron-right,chevron-down,bookmark,bookmark-check,messages-square,notebook-pen,image-plus,image,mail,mail-open,inbox,badge-check,megaphone,flag,user-plus,monitor-smartphone,laptop,pencil,download,calendar-x,check,calendar-range,calendar-check-2,search,arrow-right,arrow-left,arrow-up-right,arrow-up-down,bell,map-pin,clock-3,compass,heart-handshake,mountain,code-xml,coffee,handshake,smile,message-circle,layout-grid,list-filter,sliders-horizontal,flame,pen-line,book-open,corner-down-left,sparkles,sun,check-check,log-out,circle-plus,chevrons-up-down,settings-2,panels-top-left,briefcase-business,notebook-tabs,activity,arrow-up,menu,filter,tag,lightbulb,route,network,feather,calendar-plus,party-popper,align-left,rotate-ccw,clipboard-list,chevron-up,eye,eye-off,grip,ellipsis,list-filter-plus}.svg',
  { eager: true, query: '?raw', import: 'default' },
)
const icons = Object.fromEntries(
  Object.entries(files).map(([path, icon]) => [path.slice(path.lastIndexOf('/') + 1, -4), icon]),
)
</script>
<style scoped>
.web-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  vertical-align: middle;
  line-height: 1;
}
.web-icon :deep(svg) {
  width: 100%;
  height: 100%;
  stroke-width: 1.8;
  display: block;
}
</style>
