<script setup>
import { computed } from 'vue';

const props = defineProps({
  trip: { type: Object, required: true },
  stops: { type: Array, required: true },
  orders: { type: Array, required: true },
});

const W = 340;
const H = 138;
const PAD_X = 28;
const PAD_Y = 24;

const graph = computed(() => {
  const s = props.trip?.origin;
  const e = props.trip?.dest;
  if (!s || !e || !Number.isFinite(s.lng) || !Number.isFinite(e.lng)) return null;

  const rawPts = [
    { key: 'start', label: '起', kind: 'start', lng: s.lng, lat: s.lat, name: props.trip.originText || '起点' },
  ];
  for (let i = 0; i < props.stops.length; i++) {
    const st = props.stops[i];
    if (st.type === 'end') {
      rawPts.push({ key: 'end', label: '终', kind: 'end', lng: e.lng, lat: e.lat, name: props.trip.destText || '终点' });
    } else {
      const o = props.orders[st.idx];
      const p = st.type === 'pickup' ? o?.origin : o?.dest;
      if (!p || !Number.isFinite(p.lng)) continue;
      rawPts.push({
        key: `${st.type}-${st.idx}-${i}`,
        label: `${st.idx + 1}${st.type === 'pickup' ? '上' : '下'}`,
        kind: st.type,
        lng: p.lng,
        lat: p.lat,
        name: st.type === 'pickup' ? o?.originText : o?.destText,
      });
    }
  }
  if (rawPts.length < 2) return null;

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const p of rawPts) {
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
  }
  const spanLng = Math.max(maxLng - minLng, 0.01);
  const spanLat = Math.max(maxLat - minLat, 0.01);
  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_Y * 2;

  // 若多个点同城坐标重合，沿垂直方向做轻微错开，方便看清顺序
  const seenCoord = new Map();
  const nodes = rawPts.map((p, idx) => {
    const ck = `${p.lng.toFixed(4)},${p.lat.toFixed(4)}`;
    const dupIdx = seenCoord.get(ck) || 0;
    seenCoord.set(ck, dupIdx + 1);
    const offsetX = dupIdx ? (dupIdx % 2 === 1 ? 10 : -10) * Math.ceil(dupIdx / 2) : 0;
    const offsetY = dupIdx ? (dupIdx % 2 === 1 ? -8 : 8) : 0;
    const x = PAD_X + ((p.lng - minLng) / spanLng) * innerW + offsetX;
    const y = PAD_Y + (1 - (p.lat - minLat) / spanLat) * innerH + offsetY;
    return {
      ...p,
      idx,
      x: Math.max(14, Math.min(W - 14, Math.round(x * 10) / 10)),
      y: Math.max(14, Math.min(H - 14, Math.round(y * 10) / 10)),
    };
  });

  const startNode = nodes[0];
  const endNode = nodes[nodes.length - 1];
  const polyPoints = nodes.map((n) => `${n.x},${n.y}`).join(' ');
  return { nodes, startNode, endNode, polyPoints };
});
</script>

<template>
  <div v-if="graph" class="col" style="gap: 4px">
    <div class="row-between tiny muted">
      <span>路线示意图</span>
      <span><span style="color: #3b82f6">---</span> 原计划 · <span style="color: #16a34a">━━</span> 拼单顺序</span>
    </div>
    <svg
      :viewBox="`0 0 ${W} ${H}`"
      style="width: 100%; height: auto; border-radius: 10px; background: var(--card-2); display: block"
    >
      <!-- 原计划路线：蓝色虚线 -->
      <line
        :x1="graph.startNode.x"
        :y1="graph.startNode.y"
        :x2="graph.endNode.x"
        :y2="graph.endNode.y"
        stroke="#3b82f6"
        stroke-width="2"
        stroke-dasharray="5 4"
        opacity="0.7"
      />
      <!-- 拼单实际路线：绿色实线 -->
      <polyline
        :points="graph.polyPoints"
        fill="none"
        stroke="#16a34a"
        stroke-width="2.5"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <!-- 节点圆点与编号 -->
      <g v-for="n in graph.nodes" :key="n.key">
        <circle
          :cx="n.x"
          :cy="n.y"
          :r="n.kind === 'start' || n.kind === 'end' ? 10 : 9"
          :fill="n.kind === 'start' ? '#2563eb' : n.kind === 'end' ? '#16a34a' : n.kind === 'pickup' ? '#f97316' : '#0891b2'"
          stroke="#ffffff"
          stroke-width="1.5"
        />
        <text
          :x="n.x"
          :y="n.y + 3.5"
          text-anchor="middle"
          fill="#ffffff"
          font-size="8.5"
          font-weight="700"
        >
          {{ n.label }}
        </text>
      </g>
    </svg>
  </div>
</template>
