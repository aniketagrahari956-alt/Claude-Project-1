/** Scripted object movement along waypoint paths (e.g. shuttles, cranes, AGVs). */
import type { SimMover } from './world';

export class MoverModel {
  private state: { m: SimMover; cum: number[]; total: number; s: number; dir: 1 | -1 }[] = [];
  constructor(movers: SimMover[]) {
    for (const m of movers) {
      if (m.path.length < 2 || m.speed <= 0) continue;
      const pts = m.mode === 'loop' ? [...m.path, m.path[0]!] : m.path;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.z - pts[i - 1]!.z));
      const total = cum[cum.length - 1]!;
      if (total <= 0) continue;
      this.state.push({ m: { ...m, path: pts }, cum, total, s: 0, dir: 1 });
    }
  }
  step(dt: number) {
    for (const st of this.state) {
      st.s += st.dir * st.m.speed * dt;
      if (st.m.mode === 'loop') st.s = ((st.s % st.total) + st.total) % st.total;
      else if (st.s >= st.total) {
        st.s = 2 * st.total - st.s;
        st.dir = -1;
      } else if (st.s <= 0) {
        st.s = -st.s;
        st.dir = 1;
      }
    }
  }
  positions(): { id: string; x: number; z: number }[] {
    return this.state.map((st) => {
      let i = 1;
      while (i < st.cum.length - 1 && st.cum[i]! < st.s) i++;
      const a = st.m.path[i - 1]!;
      const b = st.m.path[i]!;
      const t = (st.s - st.cum[i - 1]!) / (st.cum[i]! - st.cum[i - 1]! || 1);
      return { id: st.m.id, x: Math.round((a.x + (b.x - a.x) * t) * 100) / 100, z: Math.round((a.z + (b.z - a.z) * t) * 100) / 100 };
    });
  }
}
